"""Shared map geometry, seat catalog, and multiplayer room state for EKOL."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from fastapi import WebSocket
from sqlalchemy import delete, select

import db

logger = logging.getLogger("ekol.game_state")

MAP_WIDTH = 1088
MAP_HEIGHT = 864
SPAWN_X = 956.0
SPAWN_Y = 552.0
SPAWN_DIR = "left"

VALID_AVATARS = frozenset({"female", "male", "nonbinary"})
VALID_ACCESSORIES = frozenset({"none", "ribbon", "tie"})
VALID_DIRS = frozenset({"up", "down", "left", "right"})

POSITION_BROADCAST_INTERVAL = 0.08  # ~12.5 Hz
CLEANUP_INTERVAL = 3.0
GHOST_WALK_TIMEOUT_SECONDS = 12
MAX_STUDY_SECONDS = 8 * 3600  # 8-hour safety cap
MAX_CHAT_WORDS = 10
MAX_CHAT_CHARS = 70
GAME_MATCH_DURATION_SECONDS = 10.0
EATING_DURATION_SECONDS = 5.0
NICKNAME_TAKEN_MESSAGE = (
    "Bu takma ad şu an kullanılıyor. Lütfen farklı bir isim seçin."
)

MENU_ITEMS: tuple[str, ...] = (
    "Simit",
    "Poğaça",
    "Börek",
    "Tost",
    "Köfte",
    "Döner",
    "Adana",
    "Sucuk Ekmek",
    "Sosis + Patates",
    "Kumru",
    "Soğuk Sandviç",
    "Ton Balığı",
    "Ekmek Arası Patates",
    "Nugget",
    "Pizza Tost",
    "Çabuk Çorba",
    "Türk Kahvesi",
)
VALID_MENU_ITEMS = frozenset(MENU_ITEMS)


@dataclass(frozen=True)
class SeatDef:
    """Immutable definition of a cafeteria seat around a table."""

    seat_id: str
    table_id: str
    side: str
    sit_x: float
    sit_y: float
    sit_dir: str
    stand_x: float
    stand_y: float


def _build_seat_catalog() -> dict[str, SeatDef]:
    # 23 dense white square tables (6 cols x 4 rows, skipping foyer at col 6 row 3)
    cols = [264.0, 400.0, 536.0, 672.0, 808.0, 944.0]
    rows = [308.0, 430.0, 552.0, 674.0]
    table_centers: list[tuple[str, float, float]] = []
    idx = 1
    for cy in rows:
        for cx in cols:
            if cx == 944.0 and cy == 552.0:
                continue  # Keep East entrance foyer open around spawn
            table_centers.append((f"t{idx:02d}", cx, cy))
            idx += 1

    # 2-facing-2 chair layout: 2 on TOP facing down, 2 on BOTTOM facing up
    offsets = [
        ("tl", -18.0, -33.0, "down", -18.0, -48.0),
        ("tr", 18.0, -33.0, "down", 18.0, -48.0),
        ("bl", -18.0, 35.0, "up", -18.0, 50.0),
        ("br", 18.0, 35.0, "up", 18.0, 50.0),
    ]
    catalog: dict[str, SeatDef] = {}
    for table_id, cx, cy in table_centers:
        for side, sx, sy, sdir, stx, sty in offsets:
            seat_id = f"{table_id}_{side}"
            catalog[seat_id] = SeatDef(
                seat_id=seat_id,
                table_id=table_id,
                side=side,
                sit_x=cx + sx,
                sit_y=cy + sy,
                sit_dir=sdir,
                stand_x=cx + stx,
                stand_y=cy + sty,
            )
    return catalog


SEATS: dict[str, SeatDef] = _build_seat_catalog()


@dataclass(frozen=True)
class GameSlotDef:
    """Immutable player slot around a billiards or foosball table."""

    slot_index: int
    play_x: float
    play_y: float
    play_dir: str
    stand_x: float
    stand_y: float


@dataclass(frozen=True)
class GameTableDef:
    """Immutable game table definition (max 4 players)."""

    game_id: str
    kind: str
    label: str
    cx: float
    cy: float
    slots: tuple[GameSlotDef, ...]


def _build_game_tables() -> dict[str, GameTableDef]:
    tables: list[GameTableDef] = [
        GameTableDef(
            game_id="billiards_1",
            kind="billiards",
            label="Bilardo",
            cx=310.0,
            cy=178.0,
            slots=(
                GameSlotDef(0, 288.0, 132.0, "down", 288.0, 120.0),
                GameSlotDef(1, 332.0, 224.0, "up", 332.0, 238.0),
                GameSlotDef(2, 232.0, 178.0, "right", 218.0, 178.0),
                GameSlotDef(3, 388.0, 178.0, "left", 402.0, 178.0),
            ),
        )
    ]
    for i, cx in enumerate((518.0, 656.0, 794.0), start=1):
        cy = 178.0
        tables.append(
            GameTableDef(
                game_id=f"foosball_{i}",
                kind="foosball",
                label="Langırt",
                cx=cx,
                cy=cy,
                slots=(
                    GameSlotDef(0, cx - 18.0, cy - 36.0, "down", cx - 18.0, cy - 48.0),
                    GameSlotDef(1, cx + 18.0, cy - 36.0, "down", cx + 18.0, cy - 48.0),
                    GameSlotDef(2, cx - 18.0, cy + 38.0, "up", cx - 18.0, cy + 50.0),
                    GameSlotDef(3, cx + 18.0, cy + 38.0, "up", cx + 18.0, cy + 50.0),
                ),
            )
        )
    return {t.game_id: t for t in tables}


GAME_TABLES: dict[str, GameTableDef] = _build_game_tables()


@dataclass
class GameMatchState:
    """Tracks active 10-second match countdown and sequential turns for a game table."""

    game_id: str
    active: bool = False
    started_at: datetime | None = None
    ends_at: datetime | None = None
    turn_order: list[str] = field(default_factory=list)
    turn_index: int = 0
    task: asyncio.Task[Any] | None = None


@dataclass
class PlayerState:
    """Live in-memory state of a player currently in EKOL."""

    client_id: str
    nickname: str
    avatar_type: str
    x: float
    y: float
    dir: str = SPAWN_DIR
    accessory: str = "none"
    is_moving: bool = False
    is_studying: bool = False
    seat_id: str | None = None
    study_started_at: datetime | None = None
    total_study_seconds: int = 0
    order_item: str | None = None
    order_paid: bool = False
    is_eating: bool = False
    eating_ends_at: datetime | None = None
    game_id: str | None = None
    game_slot: int | None = None
    connected: bool = False
    disconnected_at: datetime | None = None

    def to_public_dict(self) -> dict[str, Any]:
        """Serialize public player state for room broadcasts and snapshots."""
        return {
            "client_id": self.client_id,
            "nickname": self.nickname,
            "avatar_type": self.avatar_type,
            "accessory": self.accessory,
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "dir": self.dir,
            "is_moving": self.is_moving,
            "is_studying": self.is_studying,
            "seat_id": self.seat_id,
            "study_started_at": db.to_utc_iso(self.study_started_at),
            "total_study_seconds": self.total_study_seconds,
            "order_item": self.order_item,
            "order_paid": self.order_paid,
            "is_eating": self.is_eating,
            "eating_ends_at": db.to_utc_iso(self.eating_ends_at),
            "game_id": self.game_id,
            "game_slot": self.game_slot,
            "connected": self.connected,
        }


def normalize_nickname(raw: Any) -> str:
    """Normalize nickname case-insensitively with Turkish I/ı and İ/i support."""
    text = str(raw or "").strip()[:16]
    return text.replace("İ", "i").replace("I", "ı").lower().casefold()


def sanitize_nickname(raw: Any) -> str:
    """Clean and clamp nickname to 1..16 characters with a Turkish fallback."""
    text = str(raw or "").strip()
    if not text:
        return "Öğrenci"
    return text[:16]


def sanitize_avatar(raw: Any) -> str:
    """Validate avatar_type against supported pixel-art characters."""
    val = str(raw or "").strip().lower()
    return val if val in VALID_AVATARS else "female"


def sanitize_accessory(raw: Any) -> str:
    """Validate optional wearable accessory."""
    val = str(raw or "").strip().lower()
    return val if val in VALID_ACCESSORIES else "none"


def sanitize_dir(raw: Any) -> str:
    """Validate facing direction."""
    val = str(raw or "").strip().lower()
    return val if val in VALID_DIRS else "down"


def clamp_coords(x: Any, y: Any) -> tuple[float, float]:
    """Clamp coordinates inside playable cafeteria floor bounds."""
    try:
        fx = float(x)
        fy = float(y)
    except (TypeError, ValueError):
        return SPAWN_X, SPAWN_Y
    fx = max(24.0, min(float(MAP_WIDTH - 24), fx))
    fy = max(80.0, min(float(MAP_HEIGHT - 24), fy))
    return fx, fy


class ConnectionManager:
    """Coordinates live WebSocket players, DB persistence, and cleanup loops."""

    def __init__(self) -> None:
        self.players: dict[str, PlayerState] = {}
        self.sockets: dict[str, WebSocket] = {}
        self.dirty_positions: set[str] = set()
        self.game_matches: dict[str, GameMatchState] = {
            gid: GameMatchState(game_id=gid) for gid in GAME_TABLES
        }
        self._eating_tasks: dict[str, asyncio.Task[Any]] = {}
        self._lock = asyncio.Lock()
        self._bg_tasks: list[asyncio.Task[Any]] = []

    def start_background_tasks(self) -> None:
        """Launch periodic position broadcast and ghost/8h cleanup loops."""
        if self._bg_tasks:
            return
        self._bg_tasks = [
            asyncio.create_task(self._position_broadcast_loop(), name="ekol-pos-loop"),
            asyncio.create_task(self._cleanup_loop(), name="ekol-cleanup-loop"),
        ]

    async def stop_background_tasks(self) -> None:
        """Cancel background loops, eating timers, and match timers on shutdown."""
        tasks = list(self._bg_tasks)
        self._bg_tasks = []
        for task in self._eating_tasks.values():
            tasks.append(task)
        self._eating_tasks.clear()
        for match in self.game_matches.values():
            if match.task is not None:
                tasks.append(match.task)
                match.task = None
            match.active = False
            match.started_at = None
            match.ends_at = None
            match.turn_order.clear()
            match.turn_index = 0
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    def get_match_public_dict(self, game_id: str) -> dict[str, Any]:
        """Serialize current match state (countdown + turn order) for a game table."""
        match = self.game_matches.get(game_id)
        if match is None:
            return {
                "game_id": game_id,
                "active": False,
                "ends_at": None,
                "turn_client_id": None,
                "turn_nickname": None,
                "participants": [],
            }
        # Keep only currently present participants in turn_order
        active_order = [
            cid
            for cid in match.turn_order
            if (p := self.players.get(cid)) is not None and p.game_id == game_id
        ]
        match.turn_order = active_order
        turn_client_id: str | None = None
        turn_nickname: str | None = None
        if active_order:
            idx = match.turn_index % len(active_order)
            match.turn_index = idx
            turn_client_id = active_order[idx]
            turn_player = self.players.get(turn_client_id)
            turn_nickname = turn_player.nickname if turn_player else None
        else:
            match.turn_index = 0
        return {
            "game_id": game_id,
            "active": match.active,
            "ends_at": db.to_utc_iso(match.ends_at),
            "turn_client_id": turn_client_id,
            "turn_nickname": turn_nickname,
            "participants": list(active_order),
        }

    def get_game_matches_snapshot(self) -> dict[str, dict[str, Any]]:
        """Serialize match states for all billiards/foosball tables."""
        return {gid: self.get_match_public_dict(gid) for gid in GAME_TABLES}

    def get_counts(self) -> dict[str, int]:
        """Return online (visible in EKOL) and actively studying counts."""
        online_count = len(self.players)
        studying_count = sum(1 for p in self.players.values() if p.is_studying)
        return {"online": online_count, "studying": studying_count}

    def is_nickname_taken_locked(
        self, client_id: str, nickname: str, now: datetime
    ) -> bool:
        """Return True if another active or seated player holds the normalized nickname."""
        target = normalize_nickname(nickname)
        if not target:
            return False

        for other_id in list(self.players.keys()):
            other = self.players.get(other_id)
            if other is None:
                continue
            if (
                not other.connected
                and not other.is_studying
                and other.disconnected_at is not None
                and (now - other.disconnected_at).total_seconds()
                >= GHOST_WALK_TIMEOUT_SECONDS
            ):
                self.players.pop(other_id, None)
                self.dirty_positions.discard(other_id)
                continue
            if other_id != client_id and normalize_nickname(other.nickname) == target:
                return True
        return False

    async def hydrate_from_db(self) -> None:
        """Load persisted seated study sessions on startup; expire sessions > 8 hours."""
        now = db.utc_now()
        cutoff = now - timedelta(seconds=MAX_STUDY_SECONDS)
        async with self._lock:
            async with db.async_session_factory() as session:
                stmt = (
                    select(db.ActiveSession, db.User)
                    .join(db.User, db.ActiveSession.client_id == db.User.client_id)
                )
                rows = (await session.execute(stmt)).all()
                for active, user in rows:
                    started = db.ensure_utc(active.started_at) or now
                    if started <= cutoff or active.seat_id not in SEATS:
                        ended = min(now, started + timedelta(seconds=MAX_STUDY_SECONDS))
                        duration = max(0, min(MAX_STUDY_SECONDS, int((ended - started).total_seconds())))
                        session.add(
                            db.StudyLog(
                                client_id=user.client_id,
                                started_at=started,
                                ended_at=ended,
                                duration_seconds=duration,
                            )
                        )
                        user.total_study_seconds += duration
                        await session.delete(active)
                        continue

                    seat = SEATS[active.seat_id]
                    self.players[user.client_id] = PlayerState(
                        client_id=user.client_id,
                        nickname=sanitize_nickname(user.nickname),
                        avatar_type=sanitize_avatar(user.avatar_type),
                        accessory=sanitize_accessory(getattr(user, "accessory", "none")),
                        x=seat.sit_x,
                        y=seat.sit_y,
                        dir=seat.sit_dir,
                        is_moving=False,
                        is_studying=True,
                        seat_id=seat.seat_id,
                        study_started_at=started,
                        total_study_seconds=user.total_study_seconds,
                        connected=False,
                        disconnected_at=now,
                    )
                await session.commit()

    async def send_personal(self, websocket: WebSocket, payload: dict[str, Any]) -> None:
        """Send JSON message to a single socket, swallowing closed-socket errors."""
        with contextlib.suppress(Exception):
            await websocket.send_json(payload)

    async def broadcast(
        self, payload: dict[str, Any], exclude_client_id: str | None = None
    ) -> None:
        """Broadcast a JSON event to all connected WebSocket clients."""
        dead_clients: list[str] = []
        for cid, ws in list(self.sockets.items()):
            if exclude_client_id and cid == exclude_client_id:
                continue
            try:
                await ws.send_json(payload)
            except Exception:
                dead_clients.append(cid)
        for cid in dead_clients:
            if cid in self.sockets:
                await self.handle_disconnect(cid, self.sockets.get(cid))

    async def handle_join(
        self, websocket: WebSocket, data: dict[str, Any]
    ) -> str | None:
        """Register or reconnect a player, persist profile, and send room snapshot."""
        client_id = str(data.get("client_id") or "").strip()[:64]
        if not client_id:
            await self.send_personal(
                websocket,
                {"type": "error", "message": "Geçersiz istemci kimliği."},
            )
            return None

        nickname = sanitize_nickname(data.get("nickname"))
        avatar_type = sanitize_avatar(data.get("avatar_type"))
        has_accessory = "accessory" in data
        accessory = sanitize_accessory(data.get("accessory"))
        now = db.utc_now()

        old_ws: WebSocket | None = None
        async with self._lock:
            if self.is_nickname_taken_locked(client_id, nickname, now):
                await self.send_personal(
                    websocket,
                    {
                        "type": "error",
                        "code": "NICKNAME_TAKEN",
                        "message": NICKNAME_TAKEN_MESSAGE,
                    },
                )
                return None

            old_ws = self.sockets.get(client_id)
            self.sockets[client_id] = websocket

            async with db.async_session_factory() as session:
                user = await session.get(db.User, client_id)
                if user is None:
                    user = db.User(
                        client_id=client_id,
                        nickname=nickname,
                        avatar_type=avatar_type,
                        accessory=accessory,
                        total_study_seconds=0,
                        last_seen=now,
                    )
                    session.add(user)
                else:
                    user.nickname = nickname
                    user.avatar_type = avatar_type
                    if has_accessory:
                        user.accessory = accessory
                    else:
                        accessory = sanitize_accessory(getattr(user, "accessory", "none"))
                    user.last_seen = now

                active = await session.get(db.ActiveSession, client_id)
                # Ensure expired active session (>8h) is closed cleanly before restoring
                if active is not None:
                    started = db.ensure_utc(active.started_at) or now
                    if (now - started).total_seconds() >= MAX_STUDY_SECONDS or active.seat_id not in SEATS:
                        ended = min(now, started + timedelta(seconds=MAX_STUDY_SECONDS))
                        duration = max(0, min(MAX_STUDY_SECONDS, int((ended - started).total_seconds())))
                        session.add(
                            db.StudyLog(
                                client_id=client_id,
                                started_at=started,
                                ended_at=ended,
                                duration_seconds=duration,
                            )
                        )
                        user.total_study_seconds += duration
                        await session.delete(active)
                        active = None

                await session.commit()
                total_study_seconds = user.total_study_seconds

            existing = self.players.get(client_id)
            if existing is not None:
                existing.nickname = nickname
                existing.avatar_type = avatar_type
                existing.accessory = accessory
                existing.connected = True
                existing.disconnected_at = None
                existing.total_study_seconds = total_study_seconds
                if active is not None and active.seat_id in SEATS:
                    seat = SEATS[active.seat_id]
                    existing.is_studying = True
                    existing.seat_id = seat.seat_id
                    existing.study_started_at = db.ensure_utc(active.started_at)
                    existing.x = seat.sit_x
                    existing.y = seat.sit_y
                    existing.dir = seat.sit_dir
                    existing.is_moving = False
                player = existing
            elif active is not None and active.seat_id in SEATS:
                seat = SEATS[active.seat_id]
                player = PlayerState(
                    client_id=client_id,
                    nickname=nickname,
                    avatar_type=avatar_type,
                    accessory=accessory,
                    x=seat.sit_x,
                    y=seat.sit_y,
                    dir=seat.sit_dir,
                    is_moving=False,
                    is_studying=True,
                    seat_id=seat.seat_id,
                    study_started_at=db.ensure_utc(active.started_at),
                    total_study_seconds=total_study_seconds,
                    connected=True,
                    disconnected_at=None,
                )
                self.players[client_id] = player
            else:
                player = PlayerState(
                    client_id=client_id,
                    nickname=nickname,
                    avatar_type=avatar_type,
                    accessory=accessory,
                    x=SPAWN_X,
                    y=SPAWN_Y,
                    dir=SPAWN_DIR,
                    is_moving=False,
                    is_studying=False,
                    seat_id=None,
                    study_started_at=None,
                    total_study_seconds=total_study_seconds,
                    connected=True,
                    disconnected_at=None,
                )
                self.players[client_id] = player

            snapshot_players = [p.to_public_dict() for p in self.players.values()]
            counts = self.get_counts()
            game_matches = self.get_game_matches_snapshot()

        if old_ws is not None and old_ws is not websocket:
            with contextlib.suppress(Exception):
                await old_ws.close(code=4000, reason="Yeni sekmeden bağlanıldı.")

        await self.send_personal(
            websocket,
            {
                "type": "room_state",
                "self_id": client_id,
                "server_time": db.to_utc_iso(now),
                "players": snapshot_players,
                "counts": counts,
                "game_matches": game_matches,
            },
        )
        await self.broadcast(
            {
                "type": "player_joined",
                "player": player.to_public_dict(),
                "counts": counts,
            },
            exclude_client_id=client_id,
        )
        return client_id

    async def handle_move(self, client_id: str, data: dict[str, Any]) -> None:
        """Update walking player's coordinates and queue for ~12Hz broadcast."""
        player = self.players.get(client_id)
        if (
            player is None
            or player.is_studying
            or player.is_eating
            or player.game_id is not None
        ):
            return
        nx, ny = clamp_coords(data.get("x"), data.get("y"))
        player.x = nx
        player.y = ny
        player.dir = sanitize_dir(data.get("dir"))
        player.is_moving = bool(data.get("is_moving", False))
        self.dirty_positions.add(client_id)

    async def handle_chat(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Validate <=10-word chat message and broadcast to room."""
        raw = str(data.get("text") or "").strip()
        clean = " ".join(raw.split())
        if not clean:
            return
        words = clean.split(" ")
        if len(words) > MAX_CHAT_WORDS or len(clean) > MAX_CHAT_CHARS:
            await self.send_personal(
                websocket,
                {
                    "type": "error",
                    "code": "CHAT_TOO_LONG",
                    "message": "Mesaj en fazla 10 kelime (70 karakter) olabilir.",
                },
            )
            return
        player = self.players.get(client_id)
        if player is None:
            return
        now = db.utc_now()
        await self.broadcast(
            {
                "type": "chat_message",
                "client_id": client_id,
                "nickname": player.nickname,
                "text": clean,
                "ts": db.to_utc_iso(now),
            }
        )

    async def handle_order_food(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Assign an unpaid canteen menu order to a walking player."""
        item = str(data.get("item") or "").strip()
        if item not in VALID_MENU_ITEMS:
            await self.send_personal(
                websocket,
                {"type": "error", "message": "Geçersiz menü seçimi."},
            )
            return
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if player.is_studying or player.is_eating or player.game_id is not None:
                await self.send_personal(
                    websocket,
                    {"type": "error", "message": "Sipariş vermek için önce ayağa kalkmalısın."},
                )
                return
            player.order_item = item
            player.order_paid = False
        await self.broadcast(
            {
                "type": "player_order_updated",
                "client_id": client_id,
                "order_item": item,
                "order_paid": False,
            }
        )

    async def handle_pay_food(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Mark a player's ordered canteen item as paid at the cashier."""
        requested_item = str(data.get("item") or "").strip()
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if not player.order_item:
                await self.send_personal(
                    websocket,
                    {"type": "error", "message": "Ödenecek aktif bir siparişin yok."},
                )
                return
            if requested_item and requested_item != player.order_item:
                await self.send_personal(
                    websocket,
                    {"type": "error", "message": "Sipariş ettiğin ürünle eşleşmiyor."},
                )
                return
            if player.order_paid:
                return
            player.order_paid = True
            paid_item = player.order_item
        await self.broadcast(
            {
                "type": "player_order_updated",
                "client_id": client_id,
                "order_item": paid_item,
                "order_paid": True,
            }
        )

    async def _finish_eating_after(
        self, client_id: str, seat_id: str, delay_seconds: float
    ) -> None:
        """Auto-stand a player after they finish eating their paid food at a table."""
        try:
            await asyncio.sleep(delay_seconds)
        except asyncio.CancelledError:
            return

        event: dict[str, Any] | None = None
        async with self._lock:
            self._eating_tasks.pop(client_id, None)
            player = self.players.get(client_id)
            if player is None or not player.is_eating or player.seat_id != seat_id:
                return
            seat = SEATS.get(seat_id)
            stand_x = seat.stand_x if seat else player.x
            stand_y = seat.stand_y if seat else player.y
            player.is_eating = False
            player.eating_ends_at = None
            player.order_item = None
            player.order_paid = False
            player.seat_id = None
            player.x = stand_x
            player.y = stand_y
            player.is_moving = False
            self.dirty_positions.discard(client_id)
            event = {
                "type": "player_eating_finished",
                "client_id": client_id,
                "x": round(stand_x, 1),
                "y": round(stand_y, 1),
                "dir": player.dir,
            }
        if event is not None:
            await self.broadcast(event)

    async def handle_sit(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Seat a player at an empty chair and persist an active study session."""
        seat_id = str(data.get("seat_id") or data.get("seatId") or "").strip()
        action_seq = data.get("action_seq")
        seat = SEATS.get(seat_id)
        if seat is None:
            await self.send_personal(
                websocket,
                {
                    "type": "sit_rejected",
                    "message": "Geçersiz masa veya sandalye.",
                    "action_seq": action_seq,
                },
            )
            return

        now = db.utc_now()
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return

            if player.is_studying and player.seat_id == seat_id:
                await self.send_personal(
                    websocket,
                    {
                        "type": "player_sat",
                        "client_id": client_id,
                        "seat_id": seat.seat_id,
                        "x": seat.sit_x,
                        "y": seat.sit_y,
                        "dir": seat.sit_dir,
                        "study_started_at": db.to_utc_iso(player.study_started_at),
                        "server_time": db.to_utc_iso(now),
                        "counts": self.get_counts(),
                        "action_seq": action_seq,
                    },
                )
                return

            if player.game_id is not None:
                await self.send_personal(
                    websocket,
                    {
                        "type": "sit_rejected",
                        "message": "Oturmak için önce oyundan ayrılmalısın.",
                        "action_seq": action_seq,
                    },
                )
                return

            if player.is_studying or player.is_eating:
                await self.send_personal(
                    websocket,
                    {
                        "type": "sit_rejected",
                        "message": "Zaten bir masada oturuyorsun.",
                        "action_seq": action_seq,
                    },
                )
                return

            for other_id, other in self.players.items():
                if other_id != client_id and other.seat_id == seat_id:
                    await self.send_personal(
                        websocket,
                        {
                            "type": "sit_rejected",
                            "message": "Bu sandalye şu an dolu!",
                            "action_seq": action_seq,
                        },
                    )
                    return

            # If player carries paid canteen food, run eating mode instead of study timer
            if player.order_item and player.order_paid:
                async with db.async_session_factory() as session:
                    occupant = (
                        await session.execute(
                            select(db.ActiveSession).where(db.ActiveSession.seat_id == seat_id)
                        )
                    ).scalar_one_or_none()
                    if occupant is not None and occupant.client_id != client_id:
                        await self.send_personal(
                            websocket,
                            {
                                "type": "sit_rejected",
                                "message": "Bu sandalye şu an dolu!",
                                "action_seq": action_seq,
                            },
                        )
                        return

                prev_task = self._eating_tasks.pop(client_id, None)
                if prev_task is not None:
                    prev_task.cancel()

                eat_ends = now + timedelta(seconds=EATING_DURATION_SECONDS)
                player.is_eating = True
                player.seat_id = seat.seat_id
                player.eating_ends_at = eat_ends
                player.x = seat.sit_x
                player.y = seat.sit_y
                player.dir = seat.sit_dir
                player.is_moving = False
                self.dirty_positions.discard(client_id)
                food_item = player.order_item
                self._eating_tasks[client_id] = asyncio.create_task(
                    self._finish_eating_after(client_id, seat.seat_id, EATING_DURATION_SECONDS),
                    name=f"ekol-eat-{client_id}",
                )
                eat_payload = {
                    "type": "player_eating_started",
                    "client_id": client_id,
                    "seat_id": seat.seat_id,
                    "x": seat.sit_x,
                    "y": seat.sit_y,
                    "dir": seat.sit_dir,
                    "order_item": food_item,
                    "eating_ends_at": db.to_utc_iso(eat_ends),
                    "server_time": db.to_utc_iso(now),
                    "action_seq": action_seq,
                }
            else:
                eat_payload = None
                async with db.async_session_factory() as session:
                    occupant = (
                        await session.execute(
                            select(db.ActiveSession).where(db.ActiveSession.seat_id == seat_id)
                        )
                    ).scalar_one_or_none()
                    if occupant is not None and occupant.client_id != client_id:
                        await self.send_personal(
                            websocket,
                            {
                                "type": "sit_rejected",
                                "message": "Bu sandalye şu an dolu!",
                                "action_seq": action_seq,
                            },
                        )
                        return

                    existing_active = await session.get(db.ActiveSession, client_id)
                    if existing_active is None:
                        existing_active = db.ActiveSession(
                            client_id=client_id,
                            seat_id=seat_id,
                            started_at=now,
                            is_studying=True,
                        )
                        session.add(existing_active)
                    else:
                        existing_active.seat_id = seat_id
                        existing_active.started_at = now
                        existing_active.is_studying = True

                    user = await session.get(db.User, client_id)
                    if user is not None:
                        user.last_seen = now
                    await session.commit()

                player.is_studying = True
                player.seat_id = seat.seat_id
                player.study_started_at = now
                player.x = seat.sit_x
                player.y = seat.sit_y
                player.dir = seat.sit_dir
                player.is_moving = False
                self.dirty_positions.discard(client_id)
                counts = self.get_counts()

        if eat_payload is not None:
            await self.broadcast(eat_payload)
            return

        await self.broadcast(
            {
                "type": "player_sat",
                "client_id": client_id,
                "seat_id": seat.seat_id,
                "x": seat.sit_x,
                "y": seat.sit_y,
                "dir": seat.sit_dir,
                "study_started_at": db.to_utc_iso(now),
                "server_time": db.to_utc_iso(now),
                "counts": counts,
                "action_seq": action_seq,
            }
        )

    async def _finish_study_session_locked(
        self, player: PlayerState, now: datetime, reason: str = "manual"
    ) -> dict[str, Any] | None:
        """Persist completed study duration and stand the player up. Caller holds _lock."""
        if not player.is_studying:
            return None

        seat = SEATS.get(player.seat_id or "")
        stand_x = seat.stand_x if seat else player.x
        stand_y = seat.stand_y if seat else player.y

        duration_seconds = 0
        async with db.async_session_factory() as session:
            active = await session.get(db.ActiveSession, player.client_id)
            started_at = (
                db.ensure_utc(active.started_at)
                if active is not None
                else db.ensure_utc(player.study_started_at)
            )
            if started_at is not None:
                raw_duration = int((now - started_at).total_seconds())
                duration_seconds = max(0, min(MAX_STUDY_SECONDS, raw_duration))
                ended_at = min(now, started_at + timedelta(seconds=MAX_STUDY_SECONDS))
                session.add(
                    db.StudyLog(
                        client_id=player.client_id,
                        started_at=started_at,
                        ended_at=ended_at,
                        duration_seconds=duration_seconds,
                    )
                )
                user = await session.get(db.User, player.client_id)
                if user is not None:
                    user.total_study_seconds += duration_seconds
                    user.last_seen = now
                    player.total_study_seconds = user.total_study_seconds
            if active is not None:
                await session.delete(active)
            await session.commit()

        player.is_studying = False
        player.seat_id = None
        player.study_started_at = None
        player.x = stand_x
        player.y = stand_y
        player.is_moving = False
        if not player.connected:
            player.disconnected_at = now
        self.dirty_positions.discard(player.client_id)

        return {
            "type": "player_stood",
            "client_id": player.client_id,
            "x": round(stand_x, 1),
            "y": round(stand_y, 1),
            "dir": player.dir,
            "duration_seconds": duration_seconds,
            "total_study_seconds": player.total_study_seconds,
            "reason": reason,
            "counts": self.get_counts(),
        }

    async def handle_stand(
        self, client_id: str, data: dict[str, Any] | None = None
    ) -> None:
        """End a player's active study (or eating) session and return to standing state."""
        now = db.utc_now()
        action_seq = (data or {}).get("action_seq")
        event: dict[str, Any] | None = None
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if player.is_eating:
                task = self._eating_tasks.pop(client_id, None)
                if task is not None:
                    task.cancel()
                seat = SEATS.get(player.seat_id or "")
                stand_x = seat.stand_x if seat else player.x
                stand_y = seat.stand_y if seat else player.y
                player.is_eating = False
                player.eating_ends_at = None
                player.order_item = None
                player.order_paid = False
                player.seat_id = None
                player.x = stand_x
                player.y = stand_y
                player.is_moving = False
                self.dirty_positions.discard(client_id)
                event = {
                    "type": "player_eating_finished",
                    "client_id": client_id,
                    "x": round(stand_x, 1),
                    "y": round(stand_y, 1),
                    "dir": player.dir,
                    "action_seq": action_seq,
                }
            else:
                event = await self._finish_study_session_locked(player, now, reason="manual")
        if event is not None:
            event["action_seq"] = action_seq
            await self.broadcast(event)

    def _start_game_match_locked(self, game_id: str, now: datetime) -> None:
        """Start a 10-second match countdown timer for a game table. Caller holds _lock."""
        match = self.game_matches.get(game_id)
        if match is None:
            return
        if match.task is not None:
            match.task.cancel()
            match.task = None
        match.active = True
        match.started_at = now
        match.ends_at = now + timedelta(seconds=GAME_MATCH_DURATION_SECONDS)
        match.task = asyncio.create_task(
            self._finish_game_match_after(game_id, GAME_MATCH_DURATION_SECONDS),
            name=f"ekol-match-{game_id}",
        )

    async def _finish_game_match_after(self, game_id: str, delay_seconds: float) -> None:
        """End a 10-second game match, randomly pick winning team, and broadcast result."""
        try:
            await asyncio.sleep(delay_seconds)
        except asyncio.CancelledError:
            return

        payload: dict[str, Any] | None = None
        async with self._lock:
            match = self.game_matches.get(game_id)
            if match is None or not match.active:
                return
            match.active = False
            match.started_at = None
            match.ends_at = None
            match.task = None

            participants = [
                p
                for p in self.players.values()
                if p.game_id == game_id
            ]
            gt = GAME_TABLES.get(game_id)
            label = gt.label if gt else "Oyun"
            if participants:
                if len(participants) == 1:
                    chosen = [participants[0]]
                    winner_text = f"{chosen[0].nickname} kazandı!"
                else:
                    chosen = random.sample(participants, 2)
                    winner_text = f"{chosen[0].nickname} ve {chosen[1].nickname} kazandı!"
                payload = {
                    "type": "game_match_ended",
                    "game_id": game_id,
                    "label": label,
                    "winners": [
                        {"client_id": p.client_id, "nickname": p.nickname}
                        for p in chosen
                    ],
                    "message": winner_text,
                    "match": self.get_match_public_dict(game_id),
                }

        if payload is not None:
            await self.broadcast(payload)

    def _remove_player_from_match_locked(self, client_id: str, game_id: str) -> None:
        """Remove a player from game match turn_order and cancel timer if table empties."""
        match = self.game_matches.get(game_id)
        if match is None:
            return
        if client_id in match.turn_order:
            idx = match.turn_order.index(client_id)
            match.turn_order.remove(client_id)
            if match.turn_order and idx < match.turn_index:
                match.turn_index = max(0, match.turn_index - 1)
        if match.turn_order:
            match.turn_index %= len(match.turn_order)
        else:
            match.turn_index = 0
            if match.task is not None:
                match.task.cancel()
                match.task = None
            match.active = False
            match.started_at = None
            match.ends_at = None

    async def handle_play(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Join a billiards or foosball table slot (max 4 players per table)."""
        game_id = str(
            data.get("game_id")
            or data.get("gameId")
            or data.get("table_id")
            or data.get("tableId")
            or ""
        ).strip()
        action_seq = data.get("action_seq")
        game_table = GAME_TABLES.get(game_id)
        if game_table is None:
            await self.send_personal(
                websocket,
                {
                    "type": "play_rejected",
                    "message": "Geçersiz oyun masası.",
                    "action_seq": action_seq,
                },
            )
            return

        now = db.utc_now()
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if player.is_studying or player.is_eating:
                await self.send_personal(
                    websocket,
                    {
                        "type": "play_rejected",
                        "message": "Oynamak için önce masadan kalkmalısın.",
                        "action_seq": action_seq,
                    },
                )
                return
            if player.game_id == game_id and player.game_slot is not None:
                slot = game_table.slots[player.game_slot]
                table_count = sum(1 for p in self.players.values() if p.game_id == game_id)
                await self.send_personal(
                    websocket,
                    {
                        "type": "player_played",
                        "client_id": client_id,
                        "game_id": game_id,
                        "game_slot": slot.slot_index,
                        "x": slot.play_x,
                        "y": slot.play_y,
                        "dir": slot.play_dir,
                        "table_count": table_count,
                        "match": self.get_match_public_dict(game_id),
                        "server_time": db.to_utc_iso(now),
                        "action_seq": action_seq,
                    },
                )
                return
            if player.game_id is not None:
                await self.send_personal(
                    websocket,
                    {
                        "type": "play_rejected",
                        "message": "Zaten bir oyun masasındasın.",
                        "action_seq": action_seq,
                    },
                )
                return

            used_slots = {
                other.game_slot
                for other_id, other in self.players.items()
                if other_id != client_id and other.game_id == game_id and other.game_slot is not None
            }
            chosen_slot: GameSlotDef | None = None
            for slot in game_table.slots:
                if slot.slot_index not in used_slots:
                    chosen_slot = slot
                    break

            if chosen_slot is None:
                await self.send_personal(
                    websocket,
                    {
                        "type": "play_rejected",
                        "message": "Bu masa dolu (4/4)!",
                        "action_seq": action_seq,
                    },
                )
                return

            player.game_id = game_id
            player.game_slot = chosen_slot.slot_index
            player.x = chosen_slot.play_x
            player.y = chosen_slot.play_y
            player.dir = chosen_slot.play_dir
            player.is_moving = False
            self.dirty_positions.discard(client_id)

            match = self.game_matches.get(game_id)
            if match is not None:
                if client_id not in match.turn_order:
                    match.turn_order.append(client_id)
                if not match.active:
                    self._start_game_match_locked(game_id, now)

            table_count = sum(1 for p in self.players.values() if p.game_id == game_id)
            match_snapshot = self.get_match_public_dict(game_id)

        await self.broadcast(
            {
                "type": "player_played",
                "client_id": client_id,
                "game_id": game_id,
                "game_slot": chosen_slot.slot_index,
                "x": chosen_slot.play_x,
                "y": chosen_slot.play_y,
                "dir": chosen_slot.play_dir,
                "table_count": table_count,
                "match": match_snapshot,
                "server_time": db.to_utc_iso(now),
                "action_seq": action_seq,
            }
        )

    async def handle_leave_game(
        self, client_id: str, data: dict[str, Any] | None = None
    ) -> None:
        """Step away from a billiards or foosball table."""
        action_seq = (data or {}).get("action_seq")
        event: dict[str, Any] | None = None
        async with self._lock:
            player = self.players.get(client_id)
            if player is None or player.game_id is None:
                return
            left_game_id = player.game_id
            game_table = GAME_TABLES.get(left_game_id)
            stand_x = player.x
            stand_y = player.y
            if game_table is not None and player.game_slot is not None:
                if 0 <= player.game_slot < len(game_table.slots):
                    slot = game_table.slots[player.game_slot]
                    stand_x = slot.stand_x
                    stand_y = slot.stand_y

            player.game_id = None
            player.game_slot = None
            player.x = stand_x
            player.y = stand_y
            player.is_moving = False
            self.dirty_positions.discard(client_id)
            self._remove_player_from_match_locked(client_id, left_game_id)
            table_count = sum(1 for p in self.players.values() if p.game_id == left_game_id)
            event = {
                "type": "player_left_game",
                "client_id": client_id,
                "game_id": left_game_id,
                "x": round(stand_x, 1),
                "y": round(stand_y, 1),
                "dir": player.dir,
                "table_count": table_count,
                "match": self.get_match_public_dict(left_game_id),
                "action_seq": action_seq,
            }
        if event is not None:
            await self.broadcast(event)

    async def handle_game_action(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Handle 'Çevir!' (foosball) or 'Dağıt!' (billiards) mini-game trigger."""
        now = db.utc_now()
        payload: dict[str, Any] | None = None
        async with self._lock:
            player = self.players.get(client_id)
            if player is None or not player.game_id:
                return
            game_id = player.game_id
            gt = GAME_TABLES.get(game_id)
            match = self.game_matches.get(game_id)
            if gt is None or match is None:
                return

            if client_id not in match.turn_order:
                match.turn_order.append(client_id)

            if gt.kind == "billiards":
                snapshot_before = self.get_match_public_dict(game_id)
                turn_id = snapshot_before["turn_client_id"]
                if turn_id is not None and turn_id != client_id:
                    turn_nick = snapshot_before["turn_nickname"] or "diğer oyuncu"
                    await self.send_personal(
                        websocket,
                        {
                            "type": "error",
                            "code": "NOT_YOUR_TURN",
                            "message": f"Sıra şu an {turn_nick} adlı oyuncuda!",
                        },
                    )
                    return
                if not match.active:
                    self._start_game_match_locked(game_id, now)
                if match.turn_order:
                    match.turn_index = (match.turn_index + 1) % len(match.turn_order)
                kind = "billiards_shot"
            else:
                if not match.active:
                    self._start_game_match_locked(game_id, now)
                kind = "foosball_spin"

            match_snapshot = self.get_match_public_dict(game_id)
            payload = {
                "type": "game_action_fx",
                "game_id": game_id,
                "kind": kind,
                "actor_id": client_id,
                "actor_nickname": player.nickname,
                "match": match_snapshot,
                "server_time": db.to_utc_iso(now),
            }

        if payload is not None:
            await self.broadcast(payload)

    async def handle_profile_update(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any]
    ) -> None:
        """Update player's nickname, avatar, and accessory in memory and database."""
        nickname = sanitize_nickname(data.get("nickname"))
        avatar_type = sanitize_avatar(data.get("avatar_type"))
        has_accessory = "accessory" in data
        accessory = sanitize_accessory(data.get("accessory"))
        now = db.utc_now()

        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if self.is_nickname_taken_locked(client_id, nickname, now):
                await self.send_personal(
                    websocket,
                    {
                        "type": "error",
                        "code": "NICKNAME_TAKEN",
                        "message": NICKNAME_TAKEN_MESSAGE,
                    },
                )
                return
            if not has_accessory:
                accessory = player.accessory
            player.nickname = nickname
            player.avatar_type = avatar_type
            player.accessory = accessory

            async with db.async_session_factory() as session:
                user = await session.get(db.User, client_id)
                if user is not None:
                    user.nickname = nickname
                    user.avatar_type = avatar_type
                    user.accessory = accessory
                    user.last_seen = now
                    await session.commit()

        await self.broadcast(
            {
                "type": "player_updated",
                "client_id": client_id,
                "nickname": nickname,
                "avatar_type": avatar_type,
                "accessory": accessory,
            }
        )

    async def handle_leave(self, client_id: str) -> None:
        """Cleanly exit EKOL when user clicks 'Çık', clearing any active seat."""
        now = db.utc_now()
        stood_event: dict[str, Any] | None = None
        left_game_event: dict[str, Any] | None = None
        counts: dict[str, int]
        removed = False

        async with self._lock:
            eat_task = self._eating_tasks.pop(client_id, None)
            if eat_task is not None:
                eat_task.cancel()
            player = self.players.get(client_id)
            if player is not None:
                if player.is_studying:
                    stood_event = await self._finish_study_session_locked(
                        player, now, reason="leave"
                    )
                if player.game_id:
                    gid = player.game_id
                    player.game_id = None
                    player.game_slot = None
                    self._remove_player_from_match_locked(client_id, gid)
                    left_game_event = {
                        "type": "player_left_game",
                        "client_id": client_id,
                        "game_id": gid,
                        "x": round(player.x, 1),
                        "y": round(player.y, 1),
                        "dir": player.dir,
                        "table_count": sum(1 for p in self.players.values() if p.game_id == gid),
                        "match": self.get_match_public_dict(gid),
                    }
                self.players.pop(client_id, None)
                removed = True
            else:
                async with db.async_session_factory() as session:
                    await session.execute(
                        delete(db.ActiveSession).where(
                            db.ActiveSession.client_id == client_id
                        )
                    )
                    await session.commit()

            self.sockets.pop(client_id, None)
            self.dirty_positions.discard(client_id)
            counts = self.get_counts()

        if stood_event is not None:
            await self.broadcast(stood_event)
        if left_game_event is not None:
            await self.broadcast(left_game_event)
        if removed:
            await self.broadcast(
                {
                    "type": "player_left",
                    "client_id": client_id,
                    "counts": counts,
                }
            )

    async def handle_disconnect(
        self, client_id: str, websocket: WebSocket | None
    ) -> None:
        """Mark socket disconnected without removing seated/studying players."""
        now = db.utc_now()
        async with self._lock:
            current_ws = self.sockets.get(client_id)
            if websocket is not None and current_ws is not None and current_ws is not websocket:
                # A newer connection already replaced this socket; ignore stale disconnect
                return
            self.sockets.pop(client_id, None)
            player = self.players.get(client_id)
            if player is not None:
                player.connected = False
                player.is_moving = False
                player.disconnected_at = now

    async def run_cleanup_tick(self, now: datetime | None = None) -> None:
        """Execute one pass of ghost-walker cleanup and 8-hour study timeout."""
        current_time = now or db.utc_now()
        stood_events: list[dict[str, Any]] = []
        left_events: list[dict[str, Any]] = []

        async with self._lock:
            for cid in list(self.players.keys()):
                player = self.players[cid]

                # 1. Enforce 8-hour safety cap on active study sessions
                if player.is_studying and player.study_started_at is not None:
                    started = db.ensure_utc(player.study_started_at)
                    if started and (current_time - started).total_seconds() >= MAX_STUDY_SECONDS:
                        stood = await self._finish_study_session_locked(
                            player, current_time, reason="timeout"
                        )
                        if stood is not None:
                            stood_events.append(stood)

                # 2. Remove disconnected walking (non-studying) players after 12s
                if (
                    not player.connected
                    and not player.is_studying
                    and player.disconnected_at is not None
                    and (current_time - player.disconnected_at).total_seconds()
                    >= GHOST_WALK_TIMEOUT_SECONDS
                ):
                    eat_task = self._eating_tasks.pop(cid, None)
                    if eat_task is not None:
                        eat_task.cancel()
                    if player.game_id:
                        gid = player.game_id
                        player.game_id = None
                        player.game_slot = None
                        self._remove_player_from_match_locked(cid, gid)
                    self.players.pop(cid, None)
                    self.dirty_positions.discard(cid)
                    left_events.append(
                        {
                            "type": "player_left",
                            "client_id": cid,
                            "counts": self.get_counts(),
                        }
                    )

        for ev in stood_events:
            await self.broadcast(ev)
        for ev in left_events:
            await self.broadcast(ev)

    async def _position_broadcast_loop(self) -> None:
        """Throttle movement updates to ~12.5 Hz across all clients."""
        while True:
            await asyncio.sleep(POSITION_BROADCAST_INTERVAL)
            if not self.dirty_positions or not self.sockets:
                self.dirty_positions.clear()
                continue
            updates: list[dict[str, Any]] = []
            for cid in list(self.dirty_positions):
                player = self.players.get(cid)
                if (
                    player is not None
                    and not player.is_studying
                    and not player.is_eating
                    and player.game_id is None
                ):
                    updates.append(
                        {
                            "client_id": cid,
                            "x": round(player.x, 1),
                            "y": round(player.y, 1),
                            "dir": player.dir,
                            "is_moving": player.is_moving,
                        }
                    )
            self.dirty_positions.clear()
            if updates:
                dead_clients: list[str] = []
                for cid, ws in list(self.sockets.items()):
                    filtered = [u for u in updates if u["client_id"] != cid]
                    if not filtered:
                        continue
                    try:
                        await ws.send_json({"type": "positions", "updates": filtered})
                    except Exception:
                        dead_clients.append(cid)
                for cid in dead_clients:
                    if cid in self.sockets:
                        await self.handle_disconnect(cid, self.sockets.get(cid))

    async def _cleanup_loop(self) -> None:
        """Periodically clean up stale walking ghosts and expired study sessions."""
        while True:
            await asyncio.sleep(CLEANUP_INTERVAL)
            try:
                await self.run_cleanup_tick()
            except Exception:
                logger.exception("Error during EKOL cleanup tick")
