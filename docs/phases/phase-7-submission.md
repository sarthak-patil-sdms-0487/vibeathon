# Phase 7 — Clean run and submission

**Time box:** 75–90 min · **Status:** Done except Git (waiting for your go-ahead)

## Points
- [x] Clean run from a fresh copy (no `.venv`, no database): install → tests → start
- [x] README: setup, demo workflow, assumptions
- [x] PROMPTS.md: all prompts, decisions, verification results
- [x] Demo script written (README "Demo workflow")
- [x] Demo data reset for the presentation (`python -m backend.db.seed`)
- [ ] `git init`, first commit, push to the submission repo

## Verification result
- Fresh copy (50 files, no database): `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` → `python -m pytest -q -W error` → **62 passed**.
- `PORT=4100 python -m backend.server` → "First start: loaded 10 demo tables and 9 bookings"; `/`, `/booking.html`, `/staff/`, board API and availability API → 200.
