# EKOL

A mobile-first multiplayer 2D pixel-art virtual study hall and campus cafeteria PWA built with FastAPI, HTML5 Canvas, and WebSockets. The codebase is in English while the user-facing interface, prompts, and notifications are in Turkish.

**Live Demo:** https://ekol-study-app.onrender.com

## Key Features

- **Real-Time WebSocket Multiplayer:** Single shared cafeteria room with client-side movement authority, smooth peer interpolation, axis-separated collision sliding, and case-insensitive unique nicknames (including Turkish `I`/`ı` and `İ`/`i` normalization).
- **92 Interactive Study Seats & Structured Timers:** 23 four-seat tables (`2-facing-2`) with server-authoritative study and break countdowns configured via scrollable wheel pickers (5 min–2 h study, 1–30 min break), dynamic steaming coffee cups per seated studier, Service Worker notifications, and automatic seat/idle cleanup.
- **Short-Message Chat:** Collapsible chat widget capped at 10 words per message, rendered both in the chat log and as temporary pixel speech bubbles above players on the canvas.
- **Canteen Order–Pay–Eat Flow:** Order items (`0 TL`) from the kitchen window, pay at the bottom cashier counter, and eat at any study table before starting a study session.
- **Billiards & Foosball Mini-Games:** Interactive billiards (`Bilardo`) and foosball (`Langırt`) tables for up to 4 players per table with synchronized animations, ball-pocketing sequences, and team winner announcements.
- **Foreground-Only Lo-Fi Radio:** Built-in lo-fi audio player unlocked cleanly on mobile Safari/Chrome user gestures and paused automatically when the app goes to the background or the screen locks.
- **Zero-Auth Character Setup:** Persistent UUID `client_id`, nickname, 3 character bases with backpacks, and combinable `Kurdele` / `Kravat` accessories synced across clients.

## Tech Stack

- **Backend:** Python 3.12, FastAPI, Uvicorn, WebSockets, SQLAlchemy (async) + `asyncpg`
- **Database:** PostgreSQL on Neon.tech (with automatic local SQLite fallback via `aiosqlite` when `DATABASE_URL` is unset)
- **Frontend:** Vanilla JavaScript, HTML5 Canvas (procedural 16-bit pixel-art sprites), CSS, PWA (`manifest.json` + Service Worker)
- **Deployment:** Render.com (`render.yaml`, `GET /health` keep-alive endpoint)

## Local Development

1. Clone the repository:
   ```bash
   git clone https://github.com/cerenyalcin-tech/ekol-study-app.git
   cd ekol-study-app
   ```
2. Install dependencies inside a Python virtual environment:
   ```bash
   python -m venv .venv
   # Windows: .venv\Scripts\activate
   # macOS / Linux: source .venv/bin/activate
   pip install -r requirements.txt
   ```
3. Optional database configuration: copy `.env.example` to `.env` and set `DATABASE_URL` for PostgreSQL/Neon, or skip this step to use local SQLite (`ekol_local.db`) automatically.
4. Start the server and run tests:
   ```bash
   uvicorn main:app --reload
   # Open http://127.0.0.1:8000
   ```
   ```bash
   pytest
   ```
