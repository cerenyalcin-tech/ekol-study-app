"""Database configuration, async SQLAlchemy models, and Neon/SQLite helpers for EKOL."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    text,
)
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime | None) -> datetime | None:
    """Attach UTC timezone to naive datetimes (e.g., returned by SQLite)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def to_utc_iso(dt: datetime | None) -> str | None:
    """Serialize datetime to an ISO-8601 UTC string with trailing Z."""
    aware = ensure_utc(dt)
    if aware is None:
        return None
    return aware.isoformat().replace("+00:00", "Z")


def normalize_database_url(raw_url: str | None) -> tuple[str, dict[str, Any]]:
    """Normalize DATABASE_URL for asyncpg (Neon.tech) or fall back to local SQLite.

    Strips ``sslmode`` and ``channel_binding`` query parameters because asyncpg
    does not accept them as keyword arguments in the DSN, and configures SSL and
    connection pooling for Neon's serverless scale-to-zero behavior.
    """
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return (
            "sqlite+aiosqlite:///./ekol_local.db",
            {"connect_args": {"check_same_thread": False}},
        )

    if cleaned.startswith("sqlite"):
        return (
            cleaned,
            {"connect_args": {"check_same_thread": False}},
        )

    parsed = urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme in ("postgres", "postgresql", "postgresql+psycopg2", "postgresql+psycopg"):
        scheme = "postgresql+asyncpg"
    elif scheme != "postgresql+asyncpg":
        scheme = "postgresql+asyncpg"

    filtered_params = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=True)
        if k.lower() not in {"sslmode", "channel_binding"}
    ]
    new_query = urlencode(filtered_params)
    normalized_url = urlunsplit(
        (scheme, parsed.netloc, parsed.path, new_query, parsed.fragment)
    )

    engine_kwargs: dict[str, Any] = {
        "connect_args": {"ssl": "require"},
        "pool_pre_ping": True,
        "pool_recycle": 280,
        "pool_size": 5,
        "max_overflow": 10,
    }
    return normalized_url, engine_kwargs


class Base(DeclarativeBase):
    """Declarative base for all EKOL ORM models."""


class User(Base):
    """Registered visitor profile persisted by localStorage client_id."""

    __tablename__ = "users"

    client_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    nickname: Mapped[str] = mapped_column(String(16), nullable=False)
    avatar_type: Mapped[str] = mapped_column(String(16), nullable=False, default="female")
    accessory: Mapped[str] = mapped_column(String(16), nullable=False, default="none")
    total_study_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class ActiveSession(Base):
    """Currently seated / studying user so sessions survive locks and restarts."""

    __tablename__ = "active_sessions"

    client_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.client_id", ondelete="CASCADE"), primary_key=True
    )
    seat_id: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    study_ends_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    grace_ends_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_studying: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class StudyLog(Base):
    """Completed study session history."""

    __tablename__ = "study_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    client_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.client_id", ondelete="CASCADE"), index=True, nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False)


DATABASE_URL, ENGINE_KWARGS = normalize_database_url(os.getenv("DATABASE_URL"))
engine: AsyncEngine = create_async_engine(DATABASE_URL, **ENGINE_KWARGS)
async_session_factory: async_sessionmaker[AsyncSession] = async_sessionmaker(
    engine, expire_on_commit=False
)


def configure_database(raw_url: str | None) -> AsyncEngine:
    """Reconfigure the module-level engine and session factory (used in tests)."""
    global DATABASE_URL, ENGINE_KWARGS, engine, async_session_factory
    DATABASE_URL, ENGINE_KWARGS = normalize_database_url(raw_url)
    engine = create_async_engine(DATABASE_URL, **ENGINE_KWARGS)
    async_session_factory = async_sessionmaker(engine, expire_on_commit=False)
    return engine


async def init_db() -> None:
    """Create database tables if they do not exist yet and run safe column migrations."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if DATABASE_URL.startswith("postgresql"):
            await conn.execute(
                text(
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS "
                    "accessory VARCHAR(16) NOT NULL DEFAULT 'none'"
                )
            )
            await conn.execute(
                text(
                    "ALTER TABLE active_sessions ADD COLUMN IF NOT EXISTS "
                    "study_ends_at TIMESTAMPTZ"
                )
            )
            await conn.execute(
                text(
                    "ALTER TABLE active_sessions ADD COLUMN IF NOT EXISTS "
                    "grace_ends_at TIMESTAMPTZ"
                )
            )
        else:
            cols_result = await conn.execute(text("PRAGMA table_info(users)"))
            col_names = {row[1] for row in cols_result.fetchall()}
            if "accessory" not in col_names:
                await conn.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN "
                        "accessory VARCHAR(16) NOT NULL DEFAULT 'none'"
                    )
                )
            as_cols_result = await conn.execute(text("PRAGMA table_info(active_sessions)"))
            as_col_names = {row[1] for row in as_cols_result.fetchall()}
            if "study_ends_at" not in as_col_names:
                await conn.execute(
                    text("ALTER TABLE active_sessions ADD COLUMN study_ends_at DATETIME")
                )
            if "grace_ends_at" not in as_col_names:
                await conn.execute(
                    text("ALTER TABLE active_sessions ADD COLUMN grace_ends_at DATETIME")
                )
