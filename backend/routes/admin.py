"""Admin API (dashboard). Same database and booking rules as the guest and
host-board APIs. No login in this local demo; see README assumptions.

    GET  /api/admin/overview                      KPIs, alerts, upcoming arrivals, AI mode
    POST /api/admin/bookings/<id>                 edit / reschedule a booking
    GET  /api/admin/tables                        floor plan for management
    POST /api/admin/tables                        add a table
    POST /api/admin/tables/<id>                   edit a table (seats, floor, zone, position, features)
    POST /api/admin/tables/<id>/service           available | cleaning | out_of_service
    GET  /api/admin/menu   POST /api/admin/menu   menu items
    GET  /api/admin/billing/tables                each table's current party and bill
    GET  /api/admin/bills?date=                   bills for a day
    GET  /api/admin/bills/<booking_id>            one bill
    POST /api/admin/bills/<booking_id>/items      add an item {menuItemId, qty}
    POST /api/admin/bills/<booking_id>/items/<line_id>/remove
    POST /api/admin/bills/<booking_id>/pay        {method}
    GET  /api/admin/analytics?days=28             revenue, costs, profit by table / floor / day / hour
    GET  /api/admin/predictions                   demand forecast, wait times, no-show risk
    GET  /api/admin/alerts                        automated operational alerts
    POST /api/admin/vlm/analyze                   camera image (multipart "image" or JSON data URL) -> table analysis
    POST /api/admin/vlm/simulate                  simulated camera scan from live floor data
    GET  /api/admin/vlm/latest                    recent scans and per-table readings
    GET  /api/admin/automation/log                what the automation did
    GET|POST /api/admin/automation/settings       {autoApplyVlm}
    POST /api/admin/ai/insights                   business insights
    POST /api/admin/ai/assistant                  manager assistant {message, history}
    GET  /api/admin/ai/seating?date=&time=&partySize=&preference=  seating recommendation
"""
import base64
import binascii
import re

from flask import Blueprint, jsonify, request

from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.routes.common import json_body, service, services

admin_api = Blueprint('admin_api', __name__)
IMAGE_TYPES = ('image/jpeg', 'image/png', 'image/webp', 'image/gif')


@admin_api.get('/overview')
def overview():
    s = services()
    return jsonify(s.ops.overview(s.ai.status()))


@admin_api.post('/bookings/<int:booking_id>')
def update_booking(booking_id):
    return jsonify(service().update_booking(booking_id, json_body()))


@admin_api.get('/tables')
def tables():
    return jsonify(services().floor.list())


@admin_api.post('/tables')
def create_table():
    return jsonify(services().floor.create(json_body())), 201


@admin_api.post('/tables/<int:table_id>')
def update_table(table_id):
    return jsonify(services().floor.update(table_id, json_body()))


@admin_api.post('/tables/<int:table_id>/service')
def table_service(table_id):
    return jsonify(services().floor.set_service(table_id, json_body().get('status')))


@admin_api.get('/menu')
def menu():
    return jsonify(services().billing.menu())


@admin_api.post('/menu')
def add_menu_item():
    return jsonify(services().billing.add_menu_item(json_body())), 201


@admin_api.get('/billing/tables')
def billing_tables():
    return jsonify(services().billing.tables_today())


@admin_api.get('/bills')
def bills_for_day():
    s = services()
    date = v.parse_date(request.args.get('date')) if request.args.get('date') else s.bookings.clock()[0]
    return jsonify(s.billing.bills_for_day(date))


@admin_api.get('/bills/<int:booking_id>')
def bill(booking_id):
    return jsonify(services().billing.bill(booking_id))


@admin_api.post('/bills/<int:booking_id>/items')
def add_bill_item(booking_id):
    return jsonify(services().billing.add_item(booking_id, json_body()))


@admin_api.post('/bills/<int:booking_id>/items/<int:line_id>/remove')
def remove_bill_item(booking_id, line_id):
    return jsonify(services().billing.remove_item(booking_id, line_id))


@admin_api.post('/bills/<int:booking_id>/pay')
def pay_bill(booking_id):
    return jsonify(services().billing.pay(booking_id, json_body()))


@admin_api.get('/analytics')
def analytics():
    return jsonify(services().analytics.financials(request.args))


@admin_api.get('/predictions')
def predictions():
    return jsonify(services().ops.predictions())


@admin_api.get('/alerts')
def alerts():
    return jsonify(services().ops.alerts())


def _uploaded_image():
    """(bytes, mime) from a multipart upload or a JSON data URL; (None, None) if absent."""
    upload = request.files.get('image')
    if upload:
        data = upload.read()
        mime = upload.mimetype if upload.mimetype in IMAGE_TYPES else 'image/jpeg'
        return (data or None), mime
    url = json_body().get('image')
    if not url:
        return None, None
    match = re.fullmatch(r'data:(image/[a-z+.-]+);base64,(.+)', str(url), re.S)
    if not match or match.group(1) not in IMAGE_TYPES:
        raise ApiError(400, 'Image must be a JPEG, PNG, WebP or GIF data URL.')
    try:
        return base64.b64decode(match.group(2), validate=True), match.group(1)
    except (binascii.Error, ValueError):
        raise ApiError(400, 'The image data is not valid base64.') from None


@admin_api.post('/vlm/analyze')
def vlm_analyze():
    image, mime = _uploaded_image()
    camera = (request.form.get('camera') or json_body().get('camera') or 'Main dining room')[:60]
    return jsonify(services().ai.scan(image, mime, camera=camera))


@admin_api.post('/vlm/simulate')
def vlm_simulate():
    camera = (json_body().get('camera') or 'Main dining room')[:60]
    return jsonify(services().ai.scan(simulate=True, camera=camera))


@admin_api.get('/vlm/latest')
def vlm_latest():
    return jsonify(services().ai.latest())


@admin_api.get('/automation/log')
def automation_log():
    limit = request.args.get('limit', 50, type=int)  # not a number -> 50
    return jsonify(services().log.recent(min(max(limit, 1), 200)))


@admin_api.get('/automation/settings')
def automation_settings():
    return jsonify(services().settings.all())


@admin_api.post('/automation/settings')
def update_automation_settings():
    return jsonify(services().settings.update(json_body()))


@admin_api.post('/ai/insights')
def ai_insights():
    return jsonify(services().ai.insights())


@admin_api.post('/ai/assistant')
def ai_assistant():
    return jsonify(services().ai.assistant(json_body()))


@admin_api.get('/ai/seating')
def ai_seating():
    return jsonify(services().ai.recommend(request.args))
