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
MIN_STUDY_MINUTES = 5
MAX_STUDY_MINUTES = 120
DEFAULT_STUDY_MINUTES = 25
MAX_STUDY_SECONDS = MAX_STUDY_MINUTES * 60  # 2-hour max continuous study cap
STUDY_GRACE_SECONDS = 30 * 60  # 30-minute post-study grace window
MIN_BREAK_MINUTES = 1
MAX_BREAK_MINUTES = 30
DEFAULT_BREAK_MINUTES = 10
BREAK_WARNING_SECONDS = 60  # 1-minute heads-up before break ends
IDLE_FREE_ROAM_TIMEOUT_SECONDS = 15 * 60  # 15-minute idle kick for free-roaming players
MAX_CHAT_WORDS = 10
MAX_CHAT_CHARS = 70
CHAT_RATE_LIMIT_SECONDS = 2.0
REPORT_BAN_THRESHOLD = 3
TEMP_BAN_DURATION_SECONDS = 30 * 60
BILLIARDS_TOTAL_BALLS = 5
BILLIARDS_COLORED_BALL_IDS: tuple[int, ...] = (1, 2, 3, 4)
BILLIARDS_BLACK_BALL_ID = 8
BILLIARDS_TURN_TIMEOUT_SECONDS = 4.0
BILLIARDS_FINISH_DELAY_SECONDS = 1.1
FOOSBALL_TOTAL_ROUNDS = 7
FOOSBALL_ROUND_DURATION_SECONDS = 2.7
FOOSBALL_GOAL_CELEBRATION_SECONDS = 1.1
EATING_DURATION_SECONDS = 5.0
NICKNAME_TAKEN_MESSAGE = (
    "Bu takma ad şu an kullanılıyor. Lütfen farklı bir isim seçin."
)
UNPAID_ORDER_LOCK_MESSAGE = "Önce kasada ödeme yapmalısın!"
BANNED_MESSAGE = "Topluluk şikayetleri nedeniyle geçici olarak uzaklaştırıldın."
LOCAL_IPS = frozenset({"127.0.0.1", "::1", "testclient", "unknown", ""})

MENU_ITEMS: tuple[str, ...] = (
    "Simit",
    "Poğaça",
    "Börek",
    "Tost",
    "Full Karışık Bazlama Tost",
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
    "Çay",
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
    # Slots alternate Team A (top long edge) and Team B (bottom long edge)
    tables: list[GameTableDef] = [
        GameTableDef(
            game_id="billiards_1",
            kind="billiards",
            label="Bilardo",
            cx=310.0,
            cy=178.0,
            slots=(
                GameSlotDef(0, 282.0, 132.0, "down", 282.0, 118.0),
                GameSlotDef(1, 282.0, 224.0, "up", 282.0, 240.0),
                GameSlotDef(2, 338.0, 132.0, "down", 338.0, 118.0),
                GameSlotDef(3, 338.0, 224.0, "up", 338.0, 240.0),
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
                    GameSlotDef(1, cx - 18.0, cy + 38.0, "up", cx - 18.0, cy + 50.0),
                    GameSlotDef(2, cx + 18.0, cy - 36.0, "down", cx + 18.0, cy - 48.0),
                    GameSlotDef(3, cx + 18.0, cy + 38.0, "up", cx + 18.0, cy + 50.0),
                ),
            )
        )
    return {t.game_id: t for t in tables}


GAME_TABLES: dict[str, GameTableDef] = _build_game_tables()


def get_slot_team(game_table: GameTableDef, slot_index: int | None) -> str:
    """Assign Team A (top long side) or Team B (bottom long side) from slot geometry."""
    if slot_index is not None and 0 <= slot_index < len(game_table.slots):
        return "A" if game_table.slots[slot_index].play_y < game_table.cy else "B"
    return "A"


def _format_team_names(players: list["PlayerState"]) -> str:
    """Join teammate nicknames cleanly in Turkish."""
    return " ve ".join(p.nickname for p in players)


@dataclass
class GameMatchState:
    """Tracks interactive billiards turns/pocketing and 7-round foosball state."""

    game_id: str
    kind: str = "billiards"
    match_id: int = 0
    active: bool = False
    phase: str = "idle"
    started_at: datetime | None = None
    ends_at: datetime | None = None
    turn_order: list[str] = field(default_factory=list)
    turn_index: int = 0
    score_a: int = 0
    score_b: int = 0
    total_balls: int = BILLIARDS_TOTAL_BALLS
    remaining_balls: list[int] = field(default_factory=list)
    shot_seq: int = 0
    last_shot: dict[str, Any] | None = None
    round_num: int = 0
    total_rounds: int = FOOSBALL_TOTAL_ROUNDS
    taps_a: int = 0
    taps_b: int = 0
    last_goal_team: str | None = None
    last_goal_round: int = 0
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
    has_ribbon: bool = False
    has_tie: bool = False
    is_moving: bool = False
    is_studying: bool = False
    seat_id: str | None = None
    study_started_at: datetime | None = None
    study_ends_at: datetime | None = None
    study_duration_minutes: int = 0
    in_study_grace: bool = False
    grace_ends_at: datetime | None = None
    on_break: bool = False
    break_started_at: datetime | None = None
    break_ends_at: datetime | None = None
    break_warned_1min: bool = False
    total_study_seconds: int = 0
    order_item: str | None = None
    order_paid: bool = False
    is_eating: bool = False
    eating_ends_at: datetime | None = None
    game_id: str | None = None
    game_slot: int | None = None
    connected: bool = False
    disconnected_at: datetime | None = None
    last_activity_at: datetime = field(default_factory=db.utc_now)
    ip_address: str = "unknown"
    last_chat_at: datetime | None = None

    def to_public_dict(self) -> dict[str, Any]:
        """Serialize public player state for room broadcasts and snapshots."""
        return {
            "client_id": self.client_id,
            "nickname": self.nickname,
            "avatar_type": self.avatar_type,
            "accessory": encode_accessory_db(self.has_ribbon, self.has_tie),
            "has_ribbon": self.has_ribbon,
            "has_tie": self.has_tie,
            "accessories": accessories_list(self.has_ribbon, self.has_tie),
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "dir": self.dir,
            "is_moving": self.is_moving,
            "is_studying": self.is_studying,
            "seat_id": self.seat_id,
            "study_started_at": db.to_utc_iso(self.study_started_at),
            "study_ends_at": db.to_utc_iso(self.study_ends_at),
            "study_duration_minutes": self.study_duration_minutes,
            "in_study_grace": self.in_study_grace,
            "grace_ends_at": db.to_utc_iso(self.grace_ends_at),
            "on_break": self.on_break,
            "break_started_at": db.to_utc_iso(self.break_started_at),
            "break_ends_at": db.to_utc_iso(self.break_ends_at),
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
    """Validate legacy single-string accessory."""
    val = str(raw or "").strip().lower()
    return val if val in VALID_ACCESSORIES else "none"


def encode_accessory_db(has_ribbon: bool, has_tie: bool) -> str:
    """Encode dual boolean accessories into compact DB column string."""
    if has_ribbon and has_tie:
        return "ribbon,tie"
    if has_ribbon:
        return "ribbon"
    if has_tie:
        return "tie"
    return "none"


def accessories_list(has_ribbon: bool, has_tie: bool) -> list[str]:
    """Return active Turkish accessory identifiers."""
    out: list[str] = []
    if has_ribbon:
        out.append("kurdele")
    if has_tie:
        out.append("kravat")
    return out


def parse_accessories(
    data: dict[str, Any],
    fallback_ribbon: bool = False,
    fallback_tie: bool = False,
) -> tuple[bool, bool]:
    """Parse simultaneous Kurdele + Kravat flags from WS payload or DB string."""
    if "has_ribbon" in data or "has_tie" in data:
        return bool(data.get("has_ribbon", False)), bool(data.get("has_tie", False))
    if isinstance(data.get("accessories"), list):
        items = {str(x).strip().lower() for x in data["accessories"]}
        return (
            "kurdele" in items or "ribbon" in items,
            "kravat" in items or "tie" in items,
        )
    if "accessory" in data:
        raw = str(data.get("accessory") or "").strip().lower()
        if raw in ("ribbon,tie", "tie,ribbon", "both"):
            return True, True
        return ("ribbon" in raw or "kurdele" in raw), ("tie" in raw or "kravat" in raw)
    return fallback_ribbon, fallback_tie


def clamp_study_minutes(raw: Any) -> int:
    """Clamp requested study duration to [5, 120] minutes."""
    if raw is None:
        return DEFAULT_STUDY_MINUTES
    try:
        val = int(round(float(raw)))
    except (TypeError, ValueError):
        return DEFAULT_STUDY_MINUTES
    return max(MIN_STUDY_MINUTES, min(MAX_STUDY_MINUTES, val))


def clamp_break_minutes(raw: Any) -> int:
    """Clamp requested break duration to [1, 30] minutes."""
    if raw is None:
        return DEFAULT_BREAK_MINUTES
    try:
        val = int(round(float(raw)))
    except (TypeError, ValueError):
        return DEFAULT_BREAK_MINUTES
    return max(MIN_BREAK_MINUTES, min(MAX_BREAK_MINUTES, val))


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
            gid: GameMatchState(game_id=gid, kind=gt.kind) for gid, gt in GAME_TABLES.items()
        }
        self._eating_tasks: dict[str, asyncio.Task[Any]] = {}
        self.pending_kick_notices: dict[str, dict[str, str]] = {}
        self.reports_by_cid: dict[str, set[str]] = {}
        self.reports_by_ip: dict[str, set[str]] = {}
        self.banned_client_ids: dict[str, datetime] = {}
        self.banned_ips: dict[str, datetime] = {}
        self.banned_nicknames: dict[str, datetime] = {}
        self._lock = asyncio.Lock()
        self._bg_tasks: list[asyncio.Task[Any]] = []

    def start_background_tasks(self) -> None:
        """Launch periodic position broadcast and session/idle cleanup loops."""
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
            match.phase = "idle"
            match.started_at = None
            match.ends_at = None
            match.turn_order.clear()
            match.turn_index = 0
            match.score_a = 0
            match.score_b = 0
            match.remaining_balls.clear()
            match.last_shot = None
            match.round_num = 0
            match.taps_a = 0
            match.taps_b = 0
            match.last_goal_team = None
            match.last_goal_round = 0
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    def get_match_public_dict(self, game_id: str) -> dict[str, Any]:
        """Serialize current match state (teams, score, turns/rounds) for a game table."""
        match = self.game_matches.get(game_id)
        gt = GAME_TABLES.get(game_id)
        if match is None or gt is None:
            return {
                "game_id": game_id,
                "kind": gt.kind if gt else "billiards",
                "match_id": 0,
                "active": False,
                "phase": "idle",
                "ends_at": None,
                "turn_client_id": None,
                "turn_nickname": None,
                "participants": [],
                "team_a": [],
                "team_b": [],
                "score_a": 0,
                "score_b": 0,
                "total_balls": BILLIARDS_TOTAL_BALLS,
                "remaining_balls": [],
                "shot_seq": 0,
                "last_shot": None,
                "round_num": 0,
                "total_rounds": FOOSBALL_TOTAL_ROUNDS,
                "taps_a": 0,
                "taps_b": 0,
                "last_goal_team": None,
                "last_goal_round": 0,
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

        team_a: list[dict[str, Any]] = []
        team_b: list[dict[str, Any]] = []
        for p in self.players.values():
            if p.game_id != game_id:
                continue
            member = {"client_id": p.client_id, "nickname": p.nickname, "slot": p.game_slot}
            if get_slot_team(gt, p.game_slot) == "A":
                team_a.append(member)
            else:
                team_b.append(member)
        team_a.sort(key=lambda m: m["slot"] if m["slot"] is not None else 99)
        team_b.sort(key=lambda m: m["slot"] if m["slot"] is not None else 99)

        return {
            "game_id": game_id,
            "kind": match.kind,
            "match_id": match.match_id,
            "active": match.active,
            "phase": match.phase,
            "ends_at": db.to_utc_iso(match.ends_at),
            "turn_client_id": turn_client_id,
            "turn_nickname": turn_nickname,
            "participants": list(active_order),
            "team_a": team_a,
            "team_b": team_b,
            "score_a": match.score_a,
            "score_b": match.score_b,
            "total_balls": match.total_balls,
            "remaining_balls": list(match.remaining_balls),
            "shot_seq": match.shot_seq,
            "last_shot": dict(match.last_shot) if match.last_shot else None,
            "round_num": match.round_num,
            "total_rounds": match.total_rounds,
            "taps_a": match.taps_a,
            "taps_b": match.taps_b,
            "last_goal_team": match.last_goal_team,
            "last_goal_round": match.last_goal_round,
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
                and not other.on_break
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
        """Load persisted seated study sessions on startup; expire past-grace sessions."""
        now = db.utc_now()
        async with self._lock:
            async with db.async_session_factory() as session:
                stmt = (
                    select(db.ActiveSession, db.User)
                    .join(db.User, db.ActiveSession.client_id == db.User.client_id)
                )
                rows = (await session.execute(stmt)).all()
                for active, user in rows:
                    started = db.ensure_utc(active.started_at) or now
                    study_ends = db.ensure_utc(getattr(active, "study_ends_at", None)) or (
                        started + timedelta(seconds=MAX_STUDY_SECONDS)
                    )
                    grace_ends = db.ensure_utc(getattr(active, "grace_ends_at", None)) or (
                        study_ends + timedelta(seconds=STUDY_GRACE_SECONDS)
                    )
                    if now >= grace_ends or active.seat_id not in SEATS:
                        ended = min(now, study_ends)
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
                    has_ribbon, has_tie = parse_accessories(
                        {"accessory": getattr(user, "accessory", "none")}
                    )
                    dur_mins = max(
                        MIN_STUDY_MINUTES,
                        min(MAX_STUDY_MINUTES, int(round((study_ends - started).total_seconds() / 60))),
                    )
                    self.players[user.client_id] = PlayerState(
                        client_id=user.client_id,
                        nickname=sanitize_nickname(user.nickname),
                        avatar_type=sanitize_avatar(user.avatar_type),
                        accessory=encode_accessory_db(has_ribbon, has_tie),
                        has_ribbon=has_ribbon,
                        has_tie=has_tie,
                        x=seat.sit_x,
                        y=seat.sit_y,
                        dir=seat.sit_dir,
                        is_moving=False,
                        is_studying=True,
                        seat_id=seat.seat_id,
                        study_started_at=started,
                        study_ends_at=study_ends,
                        study_duration_minutes=dur_mins,
                        in_study_grace=(now >= study_ends),
                        grace_ends_at=grace_ends,
                        total_study_seconds=user.total_study_seconds,
                        connected=False,
                        disconnected_at=now,
                        last_activity_at=now,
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

    def is_banned_locked(
        self, client_id: str, nickname: str, client_ip: str, now: datetime
    ) -> bool:
        """Prune expired temporary bans and check whether client/IP/nickname is banned."""
        for store in (self.banned_client_ids, self.banned_ips, self.banned_nicknames):
            for key in [k for k, exp in store.items() if exp <= now]:
                store.pop(key, None)

        if client_id in self.banned_client_ids:
            return True
        norm_nick = normalize_nickname(nickname)
        if norm_nick and norm_nick in self.banned_nicknames:
            return True
        if client_ip not in LOCAL_IPS and client_ip in self.banned_ips:
            return True
        return False

    async def handle_join(
        self, websocket: WebSocket, data: dict[str, Any], client_ip: str = "unknown"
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
        has_acc_field = any(
            k in data for k in ("has_ribbon", "has_tie", "accessories", "accessory")
        )
        req_ribbon, req_tie = parse_accessories(data)
        auto_reconnect = bool(data.get("auto_reconnect", False))
        now = db.utc_now()

        old_ws: WebSocket | None = None
        async with self._lock:
            if self.is_banned_locked(client_id, nickname, client_ip, now):
                await self.send_personal(
                    websocket,
                    {
                        "type": "banned",
                        "code": "TEMP_BANNED",
                        "message": BANNED_MESSAGE,
                    },
                )
                return None

            if auto_reconnect and client_id in self.pending_kick_notices:
                kick_notice = self.pending_kick_notices.pop(client_id)
                await self.send_personal(
                    websocket,
                    {"type": "kicked", **kick_notice},
                )
                return None
            self.pending_kick_notices.pop(client_id, None)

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
                    has_ribbon, has_tie = req_ribbon, req_tie
                    acc_str = encode_accessory_db(has_ribbon, has_tie)
                    user = db.User(
                        client_id=client_id,
                        nickname=nickname,
                        avatar_type=avatar_type,
                        accessory=acc_str,
                        total_study_seconds=0,
                        last_seen=now,
                    )
                    session.add(user)
                else:
                    user.nickname = nickname
                    user.avatar_type = avatar_type
                    if has_acc_field:
                        has_ribbon, has_tie = req_ribbon, req_tie
                        user.accessory = encode_accessory_db(has_ribbon, has_tie)
                    else:
                        has_ribbon, has_tie = parse_accessories(
                            {"accessory": getattr(user, "accessory", "none")}
                        )
                    acc_str = encode_accessory_db(has_ribbon, has_tie)
                    user.last_seen = now

                active = await session.get(db.ActiveSession, client_id)
                # Ensure expired active session (past study+grace) is closed cleanly before restoring
                if active is not None:
                    started = db.ensure_utc(active.started_at) or now
                    study_ends = db.ensure_utc(getattr(active, "study_ends_at", None)) or (
                        started + timedelta(seconds=MAX_STUDY_SECONDS)
                    )
                    grace_ends = db.ensure_utc(getattr(active, "grace_ends_at", None)) or (
                        study_ends + timedelta(seconds=STUDY_GRACE_SECONDS)
                    )
                    if now >= grace_ends or active.seat_id not in SEATS:
                        ended = min(now, study_ends)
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
                existing.accessory = acc_str
                existing.has_ribbon = has_ribbon
                existing.has_tie = has_tie
                existing.connected = True
                existing.disconnected_at = None
                existing.last_activity_at = now
                existing.total_study_seconds = total_study_seconds
                if active is not None and active.seat_id in SEATS:
                    seat = SEATS[active.seat_id]
                    started = db.ensure_utc(active.started_at) or now
                    study_ends = db.ensure_utc(getattr(active, "study_ends_at", None)) or (
                        started + timedelta(seconds=MAX_STUDY_SECONDS)
                    )
                    grace_ends = db.ensure_utc(getattr(active, "grace_ends_at", None)) or (
                        study_ends + timedelta(seconds=STUDY_GRACE_SECONDS)
                    )
                    existing.is_studying = True
                    existing.seat_id = seat.seat_id
                    existing.study_started_at = started
                    existing.study_ends_at = study_ends
                    existing.grace_ends_at = grace_ends
                    existing.in_study_grace = now >= study_ends
                    existing.study_duration_minutes = max(
                        MIN_STUDY_MINUTES,
                        min(MAX_STUDY_MINUTES, int(round((study_ends - started).total_seconds() / 60))),
                    )
                    existing.on_break = False
                    existing.break_started_at = None
                    existing.break_ends_at = None
                    existing.x = seat.sit_x
                    existing.y = seat.sit_y
                    existing.dir = seat.sit_dir
                    existing.is_moving = False
                player = existing
            elif active is not None and active.seat_id in SEATS:
                seat = SEATS[active.seat_id]
                started = db.ensure_utc(active.started_at) or now
                study_ends = db.ensure_utc(getattr(active, "study_ends_at", None)) or (
                    started + timedelta(seconds=MAX_STUDY_SECONDS)
                )
                grace_ends = db.ensure_utc(getattr(active, "grace_ends_at", None)) or (
                    study_ends + timedelta(seconds=STUDY_GRACE_SECONDS)
                )
                dur_mins = max(
                    MIN_STUDY_MINUTES,
                    min(MAX_STUDY_MINUTES, int(round((study_ends - started).total_seconds() / 60))),
                )
                player = PlayerState(
                    client_id=client_id,
                    nickname=nickname,
                    avatar_type=avatar_type,
                    accessory=acc_str,
                    has_ribbon=has_ribbon,
                    has_tie=has_tie,
                    x=seat.sit_x,
                    y=seat.sit_y,
                    dir=seat.sit_dir,
                    is_moving=False,
                    is_studying=True,
                    seat_id=seat.seat_id,
                    study_started_at=started,
                    study_ends_at=study_ends,
                    study_duration_minutes=dur_mins,
                    in_study_grace=(now >= study_ends),
                    grace_ends_at=grace_ends,
                    total_study_seconds=total_study_seconds,
                    connected=True,
                    disconnected_at=None,
                    last_activity_at=now,
                )
                self.players[client_id] = player
            else:
                player = PlayerState(
                    client_id=client_id,
                    nickname=nickname,
                    avatar_type=avatar_type,
                    accessory=acc_str,
                    has_ribbon=has_ribbon,
                    has_tie=has_tie,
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
                    last_activity_at=now,
                )
                self.players[client_id] = player

            player.ip_address = client_ip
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
        player.last_activity_at = db.utc_now()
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
        if (
            player.last_chat_at is not None
            and (now - player.last_chat_at).total_seconds() < CHAT_RATE_LIMIT_SECONDS
        ):
            await self.send_personal(
                websocket,
                {
                    "type": "error",
                    "code": "CHAT_RATE_LIMITED",
                    "message": "Çok hızlı mesaj gönderiyorsun. Lütfen 2 saniye bekle.",
                },
            )
            return
        player.last_chat_at = now
        player.last_activity_at = now
        await self.broadcast(
            {
                "type": "chat_message",
                "client_id": client_id,
                "nickname": player.nickname,
                "text": clean,
                "ts": db.to_utc_iso(now),
            }
        )

    async def handle_report_player(
        self, websocket: WebSocket, reporter_id: str, data: dict[str, Any]
    ) -> None:
        """Record unique reporter complaint and trigger 30-min ban at 3 unique reports."""
        target_id = str(
            data.get("target_client_id") or data.get("target_id") or ""
        ).strip()[:64]
        if not target_id or target_id == reporter_id:
            await self.send_personal(
                websocket,
                {"type": "error", "message": "Geçersiz şikayet hedefi."},
            )
            return

        now = db.utc_now()
        ws_kick: WebSocket | None = None
        stood_ev: dict[str, Any] | None = None
        left_ev: dict[str, Any] | None = None
        ban_notice: dict[str, Any] | None = None
        ack_payload: dict[str, Any] | None = None

        async with self._lock:
            reporter = self.players.get(reporter_id)
            target = self.players.get(target_id)
            if reporter is None or target is None:
                await self.send_personal(
                    websocket,
                    {"type": "error", "message": "Kullanıcı artık odada değil."},
                )
                return

            cid_set = self.reports_by_cid.setdefault(target_id, set())
            ip_set = self.reports_by_ip.setdefault(target_id, set())
            rep_ip = reporter.ip_address
            is_duplicate = reporter_id in cid_set or (
                rep_ip not in LOCAL_IPS and rep_ip in ip_set
            )
            if is_duplicate:
                ack_payload = {
                    "type": "report_ack",
                    "target_client_id": target_id,
                    "duplicate": True,
                    "message": "Bu kullanıcıyı zaten şikayet ettin.",
                }
            else:
                cid_set.add(reporter_id)
                if rep_ip not in LOCAL_IPS:
                    ip_set.add(rep_ip)
                unique_count = len(cid_set)

                if unique_count < REPORT_BAN_THRESHOLD:
                    ack_payload = {
                        "type": "report_ack",
                        "target_client_id": target_id,
                        "duplicate": False,
                        "banned": False,
                        "report_count": unique_count,
                        "threshold": REPORT_BAN_THRESHOLD,
                        "message": "Şikayetin alındı.",
                    }
                else:
                    target_nick = target.nickname
                    target_ip = target.ip_address
                    expires_at = now + timedelta(seconds=TEMP_BAN_DURATION_SECONDS)
                    self.banned_client_ids[target_id] = expires_at
                    norm_nick = normalize_nickname(target_nick)
                    if norm_nick:
                        self.banned_nicknames[norm_nick] = expires_at
                    if target_ip not in LOCAL_IPS:
                        self.banned_ips[target_ip] = expires_at

                    self.reports_by_cid.pop(target_id, None)
                    self.reports_by_ip.pop(target_id, None)
                    ws_kick, stood_ev, left_ev = await self._kick_player_locked(
                        target_id, "TEMP_BANNED", BANNED_MESSAGE, now
                    )
                    self.pending_kick_notices.pop(target_id, None)
                    ban_msg = f"{target_nick} topluluk şikayetleri nedeniyle uzaklaştırıldı."
                    ack_payload = {
                        "type": "report_ack",
                        "target_client_id": target_id,
                        "duplicate": False,
                        "banned": True,
                        "message": ban_msg,
                    }
                    ban_notice = {
                        "type": "system_notice",
                        "code": "COMMUNITY_BAN",
                        "target_client_id": target_id,
                        "target_nickname": target_nick,
                        "message": ban_msg,
                    }

        if ack_payload is not None:
            await self.send_personal(websocket, ack_payload)
        if ws_kick is not None:
            await self.send_personal(
                ws_kick,
                {
                    "type": "banned",
                    "code": "TEMP_BANNED",
                    "message": BANNED_MESSAGE,
                },
            )
            with contextlib.suppress(Exception):
                await ws_kick.close(code=4001, reason="Geçici uzaklaştırma.")
        if stood_ev is not None:
            await self.broadcast(stood_ev)
        if left_ev is not None:
            await self.broadcast(left_ev)
        if ban_notice is not None:
            await self.broadcast(ban_notice)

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
            player.last_activity_at = db.utc_now()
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
            player.last_activity_at = db.utc_now()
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
        duration_minutes = clamp_study_minutes(data.get("duration_minutes"))
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            player.last_activity_at = now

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
                        "study_ends_at": db.to_utc_iso(player.study_ends_at),
                        "grace_ends_at": db.to_utc_iso(player.grace_ends_at),
                        "duration_minutes": player.study_duration_minutes,
                        "in_study_grace": player.in_study_grace,
                        "on_break": False,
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

            if player.order_item and not player.order_paid:
                await self.send_personal(
                    websocket,
                    {
                        "type": "sit_rejected",
                        "code": "UNPAID_ORDER",
                        "message": UNPAID_ORDER_LOCK_MESSAGE,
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

                    study_ends_at = now + timedelta(minutes=duration_minutes)
                    grace_ends_at = study_ends_at + timedelta(seconds=STUDY_GRACE_SECONDS)
                    existing_active = await session.get(db.ActiveSession, client_id)
                    if existing_active is None:
                        existing_active = db.ActiveSession(
                            client_id=client_id,
                            seat_id=seat_id,
                            started_at=now,
                            study_ends_at=study_ends_at,
                            grace_ends_at=grace_ends_at,
                            is_studying=True,
                        )
                        session.add(existing_active)
                    else:
                        existing_active.seat_id = seat_id
                        existing_active.started_at = now
                        existing_active.study_ends_at = study_ends_at
                        existing_active.grace_ends_at = grace_ends_at
                        existing_active.is_studying = True

                    user = await session.get(db.User, client_id)
                    if user is not None:
                        user.last_seen = now
                    await session.commit()

                player.is_studying = True
                player.seat_id = seat.seat_id
                player.study_started_at = now
                player.study_ends_at = study_ends_at
                player.study_duration_minutes = duration_minutes
                player.in_study_grace = False
                player.grace_ends_at = grace_ends_at
                player.on_break = False
                player.break_started_at = None
                player.break_ends_at = None
                player.break_warned_1min = False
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
                "study_ends_at": db.to_utc_iso(study_ends_at),
                "grace_ends_at": db.to_utc_iso(grace_ends_at),
                "duration_minutes": duration_minutes,
                "in_study_grace": False,
                "on_break": False,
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
            study_cap = db.ensure_utc(
                player.study_ends_at
                or (getattr(active, "study_ends_at", None) if active is not None else None)
            )
            if started_at is not None:
                cap_end = study_cap or (started_at + timedelta(seconds=MAX_STUDY_SECONDS))
                ended_at = max(started_at, min(now, cap_end))
                raw_duration = int((ended_at - started_at).total_seconds())
                duration_seconds = max(0, min(MAX_STUDY_SECONDS, raw_duration))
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
        player.study_ends_at = None
        player.study_duration_minutes = 0
        player.in_study_grace = False
        player.grace_ends_at = None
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
            player.last_activity_at = now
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

    async def handle_start_break(
        self, websocket: WebSocket, client_id: str, data: dict[str, Any] | None = None
    ) -> None:
        """Transition a studying player into break mode, stand them up, and start break timer."""
        now = db.utc_now()
        payload_data = data or {}
        action_seq = payload_data.get("action_seq")
        break_minutes = clamp_break_minutes(payload_data.get("break_minutes"))

        event: dict[str, Any] | None = None
        async with self._lock:
            player = self.players.get(client_id)
            if player is None:
                return
            if not player.is_studying:
                await self.send_personal(
                    websocket,
                    {
                        "type": "error",
                        "message": "Mola başlatmak için bir masada çalışıyor olmalısın.",
                    },
                )
                return

            stood_info = await self._finish_study_session_locked(player, now, reason="break")
            break_ends = now + timedelta(minutes=break_minutes)
            player.on_break = True
            player.break_started_at = now
            player.break_ends_at = break_ends
            player.break_warned_1min = False
            player.last_activity_at = now

            event = {
                "type": "player_break_started",
                "client_id": client_id,
                "x": round(player.x, 1),
                "y": round(player.y, 1),
                "dir": player.dir,
                "duration_seconds": stood_info["duration_seconds"] if stood_info else 0,
                "total_study_seconds": player.total_study_seconds,
                "break_minutes": break_minutes,
                "break_ends_at": db.to_utc_iso(break_ends),
                "server_time": db.to_utc_iso(now),
                "counts": self.get_counts(),
                "action_seq": action_seq,
            }

        if event is not None:
            await self.broadcast(event)

    def _start_game_match_locked(self, game_id: str, now: datetime) -> None:
        """Start an interactive billiards or 7-round foosball match. Caller holds _lock."""
        gt = GAME_TABLES.get(game_id)
        if gt is None:
            return
        if gt.kind == "billiards":
            self._start_billiards_match_locked(game_id, now)
        else:
            self._start_foosball_match_locked(game_id, now)

    def _cancel_match_task_locked(self, match: GameMatchState) -> None:
        """Cancel pending match timer task unless it is the currently running task."""
        if match.task is not None and match.task is not asyncio.current_task():
            match.task.cancel()
        match.task = None

    def _start_billiards_match_locked(self, game_id: str, now: datetime) -> None:
        """Initialize 5-ball turn-based billiards match and 4s AFK shot timer."""
        match = self.game_matches.get(game_id)
        if match is None:
            return
        self._cancel_match_task_locked(match)
        match.match_id += 1
        match.active = True
        match.phase = "playing"
        match.started_at = now
        match.score_a = 0
        match.score_b = 0
        match.total_balls = BILLIARDS_TOTAL_BALLS
        colored_balls = list(BILLIARDS_COLORED_BALL_IDS)
        random.shuffle(colored_balls)
        match.remaining_balls = colored_balls + [BILLIARDS_BLACK_BALL_ID]
        match.last_shot = None
        match.round_num = 0
        match.taps_a = 0
        match.taps_b = 0
        self._schedule_billiards_turn_timer_locked(game_id, now)

    def _schedule_billiards_turn_timer_locked(self, game_id: str, now: datetime) -> None:
        """Arm the 4-second auto-shot fallback timer for the current billiards turn."""
        match = self.game_matches.get(game_id)
        if match is None:
            return
        self._cancel_match_task_locked(match)
        match.ends_at = now + timedelta(seconds=BILLIARDS_TURN_TIMEOUT_SECONDS)
        expected_seq = match.shot_seq
        match.task = asyncio.create_task(
            self._billiards_turn_timeout(
                game_id, expected_seq, BILLIARDS_TURN_TIMEOUT_SECONDS
            ),
            name=f"ekol-billiards-turn-{game_id}-{expected_seq}",
        )

    def _execute_billiards_shot_locked(
        self,
        game_id: str,
        shooter: PlayerState,
        now: datetime,
        auto: bool = False,
    ) -> dict[str, Any] | None:
        """Pocket 1 billiard ball for shooter's team, advance turn, or schedule match end."""
        match = self.game_matches.get(game_id)
        gt = GAME_TABLES.get(game_id)
        if match is None or gt is None or not match.remaining_balls:
            return None

        if len(match.remaining_balls) > 1 and match.remaining_balls[0] == BILLIARDS_BLACK_BALL_ID:
            ball_id = match.remaining_balls.pop(1)
        else:
            ball_id = match.remaining_balls.pop(0)
        pocket_index = random.randint(0, 5)
        shooter_team = get_slot_team(gt, shooter.game_slot)
        participants = [p for p in self.players.values() if p.game_id == game_id]
        has_team_a = any(get_slot_team(gt, p.game_slot) == "A" for p in participants)
        has_team_b = any(get_slot_team(gt, p.game_slot) == "B" for p in participants)
        if has_team_a and has_team_b:
            scoring_team = random.choice(["A", "B"])
        else:
            scoring_team = shooter_team
        if scoring_team == "A":
            match.score_a += 1
        else:
            match.score_b += 1

        match.shot_seq += 1
        shot_info = {
            "shot_seq": match.shot_seq,
            "ball_id": ball_id,
            "pocket_index": pocket_index,
            "shooter_id": shooter.client_id,
            "shooter_nickname": shooter.nickname,
            "team": shooter_team,
            "scoring_team": scoring_team,
            "auto": auto,
            "shot_at": db.to_utc_iso(now),
        }
        match.last_shot = shot_info

        self._cancel_match_task_locked(match)

        if not match.remaining_balls:
            match.phase = "finishing"
            match.ends_at = now + timedelta(seconds=BILLIARDS_FINISH_DELAY_SECONDS)
            expected_seq = match.shot_seq
            match.task = asyncio.create_task(
                self._finish_billiards_match_after(
                    game_id, expected_seq, BILLIARDS_FINISH_DELAY_SECONDS
                ),
                name=f"ekol-billiards-end-{game_id}-{expected_seq}",
            )
        else:
            if match.turn_order:
                match.turn_index = (match.turn_index + 1) % len(match.turn_order)
            self._schedule_billiards_turn_timer_locked(game_id, now)

        return {
            "type": "game_action_fx",
            "game_id": game_id,
            "kind": "billiards_shot",
            "actor_id": shooter.client_id,
            "actor_nickname": shooter.nickname,
            "team": shooter_team,
            "scoring_team": scoring_team,
            "ball_id": ball_id,
            "pocket_index": pocket_index,
            "auto": auto,
            "match": self.get_match_public_dict(game_id),
            "server_time": db.to_utc_iso(now),
        }

    async def _billiards_turn_timeout(
        self, game_id: str, expected_seq: int, delay_seconds: float
    ) -> None:
        """Auto-shoot one ball if active billiards player is AFK for 4 seconds."""
        try:
            await asyncio.sleep(delay_seconds)
        except asyncio.CancelledError:
            return

        payload: dict[str, Any] | None = None
        now = db.utc_now()
        async with self._lock:
            match = self.game_matches.get(game_id)
            if (
                match is None
                or not match.active
                or match.phase != "playing"
                or match.shot_seq != expected_seq
                or not match.remaining_balls
            ):
                return
            active_order = [
                cid
                for cid in match.turn_order
                if (p := self.players.get(cid)) is not None and p.game_id == game_id
            ]
            match.turn_order = active_order
            if not active_order:
                return
            match.turn_index %= len(active_order)
            shooter = self.players.get(active_order[match.turn_index])
            if shooter is None:
                return
            payload = self._execute_billiards_shot_locked(game_id, shooter, now, auto=True)

        if payload is not None:
            await self.broadcast(payload)

    async def _finish_billiards_match_after(
        self, game_id: str, expected_seq: int, delay_seconds: float
    ) -> None:
        """Conclude 5-ball billiards match after final pocket animation and announce team."""
        try:
            await asyncio.sleep(delay_seconds)
        except asyncio.CancelledError:
            return

        payload: dict[str, Any] | None = None
        async with self._lock:
            match = self.game_matches.get(game_id)
            gt = GAME_TABLES.get(game_id)
            if match is None or gt is None or not match.active or match.shot_seq != expected_seq:
                return
            match.active = False
            match.phase = "idle"
            match.started_at = None
            match.ends_at = None
            match.task = None

            participants = [
                p for p in self.players.values() if p.game_id == game_id
            ]
            if participants:
                team_a = [p for p in participants if get_slot_team(gt, p.game_slot) == "A"]
                team_b = [p for p in participants if get_slot_team(gt, p.game_slot) == "B"]
                if team_a and not team_b:
                    winning_team = "A"
                    winners = team_a
                elif team_b and not team_a:
                    winning_team = "B"
                    winners = team_b
                elif match.score_a > match.score_b:
                    winning_team = "A"
                    winners = team_a
                elif match.score_b > match.score_a:
                    winning_team = "B"
                    winners = team_b
                else:
                    winning_team = random.choice(["A", "B"])
                    winners = team_a if winning_team == "A" else team_b

                winner_text = f"{_format_team_names(winners)} kazandı!"
                payload = {
                    "type": "game_match_ended",
                    "game_id": game_id,
                    "label": gt.label,
                    "winning_team": winning_team,
                    "score_a": match.score_a,
                    "score_b": match.score_b,
                    "winners": [
                        {"client_id": p.client_id, "nickname": p.nickname}
                        for p in winners
                    ],
                    "message": winner_text,
                    "match": self.get_match_public_dict(game_id),
                }

        if payload is not None:
            await self.broadcast(payload)

    def _start_foosball_match_locked(self, game_id: str, now: datetime) -> None:
        """Initialize 7-round interactive foosball match loop. Caller holds _lock."""
        match = self.game_matches.get(game_id)
        if match is None:
            return
        if match.task is not None:
            match.task.cancel()
            match.task = None
        match.match_id += 1
        match.active = True
        match.phase = "round"
        match.started_at = now
        match.round_num = 1
        match.total_rounds = FOOSBALL_TOTAL_ROUNDS
        match.score_a = 0
        match.score_b = 0
        match.taps_a = 0
        match.taps_b = 0
        match.last_goal_team = None
        match.last_goal_round = 0
        match.ends_at = now + timedelta(seconds=FOOSBALL_ROUND_DURATION_SECONDS)
        match.task = asyncio.create_task(
            self._run_foosball_match_loop(game_id),
            name=f"ekol-foosball-{game_id}",
        )

    async def _run_foosball_match_loop(self, game_id: str) -> None:
        """Drive 7 rounds of tap-to-spin foosball with 1 goal per round."""
        try:
            for round_idx in range(1, FOOSBALL_TOTAL_ROUNDS + 1):
                await asyncio.sleep(FOOSBALL_ROUND_DURATION_SECONDS)

                goal_payload: dict[str, Any] | None = None
                now = db.utc_now()
                async with self._lock:
                    match = self.game_matches.get(game_id)
                    gt = GAME_TABLES.get(game_id)
                    if match is None or gt is None or not match.active:
                        return
                    participants = [
                        p for p in self.players.values() if p.game_id == game_id
                    ]
                    if not participants:
                        return

                    # True 50/50 random Red (Team A) vs Blue (Team B) goal every round
                    scorer = random.choice(["A", "B"])

                    if scorer == "A":
                        match.score_a += 1
                    else:
                        match.score_b += 1

                    match.phase = "goal"
                    match.last_goal_team = scorer
                    match.last_goal_round = round_idx
                    match.ends_at = now + timedelta(seconds=FOOSBALL_GOAL_CELEBRATION_SECONDS)
                    goal_payload = {
                        "type": "foosball_goal",
                        "game_id": game_id,
                        "round_num": round_idx,
                        "total_rounds": FOOSBALL_TOTAL_ROUNDS,
                        "scorer_team": scorer,
                        "score_a": match.score_a,
                        "score_b": match.score_b,
                        "match": self.get_match_public_dict(game_id),
                        "server_time": db.to_utc_iso(now),
                    }

                if goal_payload is not None:
                    await self.broadcast(goal_payload)

                await asyncio.sleep(FOOSBALL_GOAL_CELEBRATION_SECONDS)

                if round_idx < FOOSBALL_TOTAL_ROUNDS:
                    next_payload: dict[str, Any] | None = None
                    next_now = db.utc_now()
                    async with self._lock:
                        match = self.game_matches.get(game_id)
                        if match is None or not match.active:
                            return
                        if not any(p.game_id == game_id for p in self.players.values()):
                            return
                        match.round_num = round_idx + 1
                        match.phase = "round"
                        match.taps_a = 0
                        match.taps_b = 0
                        match.ends_at = next_now + timedelta(
                            seconds=FOOSBALL_ROUND_DURATION_SECONDS
                        )
                        next_payload = {
                            "type": "foosball_round_started",
                            "game_id": game_id,
                            "round_num": match.round_num,
                            "total_rounds": FOOSBALL_TOTAL_ROUNDS,
                            "match": self.get_match_public_dict(game_id),
                            "server_time": db.to_utc_iso(next_now),
                        }
                    if next_payload is not None:
                        await self.broadcast(next_payload)

            end_payload: dict[str, Any] | None = None
            async with self._lock:
                match = self.game_matches.get(game_id)
                gt = GAME_TABLES.get(game_id)
                if match is None or gt is None or not match.active:
                    return
                match.active = False
                match.phase = "idle"
                match.started_at = None
                match.ends_at = None
                match.task = None

                participants = [
                    p for p in self.players.values() if p.game_id == game_id
                ]
                if participants:
                    team_a = [p for p in participants if get_slot_team(gt, p.game_slot) == "A"]
                    team_b = [p for p in participants if get_slot_team(gt, p.game_slot) == "B"]
                    winning_team = "A" if match.score_a >= match.score_b else "B"
                    winners = team_a if winning_team == "A" else team_b
                    if not winners:
                        winning_team = "B" if team_b else "A"
                        winners = team_b if team_b else team_a
                    win_s = max(match.score_a, match.score_b)
                    lose_s = min(match.score_a, match.score_b)
                    winner_text = f"{_format_team_names(winners)} {win_s}-{lose_s} kazandı!"
                    end_payload = {
                        "type": "game_match_ended",
                        "game_id": game_id,
                        "label": gt.label,
                        "winning_team": winning_team,
                        "score_a": match.score_a,
                        "score_b": match.score_b,
                        "winners": [
                            {"client_id": p.client_id, "nickname": p.nickname}
                            for p in winners
                        ],
                        "message": winner_text,
                        "match": self.get_match_public_dict(game_id),
                    }

            if end_payload is not None:
                await self.broadcast(end_payload)
        except asyncio.CancelledError:
            return

    def _remove_player_from_match_locked(self, client_id: str, game_id: str) -> None:
        """Remove a player from game match turn_order and reset/cancel timer if needed."""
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
            if match.kind == "billiards" and match.active and match.phase == "playing":
                self._schedule_billiards_turn_timer_locked(game_id, db.utc_now())
        else:
            match.turn_index = 0
            if match.task is not None:
                match.task.cancel()
                match.task = None
            match.active = False
            match.phase = "idle"
            match.started_at = None
            match.ends_at = None
            match.score_a = 0
            match.score_b = 0
            match.remaining_balls.clear()
            match.last_shot = None
            match.round_num = 0
            match.taps_a = 0
            match.taps_b = 0
            match.last_goal_team = None
            match.last_goal_round = 0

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
            if player.order_item and not player.order_paid:
                await self.send_personal(
                    websocket,
                    {
                        "type": "play_rejected",
                        "code": "UNPAID_ORDER",
                        "message": UNPAID_ORDER_LOCK_MESSAGE,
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
            player.last_activity_at = now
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
            player.last_activity_at = db.utc_now()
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
            player.last_activity_at = now
            game_id = player.game_id
            gt = GAME_TABLES.get(game_id)
            match = self.game_matches.get(game_id)
            if gt is None or match is None:
                return

            if client_id not in match.turn_order:
                match.turn_order.append(client_id)

            if gt.kind == "billiards":
                if not match.active:
                    self._start_billiards_match_locked(game_id, now)
                if match.phase != "playing" or not match.remaining_balls:
                    return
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
                payload = self._execute_billiards_shot_locked(
                    game_id, player, now, auto=False
                )
            else:
                if not match.active:
                    self._start_foosball_match_locked(game_id, now)
                if match.phase != "round":
                    return
                team = get_slot_team(gt, player.game_slot)
                if team == "A":
                    match.taps_a += 1
                else:
                    match.taps_b += 1
                match_snapshot = self.get_match_public_dict(game_id)
                payload = {
                    "type": "game_action_fx",
                    "game_id": game_id,
                    "kind": "foosball_spin",
                    "team": team,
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
        """Update player's nickname, avatar, and dual accessories in memory and database."""
        nickname = sanitize_nickname(data.get("nickname"))
        avatar_type = sanitize_avatar(data.get("avatar_type"))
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
            has_ribbon, has_tie = parse_accessories(
                data, fallback_ribbon=player.has_ribbon, fallback_tie=player.has_tie
            )
            acc_str = encode_accessory_db(has_ribbon, has_tie)
            player.nickname = nickname
            player.avatar_type = avatar_type
            player.accessory = acc_str
            player.has_ribbon = has_ribbon
            player.has_tie = has_tie
            player.last_activity_at = now

            async with db.async_session_factory() as session:
                user = await session.get(db.User, client_id)
                if user is not None:
                    user.nickname = nickname
                    user.avatar_type = avatar_type
                    user.accessory = acc_str
                    user.last_seen = now
                    await session.commit()

        await self.broadcast(
            {
                "type": "player_updated",
                "client_id": client_id,
                "nickname": nickname,
                "avatar_type": avatar_type,
                "accessory": acc_str,
                "has_ribbon": has_ribbon,
                "has_tie": has_tie,
                "accessories": accessories_list(has_ribbon, has_tie),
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

    async def _kick_player_locked(
        self, cid: str, code: str, message: str, now: datetime
    ) -> tuple[WebSocket | None, dict[str, Any] | None, dict[str, Any]]:
        """Remove a player from EKOL due to grace/break/idle expiration. Caller holds _lock."""
        eat_task = self._eating_tasks.pop(cid, None)
        if eat_task is not None:
            eat_task.cancel()

        player = self.players.get(cid)
        stood_event: dict[str, Any] | None = None
        if player is not None:
            if player.is_studying:
                stood_event = await self._finish_study_session_locked(player, now, reason="kicked")
            if player.game_id:
                gid = player.game_id
                player.game_id = None
                player.game_slot = None
                self._remove_player_from_match_locked(cid, gid)
            self.players.pop(cid, None)

        self.dirty_positions.discard(cid)
        ws_to_kick = self.sockets.pop(cid, None)
        if ws_to_kick is None:
            self.pending_kick_notices[cid] = {"code": code, "message": message}
        left_event = {
            "type": "player_left",
            "client_id": cid,
            "counts": self.get_counts(),
        }
        return ws_to_kick, stood_event, left_event

    async def run_cleanup_tick(self, now: datetime | None = None) -> None:
        """Enforce study grace, break expiry/warning, idle kick, and 12s walker cleanup."""
        current_time = now or db.utc_now()
        stood_events: list[dict[str, Any]] = []
        left_events: list[dict[str, Any]] = []
        broadcast_events: list[dict[str, Any]] = []
        personal_notices: list[tuple[WebSocket, dict[str, Any]]] = []
        kicks_to_deliver: list[tuple[WebSocket, dict[str, str]]] = []

        async with self._lock:
            for cid in list(self.players.keys()):
                player = self.players.get(cid)
                if player is None:
                    continue

                # 1. Study countdown end -> enter 30-min grace period & auto-kick on expiry
                if player.is_studying:
                    started = db.ensure_utc(player.study_started_at) or current_time
                    study_ends = db.ensure_utc(player.study_ends_at) or (
                        started + timedelta(seconds=MAX_STUDY_SECONDS)
                    )
                    grace_ends = db.ensure_utc(player.grace_ends_at) or (
                        study_ends + timedelta(seconds=STUDY_GRACE_SECONDS)
                    )

                    if current_time >= grace_ends:
                        ws_kick, stood_ev, left_ev = await self._kick_player_locked(
                            cid,
                            "GRACE_EXPIRED",
                            "30 dakika boyunca mola başlatmadığın için EKOL'den çıkarıldın.",
                            current_time,
                        )
                        if stood_ev is not None:
                            stood_events.append(stood_ev)
                        left_events.append(left_ev)
                        if ws_kick is not None:
                            kicks_to_deliver.append(
                                (
                                    ws_kick,
                                    {
                                        "type": "kicked",
                                        "code": "GRACE_EXPIRED",
                                        "message": "30 dakika boyunca mola başlatmadığın için EKOL'den çıkarıldın.",
                                    },
                                )
                            )
                        continue

                    if current_time >= study_ends and not player.in_study_grace:
                        player.in_study_grace = True
                        player.grace_ends_at = grace_ends
                        broadcast_events.append(
                            {
                                "type": "study_time_up",
                                "client_id": cid,
                                "study_ends_at": db.to_utc_iso(study_ends),
                                "grace_ends_at": db.to_utc_iso(grace_ends),
                                "server_time": db.to_utc_iso(current_time),
                            }
                        )
                    continue

                # 2. Active Break -> 1-min warning & auto-kick if break ends without sitting back down
                if player.on_break and player.break_ends_at is not None:
                    break_ends = db.ensure_utc(player.break_ends_at) or current_time
                    if current_time >= break_ends:
                        ws_kick, stood_ev, left_ev = await self._kick_player_locked(
                            cid,
                            "BREAK_EXPIRED",
                            "Mola süren bittiği halde masaya oturmadığın için EKOL'den çıkarıldın.",
                            current_time,
                        )
                        if stood_ev is not None:
                            stood_events.append(stood_ev)
                        left_events.append(left_ev)
                        if ws_kick is not None:
                            kicks_to_deliver.append(
                                (
                                    ws_kick,
                                    {
                                        "type": "kicked",
                                        "code": "BREAK_EXPIRED",
                                        "message": "Mola süren bittiği halde masaya oturmadığın için EKOL'den çıkarıldın.",
                                    },
                                )
                            )
                        continue

                    rem_break = (break_ends - current_time).total_seconds()
                    if rem_break <= BREAK_WARNING_SECONDS and not player.break_warned_1min:
                        player.break_warned_1min = True
                        ws_target = self.sockets.get(cid)
                        if ws_target is not None:
                            personal_notices.append(
                                (
                                    ws_target,
                                    {
                                        "type": "break_warning",
                                        "message": "Molan bitmek üzere! Masaya oturmayı unutma.",
                                        "break_ends_at": db.to_utc_iso(break_ends),
                                    },
                                )
                            )
                    continue

                # 3. Remove disconnected walking/free-roam players after 12s
                if (
                    not player.connected
                    and not player.is_studying
                    and not player.on_break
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
                    continue

                # 4. Kick idle free-roam players after 15 minutes of zero activity
                if (
                    not player.is_studying
                    and not player.on_break
                    and not player.is_eating
                    and player.game_id is None
                    and (current_time - player.last_activity_at).total_seconds()
                    >= IDLE_FREE_ROAM_TIMEOUT_SECONDS
                ):
                    ws_kick, stood_ev, left_ev = await self._kick_player_locked(
                        cid,
                        "IDLE_TIMEOUT",
                        "15 dakika boyunca hareketsiz kaldığın için EKOL'den çıkarıldın.",
                        current_time,
                    )
                    if stood_ev is not None:
                        stood_events.append(stood_ev)
                    left_events.append(left_ev)
                    if ws_kick is not None:
                        kicks_to_deliver.append(
                            (
                                ws_kick,
                                {
                                    "type": "kicked",
                                    "code": "IDLE_TIMEOUT",
                                    "message": "15 dakika boyunca hareketsiz kaldığın için EKOL'den çıkarıldın.",
                                },
                            )
                        )

        for ws_target, payload in personal_notices:
            await self.send_personal(ws_target, payload)
        for ev in broadcast_events:
            await self.broadcast(ev)
        for ws_kick, payload in kicks_to_deliver:
            await self.send_personal(ws_kick, payload)
            with contextlib.suppress(Exception):
                await ws_kick.close(code=4001, reason="Oturum süresi doldu.")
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
