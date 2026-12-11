# Phase 0 — Project structure

**Time box:** 0–5 min · **Status:** Done (rebuilt in Python, see below)

## Goal
A runnable skeleton with a clear place for every later phase.

## Points
- [x] `requirements.txt` (Flask, pytest), `pyproject.toml` (pytest settings), `.venv` for packages
- [x] `backend/`: `server.py`, `app.py`, `config.py`, guest and staff blueprints, services, db
- [x] `frontend/`: guest site (book, my booking), staff board, shared styles and helpers
- [x] `tests/`: smoke test for the API and every page
- [x] `docs/phases/`: one file per phase
- [x] `README.md`, `PROMPTS.md`, `.gitignore`
- [ ] `git init` (moved to Phase 7, your decision)

## Change: backend switched from Node to Python
First built with Node + Express. At the start of Phase 2 you asked for a Python backend, so the backend was rebuilt with **Flask + built-in `sqlite3` + pytest**. The frontend did not change.

## Done when
`python -m pytest` passes and `python -m backend.server` serves the guest site and the staff board.

## Verification result
- Port 3000 is already used by another app on this machine, so the default port is **4000** (override with `PORT=...`).
- Python version, `python -m backend.server`: `/`, `/booking.html`, `/staff/`, `/shared/styles.css`, `/shared/api.js` (`text/javascript`), `/api/health` → 200; `/staff` → 301 to `/staff/`; `/api/nope` → JSON 404.
- Smoke tests: 11 pass (part of the 38 below).
