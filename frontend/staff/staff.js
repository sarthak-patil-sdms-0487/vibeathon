// Staff seating board.
//   Board     -> GET  /api/staff/board?date=&time=
//   Bookings  -> GET  /api/staff/bookings?date=
//   Status    -> POST /api/staff/bookings/:id/status
//   Walk-in   -> POST /api/staff/walk-ins
//   Phone     -> POST /api/staff/bookings
// Refreshes every 5 seconds so new guest bookings appear on their own
// (highlighted for a few seconds). "Now" keeps the board on the live time.
import { api, showMessage, todayISO, nowHHMM, esc, formatDate, guestsText } from '/shared/api.js';

const REFRESH_MS = 5000;
const NEW_HIGHLIGHT_MS = 20000;
const OVERDUE_MINUTES = 15;
const STATE_LABELS = { free: 'Free', reserved: 'Reserved', seated: 'Seated' };
const SOURCE_LABELS = { online: 'Online', phone: 'Phone', walk_in: 'Walk-in' };

const $ = (id) => document.getElementById(id);
const viewForm = $('view-form');
const boardEl = $('board');
const rowsEl = $('booking-rows');
const legendEl = $('legend');
const updatedEl = $('last-updated');
const message = $('message');
const walkinForm = $('walkin-form');
const phoneForm = $('phone-form');

let followNow = true;          // board follows the clock until staff pick a time
let timer = null;
let seenDate = null;
const seen = new Set();        // booking ids already shown, to spot new ones
const newUntil = new Map();    // booking id -> highlight end time

phoneForm.date.value = todayISO();
phoneForm.date.min = todayISO();

// ---------- refresh loop ----------

async function refresh() {
  clearTimeout(timer);
  if (followNow) {
    viewForm.date.value = todayISO();
    viewForm.time.value = nowHHMM();
  }
  const date = viewForm.date.value;
  const time = viewForm.time.value;
  try {
    const [board, list] = await Promise.all([
      api(`/api/staff/board?date=${date}&time=${time}`),
      api(`/api/staff/bookings?date=${date}`),
    ]);
    trackNew(date, list.bookings);
    renderBoard(board);
    renderBookings(list.bookings, date);
    fillTableChoices(board.tables);
    updatedEl.textContent = `${followNow ? 'Live' : `Showing ${formatDate(date)} ${time}`} · updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    updatedEl.textContent = `Could not refresh: ${err.message}`;
  }
  timer = setTimeout(refresh, REFRESH_MS);
}

function trackNew(date, bookings) {
  const firstLook = seenDate !== date;
  if (firstLook) { seen.clear(); seenDate = date; }
  for (const b of bookings) {
    if (!seen.has(b.id)) {
      seen.add(b.id);
      if (!firstLook) newUntil.set(b.id, Date.now() + NEW_HIGHLIGHT_MS);
    }
  }
}

const isNew = (id) => (newUntil.get(id) || 0) > Date.now();

// Only touch the page when the content changed, so buttons are not replaced
// under the mouse on every 5-second refresh.
const lastHtml = new Map();
function setHtml(el, html) {
  if (lastHtml.get(el) === html) return;
  lastHtml.set(el, html);
  el.innerHTML = html;
}

// ---------- rendering ----------

function minutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function flags(b) {
  const out = [];
  if (b.status === 'booked' && b.runningLate) out.push('<span class="badge late">Running late</span>');
  else if (b.status === 'booked' && b.date === todayISO() && minutes(nowHHMM()) >= minutes(b.time) + OVERDUE_MINUTES) {
    out.push('<span class="badge overdue">Overdue</span>');
  }
  return out.length ? `<span class="flags">${out.join('')}</span>` : '';
}

const sourceTag = (s) => `<span class="tag ${esc(s)}">${esc(SOURCE_LABELS[s] || s)}</span>`;
const actionButton = (id, status, label, style = '') =>
  `<button type="button" class="small ${style}" data-id="${Number(id)}" data-status="${esc(status)}">${esc(label)}</button>`;

function renderBoard(board) {
  const counts = { free: 0, reserved: 0, seated: 0 };
  setHtml(boardEl, board.tables.map((t) => {
    counts[t.state] += 1;
    const b = t.booking;
    let body;
    if (b) {
      body = `<p class="who">${esc(b.guestName)} <span class="muted">(${b.partySize})</span></p>
              <p class="when">${esc(b.time)}–${esc(b.endTime)} ${sourceTag(b.source)} ${flags(b)}</p>`;
    } else if (t.next) {
      body = `<p class="when">Next: ${esc(t.next.time)} · ${esc(t.next.guestName)} (${t.next.partySize})</p>`;
    } else {
      body = '<p class="when">No more bookings today</p>';
    }
    let action = '';
    if (b && b.status === 'booked') action = actionButton(b.id, 'seated', 'Seat');
    if (b && b.status === 'seated') action = actionButton(b.id, 'done', 'Done');
    return `<article class="table-card ${t.state}${b && isNew(b.id) ? ' is-new' : ''}" aria-label="Table ${esc(t.label)}: ${STATE_LABELS[t.state]}">
      <h3>${esc(t.label)} <span class="badge ${t.state}">${STATE_LABELS[t.state]}</span></h3>
      <p class="meta">${t.capacity} seats · ${esc(t.zone)}${t.floor ? ' · 1st floor' : ''}${SERVICE_TAGS[t.service] || ''}</p>
      ${body}
      ${action ? `<div class="actions">${action}</div>` : ''}
    </article>`;
  }).join(''));
  setHtml(legendEl, Object.entries(counts)
    .map(([state, n]) => `<span class="badge ${state}">${STATE_LABELS[state]}: ${n}</span>`).join(''));
}

// Set by the admin dashboard or the camera (VLM) automation.
const SERVICE_TAGS = {
  cleaning: ' <span class="tag service-cleaning">Needs cleaning</span>',
  out_of_service: ' <span class="tag service-out">Out of service</span>',
};

function renderBookings(bookings) {
  if (!bookings.length) {
    setHtml(rowsEl, '<tr><td colspan="7" class="muted">No bookings for this day.</td></tr>');
    return;
  }
  setHtml(rowsEl, bookings.map((b) => {
    const active = b.status === 'booked' || b.status === 'seated';
    let actions = '';
    if (b.status === 'booked') {
      actions = [actionButton(b.id, 'seated', 'Seat'), actionButton(b.id, 'no_show', 'No-show', 'secondary'),
        actionButton(b.id, 'cancelled', 'Cancel', 'danger')].join('');
    } else if (b.status === 'seated') {
      actions = actionButton(b.id, 'done', 'Done');
    }
    const classes = [isNew(b.id) ? 'is-new' : '', active ? '' : 'inactive'].join(' ').trim();
    return `<tr class="${classes}">
      <td>${esc(b.time)}</td>
      <td>${esc(b.guestName)}${b.phone ? `<br><span class="muted small-text">${esc(b.phone)} · ${esc(b.code)}</span>` : ''}</td>
      <td>${b.partySize}</td>
      <td>${esc(b.table)}</td>
      <td>${sourceTag(b.source)}</td>
      <td><span class="badge ${esc(b.status)}">${esc(b.statusLabel)}</span> ${flags(b)}</td>
      <td class="row-actions">${actions}</td>
    </tr>`;
  }).join(''));
}

function fillTableChoices(tables) {
  const select = phoneForm.tableId;
  if (select.options.length > 1) return;
  for (const t of tables) select.add(new Option(`${t.label} (${t.capacity} seats, ${t.zone})`, t.id));
}

// ---------- actions ----------

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-status]');
  if (!button) return;
  button.disabled = true;
  try {
    const b = await api(`/api/staff/bookings/${button.dataset.id}/status`, { method: 'POST', body: { status: button.dataset.status } });
    showMessage(message, `${b.guestName} (${b.table}): ${b.statusLabel}.`, 'success');
  } catch (err) {
    showMessage(message, err.message, 'error');
  } finally {
    button.disabled = false; // the board may not redraw if nothing changed
  }
  refresh();
});

function alternativesText(err) {
  const alts = err.data?.alternatives;
  return alts && alts.length ? ` Nearest open times: ${alts.join(', ')}.` : '';
}

walkinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const b = await api('/api/staff/walk-ins', {
      method: 'POST', body: { partySize: Number(walkinForm.partySize.value), name: walkinForm.name.value },
    });
    showMessage(message, `Seated ${b.guestName} (${guestsText(b.partySize)}) at ${b.table}.`, 'success');
    walkinForm.reset();
    followNow = true; // show the live board, where the walk-in now sits
  } catch (err) {
    showMessage(message, err.message + alternativesText(err), 'error');
  }
  refresh();
});

phoneForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const b = await api('/api/staff/bookings', {
      method: 'POST',
      body: {
        name: phoneForm.name.value, phone: phoneForm.phone.value, partySize: Number(phoneForm.partySize.value),
        date: phoneForm.date.value, time: phoneForm.time.value, tableId: phoneForm.tableId.value || null,
      },
    });
    showMessage(message, `Booked ${b.guestName} (${guestsText(b.partySize)}) for ${formatDate(b.date)} ${b.time} at ${b.table}. Code ${b.code}.`, 'success');
    phoneForm.name.value = '';
    phoneForm.phone.value = '';
  } catch (err) {
    showMessage(message, err.message + alternativesText(err), 'error');
  }
  refresh();
});

// ---------- view controls ----------

viewForm.addEventListener('change', () => { followNow = false; refresh(); });
$('now-btn').addEventListener('click', () => { followNow = true; refresh(); });

refresh();
