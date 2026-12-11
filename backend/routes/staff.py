"""Staff-facing API. Uses the same booking rules as the guest API, so both
sides always agree on which tables are free.

    GET  /api/staff/board?date=&time=     -> every table: free / reserved / seated
    GET  /api/staff/bookings?date=    GET  /api/staff/bookings?date=        -> all bookings for the daystatus=&q=  -> bookings for the day (optional filters)
    POST /api/staff/bookings              -> phone booking (optional tableId)
    POST /api/staff/walk-ins              -> seat a walk-in now
    POST /api/staff/bookings/<id>/status  -> seated | done | cancelled | no_show
"""
from flask import Blueprint, jsonify, request

from backend.routes.common import json_body, service

staff_api = Blueprint('staff_api', __name__)


@staff_api.get('/board')
def board():
    return jsonify(service().board(request.args))


@staff_api.get('/bookings')
def list_bookings():
    return jsonify(service().list_bookings(request.args))


@staff_api.post('/bookings')
def create_phone_booking():
    return jsonify(service().create_phone_booking(json_body())), 201


@staff_api.post('/walk-ins')
def seat_walk_in():
    return jsonify(service().seat_walk_in(json_body())), 201


@staff_api.post('/bookings/<int:booking_id>/status')
def set_status(booking_id):
    return jsonify(service().set_status(booking_id, json_body().get('status')))
