"""Floor management for the admin: add and edit tables, place them on the
3D plan, and set their service status (available / cleaning / out of service)."""
from backend import config
from backend.db.connection import transaction
from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.services.bookings import FLOOR_NAMES, features_of

FIELDS = ('label', 'capacity', 'zone', 'floor', 'x', 'z', 'rotation', 'features')


def admin_view(t):
    return {
        'id': t['id'], 'label': t['label'], 'capacity': t['capacity'], 'zone': t['zone'], 'floor': t['floor'],
        'floorName': FLOOR_NAMES.get(t['floor'], f"Floor {t['floor']}"), 'x': t['x'], 'z': t['z'],
        'rotation': t['rotation'], 'features': features_of(t), 'featuresText': t['features'],
        'serviceStatus': t['service_status'], 'observedPeople': t['observed_people'], 'observedAt': t['observed_at'],
    }


class FloorService:
    def __init__(self, bookings, log):
        self.bk, self.conn, self.lock, self.log = bookings, bookings.conn, bookings.lock, log

    def _get(self, table_id):
        row = next((t for t in self.bk.tables() if t['id'] == table_id), None)
        if not row:
            raise ApiError(404, 'Table not found.')
        return row

    def _clean(self, body, current=None):
        current = current or {}
        merged = {k: body.get(k, current.get(k)) for k in FIELDS}
        levels = [f['level'] for f in config.FLOORS]
        (x_low, x_high), (z_low, z_high) = config.FLOOR_BOUNDS['x'], config.FLOOR_BOUNDS['z']
        features = merged['features'] if merged['features'] is not None else ''
        if isinstance(features, (list, tuple)):
            features = ','.join(features)
        return {
            'label': v.parse_label(merged['label'], 'Label').upper(),
            'capacity': v.parse_number(merged['capacity'], 'Seats', low=1, high=20, whole=True),
            'zone': v.parse_label(merged['zone'] or 'Main', 'Zone', 30),
            'floor': v.parse_number(merged['floor'] if merged['floor'] is not None else 0, 'Floor',
                                    low=min(levels), high=max(levels), whole=True),
            'x': v.parse_number(merged['x'] if merged['x'] is not None else 0, 'X position', low=x_low, high=x_high),
            'z': v.parse_number(merged['z'] if merged['z'] is not None else 0, 'Z position', low=z_low, high=z_high),
            'rotation': v.parse_number(merged['rotation'] or 0, 'Rotation', low=-360, high=360),
            'features': ','.join(f.strip().lower() for f in str(features).split(',') if f.strip())[:120],
        }

    def _check_label(self, label, table_id=None):
        other = self.conn.execute('SELECT id FROM restaurant_tables WHERE label = ? AND id IS NOT ?',
                                  (label, table_id)).fetchone()
        if other:
            raise ApiError(409, f'There is already a table called {label}.')

    def list(self):
        with self.lock:
            return {'floors': config.FLOORS, 'bounds': config.FLOOR_BOUNDS,
                    'tables': [admin_view(t) for t in self.bk.tables()]}

    def create(self, body):
        with self.lock:
            data = self._clean(body)
            self._check_label(data['label'])
            with transaction(self.conn):
                cur = self.conn.execute(
                    'INSERT INTO restaurant_tables (label, capacity, zone, floor, x, z, rotation, features) '
                    'VALUES (:label, :capacity, :zone, :floor, :x, :z, :rotation, :features)', data)
            self.log('floor', f"Table {data['label']} added ({data['capacity']} seats, {FLOOR_NAMES.get(data['floor'])}).")
            return admin_view(self._get(cur.lastrowid))

    def update(self, table_id, body):
        with self.lock:
            current = self._get(table_id)
            data = self._clean(body, current)
            self._check_label(data['label'], table_id)
            today, now_min = self.bk.clock()
            if data['capacity'] < current['capacity']:
                too_big = self.conn.execute(
                    "SELECT guest_name, party_size, date FROM bookings WHERE table_id = ? AND status IN ('booked','seated') "
                    'AND party_size > ? AND (date > ? OR (date = ? AND end_min > ?)) ORDER BY date, start_min LIMIT 1',
                    (table_id, data['capacity'], today, today, now_min)).fetchone()
                if too_big:
                    raise ApiError(409, f"{current['label']} has an upcoming party of {too_big['party_size']} "
                                        f"({too_big['guest_name']}, {too_big['date']}). Move that booking first.")
            with transaction(self.conn):
                self.conn.execute('UPDATE restaurant_tables SET label = :label, capacity = :capacity, zone = :zone, '
                                  'floor = :floor, x = :x, z = :z, rotation = :rotation, features = :features '
                                  'WHERE id = :id', {**data, 'id': table_id})
            return admin_view(self._get(table_id))

    def set_service(self, table_id, status, *, reason='staff'):
        if status not in config.SERVICE_STATUSES:
            raise ApiError(400, 'Status must be one of: ' + ', '.join(config.SERVICE_STATUSES) + '.')
        with self.lock:
            current = self._get(table_id)
            if current['service_status'] != status:
                with transaction(self.conn):
                    self.conn.execute('UPDATE restaurant_tables SET service_status = ? WHERE id = ?', (status, table_id))
                words = {'available': 'is available again', 'cleaning': 'needs cleaning',
                         'out_of_service': 'is out of service'}
                self.log('floor' if reason == 'staff' else 'vlm', f"{current['label']} {words[status]} ({reason}).")
            return admin_view(self._get(table_id))
