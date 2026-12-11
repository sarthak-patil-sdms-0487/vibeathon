"""Financial analytics from paid bills: revenue, food cost, labour, overhead
and profit, by table, floor, day, hour and menu item."""
from datetime import date as date_cls, timedelta

from backend import config
from backend.lib import validate as v
from backend.services.billing import money


def _empty():
    return {'revenue': 0.0, 'cogs': 0.0, 'labor': 0.0, 'overhead': 0.0, 'covers': 0, 'seatings': 0}


def _finish(bucket):
    profit = bucket['revenue'] - bucket['cogs'] - bucket['labor'] - bucket['overhead']
    out = {k: money(val) if isinstance(val, float) else val for k, val in bucket.items()}
    out['profit'] = money(profit)
    out['margin'] = round(profit / bucket['revenue'], 3) if bucket['revenue'] else 0.0
    out['avgSpendPerCover'] = money(bucket['revenue'] / bucket['covers']) if bucket['covers'] else 0.0
    return out


class AnalyticsService:
    def __init__(self, bookings):
        self.bk, self.conn, self.lock = bookings, bookings.conn, bookings.lock

    def financials(self, query=None):
        query = query or {}
        days = v.parse_number(query.get('days', 28), 'Days', low=1, high=365, whole=True)
        with self.lock:
            today = date_cls.fromisoformat(self.bk.clock()[0])
            start = today - timedelta(days=days - 1)
            rows = self.conn.execute(
                "SELECT b.id, b.date, b.start_min, b.party_size, b.table_id, "
                "SUM(i.qty * i.unit_price) AS revenue, SUM(i.qty * i.unit_cost) AS cogs "
                "FROM bookings b JOIN bills bl ON bl.booking_id = b.id AND bl.status = 'paid' "
                "JOIN bill_items i ON i.bill_id = bl.id WHERE b.date BETWEEN ? AND ? GROUP BY b.id",
                (start.isoformat(), today.isoformat())).fetchall()
            tables = self.bk.tables()
            by_table = {t['id']: _empty() for t in tables}
            by_floor = {f['level']: _empty() for f in config.FLOORS}
            by_day = {(start + timedelta(days=i)).isoformat(): _empty() for i in range(days)}
            by_hour, totals = {}, _empty()
            floor_of = {t['id']: t['floor'] for t in tables}
            for r in rows:
                values = {'revenue': r['revenue'], 'cogs': r['cogs'], 'labor': r['party_size'] * config.LABOR_COST_PER_COVER,
                          'overhead': config.OVERHEAD_PER_SEATING, 'covers': r['party_size'], 'seatings': 1}
                hour = f"{r['start_min'] // 60:02d}:00"
                for bucket in (totals, by_table.setdefault(r['table_id'], _empty()),
                               by_floor.setdefault(floor_of.get(r['table_id'], 0), _empty()), by_day[r['date']],
                               by_hour.setdefault(hour, _empty())):
                    for key, val in values.items():
                        bucket[key] += val
            items = self.conn.execute(
                "SELECT i.name, SUM(i.qty) AS qty, SUM(i.qty * i.unit_price) AS revenue, SUM(i.qty * i.unit_cost) AS cogs "
                "FROM bill_items i JOIN bills bl ON bl.id = i.bill_id AND bl.status = 'paid' "
                "JOIN bookings b ON b.id = bl.booking_id WHERE b.date BETWEEN ? AND ? GROUP BY i.name "
                "ORDER BY revenue DESC", (start.isoformat(), today.isoformat())).fetchall()
            outcome = self.conn.execute(
                "SELECT SUM(status = 'no_show') AS no_show, SUM(status IN ('done', 'seated', 'no_show')) AS arrived_or_not, "
                "SUM(status = 'cancelled') AS cancelled, COUNT(*) AS total FROM bookings "
                "WHERE date BETWEEN ? AND ? AND source != 'walk_in'", (start.isoformat(), today.isoformat())).fetchone()
        floor_names = {f['level']: f['name'] for f in config.FLOORS}
        label = {t['id']: t for t in tables}
        return {
            'from': start.isoformat(), 'to': today.isoformat(), 'days': days, 'currency': config.CURRENCY,
            'assumptions': {'laborPerCover': config.LABOR_COST_PER_COVER, 'overheadPerSeating': config.OVERHEAD_PER_SEATING,
                            'taxRate': config.TAX_RATE},
            'totals': _finish(totals),
            'byTable': [{'tableId': tid, 'label': label[tid]['label'] if tid in label else f'#{tid}',
                         'zone': label[tid]['zone'] if tid in label else '', 'floor': floor_of.get(tid, 0),
                         **_finish(b)} for tid, b in by_table.items()],
            'byFloor': [{'floor': lvl, 'name': floor_names.get(lvl, f'Floor {lvl}'), **_finish(b)}
                        for lvl, b in sorted(by_floor.items())],
            'byDay': [{'date': d, **_finish(b)} for d, b in by_day.items()],
            'byHour': [{'hour': h, **_finish(b)} for h, b in sorted(by_hour.items())],
            'topItems': [{'name': r['name'], 'qty': r['qty'], 'revenue': money(r['revenue']),
                          'margin': round(1 - r['cogs'] / r['revenue'], 3) if r['revenue'] else 0} for r in items[:10]],
            'noShowRate': round((outcome['no_show'] or 0) / outcome['arrived_or_not'], 3) if outcome['arrived_or_not'] else 0.0,
            'cancellationRate': round((outcome['cancelled'] or 0) / outcome['total'], 3) if outcome['total'] else 0.0,
        }
