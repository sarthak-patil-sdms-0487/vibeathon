"""AI automation: live table analysis from camera images (VLM), automatic
floor-plan updates, business insights, the manager assistant and seating
recommendations (LLM). Every feature works without credentials in a clearly
labelled simulation mode, and falls back to it if the provider fails."""
import json
import random
import re
import uuid

from backend import config
from backend.ai.client import AIError
from backend.lib import validate as v
from backend.lib.errors import ApiError
from backend.services.operations import _minutes
from backend.services.seating import PREFERENCES, rank_tables

SIM_NOTE = 'Simulation mode: results are generated from the live floor data, not from an image.'
NOT_CONFIGURED = 'VLM is not configured (set VLM_API_KEY, VLM_MODEL and VLM_BASE_URL in .env).'


class AIOps:
    def __init__(self, bookings, floor, billing, analytics, ops, llm, vlm, log, settings):
        self.bk, self.conn, self.lock = bookings, bookings.conn, bookings.lock
        self.floor, self.billing, self.analytics, self.ops = floor, billing, analytics, ops
        self.llm, self.vlm, self.log, self.settings = llm, vlm, log, settings

    def status(self):
        return {'vlm': self.vlm.public(), 'llm': self.llm.public()}

    # ---------- VLM: live table analysis ----------

    def _simulate(self, board, recently_done, today, now_min):
        rng = random.Random(f'{today}-{now_min}')
        readings = []
        for t in board['tables']:
            seated = t['state'] == 'seated' and t['booking']
            people = t['booking']['partySize'] if seated else 0
            if seated and people >= 3 and rng.random() < 0.12:
                people -= 1  # someone stepped out
            readings.append({'label': t['label'], 'people': people, 'occupied': bool(seated),
                             'needsCleaning': not seated and t['id'] in recently_done,
                             'confidence': round(0.86 + rng.random() * 0.12, 2)})
        return readings

    def scan(self, image=None, mime=None, *, simulate=False, camera='Main dining room'):
        with self.lock:
            today, now_min = self.bk.clock()
            board = self.bk.board({})
            tables = {t['label']: t for t in self.bk.tables()}
            recently_done = {
                r['table_id'] for r in self.conn.execute(
                    "SELECT table_id, done_at FROM bookings WHERE date = ? AND status = 'done' AND done_at IS NOT NULL",
                    (today,))
                if _minutes(r['done_at'])[0] == today and now_min - _minutes(r['done_at'])[1] < config.CLEANING_MINUTES
            }
        model = None
        if simulate or not image or not self.vlm.configured:
            mode = 'simulation'
            note = SIM_NOTE
            if image and not self.vlm.configured:
                note = f'{NOT_CONFIGURED} Image received ({len(image) // 1024 or 1} KB) but not analysed. {SIM_NOTE}'
            elif not self.vlm.configured:
                note = f'{SIM_NOTE} {NOT_CONFIGURED}'
            readings = self._simulate(board, recently_done, today, now_min)
        else:
            try:
                readings = self.vlm.analyze(image, mime, list(tables.values()))  # network call, outside the lock
                mode, model, note = 'live', self.vlm.settings.model, f'Analysed by {self.vlm.settings.model}.'
            except AIError as error:
                mode = 'simulation-fallback'
                note = f'VLM request failed ({error}). Showing simulated results from the live floor data instead.'
                readings = self._simulate(board, recently_done, today, now_min)
        return self._record(readings, board, tables, mode, model, note, camera)

    def _record(self, readings, board, tables, mode, model, note, camera):
        scan_id = uuid.uuid4().hex[:10]
        seated = {t['label']: t['booking'] for t in board['tables'] if t['state'] == 'seated' and t['booking']}
        auto = self.settings.get('autoApplyVlm')
        observations, applied = [], []
        with self.lock:
            stamp = self.bk.stamp()
            for r in readings:
                table = tables[r['label']]
                expected = seated[r['label']]['partySize'] if r['label'] in seated else 0
                matches = r['occupied'] == (r['label'] in seated)
                self.conn.execute(
                    'INSERT INTO vlm_observations (scan_id, created_at, table_id, people, occupied, needs_cleaning, confidence, '
                    'expected_people, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    (scan_id, stamp, table['id'], r['people'], int(r['occupied']), int(r['needsCleaning']),
                     r['confidence'], expected, mode))
                self.conn.execute('UPDATE restaurant_tables SET observed_people = ?, observed_at = ? WHERE id = ?',
                                  (r['people'], stamp, table['id']))
                observations.append({**r, 'tableId': table['id'], 'zone': table['zone'], 'floor': table['floor'],
                                     'expectedPeople': expected, 'matches': matches,
                                     'serviceStatus': table['service_status']})
                if not auto:
                    continue
                if r['needsCleaning'] and table['service_status'] == 'available':
                    self.floor.set_service(table['id'], 'cleaning', reason='camera')
                    applied.append({'label': r['label'], 'change': 'cleaning',
                                    'message': f"{r['label']} marked for cleaning (camera saw a used table)."})
                elif not r['needsCleaning'] and not r['occupied'] and table['service_status'] == 'cleaning':
                    self.floor.set_service(table['id'], 'available', reason='camera')
                    applied.append({'label': r['label'], 'change': 'available',
                                    'message': f"{r['label']} is clean and available again."})
            mismatches = [o for o in observations if not o['matches']]
            if mismatches:
                self.log('vlm', 'Camera and seating plan disagree at ' + ', '.join(o['label'] for o in mismatches) + '.')
            self.log('vlm', f"{mode.title()} scan of {camera}: {sum(o['people'] for o in observations)} guests at "
                            f"{sum(o['occupied'] for o in observations)} tables.")
        return {
            'scanId': scan_id, 'mode': mode, 'model': model, 'note': note, 'camera': camera, 'scannedAt': stamp,
            'autoApply': auto, 'observations': observations, 'applied': applied,
            'summary': {'tablesSeen': len(observations), 'people': sum(o['people'] for o in observations),
                        'expectedPeople': sum(o['expectedPeople'] for o in observations),
                        'occupiedTables': sum(o['occupied'] for o in observations),
                        'cleaningTables': sum(o['needsCleaning'] for o in observations),
                        'mismatches': len(mismatches)},
        }

    def latest(self):
        with self.lock:
            rows = self.conn.execute(
                'SELECT scan_id, MIN(created_at) AS at, mode, SUM(people) AS people, SUM(occupied) AS occupied, '
                'SUM(needs_cleaning) AS cleaning FROM vlm_observations GROUP BY scan_id ORDER BY MAX(id) DESC LIMIT 10'
            ).fetchall()
            return {'scans': [dict(r) for r in rows], 'tables': [
                {'label': t['label'], 'observedPeople': t['observed_people'], 'observedAt': t['observed_at'],
                 'serviceStatus': t['service_status']} for t in self.bk.tables()]}

    # ---------- shared context ----------

    def context(self):
        """A compact snapshot of the restaurant for the LLM (no phone numbers)."""
        overview = self.ops.overview(self.status())
        week = self.analytics.financials({'days': 7})
        predictions = self.ops.predictions()
        board = self.bk.board({})
        return {
            'restaurant': config.RESTAURANT_NAME, 'date': overview['date'], 'time': overview['time'],
            'currency': config.CURRENCY, 'kpis': overview['kpis'],
            'tablesNow': [{'table': t['label'], 'seats': t['capacity'], 'zone': t['zone'], 'state': t['state'],
                           'service': t['service'], 'guest': t['booking']['guestName'] if t['booking'] else None,
                           'next': t['next']} for t in board['tables']],
            'alerts': [a['message'] for a in overview['alerts']],
            'upcoming': overview['upcoming'],
            'last7Days': {k: week['totals'][k] for k in ('revenue', 'profit', 'margin', 'covers', 'avgSpendPerCover')},
            'bestTables7Days': [{'table': t['label'], 'profit': t['profit']}
                                for t in sorted(week['byTable'], key=lambda t: -t['profit'])[:3]],
            'forecast': predictions['demand'][:3], 'waitTimes': predictions['waitTimes'],
        }

    # ---------- LLM: manager assistant ----------

    def assistant(self, body):
        message = ' '.join(str(body.get('message') or '').split())
        if not message:
            raise ApiError(400, 'Please type a question.')
        if len(message) > 1000:
            raise ApiError(400, 'Please keep the question under 1000 characters.')
        history = [{'role': m['role'], 'content': str(m['content'])[:2000]}
                   for m in (body.get('history') or [])[-10:]
                   if isinstance(m, dict) and m.get('role') in ('user', 'assistant') and m.get('content')]
        if self.llm.configured:
            system = (f'You are the AI restaurant manager assistant for {config.RESTAURANT_NAME}. Answer the manager '
                      'briefly and concretely using only the live data below. Use the currency symbol given. If the data '
                      'does not answer the question, say so.\n\nLIVE DATA (JSON):\n' + json.dumps(self.context()))
            try:
                reply = self.llm.reply([{'role': 'system', 'content': system}, *history,
                                        {'role': 'user', 'content': message}])
                return {'mode': 'live', 'model': self.llm.settings.model, 'reply': reply}
            except AIError as error:
                return {'mode': 'simulation-fallback', 'model': None, 'reply': self._simulated_answer(message),
                        'note': f'LLM request failed ({error}). Answered from rules instead.'}
        return {'mode': 'simulation', 'model': None, 'reply': self._simulated_answer(message)}

    def _simulated_answer(self, message):
        text = message.lower()
        has = lambda *words: any(re.search(rf'\b{w}', text) for w in words)  # noqa: E731
        c = config.CURRENCY
        if has('late', 'overdue', 'no-show', 'no show', 'missing'):
            alerts = [a for a in self.ops.alerts()['alerts'] if a['kind'] in ('overdue', 'running_late')]
            return ' '.join(a['message'] for a in alerts) if alerts else 'Nobody is late right now.'
        if has('wait', 'queue'):
            size = int(next(iter(re.findall(r'\d+', text)), 2))
            try:
                w = self.ops.wait_time({'partySize': size})
            except ApiError as error:
                return error.message
            return (f'A walk-in party of {size} can be seated now (0 min wait).' if w['waitMinutes'] == 0
                    else f"A walk-in party of {size} would wait about {w['waitMinutes']} min (ready around {w['readyAt']})."
                    if w['waitMinutes'] is not None else f'No table for {size} is expected to free up tonight (0 min of capacity left).')
        if has('free', 'available', 'empty', 'open table'):
            board = self.bk.board({})
            usable = [t for t in board['tables'] if t['service'] != 'out_of_service']
            free = [f"{t['label']} ({t['capacity']})" for t in usable if t['state'] == 'free']
            return (f"{len(free)} tables are free right now ({board['time']}): {', '.join(free) or 'none'}. "
                    f"{sum(t['state'] == 'reserved' for t in usable)} reserved, "
                    f"{sum(t['state'] == 'seated' for t in usable)} seated.")
        if has('revenue', 'sales', 'profit', 'money', 'earn', 'income', 'margin'):
            week = self.analytics.financials({'days': 7})
            today = self.analytics.financials({'days': 1})['totals']
            best = max(week['byTable'], key=lambda t: t['profit'])
            t = week['totals']
            return (f"Last 7 days: revenue {c}{t['revenue']:,.2f}, profit {c}{t['profit']:,.2f} "
                    f"({t['margin']:.0%} margin) from {t['covers']} covers. Today so far: {c}{today['revenue']:,.2f} paid. "
                    f"Most profitable table this week: {best['label']} ({c}{best['profit']:,.2f}).")
        if has('busy', 'forecast', 'predict', 'tomorrow', 'tonight', 'expect', 'week ahead', 'demand'):
            demand = self.ops.predictions()['demand']
            day = demand[1] if has('tomorrow') else demand[0]
            name = 'Tomorrow' if has('tomorrow') else 'Today'
            return (f"{name} ({day['weekday']} {day['date']}): about {day['forecastCovers']} covers forecast "
                    f"({day['bookedCovers']} already booked, a typical {day['weekday']} has {day['typicalCovers']}). "
                    f"Expected revenue about {c}{day['expectedRevenue']:,.0f}; looks {day['level']}.")
        if has('clean'):
            tables = [t['label'] for t in self.bk.tables() if t['service_status'] == 'cleaning']
            return f"Tables waiting for cleaning: {', '.join(tables)}." if tables else 'No tables are waiting for cleaning.'
        if has('alert', 'problem', 'issue', 'attention', 'urgent'):
            alerts = self.ops.alerts()['alerts']
            return ' '.join(f"[{a['level']}] {a['message']}" for a in alerts[:5]) if alerts else 'No alerts right now.'
        o = self.ops.overview(self.status())['kpis']
        return (f"Right now: {o['tablesFree']} tables free, {o['tablesReserved']} reserved, {o['tablesSeated']} seated, "
                f"{o['coversToday']} covers booked today. Ask me about free tables, wait times, late guests, revenue, "
                'forecasts, cleaning or alerts.')

    # ---------- LLM: business insights ----------

    def insights(self):
        fin = self.analytics.financials({'days': 28})
        predictions = self.ops.predictions()
        if self.llm.configured:
            summary = {'totals': fin['totals'], 'byFloor': fin['byFloor'],
                       'byTable': [{k: t[k] for k in ('label', 'zone', 'revenue', 'profit', 'margin', 'covers')}
                                   for t in fin['byTable']],
                       'byHour': [{k: h[k] for k in ('hour', 'covers', 'revenue')} for h in fin['byHour']],
                       'topItems': fin['topItems'], 'noShowRate': fin['noShowRate'],
                       'cancellationRate': fin['cancellationRate'], 'forecast': predictions['demand']}
            system = ('You are a restaurant business analyst. From the 28-day data, give 4 to 6 specific, actionable '
                      'insights to raise profit and smooth operations. Reply with JSON only: '
                      '{"insights": [{"title": "...", "detail": "...", "impact": "high|medium|low"}]}')
            try:
                data = self.llm.json(system, json.dumps(summary))
                items = [{'title': str(i.get('title', ''))[:120], 'detail': str(i.get('detail', ''))[:600],
                          'impact': i.get('impact') if i.get('impact') in ('high', 'medium', 'low') else 'medium'}
                         for i in data.get('insights', []) if isinstance(i, dict) and i.get('title')]
                if items:
                    return {'mode': 'live', 'model': self.llm.settings.model, 'insights': items}
                raise AIError('No insights in the reply.')
            except AIError as error:
                return {'mode': 'simulation-fallback', 'model': None, 'insights': self._rule_insights(fin, predictions),
                        'note': f'LLM request failed ({error}). Showing rule-based insights.'}
        return {'mode': 'simulation', 'model': None, 'insights': self._rule_insights(fin, predictions)}

    @staticmethod
    def _rule_insights(fin, predictions):
        c = config.CURRENCY
        tables = [t for t in fin['byTable'] if t['seatings']]
        found = []
        if tables:
            best = max(tables, key=lambda t: t['profit'])
            worst = min(tables, key=lambda t: t['profit'] / max(1, t['seatings']))
            found.append({'title': f"{best['label']} ({best['zone']}) is your most profitable table",
                          'detail': f"{c}{best['profit']:,.0f} profit over 28 days from {best['seatings']} seatings "
                                    f"({best['margin']:.0%} margin). Offer it first for premium bookings.",
                          'impact': 'high'})
            found.append({'title': f"{worst['label']} earns the least per seating",
                          'detail': f"{c}{worst['profit'] / max(1, worst['seatings']):,.0f} profit per seating. Seat smaller "
                                    'parties there or use it for walk-ins at peak times.', 'impact': 'medium'})
        floors = [f for f in fin['byFloor'] if f['seatings']]
        if len(floors) > 1:
            hi, lo = max(floors, key=lambda f: f['avgSpendPerCover']), min(floors, key=lambda f: f['avgSpendPerCover'])
            found.append({'title': f"Guests spend more on the {hi['name'].lower()}",
                          'detail': f"{c}{hi['avgSpendPerCover']:.2f} per guest vs {c}{lo['avgSpendPerCover']:.2f} on the "
                                    f"{lo['name'].lower()}. Recommend it in the booking flow and the 3D tour.",
                          'impact': 'medium'})
        hours = [h for h in fin['byHour'] if h['covers']]
        if hours:
            quiet = min(hours, key=lambda h: h['covers'])
            found.append({'title': f"{quiet['hour']} is the quietest hour",
                          'detail': f"Only {quiet['covers']} covers in 28 days start then. An early-bird menu or "
                                    'set-price offer could fill it.', 'impact': 'medium'})
        if fin['topItems']:
            item = max(fin['topItems'], key=lambda i: i['margin'])
            found.append({'title': f"Feature {item['name']}",
                          'detail': f"{item['margin']:.0%} margin and {item['qty']} sold. Suggest it when taking orders.",
                          'impact': 'low'})
        found.append({'title': f"No-show rate is {fin['noShowRate']:.0%}",
                      'detail': 'Send a reminder the morning of the booking and ask guests to use "Running late". '
                                'Large online parties carry the highest risk.',
                      'impact': 'high' if fin['noShowRate'] > 0.08 else 'low'})
        busiest = max(predictions['demand'], key=lambda d: d['forecastCovers'])
        found.append({'title': f"Plan staff for {busiest['weekday']} {busiest['date']}",
                      'detail': f"About {busiest['forecastCovers']} covers forecast ({busiest['bookedCovers']} booked so far).",
                      'impact': 'medium'})
        return found

    # ---------- LLM: seating recommendations ----------

    def recommend(self, query):
        preference = (query.get('preference') or 'any').strip().lower()
        if preference not in PREFERENCES:
            raise ApiError(400, 'Preference must be one of: ' + ', '.join(PREFERENCES) + '.')
        note = v.parse_notes(query.get('note'))
        plan = self.bk.floorplan(query)
        candidates = [t for t in plan['tables'] if t['status'] == 'available']
        ranked = rank_tables(candidates, plan['partySize'], preference)
        result = {'mode': 'simulation', 'model': None, 'preference': preference, 'date': plan['date'],
                  'time': plan['time'], 'partySize': plan['partySize']}
        if self.llm.configured and ranked:
            system = ('You help guests choose a restaurant table. Rank the best candidates (at most 3) for this guest. '
                      'Use only labels from the list. Reply with JSON only: '
                      '{"ranking": [{"label": "T1", "reason": "one short sentence for the guest"}]}')
            user = json.dumps({'partySize': plan['partySize'], 'time': plan['time'], 'preference': preference,
                               'note': note, 'candidates': [{k: t[k] for k in ('label', 'capacity', 'zone', 'floorName',
                                                                               'features')} for t in ranked]})
            try:
                order = self.llm.json(system, user).get('ranking') or []
                by_label = {t['label']: t for t in ranked}
                picked = []
                for item in order if isinstance(order, list) else []:
                    label = str(item.get('label', '')).upper() if isinstance(item, dict) else ''
                    if label in by_label and by_label[label] not in picked:
                        table = by_label[label]
                        if item.get('reason'):
                            table = {**table, 'reasons': [str(item['reason'])[:200], *table['reasons']]}
                        picked.append(table)
                if not picked:
                    raise AIError('No usable tables in the ranking.')
                labels = {t['label'] for t in picked}
                ranked = picked + [t for t in ranked if t['label'] not in labels]
                result.update(mode='live', model=self.llm.settings.model)
            except AIError as error:
                result.update(mode='simulation-fallback', note=f'LLM request failed ({error}). Ranked by rules.')
        keys = ('id', 'label', 'capacity', 'zone', 'floor', 'floorName', 'features', 'x', 'z', 'score', 'reasons')
        result['recommendations'] = [{**{k: t[k] for k in keys}, 'tableId': t['id']} for t in ranked[:3]]
        return result
