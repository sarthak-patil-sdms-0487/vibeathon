// Operational alerts: full list with a level filter, refreshed every 10 s.
import { api, esc } from '/shared/api.js';
import { alertItem, setHtml, errorText } from '/admin/util.js';

const LINKS = {
  running_late: ['#reservations', 'Open reservations'],
  overdue: ['#reservations', 'Open reservations'],
  large_party: ['#reservations', 'Open reservations'],
  overstay: ['#floor', 'Open floor'],
  long_stay: ['#billing', 'Open billing'],
  unpaid_bill: ['#billing', 'Open billing'],
  cleaning: ['#floor', 'Open floor'],
  out_of_service: ['#floor', 'Open floor'],
  camera_mismatch: ['#vlm', 'Open Live VLM'],
  busy: ['#predictions', 'Open predictions'],
};

export async function render(root, _param, ctx, alive) {
  let level = '';
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Alerts</h1><p>Late guests, long stays, unpaid bills, cleaning and camera mismatches. Refreshes every 10 seconds.</p></div>
      <span class="muted small-text" id="al-time" aria-live="polite"></span>
    </div>
    <div class="row" style="margin-bottom:1rem">
      <div class="segmented" id="al-filter" role="group" aria-label="Alert level">
        <button type="button" data-level="" aria-pressed="true">All</button>
        <button type="button" data-level="critical" aria-pressed="false">Critical</button>
        <button type="button" data-level="warning" aria-pressed="false">Warning</button>
        <button type="button" data-level="info" aria-pressed="false">Info</button>
      </div>
      <span class="muted small-text" id="al-count"></span>
    </div>
    <section class="card"><ul class="alert-list" id="al-list"><li class="empty">Loading…</li></ul></section>`;

  let last = [];
  const draw = () => {
    const shown = level ? last.filter((a) => a.level === level) : last;
    const counts = ['critical', 'warning', 'info'].map((l) => `${last.filter((a) => a.level === l).length} ${l}`).join(' · ');
    document.getElementById('al-count').textContent = counts;
    setHtml(document.getElementById('al-list'), shown.length
      ? shown.map((a) => {
        const link = LINKS[a.kind];
        const target = a.bookingId && (a.kind === 'unpaid_bill' || a.kind === 'long_stay') ? `#billing/${a.bookingId}` : link?.[0];
        return alertItem(a, link ? `<div class="actions"><a class="small-text" href="${esc(target)}">${esc(link[1])} →</a></div>` : '');
      }).join('')
      : `<li class="empty">No ${level ? `${level} ` : ''}alerts right now.</li>`);
  };

  const load = async () => {
    try {
      const data = await api('/api/admin/alerts');
      if (!alive()) return;
      last = data.alerts;
      document.getElementById('al-time').textContent = `Updated ${data.time}`;
      const count = (level) => last.filter((a) => a.level === level).length;
      ctx.updateBadge({ critical: count('critical'), warning: count('warning'), info: count('info') });
      draw();
    } catch (err) {
      if (alive()) ctx.toast(errorText(err), 'error');
    }
  };

  await load();
  ctx.every(load, 10000);
  document.getElementById('al-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-level]');
    if (!b) return;
    level = b.dataset.level;
    document.querySelectorAll('#al-filter button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    draw();
  });
}
