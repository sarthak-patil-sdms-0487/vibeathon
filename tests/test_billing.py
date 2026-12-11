"""Table-wise billing and financial analytics (revenue, costs, profit by
table and floor). History: 28 days of synthetic past seatings."""
import pytest

from helpers import DATE, booking_by_code, seat

from backend import config


def menu_item(client, name):
    return next(i for i in client.get('/api/admin/menu').get_json()['items'] if i['name'] == name)


def add(client, booking_id, item_id, qty=1):
    return client.post(f'/api/admin/bills/{booking_id}/items', json={'menuItemId': item_id, 'qty': qty})


def test_menu_lists_priced_items_with_their_cost(client):
    menu = client.get('/api/admin/menu').get_json()
    assert menu['currency'] == config.CURRENCY
    assert len(menu['items']) >= 10
    assert all(i['price'] > i['cost'] > 0 for i in menu['items'])


def test_table_wise_bill_adds_items_totals_with_tax_and_is_paid(client, clock):
    jordan = seat(client, clock, 'RSV-DEMO', '18:00')
    pizza = menu_item(client, 'Margherita pizza')
    res = add(client, jordan['id'], pizza['id'], 2)
    assert res.status_code == 200, res.get_json()
    bill = res.get_json()
    assert bill['subtotal'] == pytest.approx(2 * pizza['price'])
    assert bill['tax'] == pytest.approx(round(2 * pizza['price'] * config.TAX_RATE, 2))
    assert bill['total'] == pytest.approx(bill['subtotal'] + bill['tax'])
    assert (bill['table'], bill['status']) == ('T1', 'open')

    tables = client.get('/api/admin/billing/tables').get_json()['tables']
    t1 = next(t for t in tables if t['label'] == 'T1')
    assert t1['booking']['guestName'] == 'Jordan Ellis'
    assert t1['bill']['total'] == pytest.approx(bill['total'])

    paid = client.post(f"/api/admin/bills/{jordan['id']}/pay", json={'method': 'card'})
    assert paid.status_code == 200
    assert (paid.get_json()['status'], paid.get_json()['method']) == ('paid', 'card')
    today = client.get('/api/admin/analytics?days=1').get_json()
    assert today['totals']['revenue'] == pytest.approx(2 * pizza['price'])


def test_bill_lines_can_be_removed_while_open_and_a_paid_bill_is_locked(client, clock):
    jordan = seat(client, clock, 'RSV-DEMO', '18:00')
    tart = menu_item(client, 'Lemon tart')
    bill = add(client, jordan['id'], tart['id'], 1).get_json()
    line = bill['items'][0]['id']
    bill = client.post(f"/api/admin/bills/{jordan['id']}/items/{line}/remove").get_json()
    assert bill['items'] == [] and bill['total'] == 0

    add(client, jordan['id'], tart['id'], 1)
    client.post(f"/api/admin/bills/{jordan['id']}/pay", json={'method': 'cash'})
    assert add(client, jordan['id'], tart['id'], 1).status_code == 409


def test_only_seated_or_finished_parties_can_be_billed(client):
    sam = booking_by_code(client, 'RSV-M4Q8')
    pizza = menu_item(client, 'Margherita pizza')
    assert add(client, sam['id'], pizza['id']).status_code == 409
    assert add(client, 99999, pizza['id']).status_code == 404


def test_an_empty_bill_cannot_be_paid_and_quantity_is_checked(client, clock):
    jordan = seat(client, clock, 'RSV-DEMO', '18:00')
    assert client.post(f"/api/admin/bills/{jordan['id']}/pay", json={'method': 'card'}).status_code == 409
    assert add(client, jordan['id'], menu_item(client, 'Espresso')['id'], 0).status_code == 400


def test_admin_can_add_a_menu_item(client):
    res = client.post('/api/admin/menu', json={'name': 'Seasonal soup', 'category': 'Starters', 'price': 9, 'cost': 2.5})
    assert res.status_code == 201
    assert menu_item(client, 'Seasonal soup')['price'] == 9


def test_analytics_splits_revenue_costs_and_profit_by_table_and_floor(client):
    a = client.get('/api/admin/analytics?days=28').get_json()
    totals = a['totals']
    assert totals['revenue'] > 0 and totals['covers'] > 0
    assert totals['profit'] == pytest.approx(totals['revenue'] - totals['cogs'] - totals['labor'] - totals['overhead'], abs=0.05)
    assert sum(t['revenue'] for t in a['byTable']) == pytest.approx(totals['revenue'], abs=0.05)
    assert [f['name'] for f in a['byFloor']] == ['Ground floor', 'First floor']
    assert sum(f['profit'] for f in a['byFloor']) == pytest.approx(totals['profit'], abs=0.05)
    assert len(a['byDay']) == 28 and a['byDay'][-1]['date'] == DATE
    assert a['topItems'] and a['byHour']
    assert 0 <= a['noShowRate'] < 0.5


def test_history_covers_the_last_28_days_and_never_double_books(db):
    days = db.execute("SELECT COUNT(DISTINCT date) FROM bookings WHERE date < ?", (DATE,)).fetchone()[0]
    assert days == 28
    clash = db.execute("""
        SELECT COUNT(*) FROM bookings a JOIN bookings b
          ON a.table_id = b.table_id AND a.date = b.date AND a.id < b.id
         AND a.start_min < b.end_min AND b.start_min < a.end_min
       WHERE a.status IN ('booked','seated','done') AND b.status IN ('booked','seated','done')""").fetchone()[0]
    assert clash == 0
