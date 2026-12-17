"""Pytest integration suite for EKOL backend, DB, and WebSocket lifecycle."""

from __future__ import annotations

import asyncio
import sys
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import db  # noqa: E402
import main as ekol_main  # noqa: E402
from game_state import (  # noqa: E402
    GAME_TABLES,
    GHOST_WALK_TIMEOUT_SECONDS,
    MAX_STUDY_SECONDS,
    SEATS,
)


@pytest.fixture()
def test_client(tmp_path: Path):
    """Create an isolated SQLite DB and fresh ConnectionManager per test."""
    db_file = tmp_path / "ekol_test.db"
    db.configure_database(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    ekol_main.manager.players.clear()
    ekol_main.manager.sockets.clear()
    ekol_main.manager.dirty_positions.clear()

    with TestClient(ekol_main.app) as client:
        yield client


def test_neon_database_url_normalization():
    """Verify Neon postgres URL strips sslmode/channel_binding and sets asyncpg SSL."""
    raw = (
        "postgresql://neondb_owner:secret@ep-cool-host.us-east-2.aws.neon.tech/"
        "neondb?sslmode=require&channel_binding=require&application_name=ekol"
    )
    url, kwargs = db.normalize_database_url(raw)
    assert url.startswith("postgresql+asyncpg://")
    assert "sslmode" not in url
    assert "channel_binding" not in url
    assert "application_name=ekol" in url
    assert kwargs["connect_args"] == {"ssl": "require"}
    assert kwargs["pool_pre_ping"] is True
    assert kwargs["pool_recycle"] == 280


def test_static_and_health_endpoints(test_client: TestClient):
    """Verify /health, /, /sw.js, and /manifest.json serve cleanly."""
    r_health = test_client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}

    r_index = test_client.get("/")
    assert r_index.status_code == 200
    assert "EKOL" in r_index.text

    r_sw = test_client.get("/sw.js")
    assert r_sw.status_code == 200
    assert "EKOL'desiniz" in r_sw.text
    assert r_sw.headers.get("service-worker-allowed") == "/"

    r_manifest = test_client.get("/manifest.json")
    assert r_manifest.status_code == 200
    assert r_manifest.json()["short_name"] == "EKOL"


def test_ping_pong_heartbeat(test_client: TestClient):
    """Verify WebSocket ping/pong returns server_time."""
    with test_client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "ping"})
        pong = ws.receive_json()
        assert pong["type"] == "pong"
        assert pong["server_time"].endswith("Z")


def test_multiplayer_sit_stand_and_persistence(test_client: TestClient):
    """Verify join, move, sit, occupied-seat rejection, and stand DB logging."""
    with test_client.websocket_connect("/ws") as ws1, test_client.websocket_connect("/ws") as ws2:
        ws1.send_json(
            {"type": "join", "client_id": "u1", "nickname": "Zeynep", "avatar_type": "female"}
        )
        room1 = ws1.receive_json()
        assert room1["type"] == "room_state"
        assert room1["counts"]["online"] == 1

        ws2.send_json(
            {"type": "join", "client_id": "u2", "nickname": "Mert", "avatar_type": "male"}
        )
        room2 = ws2.receive_json()
        assert room2["type"] == "room_state"
        assert room2["counts"]["online"] == 2

        joined_notif = ws1.receive_json()
        assert joined_notif["type"] == "player_joined"
        assert joined_notif["player"]["client_id"] == "u2"

        # u1 sits on t01_tl (supports seatId variant and action_seq echo)
        ws1.send_json({"type": "sit", "seatId": "t01_tl", "action_seq": 7})
        sat1 = ws1.receive_json()
        sat2 = ws2.receive_json()
        assert sat1["type"] == "player_sat"
        assert sat1["seat_id"] == "t01_tl"
        assert sat1["action_seq"] == 7
        assert sat2["type"] == "player_sat"
        assert sat1["counts"]["studying"] == 1

        # u2 tries same seat -> rejected
        ws2.send_json({"type": "sit", "seat_id": "t01_tl"})
        rejected = ws2.receive_json()
        assert rejected["type"] == "sit_rejected"

        # u1 moves are ignored while seated; stand up ends session
        ws1.send_json({"type": "stand", "action_seq": 8})
        stood1 = ws1.receive_json()
        stood2 = ws2.receive_json()
        assert stood1["type"] == "player_stood"
        assert stood1["action_seq"] == 8
        assert stood2["type"] == "player_stood"
        assert stood1["counts"]["studying"] == 0

    # Verify DB StudyLog persisted
    async def check_db():
        async with db.async_session_factory() as session:
            logs = (
                await session.execute(
                    select(db.StudyLog).where(db.StudyLog.client_id == "u1")
                )
            ).scalars().all()
            assert len(logs) == 1
            user = await session.get(db.User, "u1")
            assert user is not None
            assert user.nickname == "Zeynep"

    asyncio.run(check_db())


def test_seated_player_survives_phone_lock_disconnect_and_restores(test_client: TestClient):
    """Verify seated session survives socket drop and restores exact started_at."""
    started_at_iso = None
    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(
            {"type": "join", "client_id": "studier-1", "nickname": "Deniz", "avatar_type": "nonbinary"}
        )
        ws.receive_json()
        ws.send_json({"type": "sit", "seat_id": "t05_bl"})
        sat = ws.receive_json()
        assert sat["type"] == "player_sat"
        started_at_iso = sat["study_started_at"]

    # Socket closed without 'leave' -> player remains seated in room
    assert "studier-1" in ekol_main.manager.players
    assert ekol_main.manager.players["studier-1"].is_studying is True

    # Reconnect restores exact seat & started_at
    with test_client.websocket_connect("/ws") as ws_re:
        ws_re.send_json(
            {"type": "join", "client_id": "studier-1", "nickname": "Deniz", "avatar_type": "nonbinary"}
        )
        state = ws_re.receive_json()
        me = next(p for p in state["players"] if p["client_id"] == "studier-1")
        assert me["is_studying"] is True
        assert me["seat_id"] == "t05_bl"
        assert me["study_started_at"] == started_at_iso

        # Explicit leave clears player & active session
        ws_re.send_json({"type": "leave"})
        # Wait for server to close socket cleanly after processing 'leave'
        with pytest.raises(Exception):
            ws_re.receive_json()

    assert "studier-1" not in ekol_main.manager.players


def test_ghost_walker_cleanup_and_8h_timeout(test_client: TestClient):
    """Verify 15s cleanup for disconnected walkers and 8h safety cap for seated studiers."""
    with test_client.websocket_connect("/ws") as ws_w:
        ws_w.send_json(
            {"type": "join", "client_id": "walker-1", "nickname": "Ece", "avatar_type": "female"}
        )
        ws_w.receive_json()

    with test_client.websocket_connect("/ws") as ws_s:
        ws_s.send_json(
            {"type": "join", "client_id": "sleeper-1", "nickname": "Can", "avatar_type": "male"}
        )
        ws_s.receive_json()
        ws_s.send_json({"type": "sit", "seat_id": "t02_br"})
        ws_s.receive_json()

    assert "walker-1" in ekol_main.manager.players
    assert "sleeper-1" in ekol_main.manager.players

    # Advance clock past 15s -> walker-1 removed, sleeper-1 still seated
    future_16s = db.utc_now() + timedelta(seconds=GHOST_WALK_TIMEOUT_SECONDS + 2)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_16s))
    assert "walker-1" not in ekol_main.manager.players
    assert "sleeper-1" in ekol_main.manager.players
    assert ekol_main.manager.players["sleeper-1"].is_studying is True

    # Advance clock past 8h -> sleeper-1 auto-stood with 28800s logged, then removed after 15s
    future_8h = db.utc_now() + timedelta(seconds=MAX_STUDY_SECONDS + 5)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_8h))
    assert ekol_main.manager.players["sleeper-1"].is_studying is False
    assert ekol_main.manager.players["sleeper-1"].total_study_seconds == MAX_STUDY_SECONDS

    future_8h_plus = future_8h + timedelta(seconds=GHOST_WALK_TIMEOUT_SECONDS + 2)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_8h_plus))
    assert "sleeper-1" not in ekol_main.manager.players


def test_dense_seat_catalog_and_game_tables():
    """Verify 23 study tables (92 unique 2v2 seats) and 4 game tables (1 billiards + 3 foosball)."""
    assert len(SEATS) == 92
    for i in range(1, 24):
        for side in ("tl", "tr", "bl", "br"):
            assert f"t{i:02d}_{side}" in SEATS
    assert set(GAME_TABLES.keys()) == {"billiards_1", "foosball_1", "foosball_2", "foosball_3"}


def test_billiards_and_foosball_max_4_and_mutual_exclusion(test_client: TestClient):
    """Verify max 4 players per game table, leave_game frees slot, and study/game exclusivity."""
    sockets = []
    try:
        for idx in range(5):
            ws = test_client.websocket_connect("/ws").__enter__()
            sockets.append(ws)
            ws.send_json(
                {
                    "type": "join",
                    "client_id": f"gp-{idx}",
                    "nickname": f"Oyuncu{idx}",
                    "avatar_type": "male",
                }
            )
            ws.receive_json()

        # Drain player_joined broadcasts on earlier sockets
        for i in range(4):
            for _ in range(4 - i):
                sockets[i].receive_json()

        # First 4 players join foosball_1 cleanly
        for i in range(4):
            sockets[i].send_json({"type": "play", "game_id": "foosball_1"})
            for ws in sockets:
                msg = ws.receive_json()
                assert msg["type"] == "player_played"
                assert msg["game_id"] == "foosball_1"
                assert msg["game_slot"] == i

        # 5th player rejected with Dolu (4/4)
        sockets[4].send_json({"type": "play", "game_id": "foosball_1"})
        rej = sockets[4].receive_json()
        assert rej["type"] == "play_rejected"
        assert "4/4" in rej["message"]

        # Seated/playing player cannot sit at a study table while playing
        sockets[0].send_json({"type": "sit", "seat_id": "t01_tl"})
        sit_rej = sockets[0].receive_json()
        assert sit_rej["type"] == "sit_rejected"

        # Player 0 leaves game -> Player 4 can now take slot 0 via join_game / tableId alias
        sockets[0].send_json({"type": "leave_game"})
        for ws in sockets:
            left_msg = ws.receive_json()
            assert left_msg["type"] == "player_left_game"
            assert left_msg["table_count"] == 3

        sockets[4].send_json({"type": "join_game", "tableId": "foosball_1"})
        for ws in sockets:
            msg = ws.receive_json()
            assert msg["type"] == "player_played"
            assert msg["client_id"] == "gp-4"
            assert msg["game_slot"] == 0
            assert msg["table_count"] == 4

        # Player 0 sits to study -> cannot play while studying
        sockets[0].send_json({"type": "sit", "seat_id": "t23_tl"})
        for ws in sockets:
            sat = ws.receive_json()
            assert sat["type"] == "player_sat"

        sockets[0].send_json({"type": "play", "game_id": "billiards_1"})
        play_rej = sockets[0].receive_json()
        assert play_rej["type"] == "play_rejected"
    finally:
        for ws in sockets:
            ws.__exit__(None, None, None)


def test_position_broadcast_excludes_sender(test_client: TestClient):
    """Verify moving player never receives self-echo in 'positions' broadcast."""
    import time

    with test_client.websocket_connect("/ws") as ws1, test_client.websocket_connect("/ws") as ws2:
        ws1.send_json(
            {"type": "join", "client_id": "m1", "nickname": "Ali", "avatar_type": "male"}
        )
        ws1.receive_json()
        ws2.send_json(
            {"type": "join", "client_id": "m2", "nickname": "Veli", "avatar_type": "female"}
        )
        ws2.receive_json()
        ws1.receive_json()  # drain player_joined for m2

        ws1.send_json({"type": "move", "x": 820, "y": 500, "dir": "left", "is_moving": True})
        time.sleep(0.15)  # allow ~12.5Hz broadcast loop tick

        # ws2 must receive m1's position update
        pos_msg = ws2.receive_json()
        assert pos_msg["type"] == "positions"
        assert pos_msg["updates"][0]["client_id"] == "m1"
        assert pos_msg["updates"][0]["x"] == 820.0

        # ws1 must NOT receive its own position update (ping replies immediately with pong)
        ws1.send_json({"type": "ping"})
        reply = ws1.receive_json()
        assert reply["type"] == "pong"


def test_unique_case_insensitive_nicknames(test_client: TestClient):
    """Verify Turkish-aware case-insensitive unique nickname enforcement across join/rename/REST."""
    with test_client.websocket_connect("/ws") as ws1:
        ws1.send_json(
            {"type": "join", "client_id": "nick-1", "nickname": "Ceren", "avatar_type": "female"}
        )
        room1 = ws1.receive_json()
        assert room1["type"] == "room_state"

        # REST check rejects CEREN for a different client_id, allows for same client_id
        r_taken = test_client.get("/api/check-nickname", params={"nickname": "CEREN", "client_id": "nick-2"})
        assert r_taken.status_code == 409
        assert r_taken.json()["code"] == "NICKNAME_TAKEN"

        r_self = test_client.get("/api/check-nickname", params={"nickname": "CEREN", "client_id": "nick-1"})
        assert r_self.status_code == 200
        assert r_self.json()["available"] is True

        # Different client_id trying 'CEREN' or 'ceren' is rejected cleanly
        with test_client.websocket_connect("/ws") as ws2:
            ws2.send_json(
                {"type": "join", "client_id": "nick-2", "nickname": "CEREN", "avatar_type": "male"}
            )
            err = ws2.receive_json()
            assert err["type"] == "error"
            assert err["code"] == "NICKNAME_TAKEN"
            assert "kullanılıyor" in err["message"]
            assert "nick-2" not in ekol_main.manager.players

            # Joining with a distinct Turkish nickname 'İrem' succeeds
            ws2.send_json(
                {"type": "join", "client_id": "nick-2", "nickname": "İrem", "avatar_type": "nonbinary"}
            )
            room2 = ws2.receive_json()
            assert room2["type"] == "room_state"
            assert len(room2["players"]) == 2
            ws1.receive_json()  # player_joined for nick-2

            # Third client trying lowercase Turkish 'irem' is rejected
            with test_client.websocket_connect("/ws") as ws3:
                ws3.send_json(
                    {"type": "join", "client_id": "nick-3", "nickname": "irem", "avatar_type": "male"}
                )
                err3 = ws3.receive_json()
                assert err3["type"] == "error"
                assert err3["code"] == "NICKNAME_TAKEN"

            # Profile rename collision rejected without mutating original nickname
            ws2.send_json(
                {"type": "update_profile", "nickname": "cErEn", "avatar_type": "male"}
            )
            rename_err = ws2.receive_json()
            assert rename_err["type"] == "error"
            assert rename_err["code"] == "NICKNAME_TAKEN"
            assert ekol_main.manager.players["nick-2"].nickname == "İrem"

    # Same client_id reconnecting with 'Ceren' succeeds cleanly
    with test_client.websocket_connect("/ws") as ws1_re:
        ws1_re.send_json(
            {"type": "join", "client_id": "nick-1", "nickname": "Ceren", "avatar_type": "female"}
        )
        state = ws1_re.receive_json()
        assert state["type"] == "room_state"
