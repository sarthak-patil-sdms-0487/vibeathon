"""Table-wise billing: the menu, one bill per seated party, and payment.
Prices are copied onto each bill line so later menu changes never alter a bill."""
from backend import config
from backend.db.connection import transaction
from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.lib.timeutil import to_hhmm

PAYMENT_METHODS = ('card', 'cash', 'upi', 'other')


def money(value):
    return round(value + 1e-9, 2)


class BillingService:
    def __init__(self, bookings, log):
        self.bk, self.conn, self.lock, self.log = bookings, bookings.conn, bookings.lock, log

    # ---------- menu ----------

    def menu(self):
        with self.lock:
            items = [dict(r) for r in self.conn.execute(
                'SELECT id, name, category, price, cost FROM menu_items WHERE active = 1 ORDER BY '
                "CASE category WHEN 'Starters' THEN 1 WHEN 'Mains' THEN 2 WHEN 'Desserts' THEN 3 ELSE 4 END, name")]
            return {'currency': config.CURRENCY, 'taxRate': config.TAX_RATE, 'items': items}

    def add_menu_item(self, body):
        name = v.parse_label(body.get('name'), 'Name', 60)
        category = v.parse_label(body.get('category') or 'Mains', 'Category', 30)
        price = v.parse_number(body.get('price'), 'Price', low=0, high=10000)
        cost = v.parse_number(body.get('cost', 0), 'Cost', low=0, high=10000)
        with self.lock:
            if self.conn.execute('SELECT 1 FROM menu_items WHERE name = ?', (name,)).fetchone():
                raise ApiError(409, f'{name} is already on the menu.')
            with transaction(self.conn):
                item_id = self.conn.execute('INSERT INTO menu_items (name, category, price, cost) VALUES (?, ?, ?, ?)',
                                            (name, category, price, cost)).lastrowid
            return dict(self.conn.execute('SELECT id, name, category, price, cost FROM menu_items WHERE id = ?',
                                          (item_id,)).fetchone())

    # ---------- bills ----------

    def _booking(self, booking_id):
        row = self.conn.execute('SELECT b.*, t.label AS table_label FROM bookings b JOIN restaurant_tables t '
                                'ON t.id = b.table_id WHERE b.id = ?', (booking_id,)).fetchone()
        if not row:
            raise ApiError(404, 'Booking not found.')
        return row

    def _bill_row(self, booking_id):
        return self.conn.execute('SELECT * FROM bills WHERE booking_id = ?', (booking_id,)).fetchone()

    def _view(self, booking, bill):
        lines = [] if not bill else [dict(r) for r in self.conn.execute(
            'SELECT id, menu_item_id, name, qty, unit_price, unit_cost FROM bill_items WHERE bill_id = ? ORDER BY id',
            (bill['id'],))]
        subtotal = money(sum(line['qty'] * line['unit_price'] for line in lines))
        tax = money(subtotal * config.TAX_RATE)
        return {
            'bookingId': booking['id'], 'code': booking['code'], 'guestName': booking['guest_name'],
            'partySize': booking['party_size'], 'table': booking['table_label'], 'tableId': booking['table_id'],
            'date': booking['date'], 'time': to_hhmm(booking['start_min']), 'bookingStatus': booking['status'],
            'status': bill['status'] if bill else 'open', 'method': bill['method'] if bill else None,
            'paidAt': bill['paid_at'] if bill else None, 'currency': config.CURRENCY, 'taxRate': config.TAX_RATE,
            'items': [{'id': line['id'], 'menuItemId': line['menu_item_id'], 'name': line['name'], 'qty': line['qty'],
                       'unitPrice': line['unit_price'], 'lineTotal': money(line['qty'] * line['unit_price'])}
                      for line in lines],
            'subtotal': subtotal, 'tax': tax, 'total': money(subtotal + tax),
            'cost': money(sum(line['qty'] * line['unit_cost'] for line in lines)),
        }

    def _open_bill(self, booking):
        if booking['status'] not in ('seated', 'done'):
            raise ApiError(409, f"{booking['guest_name']} has not been seated, so there is nothing to bill yet.")
        bill = self._bill_row(booking['id'])
        if bill and bill['status'] == 'paid':
            raise ApiError(409, 'This bill is already paid.')
        if not bill:
            self.conn.execute("INSERT INTO bills (booking_id, status, opened_at) VALUES (?, 'open', ?)",
                              (booking['id'], self.bk.stamp()))
            bill = self._bill_row(booking['id'])
        return bill

    def bill(self, booking_id):
        with self.lock:
            booking = self._booking(booking_id)
            return self._view(booking, self._bill_row(booking_id))

    def add_item(self, booking_id, body):
        qty = v.parse_number(body.get('qty', 1), 'Quantity', low=1, high=50, whole=True)
        with self.lock:
            booking = self._booking(booking_id)
            item = self.conn.execute('SELECT * FROM menu_items WHERE id = ? AND active = 1',
                                     (body.get('menuItemId'),)).fetchone()
            if not item:
                raise ApiError(400, 'Please pick an item from the menu.')
            with transaction(self.conn):
                bill = self._open_bill(booking)
                same = self.conn.execute('SELECT id FROM bill_items WHERE bill_id = ? AND menu_item_id = ? AND unit_price = ?',
                                         (bill['id'], item['id'], item['price'])).fetchone()
                if same:
                    self.conn.execute('UPDATE bill_items SET qty = qty + ? WHERE id = ?', (qty, same['id']))
                else:
                    self.conn.execute('INSERT INTO bill_items (bill_id, menu_item_id, name, qty, unit_price, unit_cost) '
                                      'VALUES (?, ?, ?, ?, ?, ?)',
                                      (bill['id'], item['id'], item['name'], qty, item['price'], item['cost']))
            return self._view(booking, self._bill_row(booking_id))

    def remove_item(self, booking_id, line_id):
        with self.lock:
            booking = self._booking(booking_id)
            bill = self._bill_row(booking_id)
            if not bill:
                raise ApiError(404, 'There is no bill for this booking yet.')
            if bill['status'] == 'paid':
                raise ApiError(409, 'This bill is already paid.')
            with transaction(self.conn):
                gone = self.conn.execute('DELETE FROM bill_items WHERE id = ? AND bill_id = ?', (line_id, bill['id']))
                if gone.rowcount == 0:
                    raise ApiError(404, 'That line is not on this bill.')
            return self._view(booking, self._bill_row(booking_id))

    def pay(self, booking_id, body):
        method = (body.get('method') or 'card').lower()
        if method not in PAYMENT_METHODS:
            raise ApiError(400, 'Payment method must be one of: ' + ', '.join(PAYMENT_METHODS) + '.')
        with self.lock:
            booking = self._booking(booking_id)
            bill = self._bill_row(booking_id)
            view = self._view(booking, bill)
            if not bill or not view['items']:
                raise ApiError(409, 'Add at least one item before taking payment.')
            if bill['status'] == 'paid':
                raise ApiError(409, 'This bill is already paid.')
            with transaction(self.conn):
                self.conn.execute("UPDATE bills SET status = 'paid', paid_at = ?, method = ? WHERE id = ?",
                                  (self.bk.stamp(), method, bill['id']))
            self.log('billing', f"{booking['table_label']}: bill of {config.CURRENCY}{view['total']:.2f} paid by {method} "
                                f"({booking['guest_name']}).")
            return self._view(booking, self._bill_row(booking_id))

    def tables_today(self):
        """Each table with the party billed there now (seated, or done with an open bill)."""
        with self.lock:
            today, _ = self.bk.clock()
            result = []
            for t in self.bk.tables():
                row = self.conn.execute(
                    "SELECT b.*, t.label AS table_label FROM bookings b JOIN restaurant_tables t ON t.id = b.table_id "
                    "LEFT JOIN bills bl ON bl.booking_id = b.id WHERE b.table_id = ? AND b.date = ? AND "
                    "(b.status = 'seated' OR (b.status = 'done' AND bl.status = 'open')) "
                    "ORDER BY b.status = 'seated' DESC, b.start_min DESC LIMIT 1", (t['id'], today)).fetchone()
                bill = self._view(row, self._bill_row(row['id'])) if row else None
                result.append({
                    'tableId': t['id'], 'label': t['label'], 'capacity': t['capacity'], 'zone': t['zone'],
                    'floor': t['floor'],
                    'booking': {'id': row['id'], 'guestName': row['guest_name'], 'partySize': row['party_size'],
                                'status': row['status'], 'time': to_hhmm(row['start_min'])} if row else None,
                    'bill': bill,
                })
            subtotals = [r[0] for r in self.conn.execute(
                "SELECT SUM(i.qty * i.unit_price) FROM bills bl JOIN bookings b ON b.id = bl.booking_id "
                "JOIN bill_items i ON i.bill_id = bl.id WHERE bl.status = 'paid' AND b.date = ? GROUP BY bl.id",
                (today,))]
            return {'date': today, 'currency': config.CURRENCY,
                    'paidToday': money(sum(subtotals)),  # before tax (revenue)
                    'collectedToday': money(sum(money(s) + money(s * config.TAX_RATE) for s in subtotals)),  # with tax
                    'tables': result}

    def bills_for_day(self, date):
        with self.lock:
            rows = self.conn.execute(
                'SELECT b.*, t.label AS table_label, bl.id AS bill_id FROM bills bl JOIN bookings b ON b.id = bl.booking_id '
                'JOIN restaurant_tables t ON t.id = b.table_id WHERE b.date = ? ORDER BY b.start_min', (date,)).fetchall()
            return {'date': date, 'bills': [self._view(r, self._bill_row(r['id'])) for r in rows]}
