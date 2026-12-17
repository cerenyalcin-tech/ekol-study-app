"""FastAPI application entrypoint for EKOL — single-service backend & PWA host."""

from __future__ import annotations

import contextlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

import db
from game_state import (
    NICKNAME_TAKEN_MESSAGE,
    ConnectionManager,
    accessories_list,
    parse_accessories,
    sanitize_nickname,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ekol.main")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

manager = ConnectionManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize DB, hydrate seated study sessions, and manage background loops."""
    await db.init_db()
    await manager.hydrate_from_db()
    manager.start_background_tasks()
    logger.info("EKOL backend started cleanly.")
    try:
        yield
    finally:
        await manager.stop_background_tasks()
        await db.engine.dispose()
        logger.info("EKOL backend shut down cleanly.")


app = FastAPI(title="EKOL Kampüs Çalışma Alanı", lifespan=lifespan)


@app.middleware("http")
async def disable_static_code_cache(request: Request, call_next):
    """Ensure browser refreshes always pick up updated JS/CSS assets."""
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/static/js/") or path.startswith("/static/css/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/health")
async def health_check() -> dict[str, str]:
    """Lightweight keep-alive endpoint for Render / UptimeRobot."""
    return {"status": "ok"}


@app.get("/")
async def serve_index() -> FileResponse:
    """Serve the single-page Turkish PWA shell."""
    return FileResponse(
        STATIC_DIR / "index.html",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/sw.js")
async def serve_service_worker() -> FileResponse:
    """Serve Service Worker from root scope with no-cache headers."""
    return FileResponse(
        STATIC_DIR / "sw.js",
        media_type="application/javascript",
        headers={
            "Service-Worker-Allowed": "/",
            "Cache-Control": "no-cache",
        },
    )


@app.get("/manifest.json")
async def serve_manifest() -> FileResponse:
    """Serve PWA web manifest from root."""
    return FileResponse(
        STATIC_DIR / "manifest.json",
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/api/stats")
async def get_room_stats() -> JSONResponse:
    """Return live room occupancy statistics."""
    return JSONResponse(manager.get_counts())


@app.get("/api/check-nickname")
async def check_nickname(nickname: str = "", client_id: str = "") -> JSONResponse:
    """Check whether a nickname is available (case-insensitive Turkish check)."""
    clean_nick = sanitize_nickname(nickname)
    clean_id = client_id.strip()[:64]
    now = db.utc_now()
    async with manager._lock:
        taken = manager.is_nickname_taken_locked(clean_id, clean_nick, now)
    if taken:
        return JSONResponse(
            status_code=409,
            content={"code": "NICKNAME_TAKEN", "detail": NICKNAME_TAKEN_MESSAGE},
        )
    return JSONResponse({"available": True, "nickname": clean_nick})


@app.get("/api/user/{client_id}")
async def get_user_profile(client_id: str) -> JSONResponse:
    """Return persisted profile totals and active session if present."""
    clean_id = client_id.strip()[:64]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Geçersiz kullanıcı kimliği.")

    async with db.async_session_factory() as session:
        user = await session.get(db.User, clean_id)
        if user is None:
            raise HTTPException(status_code=404, detail="Kullanıcı bulunamadı.")
        active = await session.get(db.ActiveSession, clean_id)

    has_ribbon, has_tie = parse_accessories(
        {"accessory": getattr(user, "accessory", "none")}
    )
    return JSONResponse(
        {
            "client_id": user.client_id,
            "nickname": user.nickname,
            "avatar_type": user.avatar_type,
            "accessory": getattr(user, "accessory", "none"),
            "has_ribbon": has_ribbon,
            "has_tie": has_tie,
            "accessories": accessories_list(has_ribbon, has_tie),
            "total_study_seconds": user.total_study_seconds,
            "active_session": (
                {
                    "seat_id": active.seat_id,
                    "started_at": db.to_utc_iso(active.started_at),
                    "study_ends_at": db.to_utc_iso(getattr(active, "study_ends_at", None)),
                    "grace_ends_at": db.to_utc_iso(getattr(active, "grace_ends_at", None)),
                    "is_studying": active.is_studying,
                }
                if active is not None
                else None
            ),
        }
    )


def _extract_client_ip(websocket: WebSocket) -> str:
    """Resolve client IP behind reverse proxy headers cleanly."""
    forwarded = websocket.headers.get("x-forwarded-for", "")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    if websocket.client and websocket.client.host:
        return websocket.client.host
    return "unknown"


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """Handle real-time multiplayer state, study sessions, and heartbeats."""
    await websocket.accept()
    client_id: str | None = None
    explicit_leave = False

    try:
        while True:
            data: Any = await websocket.receive_json()
            if not isinstance(data, dict):
                continue
            msg_type = str(data.get("type") or "").strip()

            if msg_type == "ping":
                await manager.send_personal(
                    websocket,
                    {
                        "type": "pong",
                        "server_time": db.to_utc_iso(db.utc_now()),
                    },
                )
                continue

            if msg_type == "join":
                joined_id = await manager.handle_join(
                    websocket, data, client_ip=_extract_client_ip(websocket)
                )
                if joined_id:
                    client_id = joined_id
                continue

            if client_id is None:
                await manager.send_personal(
                    websocket,
                    {"type": "error", "message": "Önce odaya katılmalısın."},
                )
                continue

            if msg_type == "move":
                await manager.handle_move(client_id, data)
            elif msg_type == "chat":
                await manager.handle_chat(websocket, client_id, data)
            elif msg_type == "report_player":
                await manager.handle_report_player(websocket, client_id, data)
            elif msg_type == "order_food":
                await manager.handle_order_food(websocket, client_id, data)
            elif msg_type == "pay_food":
                await manager.handle_pay_food(websocket, client_id, data)
            elif msg_type == "sit":
                await manager.handle_sit(websocket, client_id, data)
            elif msg_type == "stand":
                await manager.handle_stand(client_id, data)
            elif msg_type == "start_break":
                await manager.handle_start_break(websocket, client_id, data)
            elif msg_type in ("play", "join_game"):
                await manager.handle_play(websocket, client_id, data)
            elif msg_type == "leave_game":
                await manager.handle_leave_game(client_id, data)
            elif msg_type == "game_action":
                await manager.handle_game_action(websocket, client_id, data)
            elif msg_type in ("profile_update", "update_profile"):
                await manager.handle_profile_update(websocket, client_id, data)
            elif msg_type == "leave":
                explicit_leave = True
                await manager.handle_leave(client_id)
                with contextlib.suppress(Exception):
                    await websocket.close(code=1000, reason="Kullanıcı çıkış yaptı.")
                break
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Unexpected WebSocket error for client_id=%s", client_id)
    finally:
        if client_id is not None and not explicit_leave:
            await manager.handle_disconnect(client_id, websocket)


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
