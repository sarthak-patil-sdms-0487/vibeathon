"""Small helpers shared by the routes."""
from flask import current_app, request

from backend.lib.errors import ApiError


def service():
    """The BookingService the app was created with."""
    return current_app.config['BOOKINGS']


def services():
    """All services (bookings, floor, billing, analytics, ops, ai)."""
    return current_app.config['SERVICES']


def json_body():
    data = request.get_json(silent=True)
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise ApiError(400, 'Request body must be a JSON object.')
    return data
