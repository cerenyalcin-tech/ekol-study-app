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
import game_state  # noqa: E402
import main as ekol_main  # noqa: E402
from game_state import (  # noqa: E402
    BREAK_WARNING_SECONDS,
    GAME_TABLES,
    GHOST_WALK_TIMEOUT_SECONDS,
    IDLE_FREE_ROAM_TIMEOUT_SECONDS,
    MAX_STUDY_SECONDS,
    MENU_ITEMS,
    SEATS,
    STUDY_GRACE_SECONDS,
    GameMatchState,
)


@pytest.fixture()
def test_client(tmp_path: Path):
    """Create an isolated SQLite DB and fresh ConnectionManager per test."""
    db_file = tmp_path / "ekol_test.db"
    db.configure_database(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    ekol_main.manager.players.clear()
    ekol_main.manager.sockets.clear()
    ekol_main.manager.dirty_positions.clear()
    ekol_main.manager._eating_tasks.clear()
    ekol_main.manager.pending_kick_notices.clear()
    ekol_main.manager.game_matches = {
        gid: GameMatchState(game_id=gid) for gid in GAME_TABLES
    }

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


def test_ghost_walker_cleanup_and_grace_timeout(test_client: TestClient):
    """Verify 12s cleanup for disconnected walkers and 2h max study + 30m grace auto-kick."""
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
        ws_s.send_json({"type": "sit", "seat_id": "t02_br", "duration_minutes": 120})
        ws_s.receive_json()

    assert "walker-1" in ekol_main.manager.players
    assert "sleeper-1" in ekol_main.manager.players

    # Advance clock past 12s -> walker-1 removed, sleeper-1 still seated
    future_16s = db.utc_now() + timedelta(seconds=GHOST_WALK_TIMEOUT_SECONDS + 2)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_16s))
    assert "walker-1" not in ekol_main.manager.players
    assert "sleeper-1" in ekol_main.manager.players
    assert ekol_main.manager.players["sleeper-1"].is_studying is True

    # Advance clock past 2h -> sleeper-1 enters 30m grace window (seat still held)
    future_2h = db.utc_now() + timedelta(seconds=MAX_STUDY_SECONDS + 5)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_2h))
    assert ekol_main.manager.players["sleeper-1"].is_studying is True
    assert ekol_main.manager.players["sleeper-1"].in_study_grace is True

    # Advance clock past 2h + 30m grace -> sleeper-1 kicked, seat freed, 7200s logged
    future_grace_expired = future_2h + timedelta(seconds=STUDY_GRACE_SECONDS + 5)
    asyncio.run(ekol_main.manager.run_cleanup_tick(now=future_grace_expired))
    assert "sleeper-1" not in ekol_main.manager.players
    assert "sleeper-1" in ekol_main.manager.pending_kick_notices
    assert ekol_main.manager.pending_kick_notices["sleeper-1"]["code"] == "GRACE_EXPIRED"

    # Reconnect with auto_reconnect=True receives pending kick reason
    with test_client.websocket_connect("/ws") as ws_re:
        ws_re.send_json(
            {
                "type": "join",
                "client_id": "sleeper-1",
                "nickname": "Can",
                "avatar_type": "male",
                "auto_reconnect": True,
            }
        )
        kicked_msg = ws_re.receive_json()
        assert kicked_msg["type"] == "kicked"
        assert kicked_msg["code"] == "GRACE_EXPIRED"
        assert "30 dakika" in kicked_msg["message"]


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


def test_accessory_persistence_and_chat_word_limit(test_client: TestClient):
    """Verify wearable accessory syncs & persists and chat enforces max 10 words."""
    with test_client.websocket_connect("/ws") as ws1, test_client.websocket_connect("/ws") as ws2:
        ws1.send_json(
            {
                "type": "join",
                "client_id": "acc-1",
                "nickname": "Selin",
                "avatar_type": "female",
                "accessory": "ribbon",
            }
        )
        room1 = ws1.receive_json()
        assert room1["players"][0]["accessory"] == "ribbon"

        ws2.send_json(
            {
                "type": "join",
                "client_id": "acc-2",
                "nickname": "Bora",
                "avatar_type": "nonbinary",
                "accessory": "tie",
            }
        )
        room2 = ws2.receive_json()
        selin = next(p for p in room2["players"] if p["client_id"] == "acc-1")
        assert selin["accessory"] == "ribbon"
        ws1.receive_json()  # player_joined

        # Update accessory via profile_update
        ws2.send_json(
            {
                "type": "profile_update",
                "nickname": "Bora",
                "avatar_type": "nonbinary",
                "accessory": "none",
            }
        )
        upd1 = ws1.receive_json()
        upd2 = ws2.receive_json()
        assert upd1["type"] == "player_updated"
        assert upd1["accessory"] == "none"
        assert upd2["accessory"] == "none"

        # REST check returns persisted accessory
        r_user = test_client.get("/api/user/acc-1")
        assert r_user.status_code == 200
        assert r_user.json()["accessory"] == "ribbon"

        # Chat: >10 words rejected
        ws1.send_json(
            {"type": "chat", "text": "bir iki üç dört beş altı yedi sekiz dokuz on onbir"}
        )
        err = ws1.receive_json()
        assert err["type"] == "error"
        assert err["code"] == "CHAT_TOO_LONG"

        # Chat: <=10 words broadcasts cleanly
        ws1.send_json({"type": "chat", "text": "Herkese iyi çalışmalar arkadaşlar!"})
        c1 = ws1.receive_json()
        c2 = ws2.receive_json()
        assert c1["type"] == "chat_message"
        assert c1["text"] == "Herkese iyi çalışmalar arkadaşlar!"
        assert c2["nickname"] == "Selin"


def test_canteen_order_pay_eat_and_autostand_flow(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    """Verify full food order -> cashier pay -> table eating -> auto-stand -> normal study."""
    import time

    assert len(MENU_ITEMS) == 19
    assert "Full Karışık Bazlama Tost" in MENU_ITEMS
    assert "Çay" in MENU_ITEMS
    monkeypatch.setattr(game_state, "EATING_DURATION_SECONDS", 0.25)

    with test_client.websocket_connect("/ws") as ws1:
        ws1.send_json(
            {"type": "join", "client_id": "eat-1", "nickname": "Eylül", "avatar_type": "female"}
        )
        ws1.receive_json()

        # 1. Order Full Karışık Bazlama Tost at Food Window
        ws1.send_json({"type": "order_food", "item": "Full Karışık Bazlama Tost"})
        ordered = ws1.receive_json()
        assert ordered["type"] == "player_order_updated"
        assert ordered["order_item"] == "Full Karışık Bazlama Tost"
        assert ordered["order_paid"] is False

        # Unpaid order MUST block sitting and playing billiards/foosball until paid
        ws1.send_json({"type": "sit", "seat_id": "t03_tl", "action_seq": 1})
        sit_locked = ws1.receive_json()
        assert sit_locked["type"] == "sit_rejected"
        assert sit_locked["code"] == "UNPAID_ORDER"
        assert "ödeme" in sit_locked["message"]

        for gid in ("billiards_1", "foosball_1"):
            ws1.send_json({"type": "play", "game_id": gid, "action_seq": 2})
            play_locked = ws1.receive_json()
            assert play_locked["type"] == "play_rejected"
            assert play_locked["code"] == "UNPAID_ORDER"
            assert "ödeme" in play_locked["message"]

        # 2. Pay at Cashier -> lifts unpaid lock immediately
        ws1.send_json({"type": "pay_food", "item": "Full Karışık Bazlama Tost"})
        paid = ws1.receive_json()
        assert paid["type"] == "player_order_updated"
        assert paid["order_item"] == "Full Karışık Bazlama Tost"
        assert paid["order_paid"] is True

        # 3. Sit with paid food -> enters eating mode (NOT study session)
        ws1.send_json({"type": "sit", "seat_id": "t03_tl", "action_seq": 3})
        eating = ws1.receive_json()
        assert eating["type"] == "player_eating_started"
        assert eating["order_item"] == "Full Karışık Bazlama Tost"
        assert ekol_main.manager.players["eat-1"].is_studying is False
        assert ekol_main.manager.players["eat-1"].is_eating is True

        # 4. Auto-stand after eating finishes
        time.sleep(0.35)
        finished = ws1.receive_json()
        assert finished["type"] == "player_eating_finished"
        assert ekol_main.manager.players["eat-1"].is_eating is False
        assert ekol_main.manager.players["eat-1"].order_item is None

        # 5. Sitting again now starts a normal study session
        ws1.send_json({"type": "sit", "seat_id": "t03_tl", "action_seq": 4})
        sat = ws1.receive_json()
        assert sat["type"] == "player_sat"
        assert ekol_main.manager.players["eat-1"].is_studying is True


def test_billiards_turns_foosball_spin_and_winner_announcement(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    """Verify long-side teams, 5-ball billiards pocketing + AFK fallback, and 7-round foosball."""
    import time

    monkeypatch.setattr(game_state, "BILLIARDS_TURN_TIMEOUT_SECONDS", 0.35)
    monkeypatch.setattr(game_state, "BILLIARDS_FINISH_DELAY_SECONDS", 0.08)
    monkeypatch.setattr(game_state, "FOOSBALL_ROUND_DURATION_SECONDS", 0.05)
    monkeypatch.setattr(game_state, "FOOSBALL_GOAL_CELEBRATION_SECONDS", 0.03)

    with (
        test_client.websocket_connect("/ws") as ws1,
        test_client.websocket_connect("/ws") as ws2,
        test_client.websocket_connect("/ws") as ws3,
    ):
        ws1.send_json(
            {"type": "join", "client_id": "gm-1", "nickname": "Ceren", "avatar_type": "female"}
        )
        ws1.receive_json()
        ws2.send_json(
            {"type": "join", "client_id": "gm-2", "nickname": "Ali", "avatar_type": "male"}
        )
        ws2.receive_json()
        ws1.receive_json()
        ws3.send_json(
            {"type": "join", "client_id": "gm-3", "nickname": "Beyza", "avatar_type": "female"}
        )
        ws3.receive_json()
        ws1.receive_json()
        ws2.receive_json()

        # Join Billiards: slots alternate long edges -> gm-1 (slot 0, Team A), gm-2 (slot 1, Team B), gm-3 (slot 2, Team A)
        ws1.send_json({"type": "play", "game_id": "billiards_1"})
        p1 = ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()
        assert p1["match"]["turn_client_id"] == "gm-1"
        assert len(p1["match"]["remaining_balls"]) == 5

        ws2.send_json({"type": "play", "game_id": "billiards_1"})
        ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()

        ws3.send_json({"type": "play", "game_id": "billiards_1"})
        ws1.receive_json()
        p3 = ws2.receive_json()
        ws3.receive_json()
        assert [m["nickname"] for m in p3["match"]["team_a"]] == ["Ceren", "Beyza"]
        assert [m["nickname"] for m in p3["match"]["team_b"]] == ["Ali"]

        # gm-2 shooting out of turn -> rejected
        ws2.send_json({"type": "game_action"})
        turn_err = ws2.receive_json()
        assert turn_err["type"] == "error"
        assert turn_err["code"] == "NOT_YOUR_TURN"

        # Take 4 manual shots across turns (gm-1 -> gm-2 -> gm-3 -> gm-1)
        # Colored balls (1..4) must all be pocketed before black 8-ball
        turn_sockets = [ws1, ws2, ws3, ws1]
        pocketed_first_four = []
        for idx, shooter_ws in enumerate(turn_sockets, start=1):
            shooter_ws.send_json({"type": "game_action"})
            fx1 = ws1.receive_json()
            ws2.receive_json()
            ws3.receive_json()
            assert fx1["type"] == "game_action_fx"
            assert fx1["kind"] == "billiards_shot"
            assert fx1["ball_id"] != 8
            pocketed_first_four.append(fx1["ball_id"])
            assert 0 <= fx1["pocket_index"] <= 5
            assert len(fx1["match"]["remaining_balls"]) == 5 - idx
            assert fx1["match"]["remaining_balls"][-1] == 8

        assert set(pocketed_first_four) == {1, 2, 3, 4}

        # Ball 5 (Black 8-ball): wait > 0.35s for AFK auto-shot fallback (gm-2's turn) + 0.08s finish delay
        time.sleep(0.55)
        b5_fx = ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()
        assert b5_fx["type"] == "game_action_fx"
        assert b5_fx["auto"] is True
        assert b5_fx["ball_id"] == 8
        assert b5_fx["match"]["remaining_balls"] == []
        assert b5_fx["match"]["match_id"] >= 1
        end1 = ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()
        assert end1["type"] == "game_match_ended"
        assert end1["score_a"] + end1["score_b"] == 5
        assert end1["score_a"] != end1["score_b"]
        expected_team = "A" if end1["score_a"] > end1["score_b"] else "B"
        assert end1["winning_team"] == expected_team
        if expected_team == "A":
            assert end1["message"] == "Ceren ve Beyza kazandı!"
        else:
            assert end1["message"] == "Ali kazandı!"

        # Leave billiards and test 7-round Foosball (1v1: Team A vs Team B)
        for ws in (ws1, ws2, ws3):
            ws.send_json({"type": "leave_game"})
            ws1.receive_json()
            ws2.receive_json()
            ws3.receive_json()

        ws1.send_json({"type": "play", "game_id": "foosball_1"})
        ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()

        ws2.send_json({"type": "play", "game_id": "foosball_1"})
        ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()

        # Round 1: Team A (ws1) taps rapidly while Team B stays idle
        ws1.send_json({"type": "game_action"})
        spin1 = ws1.receive_json()
        ws2.receive_json()
        ws3.receive_json()
        assert spin1["type"] == "game_action_fx"
        assert spin1["kind"] == "foosball_spin"
        assert spin1["team"] == "A"
        assert spin1["match"]["taps_a"] == 1

        # Wait for all 7 rounds to complete (~7 * (0.05 + 0.03) = 0.56s)
        time.sleep(0.75)
        goals = []
        match_end = None
        for _ in range(25):
            msg = ws1.receive_json()
            if msg["type"] == "foosball_goal":
                goals.append(msg)
            elif msg["type"] == "game_match_ended":
                match_end = msg
                break

        assert len(goals) == 7
        assert goals[0]["round_num"] == 1
        assert goals[0]["scorer_team"] in ("A", "B")
        assert goals[-1]["round_num"] == 7
        assert match_end is not None
        assert match_end["score_a"] + match_end["score_b"] == 7
        expected_foos_winner = "A" if match_end["score_a"] > match_end["score_b"] else "B"
        assert match_end["winning_team"] == expected_foos_winner
        assert "kazandı!" in match_end["message"]
        assert "-" in match_end["message"]


def test_study_break_clamping_and_dual_accessories(test_client: TestClient):
    """Verify duration clamping ([5,120] study, [1,30] break) & simultaneous Kurdele+Kravat."""
    with test_client.websocket_connect("/ws") as ws1, test_client.websocket_connect("/ws") as ws2:
        ws1.send_json(
            {
                "type": "join",
                "client_id": "dual-1",
                "nickname": "Duru",
                "avatar_type": "nonbinary",
                "has_ribbon": True,
                "has_tie": True,
            }
        )
        room1 = ws1.receive_json()
        me1 = room1["players"][0]
        assert me1["has_ribbon"] is True
        assert me1["has_tie"] is True
        assert me1["accessories"] == ["kurdele", "kravat"]

        ws2.send_json(
            {"type": "join", "client_id": "dual-2", "nickname": "Arda", "avatar_type": "male"}
        )
        room2 = ws2.receive_json()
        duru = next(p for p in room2["players"] if p["client_id"] == "dual-1")
        assert duru["has_ribbon"] is True
        assert duru["has_tie"] is True
        ws1.receive_json()  # player_joined

        # Verify REST returns dual accessory fields
        r_user = test_client.get("/api/user/dual-1")
        assert r_user.status_code == 200
        assert r_user.json()["has_ribbon"] is True
        assert r_user.json()["has_tie"] is True
        assert r_user.json()["accessories"] == ["kurdele", "kravat"]

        # Study duration clamped: 2 -> 5 min
        ws1.send_json({"type": "sit", "seat_id": "t04_tl", "duration_minutes": 2})
        sat_low = ws1.receive_json()
        ws2.receive_json()
        assert sat_low["duration_minutes"] == 5

        # Break duration clamped: 99 -> 30 min
        ws1.send_json({"type": "start_break", "break_minutes": 99})
        brk_high = ws1.receive_json()
        ws2.receive_json()
        assert brk_high["type"] == "player_break_started"
        assert brk_high["break_minutes"] == 30

        # Study duration clamped: 999 -> 120 min (and clears active break)
        ws1.send_json({"type": "sit", "seat_id": "t04_tr", "duration_minutes": 999})
        sat_high = ws1.receive_json()
        ws2.receive_json()
        assert sat_high["duration_minutes"] == 120
        assert ekol_main.manager.players["dual-1"].on_break is False

        # Break duration clamped: 0 -> 1 min
        ws1.send_json({"type": "start_break", "break_minutes": 0})
        brk_low = ws1.receive_json()
        ws2.receive_json()
        assert brk_low["break_minutes"] == 1


def test_break_warning_expiry_autokick_and_idle_cleanup(test_client: TestClient):
    """Verify break 1m warning, break expiry kick, grace expiry kick, and 15m idle kick."""
    with (
        test_client.websocket_connect("/ws") as ws_grace,
        test_client.websocket_connect("/ws") as ws_brk,
        test_client.websocket_connect("/ws") as ws_idle,
    ):
        ws_grace.send_json(
            {"type": "join", "client_id": "g-1", "nickname": "Ekin", "avatar_type": "female"}
        )
        ws_grace.receive_json()

        ws_brk.send_json(
            {"type": "join", "client_id": "b-1", "nickname": "Tuna", "avatar_type": "male"}
        )
        ws_brk.receive_json()
        ws_grace.receive_json()

        ws_idle.send_json(
            {"type": "join", "client_id": "i-1", "nickname": "Nehir", "avatar_type": "nonbinary"}
        )
        ws_idle.receive_json()
        ws_grace.receive_json()
        ws_brk.receive_json()

        # g-1 sits for 10 min; b-1 sits for 5 min then immediately starts 5-min break
        ws_grace.send_json({"type": "sit", "seat_id": "t06_tl", "duration_minutes": 10})
        for ws in (ws_grace, ws_brk, ws_idle):
            ws.receive_json()

        ws_brk.send_json({"type": "sit", "seat_id": "t06_tr", "duration_minutes": 5})
        for ws in (ws_grace, ws_brk, ws_idle):
            ws.receive_json()

        ws_brk.send_json({"type": "start_break", "break_minutes": 5})
        for ws in (ws_grace, ws_brk, ws_idle):
            msg = ws.receive_json()
            assert msg["type"] == "player_break_started"
        assert ekol_main.manager.players["b-1"].seat_id is None  # freed chair

        # Advance +4m10s -> b-1 receives 1-min break warning
        t_warn = db.utc_now() + timedelta(minutes=4, seconds=60 - BREAK_WARNING_SECONDS + 10)
        asyncio.run(ekol_main.manager.run_cleanup_tick(now=t_warn))
        warn_msg = ws_brk.receive_json()
        assert warn_msg["type"] == "break_warning"
        assert "oturmayı unutma" in warn_msg["message"]

        # Advance +5m10s -> b-1 kicked with BREAK_EXPIRED
        t_brk_exp = db.utc_now() + timedelta(minutes=5, seconds=10)
        asyncio.run(ekol_main.manager.run_cleanup_tick(now=t_brk_exp))
        kicked_brk = ws_brk.receive_json()
        assert kicked_brk["type"] == "kicked"
        assert kicked_brk["code"] == "BREAK_EXPIRED"
        assert "b-1" not in ekol_main.manager.players
        ws_grace.receive_json()  # player_left for b-1
        ws_idle.receive_json()

        # Advance +15m10s -> i-1 kicked with IDLE_TIMEOUT; g-1 receives study_time_up
        t_idle = db.utc_now() + timedelta(seconds=IDLE_FREE_ROAM_TIMEOUT_SECONDS + 10)
        asyncio.run(ekol_main.manager.run_cleanup_tick(now=t_idle))
        # g-1 receives study_time_up and player_left for i-1
        g_msgs = [ws_grace.receive_json(), ws_grace.receive_json()]
        assert any(m["type"] == "study_time_up" and m["client_id"] == "g-1" for m in g_msgs)
        assert any(m["type"] == "player_left" and m["client_id"] == "i-1" for m in g_msgs)
        kicked_idle = ws_idle.receive_json()
        assert kicked_idle["type"] == "kicked"
        assert kicked_idle["code"] == "IDLE_TIMEOUT"

        # Advance +41m (> 10m study + 30m grace) -> g-1 kicked with GRACE_EXPIRED
        t_grace_exp = db.utc_now() + timedelta(minutes=41)
        asyncio.run(ekol_main.manager.run_cleanup_tick(now=t_grace_exp))
        kicked_grace = ws_grace.receive_json()
        assert kicked_grace["type"] == "kicked"
        assert kicked_grace["code"] == "GRACE_EXPIRED"
        assert "g-1" not in ekol_main.manager.players


def test_turkish_tea_order_lock_and_drink_flow(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    """Verify 'Çay' order, unpaid lock on sit/play, payment, and sitting to drink."""
    import time

    monkeypatch.setattr(game_state, "EATING_DURATION_SECONDS", 0.2)

    with test_client.websocket_connect("/ws") as ws1:
        ws1.send_json(
            {"type": "join", "client_id": "tea-1", "nickname": "Demet", "avatar_type": "female"}
        )
        ws1.receive_json()

        ws1.send_json({"type": "order_food", "item": "Çay"})
        ordered = ws1.receive_json()
        assert ordered["order_item"] == "Çay"
        assert ordered["order_paid"] is False

        # Unpaid lock rejects sitting & playing
        ws1.send_json({"type": "sit", "seat_id": "t05_tl"})
        assert ws1.receive_json()["code"] == "UNPAID_ORDER"
        ws1.send_json({"type": "play", "game_id": "billiards_1"})
        assert ws1.receive_json()["code"] == "UNPAID_ORDER"

        # Pay at cashier -> sit & drink Çay
        ws1.send_json({"type": "pay_food", "item": "Çay"})
        paid = ws1.receive_json()
        assert paid["order_paid"] is True

        ws1.send_json({"type": "sit", "seat_id": "t05_tl"})
        drinking = ws1.receive_json()
        assert drinking["type"] == "player_eating_started"
        assert drinking["order_item"] == "Çay"

        time.sleep(0.28)
        finished = ws1.receive_json()
        assert finished["type"] == "player_eating_finished"
        assert ekol_main.manager.players["tea-1"].order_item is None


def test_chat_rate_limit_and_community_auto_ban(test_client: TestClient):
    """Verify 2s chat rate limit, unique-reporter deduplication, and 3-report 30m ban."""
    with (
        test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.10"}) as ws_troll,
        test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.11"}) as ws_r1,
        test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.12"}) as ws_r2,
        test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.13"}) as ws_r3,
    ):
        for ws, cid, nick in (
            (ws_troll, "troll-1", "TrollUser"),
            (ws_r1, "rep-1", "Rapor1"),
            (ws_r2, "rep-2", "Rapor2"),
            (ws_r3, "rep-3", "Rapor3"),
        ):
            ws.send_json(
                {"type": "join", "client_id": cid, "nickname": nick, "avatar_type": "male"}
            )
            ws.receive_json()

        # Drain player_joined messages cleanly
        for _ in range(3):
            ws_troll.receive_json()
        for _ in range(2):
            ws_r1.receive_json()
        ws_r2.receive_json()

        # Chat rate limit: 1st message broadcasts, immediate 2nd message rejected
        ws_troll.send_json({"type": "chat", "text": "Selam"})
        for ws in (ws_troll, ws_r1, ws_r2, ws_r3):
            c = ws.receive_json()
            assert c["type"] == "chat_message"
            assert c["text"] == "Selam"

        ws_troll.send_json({"type": "chat", "text": "Spam mesajı"})
        rate_err = ws_troll.receive_json()
        assert rate_err["type"] == "error"
        assert rate_err["code"] == "CHAT_RATE_LIMITED"

        # 1st unique report (Rapor1)
        ws_r1.send_json({"type": "report_player", "target_client_id": "troll-1"})
        ack1 = ws_r1.receive_json()
        assert ack1["type"] == "report_ack"
        assert ack1["duplicate"] is False
        assert ack1["banned"] is False
        assert ack1["report_count"] == 1

        # Duplicate report from same reporter (and another socket sharing Rapor1's IP) rejected
        ws_r1.send_json({"type": "report_player", "target_client_id": "troll-1"})
        dup1 = ws_r1.receive_json()
        assert dup1["type"] == "report_ack"
        assert dup1["duplicate"] is True

        with test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.11"}) as ws_ipdup:
            ws_ipdup.send_json(
                {"type": "join", "client_id": "rep-ipdup", "nickname": "RaporIp", "avatar_type": "female"}
            )
            ws_ipdup.receive_json()
            for ws in (ws_troll, ws_r1, ws_r2, ws_r3):
                ws.receive_json()  # player_joined
            ws_ipdup.send_json({"type": "report_player", "target_client_id": "troll-1"})
            dup_ip = ws_ipdup.receive_json()
            assert dup_ip["duplicate"] is True
        for ws in (ws_troll, ws_r1, ws_r2, ws_r3):
            ws.send_json({"type": "ping"})
            while ws.receive_json()["type"] != "pong":
                pass

        # 2nd unique report (Rapor2) -> still not banned yet
        ws_r2.send_json({"type": "report_player", "target_client_id": "troll-1"})
        ack2 = ws_r2.receive_json()
        assert ack2["report_count"] == 2
        assert ack2["banned"] is False

        # 3rd unique report (Rapor3) -> triggers community auto-ban + room notice
        ws_r3.send_json({"type": "report_player", "target_client_id": "troll-1"})
        ack3 = ws_r3.receive_json()
        assert ack3["type"] == "report_ack"
        assert ack3["banned"] is True

        banned_msg = ws_troll.receive_json()
        assert banned_msg["type"] == "banned"
        assert banned_msg["code"] == "TEMP_BANNED"
        assert "troll-1" not in ekol_main.manager.players

        # Remaining players receive player_left + system_notice
        for ws in (ws_r1, ws_r2, ws_r3):
            msgs = [ws.receive_json(), ws.receive_json()]
            assert any(m["type"] == "player_left" and m["client_id"] == "troll-1" for m in msgs)
            assert any(
                m["type"] == "system_notice" and "TrollUser topluluk şikayetleri nedeniyle uzaklaştırıldı." in m["message"]
                for m in msgs
            )

        # Banned client_id, nickname, and IP are all blocked on reconnect
        with test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.99"}) as ws_re_id:
            ws_re_id.send_json(
                {"type": "join", "client_id": "troll-1", "nickname": "YeniAd", "avatar_type": "male"}
            )
            b1 = ws_re_id.receive_json()
            assert b1["type"] == "banned"
            assert b1["code"] == "TEMP_BANNED"

        with test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.10"}) as ws_re_ip:
            ws_re_ip.send_json(
                {"type": "join", "client_id": "other-id", "nickname": "BaskaBirAd", "avatar_type": "male"}
            )
            b2 = ws_re_ip.receive_json()
            assert b2["type"] == "banned"
            assert b2["code"] == "TEMP_BANNED"

        with test_client.websocket_connect("/ws", headers={"x-forwarded-for": "10.0.0.98"}) as ws_re_nick:
            ws_re_nick.send_json(
                {"type": "join", "client_id": "other-id-2", "nickname": "trolluser", "avatar_type": "male"}
            )
            b3 = ws_re_nick.receive_json()
            assert b3["type"] == "banned"
            assert b3["code"] == "TEMP_BANNED"
