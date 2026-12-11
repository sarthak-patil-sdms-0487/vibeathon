# Prompts

The prompts I sent during the vibeathon, copied exactly. For each one, the
design decision and the verification result are kept separate from the
prompt text.

---

## Prompt 1: Starter prompt (plan)

### Prompt
```text
Act as my coding partner for a solo, 90-minute Stark Vibeathon. I will
make the final design decisions and present the solution. We are starting
from a fresh project. The app must run on my own system. Use synthetic
data where examples are needed. Do not use client data or company code.

PROBLEM STATEMENT
Design a solution to improve restaurant table reservations and seating management.

Before writing code, give me a brief plan I can review in two minutes:

1. Explain the problem in plain language. Identify the intended user,
   their main workflow, and what a successful result looks like.
2. Separate explicit requirements from assumptions. Ask at most two
   questions, and only if the answers would materially change the build.
   For smaller ambiguities, state your assumption and proceed with the plan.
3. Propose a minimum working solution that covers the required workflow
   from start to finish. List up to three acceptance checks, including
   one meaningful edge case.
4. Recommend the simplest stack that fits the problem and runs locally.
   Explain one important design trade-off and why your choice fits the
   90-minute limit. Include an external service only if the task needs it.
5. Give me a short build order with time checkpoints. Reserve the last
   15 minutes for a clean local run, demo rehearsal, and Git submission.
   Suggest one usability improvement to add after the core checks pass.

Wait for me to say BUILD before creating or editing files. After that,
implement the core workflow in small steps. Run the relevant checks
when you have terminal access and report the actual result. If you
cannot run a check, give me the exact command to run.

Keep the README brief. Include local setup, the demo workflow, and any
important assumptions. Keep a PROMPTS.md with the actual prompts I send
that are used for the submission, including this starter prompt. Record
the design decision and verification result separately from the prompt text.
```

### Design decision
- Stack: Node 22 + Express + built-in `node:sqlite` + plain HTML/JS, tests with `node --test`. No external services.
- Trade-off: no frontend framework and no build step, so the booking rules can be tested directly within the 90 minutes.
- Rules: every booking holds its table for 90 minutes (end-exclusive), the smallest table that fits is picked, and tables are never combined.
- Three acceptance checks set: full flow, last-table/overlap edge case, walk-in protection.

### Verification result
- No code yet (plan only). Environment checked: Node v22.23.1, npm 10.9.8, Python 3.12.3, git 2.43.0. `node:sqlite` loads, and the npm registry can be reached.

---

## Prompt 2: Scope: guest and staff sides

### Prompt
```text
it should based on both side staff and the client to it should not be on the bases of staff only we have to make the hole eco system that is well connected to each other
```

### Design decision
- Two connected sides on one backend and one database: a guest site (book, booking code, check status, cancel) and a staff board (tables, status buttons, walk-ins, phone bookings).
- Guests see open times only, never other guests or the table layout. They look up a booking with the code plus the last 4 phone digits.
- The staff board refreshes every 5 seconds instead of using a live connection: simpler, and good enough for one restaurant.
- Cut to fit the time: editing a booking in place, email/SMS, staff login.
- Acceptance checks revised: full connected flow, last table (guest vs walk-in), guest cancel frees the table.
- Usability extra: a guest "Running 15 min late" button that flags the booking on the staff board.

### Verification result
- None (plan change only).

---

## Prompt 3: Build the structure first

### Prompt
```text
we well set git in last lets start with the structure first then we well move  one by one make the proper structure of the project frontend and make each phase a proper management and folder that well add the points to the project and make first build the structure
```

### Design decision
- Git setup moved to the final phase (your decision).
- Folders: `backend/` (routes, services, db), `frontend/` (guest, staff, shared), `tests/`, `docs/phases/`.
- Each phase has its own file in `docs/phases/` with its points, what "done" means, and its verification result. `docs/phases/README.md` tracks status.
- Pages use absolute asset paths (`/shared/...`) so `/staff` and `/staff/` both work.
- Default port changed to 4000, because 3000 is taken by another app on this machine.

### Verification result
- `npm test`: 10 tests, 10 pass, 0 fail (health check, JSON 404, guest pages, staff page with and without trailing slash, shared CSS/JS).
- `npm start`: prints the guest and staff URLs on port 4000. `curl`: `/`, `/booking.html`, `/staff/`, `/shared/styles.css`, `/api/health` → 200; `/staff` → 301 to `/staff/`; `/api/nope` → 404.
- Found: port 3000 is already used by another app on this machine, so the default port is now 4000 (override with `PORT=...`).

---

## Prompt 4: Start Phase 1

### Prompt
```text
Start Phase 1
```

### Design decision
- Tests first for every rule, then the code. Times are stored as minutes after midnight so overlap checks are simple comparisons.
- Smallest table that fits wins. Ties go to the lower table number. Only `booked` and `seated` block a table. The 90-minute hold is end-exclusive (20:30 can follow 19:00).
- When a time is full, the 3 closest open times are offered (ties go to the earlier time), shown in time order.
- Synthetic seed data: 10 tables and 9 evening bookings using fake names and 555-01xx numbers. T9 is left as the only free 6-seat table at 19:00 so the edge case can be shown live. `RSV-DEMO` (phone ending 0101) is the lookup example.
- Known gap moved to Phase 2: a seated party that overstays 90 minutes must keep blocking its table.

### Verification result
- RED: 22 new tests failed with "not implemented" before any code was written.
- GREEN: `npm test` → 32 tests, 32 pass, 0 fail, no warnings.
- `npm run seed` run twice → 10 tables, 9 bookings (no duplicates).

---

## Prompt 5: Start Phase 2

### Prompt
```text
Start Phase 2
```

### Design decision
- API tests written first: all 3 acceptance checks end to end, plus guest privacy, input checks, walk-ins, the overstay gap and status rules.
- Paused before any API code because of Prompt 6.

### Verification result
- None (tests written, not run; set aside for the Python port).

---

## Prompt 6: Switch the backend to Python

### Prompt
```text
i want code my backend in python reorrect that think before building phase 2
```

### Design decision
- Backend rebuilt in **Python: Flask + built-in `sqlite3` + pytest**. Flask is the smallest web framework that serves both the API and the static frontend, and the database still needs no install.
- Same rules, schema, seed data and port (4000). Frontend unchanged (plain HTML/CSS/JS).
- Node files removed (`package.json`, `node_modules`, `.js` backend and tests). The Phase 2 API tests will be rewritten in pytest when Phase 2 starts.
- Run with `python -m backend.server`; test with `python -m pytest`; seed with `python -m backend.db.seed`.

### Verification result
- Tests first: the run failed with `No module named 'backend.app'` before the port.
- After the port: `python -m pytest -q -W error` → 38 passed, no warnings. (One test-only `ResourceWarning`, an unclosed file in the smoke tests, was found and fixed.)
- `python -m backend.db.seed` run twice → 10 tables, 9 bookings.
- Live server: all pages 200, `/staff` → 301, `.js` served as `text/javascript`, `/api/nope` → JSON 404.

---

## Prompt 7: Start Phase 2 (Python)

### Prompt
```text
Start Phase 2
```

### Design decision
- API tests rewritten in pytest first, with a test clock fixed at 15:00 on the demo day: all 3 acceptance checks, plus guest privacy, input checks, walk-ins, overstays, status rules and first-start seeding.
- `BookingService` holds every booking action. Each change runs under a lock and inside one database transaction, so two requests at once can't double-book.
- A seated party blocks its table *now* until marked Done, even past 90 minutes. This closes the Phase 1 gap.
- Status rules: booked → seated / cancelled / no-show; seated → done; the rest are final. Only today's bookings can be seated, and not onto an occupied table.
- Guests book on the 30-minute grid and never see tables or other guests. Staff can book any time and choose a table that fits and is free.
- Walk-ins use the real current time. The live edge-case demo uses a 19:00 guest or phone booking.
- The server loads demo data on first start if the database is empty.

### Verification result
- RED: 20 API tests failed (404) and the server test failed to import, before any API code was written.
- GREEN: `python -m pytest -q -W error` → 60 passed, no warnings. Race test 25/25.
- Live server (fresh database): auto-seeded; guest booking 201, second booking 409 with alternatives `17:30, 18:00, 18:30`, wrong phone 404, cancel frees T9 on the board, party of 9 → 400, walk-in 201 → Done 200.
- Found and fixed: the unclear `Unknown status "None"` message (test first).

---

## Prompt 8: Build all remaining phases and start the app

### Prompt
```text
after phase 2 build all the phases in single call means i can share u ideas build all frontend and all the thinks start the project give me local url to see the ui
```

### Design decision
- Phases 3 to 7 built in one go. Git is left for the user's go-ahead (the user said Git would be done last).
- Guest site: search → time buttons → details → code. If the time is taken meanwhile, the nearest times are offered as buttons. *My booking* refreshes every 5 s; cancel needs a second click instead of a pop-up.
- Staff board: table cards with colour and text, counts, a live mode that follows the clock (or a chosen time), Seat/Done/No-show/Cancel, walk-in and phone forms. New bookings are highlighted for 20 s. "Running late" and "Overdue" badges.
- Usability extra (Phase 6): the guest "Running 15 min late" button. API tests first, then the endpoint.
- All user-entered text is escaped before it goes into the page.
- `.claude/launch.json` added so the app can be started from the desktop app's preview.

### Verification result
- API: 2 running-late tests failed first, then passed. Suite: `python -m pytest -q -W error` → 62 passed.
- Browser (built-in browser, live server, synthetic guests):
  - Check 1 pass: RSV-LV9Z on T7, Seat, then Done. The guest page updated by itself.
  - Check 2 pass: the guest was refused 19:00 after staff took T9 and was offered 17:30 / 18:00 / 18:30. Staff got the same refusal. A party of 9 was refused.
  - Check 3 pass: wrong digits refused; after the cancel T9 was free and 19:00 was offered again.
  - Running late was shown on the staff board within 5 s. A new booking was highlighted within about 6 s.
  - Mobile width was fine. No script errors in the console.
- Bugs found in the browser and fixed: (1) the 5-second refresh replaced buttons under the mouse; the board now redraws only when something changed. (2) That left a clicked button disabled; buttons are now re-enabled after each action.
- Clean run from a fresh copy (no `.venv`, no database): install, 62 passed, first-start seeding, all pages 200.

---

## Prompt 9: 3D customer walkthrough, separate admin and customer interfaces, AI pipeline

### Prompt
````text
Continue working on the existing Python restaurant reservation project. Do not rebuild the application or remove existing functionality.
Implement the following additional requirements:
1. Immersive 3D Customer Experience

* Create an interactive 3D restaurant environment where customers can virtually walk through the restaurant.
* Allow movement using mouse, arrow keys or WASD controls.
* As the customer moves, the camera perspective should change accordingly, providing a virtual restaurant walkthrough.
* Support rotation, zoom, first-person view and top-down view.
* Include tables, chairs, walls, windows, entrances, balconies and multiple floors.
* Allow customers to click on individual tables and view their details.
* Display available, occupied, reserved and unavailable tables using different colors.
* Allow customers to select a date, time, guest count and reserve their preferred table directly from the 3D environment.
* Ensure reservations are synchronized with the admin dashboard and database.
* Prevent double bookings and show accurate availability for the selected date and time.

2. Separate Admin and Customer Interfaces
Admin: Live VLM analysis, reservation management, floor management, table-wise billing, financial analytics, AI automation, predictions and operational alerts.
Customer: Interactive 3D restaurant walkthrough, table availability, AI seating recommendations, reservation confirmation, cancellation and rescheduling.
Both interfaces must be fully functional and connected to the same backend and database.
3. AI Integration and Environment Configuration
I will provide the VLM and LLM API details and credentials separately at the end.
For now, prepare modular VLM and LLM integration services and configure the `.env` and `.env.example` files with the following placeholders:

```
VLM_API_KEY=
VLM_MODEL=
VLM_BASE_URL=

LLM_API_KEY=
LLM_MODEL=
LLM_BASE_URL=
```

* Keep VLM and LLM integrations independent and configurable.
* Do not hardcode any API keys, model names or providers.
* I will provide the required AI tools, models and API credentials.
* Prepare the complete integration pipeline so that we only need to configure the credentials later.
* Until credentials are provided, use clearly labelled simulation mode where necessary.
* Do not block application functionality because API keys are missing.

4. AI Automation
Prepare the complete pipeline for:

* VLM-based live table occupancy analysis.
* Customer counting and cleaning detection.
* Automatic floor-plan status updates.
* Intelligent reservation and seating allocation.
* Waiting-time prediction.
* Table-wise and floor-wise revenue, costs and profitability.
* AI business insights and operational recommendations.
* Automated alerts.
* AI restaurant manager assistant.

5. Final Requirements

* Keep Python as the primary development language.
* Reuse the existing architecture, database and working functionality.
* Use a suitable 3D rendering component for the immersive walkthrough.
* Keep the UI simple, premium and user-friendly.
* Make every button, form, navigation item and reservation operation functional.
* Complete all non-AI functionality first and prepare the AI integration services.
* Do not stop implementation to ask for API keys.
* Once I provide the credentials, we will connect the actual VLM and LLM and test the complete end-to-end AI workflow.

Start implementing immediately. Prioritize functional implementation over explanations. Fix existing and new errors, run the application, and provide only the implementation summary, localhost URLs, remaining limitations and required API configuration details.
````

### Design decision
- Kept the Python/Flask backend, SQLite database and booking rules. Existing tables gained columns through a small automatic migration, so old databases upgrade on start. New tables: menu, bills, camera observations, automation log and settings.
- 3D: Three.js r187 (MIT), vendored locally with no CDN or build step. The restaurant has two floors (dining room with bar, kitchen pass and street windows; first-floor lounge behind glass and an open balcony), stairs, an entrance and windows. Every real table is drawn from its stored position with chairs for its seats. Views: Orbit, Walk (first person, WASD/arrow keys, drag to look, stairs climbable) and Top-down. Table colour plus a text label shows the status. Click a table for details and reserve it. The plan refreshes every 5 s.
- Status for the chosen date, time and party: out of service → unavailable; seated → occupied; overlapping booking → reserved; too small, or more than 2 empty seats → unavailable; otherwise available. Booking from 3D sends `tableId`; the same locked transaction as before prevents double bookings.
- Customer rescheduling on *My booking* (date, time, guests) keeps a chosen table when it's free. The table is shown to the guest only if they chose it.
- Admin dashboard (`/admin/`), one module per section: overview, reservations, floor (SVG plan editor), billing, analytics (hand-written SVG charts), predictions, live VLM, assistant, alerts. The host board stays at `/staff/` and now shows cleaning / out-of-service tags.
- AI: separate VLM and LLM services configured only from `.env` (key, model, base URL). There is no provider SDK: plain HTTP in the OpenAI-compatible Chat Completions format. A service is live when its model and base URL are set. Otherwise, or on any provider error, clearly labelled simulation takes over, so nothing is blocked.
- Automation: camera scans count people per table, detect tables that need cleaning, update the floor status (auto-apply can be switched off), log what they did and raise alerts. Seating suggestions are scored by fit and preference; the LLM may re-rank only free tables. Wait times, a 7-day demand forecast and no-show risk are rule-based from 28 days of synthetic history. Analytics shows revenue, food cost, labour, overhead and profit by table, floor, day and hour.
- Work split: the admin dashboard frontend was built by a parallel sub-agent that only touched `frontend/admin/`; everything else was done in the main session.

### Verification result
- TDD: new API tests (floor and 3D plan, billing, operations, AI with a fake transport) were written first and failed (RED: `No module named 'backend.ai'`). Then `python -m pytest -q -W error` → 115 passed. Sub-agent follow-ups added 4 tests: 3 failed first; 1 (early seating) already passed and stays as a regression test. Final: **119 passed**.
- Live server on the real database file: the old schema upgraded on start (14 tables placed, menu and history added); all new endpoints returned 200.
- Browser (built-in browser, synthetic guests):
  - 3D page rendered with no console errors. Orbit, Walk, Top-down and floor switching worked. Walking up the stairs took eye height from 1.6 m to 5.2 m and switched the floor to First; the railing, the tables and the glass wall blocked movement.
  - Reserving T6 at 20:30 from 3D gave code RSV-6578 and the table turned Reserved. A second booking of T6 at 20:30 → 409 "T6 is taken at 20:30." with 18:00 / 18:30 / 19:00. The booking appeared in the staff API with its notes.
  - AI suggestions ("Outdoors") showed balcony tables first, labelled "Simulation mode". Clicking one jumped to the first floor.
  - *My booking*: showed "T6 (your choice)", rescheduled 20:30 → 21:00, and kept T6.
  - Admin: all 9 sections checked by the sub-agent. Booking edit, seat, bill (Margherita ×2, Espresso → $33.50 + $2.68 tax = $36.18, paid), table service change and revert, simulated scan and image upload, assistant and insights all worked.
  - Host board showed "Needs cleaning" after a service change.
- Fixed along the way:
  - The billing tab listed done bookings without a bill.
  - Rendering was slow on an integrated GPU: meshes are now merged per material, materials switched to Lambert, frames are drawn only on change, and shadows are static.
  - `automation/log?limit=abc` returned 500.
  - The alert badge was capped at 8+; overview now sends per-level counts.
  - Billing now shows the amount collected including tax.
- Not checked: the webcam capture button (so no camera permission prompt appeared), the repeat of the 30-second auto-scan, and real VLM/LLM providers (no credentials yet).

---

## Prompt 10: Use Gemini 3.1 Flash-Lite

### Prompt
```text
Gemini 3.1 Flash-Lite i am using this model so set this in .env
```

### Design decision
- Both services use `gemini-3.1-flash-lite`, which Google's model docs list as the stable ID. One model covers both jobs because it reads images as well as text.
- Base URL `https://generativelanguage.googleapis.com/v1beta/openai`: Google's OpenAI-compatible endpoint, so no code change was needed. Keys were left for the user to paste.

### Verification result
- `/api/ai/status` showed both services live with that model. Without a key, Google answered "Missing or invalid Authorization header" and the app fell back to its rules, labelled as such. 119 tests passed.

---

## Prompt 11: Model name only

### Prompt
```text
i have the key just set the name of the model in .env
```

### Design decision
- No change: the model name was already set on both lines. The key lines were left for the user.

### Verification result
- `.env` checked with the keys hidden: both `MODEL` lines read `gemini-3.1-flash-lite`.

---

## Prompt 12: Push to GitHub, check the AI key, remove "Demo" from the name

### Prompt
```text
push this project to https://github.com/sarthak-patil-sdms-0487/vibeathon.git and check if the ai key is working or not and remove demo from the name
```

### Design decision
- Restaurant name changed from "Demo Bistro" to "Bistro" in `backend/config.py` and all page titles, headers and the 3D sign. The footer "Demo with synthetic data" stays, because it tells viewers the data is synthetic.
- `.env` had `VLM_BASE_URL=https://api.vlm.com`, which resolves to what looks like a parked domain (208.91.197.27), and an empty `LLM_BASE_URL`. The app would have sent the key to that host, so both base URLs were set back to Google's Gemini endpoint. The keys were not changed and were never printed.
- Git: new repository on `main`. `.env`, the SQLite database and the virtual environment are excluded; staged files were scanned for the key before committing.

### Verification result
- Rename: a test was changed first to reject "Demo" in the assistant's system prompt and failed (RED), then passed after the change. Suite: 119 passed.
- Key: a direct call to Gemini first returned 503 "model is currently experiencing high demand", which shows the key was accepted. The retry returned 200 "ready".
- Through the app (all `mode: live`, model `gemini-3.1-flash-lite`):
  - Assistant listed the free tables (1.7 s).
  - Insights returned three business recommendations (2.5 s).
  - Seating ranked T11 and T12 on the balcony first for "outdoor" (3.9 s).
  - Camera scan of a 3D-room image found 9 tables and 0 people (3.6 s). Auto-apply was off for this test and back on afterwards.
