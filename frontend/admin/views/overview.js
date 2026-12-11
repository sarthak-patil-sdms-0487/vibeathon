// Overview: KPI tiles, alerts, upcoming arrivals, AI modes and AI insights. Refreshes every 10 s.
import { api, esc, guestsText, formatDate } from '/shared/api.js';
import { money, pct, num, badge, alertItem, modeBadge, setHtml, setCurrency } from '/admin/util.js';

export async function render(root, _param, ctx, alive) {
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Tonight at a glance</h1><p id="ov-date">Live floor, bookings and money for today.</p></div>
      <div class="row"><a class="button-link" href="#reservations">Reservations</a><a class="button-link" href="#floor" style="background:#fff;color:var(--accent)">Floor plan</a></div>
    </div>
    <div class="kpi-grid" id="ov-kpis"></div>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2>Alerts</h2><a href="#alerts">All alerts →</a></div>
        <ul class="alert-list" id="ov-alerts"></ul>
      </section>
      <section class="card">
        <div class="card-head"><h2>Next arrivals</h2><a href="#reservations">All bookings →</a></div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Guest</th><th>Party</th><th>Table</th><th>Status</th></tr></thead><tbody id="ov-upcoming"></tbody></table></div>
      </section>
    </div>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2>AI services</h2><a href="#vlm">Live VLM →</a></div>
        <div id="ov-ai"></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>AI insights</h2><button type="button" id="ov-insights-btn" class="secondary small">Generate insights</button></div>
        <div id="ov-insights"><p class="empty">Ask the AI for three quick actions based on tonight's bookings, money and alerts.</p></div>
      </section>
    </div>`;

  const draw = (data) => {
    setCurrency(data.currency);
    const k = data.kpis;
    document.getElementById('ov-date').textContent = `${formatDate(data.date)} · ${data.time} · ${data.restaurant}`;
    setHtml(document.getElementById('ov-kpis'), [
      tile('Occupancy now', pct(k.occupancy), `${k.tablesSeated} seated · ${k.guestsSeatedNow} guests`),
      tile('Tables free', num(k.tablesFree), `${k.tablesReserved} reserved soon`),
      tile('Bookings today', num(k.bookingsToday), `${num(k.coversToday)} covers`),
      tile('Revenue today', money(k.revenueToday), `${money(k.openBillsToday)} on open bills`),
      tile('Cleaning', num(k.tablesCleaning), `${k.tablesOutOfService} out of service`),
      tile('No-shows today', num(k.noShowsToday), 'Marked by staff'),
    ].join(''));
    setHtml(document.getElementById('ov-alerts'), data.alerts.length
      ? data.alerts.map((a) => alertItem(a)).join('') + (data.alertCount > data.alerts.length ? `<li class="muted small-text">+${data.alertCount - data.alerts.length} more on the Alerts page</li>` : '')
      : '<li class="empty">No alerts. Everything is running smoothly.</li>');
    setHtml(document.getElementById('ov-upcoming'), data.upcoming.length
      ? data.upcoming.map((u) => `<tr><td>${esc(u.time)}</td><td>${esc(u.guestName)}</td><td>${esc(guestsText(u.partySize))}</td><td>${esc(u.table)}</td>
          <td>${u.runningLate ? badge('late', 'Running late') : badge('booked', 'Booked')}</td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">No more arrivals booked today.</td></tr>');
    const ai = data.ai || {};
    setHtml(document.getElementById('ov-ai'), ['vlm', 'llm'].map((key) => {
      const s = ai[key] || {};
      const label = key === 'vlm' ? 'Vision model (camera analysis)' : 'Language model (assistant, insights, seating)';
      return `<div class="row" style="justify-content:space-between;padding:0.4rem 0;border-bottom:1px solid var(--border)">
        <span><strong>${key.toUpperCase()}</strong> · ${esc(label)}${s.provider ? ` <span class="muted small-text">(${esc(s.provider)})</span>` : ''}</span>
        ${modeBadge(s.mode, s.model)}</div>`;
    }).join('') + (ai.vlm?.mode !== 'live' || ai.llm?.mode !== 'live'
      ? '<p class="hint">Simulation mode gives realistic sample answers. Add VLM_* / LLM_* settings to .env and restart to go live.</p>' : ''));
  };

  const load = async () => {
    try {
      const data = await api('/api/admin/overview');
      if (!alive()) return;
      ctx.overview = data;
      ctx.updateBadge(data.alertLevels);
      ctx.applyAiStatus(data.ai);
      draw(data);
    } catch (err) {
      if (alive()) ctx.toast(`Overview could not refresh: ${err.message}`, 'error');
    }
  };
  if (ctx.overview) draw(ctx.overview);
  await load();
  ctx.every(load, 10000);

  const btn = document.getElementById('ov-insights-btn');
  btn.addEventListener('click', async () => {
    const box = document.getElementById('ov-insights');
    btn.disabled = true;
    btn.textContent = 'Thinking…';
    try {
      const data = await api('/api/admin/ai/insights', { method: 'POST', body: {} });
      if (!alive()) return;
      box.innerHTML = `<div class="row" style="margin-bottom:0.5rem">${modeBadge(data.mode, data.model)}${data.note ? `<span class="muted small-text">${esc(data.note)}</span>` : ''}</div>
        <ul class="alert-list">${(data.insights || []).map((i) => `<li class="alert ${i.impact === 'high' ? 'critical' : i.impact === 'medium' ? 'warning' : 'info'}">
          <div class="alert-title">${badge(i.impact || 'low', `${cap(i.impact || 'low')} impact`)} ${esc(i.title)}</div><p>${esc(i.detail)}</p></li>`).join('')}</ul>`;
    } catch (err) {
      ctx.toast(`Insights failed: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Refresh insights';
    }
  });
}

function tile(label, value, sub) {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-sub">${esc(sub)}</div></div>`;
}
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
