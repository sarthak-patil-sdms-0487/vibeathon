"""Customer API. Guests see open times, table positions and colours, and
their own booking: never other guests' names, phones or codes.

    GET  /api/guest/availability?date=&partySize=          -> open times
    GET  /api/guest/floorplan?date=&time=&partySize=       -> 3D plan: every table with its status
    GET  /api/guest/recommendations?date=&time=&partySize=&preference=  -> AI seating suggestions
    GET  /api/guest/wait-time?partySize=                   -> walk-in wait prediction
    POST /api/guest/bookings                               -> create booking (optional tableId from 3D)
    GET  /api/guest/bookings/<code>?phone4=1234            -> booking status
    POST /api/guest/bookings/<code>/cancel                 -> cancel      (body: {"phone4"})
    POST /api/guest/bookings/<code>/reschedule             -> new date/time/party/table (body: {"phone4", ...})
    POST /api/guest/bookings/<code>/late                   -> "running late" flag (body: {"phone4"})
"""
from flask import Blueprint, jsonify, request

from backend.routes.common import json_body, service, services

guest_api = Blueprint('guest_api', __name__)


@guest_api.get('/availability')
def availability():
    return jsonify(service().availability(request.args))


@guest_api.get('/floorplan')
def floorplan():
    return jsonify(service().floorplan(request.args))


@guest_api.get('/recommendations')
def recommendations():
    return jsonify(services().ai.recommend(request.args))


@guest_api.get('/wait-time')
def wait_time():
    return jsonify(services().ops.wait_time(request.args))


@guest_api.post('/bookings')
def create_booking():
    return jsonify(service().create_guest_booking(json_body())), 201


@guest_api.get('/bookings/<code>')
def find_booking(code):
    return jsonify(service().find_for_guest(code, request.args.get('phone4')))


@guest_api.post('/bookings/<code>/cancel')
def cancel_booking(code):
    return jsonify(service().cancel_for_guest(code, json_body().get('phone4')))


@guest_api.post('/bookings/<code>/reschedule')
def reschedule_booking(code):
    return jsonify(service().reschedule_for_guest(code, json_body()))


@guest_api.post('/bookings/<code>/late')
def running_late(code):
    return jsonify(service().mark_running_late(code, json_body().get('phone4')))
