// Guest booking flow.
//   1. Search date + party size  -> GET  /api/guest/availability
//   2. Pick an open time
//   3. Enter details             -> POST /api/guest/bookings -> show code
// If the time was taken meanwhile, the nearest open times are offered instead.
import { api, showMessage, clearMessage, todayISO, formatDate, guestsText } from '/shared/api.js';

const $ = (id) => document.getElementById(id);
const searchCard = $('search');
const searchForm = $('search-form');
const timesCard = $('times');
const timesNote = $('times-note');
const timeList = $('time-list');
const detailsCard = $('details');
const detailsForm = $('details-form');
const confirmation = $('confirmation');
const message = $('message');

const state = { date: null, partySize: null, time: null };

searchForm.date.value = todayISO();
searchForm.date.min = todayISO();

searchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  state.date = searchForm.date.value;
  state.partySize = Number(searchForm.partySize.value);
  state.time = null;
  detailsCard.hidden = true;
  clearMessage(message);
  try {
    const { times } = await api(`/api/guest/availability?date=${encodeURIComponent(state.date)}&partySize=${state.partySize}`);
    if (times.length) {
      showTimes(times, `Open times for ${guestsText(state.partySize)} on ${formatDate(state.date)}:`);
    } else {
      timesCard.hidden = true;
      showMessage(message, `Sorry, we're fully booked for ${guestsText(state.partySize)} on ${formatDate(state.date)}. Please try another day.`);
    }
  } catch (err) {
    timesCard.hidden = true;
    showMessage(message, err.message, 'error');
  }
});

function showTimes(times, note) {
  timesNote.textContent = note;
  timeList.replaceChildren(...times.map((time) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.time = time;
    button.textContent = time;
    button.setAttribute('aria-pressed', 'false');
    return button;
  }));
  timesCard.hidden = false;
}

timeList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-time]');
  if (!button) return;
  state.time = button.dataset.time;
  for (const b of timeList.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
  $('details-summary').textContent = `${guestsText(state.partySize)} · ${formatDate(state.date)} · ${state.time}`;
  detailsCard.hidden = false;
  clearMessage(message);
  detailsForm.name.focus();
});

detailsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = detailsForm.querySelector('button[type=submit]');
  submit.disabled = true;
  try {
    const booking = await api('/api/guest/bookings', {
      method: 'POST',
      body: {
        name: detailsForm.name.value,
        phone: detailsForm.phone.value,
        partySize: state.partySize,
        date: state.date,
        time: state.time,
      },
    });
    showConfirmation(booking);
  } catch (err) {
    showMessage(message, err.message, 'error');
    const alternatives = err.data?.alternatives;
    if (alternatives) {
      // Someone took this time a moment ago: offer the nearest open times.
      detailsCard.hidden = true;
      if (alternatives.length) showTimes(alternatives, 'That time was just taken. These are the nearest open times:');
      else timesCard.hidden = true;
    }
  } finally {
    submit.disabled = false;
  }
});

function showConfirmation(booking) {
  $('confirm-summary').textContent =
    `${booking.guestName} · ${guestsText(booking.partySize)} · ${formatDate(booking.date)} · ${booking.time}`;
  $('booking-code').textContent = booking.code;
  $('manage-link').href = `/booking.html?code=${encodeURIComponent(booking.code)}`;
  searchCard.hidden = true;
  timesCard.hidden = true;
  detailsCard.hidden = true;
  confirmation.hidden = false;
  clearMessage(message);
  detailsForm.reset();
}

$('book-another').addEventListener('click', () => {
  confirmation.hidden = true;
  searchCard.hidden = false;
  searchForm.partySize.focus();
});
