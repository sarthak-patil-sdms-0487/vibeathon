// Admin shell: hash router, header clock, AI mode pills, alert badge and toasts.
// Each section lives in /admin/views/<name>.js and exports render(root, param, ctx).
import { api, showMessage, clearMessage } from '/shared/api.js';
import { setCurrency, modeLabel } from '/admin/util.js';

const VIEWS = {
  overview: 'Overview',
  reservations: 'Reservations',
  floor: 'Floor management',
  billing: 'Billing',
  analytics: 'Analytics',
  predictions: 'Predictions',
  vlm: 'Live VLM',
  assistant: 'AI assistant',
  alerts: 'Alerts',
};

const viewEl = document.getElementById('view');
const toastEl = document.getElementById('toast');
const titleEl = document.getElementById('topbar-title');
const badgeEl = document.getElementById('alert-count');
let timers = [];
let leaveHooks = [];
let toastTimer = null;
let renderToken = 0;

const ctx = {
  ai: null,
  overview: null,
  // Intervals registered here stop when the user leaves the section.
  every(fn, ms) { timers.push(setInterval(fn, ms)); },
  // Cleanup that runs when the user leaves the section (webcam, auto-scan, ...).
  onLeave(fn) { leaveHooks.push(fn); },
  toast(text, kind = 'success') {
    showMessage(toastEl, text, kind);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => clearMessage(toastEl), kind === 'error' ? 9000 : 4500);
  },
  go(hash) { location.hash = hash; },
  updateBadge,
  applyAiStatus,
};

function parseHash() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: VIEWS[name] ? name : 'overview', param: rest.join('/') || '' };
}

async function route() {
  const { name, param } = parseHash();
  timers.forEach(clearInterval);
  timers = [];
  leaveHooks.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  leaveHooks = [];
  const token = ++renderToken;
  titleEl.textContent = VIEWS[name];
  document.title = `${VIEWS[name]} · Admin · ${ctx.restaurant || 'Bistro'}`;
  document.querySelectorAll('#side-nav a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  viewEl.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const mod = await import(`/admin/views/${name}.js`);
    if (token !== renderToken) return;
    viewEl.innerHTML = '';
    await mod.render(viewEl, param, ctx, () => token === renderToken);
  } catch (err) {
    if (token !== renderToken) return;
    viewEl.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'message';
    showMessage(p, `Could not load this section: ${err.message}`, 'error');
    viewEl.append(p);
  }
}

// Sidebar badge: critical + warning alerts.
function updateBadge(levels) {
  const urgent = (levels?.critical || 0) + (levels?.warning || 0);
  badgeEl.hidden = urgent === 0;
  badgeEl.textContent = String(urgent);
  badgeEl.title = `${urgent} critical or warning alerts`;
}

function applyAiStatus(ai) {
  if (!ai) return;
  ctx.ai = ai;
  for (const key of ['vlm', 'llm']) {
    const el = document.getElementById(`ai-${key}`);
    const s = ai[key] || {};
    el.className = `ai-pill ${s.mode === 'live' ? 'live' : 'simulation'}`;
    el.textContent = `${key.toUpperCase()}: ${modeLabel(s.mode, s.model)}`;
  }
}

async function poll() {
  try {
    const data = await api('/api/admin/overview');
    ctx.overview = data;
    ctx.restaurant = data.restaurant;
    setCurrency(data.currency);
    document.getElementById('brand-name').textContent = data.restaurant;
    updateBadge(data.alertLevels);
    applyAiStatus(data.ai);
  } catch {
    /* keep the last values; the next poll retries */
  }
}

function tickClock() {
  const now = new Date();
  document.getElementById('clock').textContent = now.toLocaleString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

window.addEventListener('hashchange', route);
tickClock();
setInterval(tickClock, 15000);
setInterval(poll, 10000);
poll().finally(route);
