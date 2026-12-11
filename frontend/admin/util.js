// Small helpers shared by the admin views.
import { esc } from '/shared/api.js';

let currencySymbol = '$';
export function setCurrency(symbol) { if (symbol) currencySymbol = symbol; }

export function money(value, digits = 2) {
  const n = Number(value || 0);
  return `${n < 0 ? '−' : ''}${currencySymbol}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

// 12 900 -> $12.9K (stat tiles and axis ticks)
export function compactMoney(value) {
  const n = Number(value || 0);
  if (Math.abs(n) >= 10000) return `${currencySymbol}${(n / 1000).toFixed(Math.abs(n) >= 100000 ? 0 : 1)}K`;
  return money(n, 0);
}

// Axis ticks: $0, $2,000, $60K (no decimals unless needed).
export function tickMoney(value) {
  const n = Number(value || 0);
  if (Math.abs(n) >= 10000) return `${currencySymbol}${Number((n / 1000).toFixed(1))}K`;
  return money(n, 0);
}

export const pct = (x, digits = 0) => `${(Number(x || 0) * 100).toFixed(digits)}%`;
export const num = (n) => Number(n || 0).toLocaleString('en-US');

export function badge(kind, text) {
  return `<span class="badge ${esc(kind)}">${esc(text)}</span>`;
}

export const STATUS_TEXT = { booked: 'Booked', seated: 'Seated', done: 'Done', cancelled: 'Cancelled', no_show: 'No-show' };
export const SERVICE_TEXT = { available: 'Available', cleaning: 'Cleaning', out_of_service: 'Out of service' };
export const LEVEL_TEXT = { critical: 'Critical', warning: 'Warning', info: 'Info' };
export const SOURCE_TEXT = { online: 'Online', phone: 'Phone', walk_in: 'Walk-in' };

// AI mode label: "Live · model", "Simulation", "Fallback to simulation"
export function modeLabel(mode, model) {
  if (mode === 'live') return `Live · ${model || 'model'}`;
  if (mode === 'simulation-fallback') return 'Fallback · simulation';
  return 'Simulation';
}
export function modeBadge(mode, model) {
  return badge(mode === 'live' ? 'live' : 'simulation', modeLabel(mode, model));
}

// Replace innerHTML only when it changed, so buttons are not swapped under the mouse.
const lastHtml = new WeakMap();
export function setHtml(el, html) {
  if (!el || lastHtml.get(el) === html) return false;
  lastHtml.set(el, html);
  el.innerHTML = html;
  return true;
}

// API error -> one readable line, with nearest open times when the server offers them.
export function errorText(err) {
  const alts = err?.data?.alternatives;
  return alts?.length ? `${err.message} Nearest open times: ${alts.join(', ')}.` : (err?.message || 'Something went wrong.');
}

// Form fields -> plain object (empty strings dropped when dropEmpty).
export function formValues(form, dropEmpty = true) {
  const out = {};
  for (const [key, value] of new FormData(form).entries()) {
    if (dropEmpty && value === '') continue;
    out[key] = typeof value === 'string' ? value.trim() : value;
  }
  return out;
}

export function nextSlot() {
  const d = new Date();
  let m = d.getHours() * 60 + d.getMinutes();
  m = Math.ceil(m / 30) * 30;
  m = Math.min(Math.max(m, 17 * 60), 21 * 60 + 30);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function alertItem(a, actions = '') {
  return `<li class="alert ${esc(a.level)}">
    <div class="alert-title">${badge(a.level, LEVEL_TEXT[a.level] || a.level)} ${esc(a.title)}${a.table ? ` <span class="tag">${esc(a.table)}</span>` : ''}</div>
    <p>${esc(a.message)}</p>${actions}
  </li>`;
}

export function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
