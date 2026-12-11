"""Builds the Flask app. One backend and one database serve every interface:

    /api/guest/*  -> customer site + 3D walkthrough (frontend/guest)
    /api/staff/*  -> host seating board            (frontend/staff)
    /api/admin/*  -> admin dashboard               (frontend/admin)
    /api/ai/status-> which AI services are live or simulated

Built by a function so tests can make their own copy with a test database,
a test clock and fake AI settings.
"""
from dataclasses import dataclass

from flask import Flask, jsonify, redirect, request, send_from_directory
from werkzeug.exceptions import HTTPException

from backend import config
from backend.ai.llm import LLMService
from backend.ai.settings import load_ai_settings
from backend.ai.vlm import VLMService
from backend.lib.errors import ApiError
from backend.routes.admin import admin_api
from backend.routes.guest import guest_api
from backend.routes.staff import staff_api
from backend.services.activity import ActivityLog, Settings
from backend.services.ai_ops import AIOps
from backend.services.analytics import AnalyticsService
from backend.services.billing import BillingService
from backend.services.bookings import BookingService
from backend.services.floor import FloorService
from backend.services.operations import OperationsService

GUEST_DIR = config.FRONTEND_DIR / 'guest'
STAFF_DIR = config.FRONTEND_DIR / 'staff'
ADMIN_DIR = config.FRONTEND_DIR / 'admin'
SHARED_DIR = config.FRONTEND_DIR / 'shared'


@dataclass
class Services:
    bookings: BookingService
    floor: FloorService
    billing: BillingService
    analytics: AnalyticsService
    ops: OperationsService
    ai: AIOps
    log: ActivityLog
    settings: Settings


def build_services(db, now=None, ai=None, transport=None):
    ai = ai if ai is not None else load_ai_settings()
    bookings = BookingService(db, now=now)
    log = ActivityLog(bookings)
    settings = Settings(bookings)
    floor = FloorService(bookings, log)
    billing = BillingService(bookings, log)
    analytics = AnalyticsService(bookings)
    ops = OperationsService(bookings, analytics)
    llm = LLMService(ai.llm, transport, ai.timeout)
    vlm = VLMService(ai.vlm, transport, ai.timeout)
    return Services(bookings, floor, billing, analytics, ops,
                    AIOps(bookings, floor, billing, analytics, ops, llm, vlm, log, settings), log, settings)


def create_app(db, now=None, ai=None, transport=None):
    app = Flask(__name__, static_folder=None)
    app.config['MAX_CONTENT_LENGTH'] = 12 * 1024 * 1024  # camera images
    services = build_services(db, now, ai, transport)
    app.config['SERVICES'] = services
    app.config['BOOKINGS'] = services.bookings

    # ---------- API ----------
    @app.get('/api/health')
    def health():
        return jsonify(ok=True)

    @app.get('/api/ai/status')
    def ai_status():
        return jsonify(services.ai.status())

    app.register_blueprint(guest_api, url_prefix='/api/guest')
    app.register_blueprint(staff_api, url_prefix='/api/staff')
    app.register_blueprint(admin_api, url_prefix='/api/admin')

    @app.errorhandler(ApiError)
    def api_error(error):
        return jsonify(error=error.message, **error.extra), error.status

    @app.errorhandler(HTTPException)
    def http_error(error):
        if request.path.startswith('/api/'):
            message = {404: 'Not found', 413: 'That file is too large (12 MB at most).'}.get(error.code, error.description)
            return jsonify(error=message), error.code
        return error

    @app.errorhandler(Exception)
    def unexpected_error(error):
        app.logger.exception('Unexpected error')
        return jsonify(error='Something went wrong on our side. Please try again.'), 500

    # ---------- Frontend (pages use absolute paths like /shared/styles.css) ----------
    for name, folder in (('staff', STAFF_DIR), ('admin', ADMIN_DIR)):
        def files(filename, folder=folder):
            return send_from_directory(folder, filename)

        app.add_url_rule(f'/{name}', f'{name}_redirect', lambda name=name: redirect(f'/{name}/', code=301))
        app.add_url_rule(f'/{name}/', f'{name}_index', files, defaults={'filename': 'index.html'})
        app.add_url_rule(f'/{name}/<path:filename>', f'{name}_files', files)

    @app.get('/shared/<path:filename>')
    def shared_files(filename):
        return send_from_directory(SHARED_DIR, filename)

    @app.get('/', defaults={'filename': 'index.html'})
    @app.get('/<path:filename>')
    def guest_files(filename):
        return send_from_directory(GUEST_DIR, filename)

    return app
