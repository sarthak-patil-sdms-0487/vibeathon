# Phase 5 — Acceptance checks

**Time box:** 62–70 min · **Status:** Done

| # | Check | API test | Browser (live server) |
|---|-------|----------|----------------------|
| 1 | **Full connected flow:** guest books 4 at 19:00 → staff board shows it on a 4-seat table → Seat → guest sees Seated → Done → table free | Pass | **Pass:** RSV-LV9Z on T7; guest page went Booked → Seated → Done by itself |
| 2 | **Edge case, last table:** guest has 19:00 for 6 on screen; staff phone-book the last 6-seat table first; guest is refused and offered nearest times. Staff get the same refusal. Party of 9 refused clearly | Pass (race test 25/25) | **Pass:** guest saw "Sorry, there is no table for 6 at 19:00." + buttons 17:30 / 18:00 / 18:30; staff saw the same with times; party of 9 → "Our largest table seats 8…" |
| 3 | **Guest cancel:** wrong digits refused; cancel with code + phone frees the table on the staff board and the time can be booked again | Pass | **Pass:** wrong digits → "No booking matches…"; after cancel T9 Free at 19:00, row "Cancelled", 19:00 offered again and re-booked |

Test command: `python -m pytest -q -W error` → 62 passed.
