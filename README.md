# EKOL — Kampüs Çalışma Alanı (2D Pixel-Art Multiplayer PWA)

EKOL is a mobile-first, 16-bit pixel-art multiplayer virtual study cafeteria inspired by a real university engineering cafeteria. All source code and architecture are in English, while 100% of the user-facing UI, notifications, and messages are in natural Turkish.

## Features
- **Zero-Friction Entry:** No login or OAuth. Nickname, avatar (`Kız`, `Erkek`, `Androjen`), and UUID `client_id` are persisted in `localStorage`.
- **Live Single-Room Cafeteria:** Smooth multiplayer movement (~12.5 Hz WebSocket broadcast + client-side `lerp`), Y-sorted 2.5D pixel-art cafeteria with orange pillars, blue lattice canteen wall, Algida-style freezer, illuminated beverage fridges, sunlit windows, and dynamic steaming coffee cups per seated studier.
- **Server-Truth Study Timer & Resilience:** Study durations are computed from the server's UTC `started_at` timestamp, persisted in PostgreSQL/SQLite, and survive mobile screen-locks or server restarts (with an 8-hour safety cap and 15-second ghost cleanup for disconnected walkers).
- **Foreground-Only Lo-Fi Radio:** Built-in 6-track Web Audio API ambient lo-fi synth with scrolling marquee, automatically paused on `visibilitychange`, `pagehide`, and `blur`.
- **PWA & Notifications:** Installable on Android & iOS with `"EKOL'desiniz"` Service Worker notifications while studying.

## Local Development

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

If `DATABASE_URL` is not set, EKOL automatically uses a local SQLite database (`ekol_local.db`) for effortless local testing.

## Deploying to Render.com + Neon.tech

1. **Create a Neon.tech PostgreSQL Database:**
   - Copy the Neon connection string (e.g. `postgresql://user:pass@ep-xxxx.us-east-2.aws.neon.tech/neondb?sslmode=require`).
   - `db.py` automatically rewrites the scheme to `postgresql+asyncpg://`, strips `sslmode` / `channel_binding` query parameters, enforces `ssl="require"`, and sets `pool_pre_ping=True` + `pool_recycle=280` for Neon serverless stability.
2. **Deploy on Render.com:**
   - Connect your repository as a **Web Service** (or use `render.yaml`).
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Environment Variable:** Set `DATABASE_URL` to your Neon PostgreSQL connection string.
3. **Keep-Alive (Optional for Render Free Tier):**
   - Point an external uptime monitor (e.g. UptimeRobot / cron-job.org) to `GET https://<your-app>.onrender.com/health` every 10–14 minutes.

## Running Backend Tests

```bash
pytest -v tests/test_backend.py
```
