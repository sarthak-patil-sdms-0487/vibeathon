# Restaurant Reservations, 3D Tour & Admin

A vibeathon demo: one booking system with three connected interfaces on one backend and one database. All data is synthetic.

- **Customer site** (`/`, `/explore.html`, `/booking.html`): walk through the restaurant in 3D, see which tables are free, get AI seating suggestions, reserve a table, then view, reschedule or cancel the booking.
- **Admin dashboard** (`/admin/`): overview and alerts, reservations, floor management, table-wise billing, financial analytics, predictions, live VLM camera analysis, automation log and an AI manager assistant.
- **Host board** (`/staff/`): the seating board from the first build: seat, finish, walk-ins and phone bookings.

## Run locally
Needs Python 3.10+ (built with 3.12). No other services: the database is a local SQLite file and Three.js is bundled in `frontend/shared/vendor/`.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # optional: AI credentials (see below); empty = simulation mode
python -m backend.db.seed     # reset demo data for today
python -m backend.server      # prints the URLs below
python -m pytest
```

| Page | URL |
|---|---|
| Customer site | http://localhost:4000/ |
| 3D tour | http://localhost:4000/explore.html |
| My booking | http://localhost:4000/booking.html |
| Admin dashboard | http://localhost:4000/admin/ |
| Host board | http://localhost:4000/staff/ |

Set `PORT=5000` (for example) to use another port.

## AI configuration
The VLM (camera analysis) and the LLM (assistant, insights, seating ranking) are independent services in `backend/ai/`. Each is set in `.env`:

```
VLM_API_KEY=      VLM_MODEL=      VLM_BASE_URL=
LLM_API_KEY=      LLM_MODEL=      LLM_BASE_URL=
```

- A service is **live** when its `MODEL` and `BASE_URL` are set. The key may be empty for local model servers. Restart the server after editing `.env`.
- Requests use the OpenAI-compatible Chat Completions format: `POST {BASE_URL}/chat/completions`, Bearer key, and images as data URLs for the VLM. A provider with another format needs a small adapter in `backend/ai/client.py`.
- Without settings, or if a provider call fails, the app runs in **simulation mode**. It uses rule-based answers and camera scans built from live floor data, and is labelled "Simulation" in the UI. Nothing is blocked.
- `GET /api/ai/status` shows each service's mode and model. Keys are never returned.
- Tested with Gemini 3.1 Flash-Lite: `*_MODEL=gemini-3.1-flash-lite`, `*_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, and a Gemini API key.

## Demo workflow
Reset first with `python -m backend.db.seed`. Open the 3D tour and the admin dashboard side by side.

1. **3D booking:** pick a date, time and guests. Tables turn green (available), amber (reserved), red (occupied) or grey (unavailable). Click a green table, enter a name and phone, and reserve. You get a code, the table turns amber, and the booking appears in Admin → Reservations and on the host board.
2. **No double bookings:** booking the same table and time again is refused with the nearest free times.
3. **Look around:** Orbit / Walk / Top-down, Ground / First floor. Walk with WASD or arrow keys, drag to look, and take the stairs on the left up to the lounge and balcony.
4. **AI suggestions:** choose "Outdoors" and press Suggest; the balcony tables are ranked with reasons.
5. **Reschedule / cancel:** *My booking* with the code and the last 4 phone digits → change date, time or guests, or cancel.
6. **Admin:** seat the guest in Reservations → Billing: add dishes, pay → Analytics shows revenue, costs and profit by table and floor. Live VLM: run a simulated scan or upload a photo; tables that need cleaning are marked automatically (if auto-apply is on), the host board shows *Needs cleaning* and walk-ins skip them. Ask the assistant "Which tables are free?".

## Project structure
```
backend/            Python (Flask)
  app.py            builds the app and services; serves the frontend
  config.py         opening hours, hold time, floors, costs; reads .env
  routes/           guest.py, staff.py, admin.py (API)
  services/         bookings, floor, billing, analytics, operations (alerts, wait times, forecasts),
                    seating (ranking), ai_ops (VLM scans, assistant, insights), activity (log, settings)
  ai/               settings, provider-neutral client, llm.py, vlm.py
  db/               schema.sql (+ automatic migration of older databases), synthetic seed data
frontend/
  guest/            customer site, 3D tour (explore.*), my booking
  admin/            admin dashboard (one module per section in views/)
  staff/            host board
  shared/           styles, fetch helpers, vendored Three.js r187 (MIT)
tests/              pytest (119 tests)
docs/phases/        build phases; phase-8 lists the new API endpoints
```

## Assumptions
- One restaurant, two floors, 14 tables (2–8 seats). The demo data has T14 out of service. Every booking holds its table for 90 minutes; tables are never combined.
- A guest picking a table in 3D may leave at most 2 seats empty; bigger tables are kept for bigger groups. Guests see table positions and colours, never other guests' details.
- Profit = revenue before tax − food cost per dish − $6 labour per guest − $4 overhead per seating. Tax is 8%. All are set in `backend/config.py`.
- Forecasts and wait times are rule-based estimates from 28 days of synthetic history and today's bookings.
- Admin and host pages have no login in this local demo; a real deployment would need one. Confirmations are shown on screen (no email or SMS).
- One SQLite file behind a lock: right for one restaurant, not for many sites.
