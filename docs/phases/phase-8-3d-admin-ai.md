# Phase 8: 3D tour, admin dashboard, AI pipeline

Built from Prompt 9. Same backend, same database and booking rules as phases 1–7.

## Customer API (`/api/guest`)
| Method | Path | What |
|---|---|---|
| GET | `/floorplan?date=&time=&partySize=` | every table with 3D position, floor, features and status: available / reserved / occupied / unavailable |
| GET | `/recommendations?date=&time=&partySize=&preference=` | top 3 free tables with reasons (LLM re-ranks when configured) |
| GET | `/wait-time?partySize=` | walk-in wait prediction |
| POST | `/bookings` | as before; optional `tableId` (chosen in 3D) and `notes` |
| POST | `/bookings/<code>/reschedule` | `{phone4, date, time, partySize}`; keeps a chosen table when it is free |

## Admin API (`/api/admin`)
Overview: `GET /overview`, `GET /alerts`, `GET /predictions`, `GET /analytics?days=`.

Reservations: `POST /bookings/<id>` (edit). Seat, done, cancel and walk-ins use the `/api/staff` endpoints.

Floor: `GET|POST /tables`, `POST /tables/<id>`, `POST /tables/<id>/service {status}`.

Billing: `GET|POST /menu`, `GET /billing/tables`, `GET /bills?date=`, `GET /bills/<bookingId>`, `POST /bills/<bookingId>/items`, `POST /bills/<bookingId>/items/<lineId>/remove`, `POST /bills/<bookingId>/pay`.

AI: `POST /vlm/analyze` (multipart `image` or JSON data URL), `POST /vlm/simulate`, `GET /vlm/latest`, `GET /automation/log`, `GET|POST /automation/settings`, `POST /ai/insights`, `POST /ai/assistant`, `GET /ai/seating`.

Status: `GET /api/ai/status`.

## Rules added
- `out_of_service` tables can't be booked. `cleaning` tables are skipped for walk-ins only.
- A camera scan stores per-table people counts. With auto-apply on, it marks tables `cleaning` or `available`, and it raises a `camera_mismatch` alert when the count disagrees with the bookings.
- Only seated or done bookings can be billed; a paid bill is locked.

## Verification
`python -m pytest -q -W error` → 119 passed. Browser checks are recorded in PROMPTS.md (Prompt 9).
