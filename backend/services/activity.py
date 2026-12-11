"""Automation log (what the system did on its own) and small app settings."""


class ActivityLog:
    def __init__(self, bookings):
        self.bk, self.conn = bookings, bookings.conn

    def __call__(self, kind, message):
        self.conn.execute('INSERT INTO automation_log (created_at, kind, message) VALUES (?, ?, ?)',
                          (self.bk.stamp(), kind, message))

    def recent(self, limit=50):
        with self.bk.lock:
            rows = self.conn.execute('SELECT created_at, kind, message FROM automation_log ORDER BY id DESC LIMIT ?',
                                     (limit,)).fetchall()
            return {'events': [{'time': r['created_at'], 'kind': r['kind'], 'message': r['message']} for r in rows]}


class Settings:
    DEFAULTS = {'autoApplyVlm': True}

    def __init__(self, bookings):
        self.bk, self.conn = bookings, bookings.conn

    def get(self, key):
        row = self.conn.execute('SELECT value FROM app_settings WHERE key = ?', (key,)).fetchone()
        return self.DEFAULTS[key] if row is None else row['value'] == '1'

    def all(self):
        with self.bk.lock:
            return {key: self.get(key) for key in self.DEFAULTS}

    def update(self, body):
        with self.bk.lock:
            for key in self.DEFAULTS:
                if key in body:
                    self.conn.execute('INSERT INTO app_settings (key, value) VALUES (?, ?) '
                                      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
                                      (key, '1' if body[key] else '0'))
            return self.all()
