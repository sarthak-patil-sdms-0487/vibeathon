// Shared helpers for the guest site and the staff board.

// Calls the backend with JSON in and out. API errors become thrown Errors
// whose message is the server's explanation, ready to show to the user;
// err.data holds the full reply (e.g. err.data.alternatives).
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Writes a message into a role="status" element. kind: info | success | error
export function showMessage(el, text, kind = 'info') {
  el.textContent = text;
  el.dataset.kind = kind;
}

export function clearMessage(el) {
  el.textContent = '';
}

// Escapes text for safe use inside HTML templates (guest names are user input).
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Today's date as YYYY-MM-DD in the browser's local time zone.
export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Current local time as HH:MM.
export function nowHHMM() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// '2026-12-11' -> 'Fri 11 Dec'
export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// 1 -> '1 guest', 4 -> '4 guests'
export function guestsText(n) {
  return `${n} ${Number(n) === 1 ? 'guest' : 'guests'}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}
