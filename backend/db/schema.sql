-- Data model shared by the customer site, the host board and the admin dashboard.
-- Older databases are upgraded column by column in connection.py (migrate).

CREATE TABLE IF NOT EXISTS restaurant_tables (
  id              INTEGER PRIMARY KEY,
  label           TEXT    NOT NULL UNIQUE,         -- e.g. "T4"
  capacity        INTEGER NOT NULL CHECK (capacity > 0),
  zone            TEXT    NOT NULL DEFAULT 'Main', -- Window / Main / Balcony / Lounge
  floor           INTEGER NOT NULL DEFAULT 0,      -- 0 = ground floor, 1 = first floor
  x               REAL    NOT NULL DEFAULT 0,      -- metres from the building centre (3D plan)
  z               REAL    NOT NULL DEFAULT 0,
  rotation        REAL    NOT NULL DEFAULT 0,      -- degrees
  features        TEXT    NOT NULL DEFAULT '',     -- comma list: window, outdoor, quiet, ...
  service_status  TEXT    NOT NULL DEFAULT 'available'
                  CHECK (service_status IN ('available', 'cleaning', 'out_of_service')),
  observed_people INTEGER,                          -- last camera (VLM) reading
  observed_at     TEXT
);

CREATE TABLE IF NOT EXISTS bookings (
  id            INTEGER PRIMARY KEY,
  code          TEXT    NOT NULL UNIQUE,           -- guest reference, e.g. RSV-4F7K
  guest_name    TEXT    NOT NULL,
  phone         TEXT,                              -- optional for walk-ins
  party_size    INTEGER NOT NULL CHECK (party_size > 0),
  date          TEXT    NOT NULL,                  -- YYYY-MM-DD
  start_min     INTEGER NOT NULL,                  -- minutes after midnight (19:00 = 1140)
  end_min       INTEGER NOT NULL,                  -- start_min + hold, end-exclusive
  table_id      INTEGER NOT NULL REFERENCES restaurant_tables(id),
  source        TEXT    NOT NULL CHECK (source IN ('online', 'phone', 'walk_in')),
  status        TEXT    NOT NULL DEFAULT 'booked'
                CHECK (status IN ('booked', 'seated', 'done', 'cancelled', 'no_show')),
  running_late  INTEGER NOT NULL DEFAULT 0,
  chosen_table  INTEGER NOT NULL DEFAULT 0,        -- 1 = the guest picked the table in 3D
  notes         TEXT    NOT NULL DEFAULT '',
  seated_at     TEXT,                              -- 'YYYY-MM-DD HH:MM'
  done_at       TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_day_table ON bookings (date, table_id);

CREATE TABLE IF NOT EXISTS menu_items (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL UNIQUE,
  category  TEXT    NOT NULL,
  price     REAL    NOT NULL CHECK (price >= 0),
  cost      REAL    NOT NULL CHECK (cost >= 0),    -- food cost, for profitability
  active    INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bills (
  id          INTEGER PRIMARY KEY,
  booking_id  INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
  opened_at   TEXT    NOT NULL,
  paid_at     TEXT,
  method      TEXT                                 -- card / cash / upi / other
);

CREATE TABLE IF NOT EXISTS bill_items (
  id            INTEGER PRIMARY KEY,
  bill_id       INTEGER NOT NULL REFERENCES bills(id),
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id),
  name          TEXT    NOT NULL,
  qty           INTEGER NOT NULL CHECK (qty > 0),
  unit_price    REAL    NOT NULL,
  unit_cost     REAL    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bill_items_bill ON bill_items (bill_id);

CREATE TABLE IF NOT EXISTS vlm_observations (
  id              INTEGER PRIMARY KEY,
  scan_id         TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  table_id        INTEGER NOT NULL REFERENCES restaurant_tables(id),
  people          INTEGER NOT NULL DEFAULT 0,
  occupied        INTEGER NOT NULL DEFAULT 0,
  needs_cleaning  INTEGER NOT NULL DEFAULT 0,
  confidence      REAL,
  expected_people INTEGER NOT NULL DEFAULT 0,
  mode            TEXT    NOT NULL                 -- live / simulation / simulation-fallback
);

CREATE TABLE IF NOT EXISTS automation_log (
  id          INTEGER PRIMARY KEY,
  created_at  TEXT NOT NULL,
  kind        TEXT NOT NULL,
  message     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
