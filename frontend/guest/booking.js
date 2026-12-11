// "My booking" page.
//   Look up  -> GET  /api/guest/bookings/:code?phone4=
//   Cancel   -> POST /api/guest/bookings/:code/cancel
//   Late     -> POST /api/guest/bookings/:code/late
//   Change   -> POST /api/guest/bookings/:code/reschedule  (times from GET /api/guest/availability)
// The status refreshes every 5 seconds so guests see staff changes (seated, done).
import { api, showMessage, clearMessage, esc, formatDate, guestsText, todayISO } from '/shared/api.js';

const REFRESH_MS = 5000;
const NOTES = {
  booked: 'Your table is reserved. See you soon!',
  seated: "You're seated. Enjoy your meal!",
  done: 'Thanks for dining with us.',
  cancelled: 'This booking is cancelled.',
  no_show: 'This booking was marked as a no-show. Please call us if this is a mistake.',
};

const $ = (id) => document.getElementById(id);
const lookupForm = $('lookup-form');
const panel = $('booking-panel');
const cancelBtn = $('cancel-btn');
const lateBtn = $('late-btn');
const message = $('message');
const changeForm = $('change-form');
const changeBtn = $('change-btn');

let current = null; // { code, phone4 }
let booking = null; // last booking shown
let timer = null;

const prefill = new URLSearchParams(location.search).get('code');
if (prefill) {
  lookupForm.code.value = prefill;
  lookupForm.phone4.focus();
}

lookupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  current = { code: lookupForm.code.value.trim(), phone4: lookupForm.phone4.value.trim() };
  clearMessage(message);
  load(true);
});

async function load(reportErrors) {
  clearTimeout(timer);
  try {
    render(await api(`/api/guest/bookings/${encodeURIComponent(current.code)}?phone4=${encodeURIComponent(current.phone4)}`));
    timer = setTimeout(() => load(false), REFRESH_MS);
  } catch (err) {
    if (reportErrors) {
      panel.hidden = true;
      showMessage(message, err.message, 'error');
    } else {
      timer = setTimeout(() => load(false), REFRESH_MS); // brief network hiccup: try again
    }
  }
}

function render(b) {
  booking = b;
  panel.hidden = false;
  $('b-code').textContent = b.code;
  const badge = $('b-status');
  badge.textContent = b.statusLabel;
  badge.className = `badge ${b.status}`;
  const late = b.runningLate && b.status === 'booked';
  $('b-note').textContent = NOTES[b.status] + (late ? " We know you're running late and are holding your table." : '');
  $('b-details').innerHTML = [
    ['Name', b.guestName], ['Party', guestsText(b.partySize)], ['Date', formatDate(b.date)], ['Time', b.time],
    ...(b.tableLabel ? [['Table', `${b.tableLabel} (your choice)`]] : []),
    ...(b.notes ? [['Notes', b.notes]] : []),
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  const params = new URLSearchParams({ date: b.date, time: b.time, partySize: b.partySize, ...(b.tableLabel ? { table: b.tableLabel } : {}) });
  const view3d = $('view-3d');
  view3d.href = `/explore.html?${params}`;
  view3d.hidden = !(b.status === 'booked' && b.date >= todayISO());
  changeBtn.hidden = b.status !== 'booked';
  if (b.status !== 'booked') changeForm.hidden = true;
  cancelBtn.hidden = b.status !== 'booked';
  lateBtn.hidden = !(b.status === 'booked' && b.date === todayISO() && !b.runningLate);
  $('b-updated').textContent = `Status updated ${new Date().toLocaleTimeString()} · refreshes automatically`;
}

// Cancel asks for a second click instead of a pop-up.
let confirmTimer = null;
function resetCancel() {
  clearTimeout(confirmTimer);
  delete cancelBtn.dataset.confirm;
  cancelBtn.textContent = 'Cancel booking';
}

cancelBtn.addEventListener('click', async () => {
  if (!cancelBtn.dataset.confirm) {
    cancelBtn.dataset.confirm = 'yes';
    cancelBtn.textContent = 'Click again to confirm';
    confirmTimer = setTimeout(resetCancel, 4000);
    return;
  }
  resetCancel();
  try {
    render(await api(`/api/guest/bookings/${encodeURIComponent(current.code)}/cancel`, { method: 'POST', body: { phone4: current.phone4 } }));
    showMessage(message, 'Your booking is cancelled. The table is now free for someone else.', 'success');
  } catch (err) {
    showMessage(message, err.message, 'error');
  }
});

lateBtn.addEventListener('click', async () => {
  try {
    render(await api(`/api/guest/bookings/${encodeURIComponent(current.code)}/late`, { method: 'POST', body: { phone4: current.phone4 } }));
    showMessage(message, "Thanks for letting us know. We're holding your table.", 'success');
  } catch (err) {
    showMessage(message, err.message, 'error');
  }
});

// ---------- change date / time / guests ----------

changeBtn.addEventListener('click', () => {
  changeForm.date.min = todayISO();
  changeForm.date.value = booking.date;
  changeForm.partySize.value = booking.partySize;
  changeForm.hidden = false;
  loadTimes(booking.time);
  changeForm.date.focus();
});

$('change-close').addEventListener('click', () => { changeForm.hidden = true; });

changeForm.addEventListener('change', (event) => {
  if (event.target.name !== 'time') loadTimes(changeForm.time.value);
});

async function loadTimes(keep) {
  const select = changeForm.time;
  const hint = $('change-hint');
  select.innerHTML = '';
  hint.textContent = 'Checking free times…';
  try {
    const { times } = await api(`/api/guest/availability?date=${changeForm.date.value}&partySize=${changeForm.partySize.value}`);
    // the guest's current slot is theirs already, so it stays on the list
    const sameDay = changeForm.date.value === booking.date && Number(changeForm.partySize.value) <= booking.partySize;
    const all = [...new Set([...times, ...(sameDay ? [booking.time] : [])])].sort();
    select.innerHTML = all.map((t) => `<option value="${t}">${t}</option>`).join('');
    if (all.includes(keep)) select.value = keep;
    hint.textContent = all.length
      ? (booking.tableLabel ? `We keep table ${booking.tableLabel} if it is free then; otherwise we give you the best free table.` : 'Only free times are listed.')
      : 'Sorry, no free times for that date and party size.';
  } catch (err) {
    hint.textContent = err.message;
  }
}

changeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = changeForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const updated = await api(`/api/guest/bookings/${encodeURIComponent(current.code)}/reschedule`, {
      method: 'POST',
      body: { phone4: current.phone4, date: changeForm.date.value, time: changeForm.time.value, partySize: Number(changeForm.partySize.value) },
    });
    changeForm.hidden = true;
    render(updated);
    showMessage(message, `Done. Your booking is now ${formatDate(updated.date)} at ${updated.time} for ${guestsText(updated.partySize)}.`, 'success');
  } catch (err) {
    const alternatives = err.data?.alternatives || [];
    showMessage(message, alternatives.length ? `${err.message} Free times: ${alternatives.join(', ')}.` : err.message, 'error');
  } finally {
    button.disabled = false;
  }
});
