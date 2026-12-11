// Financial analytics: totals, revenue and profit by day, by floor, by table, by hour, top items, rates.
import { api, esc, todayISO } from '/shared/api.js';
import { money, compactMoney, tickMoney, pct, num, setCurrency, errorText, shortDate } from '/admin/util.js';
import { mountChart, SERIES } from '/admin/charts.js';

export async function render(root, _param, ctx, alive) {
  let days = 28;
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Financial analytics</h1><p id="an-range">Revenue, costs and profit from paid bills.</p></div>
    </div>
    <div class="row" style="margin-bottom:1rem">
      <div class="segmented" id="an-days" role="group" aria-label="Time range">
        <button type="button" data-days="7" aria-pressed="false">Last 7 days</button>
        <button type="button" data-days="28" aria-pressed="true">Last 28 days</button>
        <button type="button" data-days="90" aria-pressed="false">Last 90 days</button>
      </div>
    </div>
    <div id="an-body"><p class="muted">Loading…</p></div>`;
  const body = document.getElementById('an-body');

  const load = async () => {
    body.style.opacity = '0.55';
    try {
      const d = await api(`/api/admin/analytics?days=${days}`);
      if (!alive()) return;
      setCurrency(d.currency);
      draw(d);
    } catch (err) {
      ctx.toast(errorText(err), 'error');
    } finally {
      body.style.opacity = '';
    }
  };

  const draw = (d) => {
    const t = d.totals;
    document.getElementById('an-range').textContent = `${shortDate(d.from)} – ${shortDate(d.to)} · ${d.days} days · paid bills only`;
    const byTable = [...d.byTable].sort((a, b) => b.profit - a.profit);
    const maxProfit = Math.max(1, ...byTable.map((r) => r.profit));
    const a = d.assumptions;
    body.innerHTML = `
      <div class="kpi-grid">
        ${tile('Revenue', compactMoney(t.revenue), `${num(t.seatings)} seatings`)}
        ${tile('Profit', compactMoney(t.profit), `${pct(t.margin)} margin`)}
        ${tile('Covers', num(t.covers), `${money(t.avgSpendPerCover)} per guest`)}
        ${tile('Food cost', compactMoney(t.cogs), `Labour ${compactMoney(t.labor)} · overhead ${compactMoney(t.overhead)}`)}
        ${tile('No-show rate', pct(d.noShowRate, 1), 'Of bookings in range')}
        ${tile('Cancellation rate', pct(d.cancellationRate, 1), 'Of bookings in range')}
      </div>
      <section class="card">
        <h2>Revenue and profit by day</h2>
        ${d.to === todayISO() ? '<p class="hint" style="margin:-0.4rem 0 0.5rem">The last day is today, so it only counts bills paid so far.</p>' : ''}
        <div id="an-day"></div>
      </section>
      <div class="grid-2">
        <section class="card"><h2>Revenue and profit by floor</h2><div id="an-floor"></div>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Floor</th><th class="num">Covers</th><th class="num">Per guest</th><th class="num">Margin</th></tr></thead>
          <tbody>${d.byFloor.map((f) => `<tr><td>${esc(f.name)}</td><td class="num">${num(f.covers)}</td><td class="num">${money(f.avgSpendPerCover)}</td><td class="num">${pct(f.margin)}</td></tr>`).join('')}</tbody></table></div>
        </section>
        <section class="card"><h2>Revenue by seating hour</h2><div id="an-hour"></div></section>
      </div>
      <div class="grid-2">
        <section class="card">
          <h2>Tables by profit</h2>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Table</th><th>Floor · zone</th><th class="num">Seatings</th><th class="num">Revenue</th><th class="num">Profit</th><th>Profit vs best</th></tr></thead>
          <tbody>${byTable.map((r) => `<tr><td><strong>${esc(r.label)}</strong></td><td>${r.floor === 0 ? 'Ground' : 'First'} · ${esc(r.zone)}</td>
            <td class="num">${num(r.seatings)}</td><td class="num">${money(r.revenue, 0)}</td><td class="num">${money(r.profit, 0)}</td>
            <td><div class="meter" aria-hidden="true"><span style="width:${Math.max(0, (r.profit / maxProfit) * 100).toFixed(1)}%"></span></div></td></tr>`).join('')}</tbody></table></div>
        </section>
        <section class="card">
          <h2>Top menu items</h2>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th class="num">Sold</th><th class="num">Revenue</th><th class="num">Margin</th></tr></thead>
          <tbody>${d.topItems.map((i) => `<tr><td>${esc(i.name)}</td><td class="num">${num(i.qty)}</td><td class="num">${money(i.revenue, 0)}</td><td class="num">${pct(i.margin)}</td></tr>`).join('')
            || '<tr><td colspan="4" class="empty">No items sold in this range.</td></tr>'}</tbody></table></div>
          <h3 style="margin-top:1rem">How profit is worked out</h3>
          <p class="hint">Profit = revenue (before tax) − food cost of each item − labour ${money(a.laborPerCover)} per guest − overhead ${money(a.overheadPerSeating)} per seating. Tax at ${pct(a.taxRate, 1)} is collected for the government and left out. Change these in backend/config.py (LABOR_COST_PER_COVER, OVERHEAD_PER_SEATING, TAX_RATE).</p>
        </section>
      </div>`;

    const fmt = (v) => money(v, 0);
    mountChart(document.getElementById('an-day'), {
      type: 'line', labels: d.byDay.map((r) => r.date), labelName: 'Date',
      xLabel: (i) => shortDate(d.byDay[i].date), tipTitle: (i) => `${shortDate(d.byDay[i].date)}${d.byDay[i].date === todayISO() ? ' (today, so far)' : ''}`,
      series: [
        { name: 'Revenue', color: SERIES[0], values: d.byDay.map((r) => r.revenue) },
        { name: 'Profit', color: SERIES[1], values: d.byDay.map((r) => r.profit) },
      ],
      format: fmt, tickFormat: tickMoney, height: 240, ariaLabel: 'Revenue and profit by day. Use arrow keys to step through days.',
    });
    mountChart(document.getElementById('an-floor'), {
      type: 'columns', labels: d.byFloor.map((f) => f.name), labelName: 'Floor',
      series: [
        { name: 'Revenue', color: SERIES[0], values: d.byFloor.map((f) => f.revenue) },
        { name: 'Profit', color: SERIES[1], values: d.byFloor.map((f) => f.profit) },
      ],
      format: fmt, tickFormat: tickMoney, height: 200, ariaLabel: 'Revenue and profit by floor',
    });
    mountChart(document.getElementById('an-hour'), {
      type: 'columns', labels: d.byHour.map((h) => h.hour), labelName: 'Hour',
      series: [{ name: 'Revenue', color: SERIES[0], values: d.byHour.map((h) => h.revenue) }],
      format: fmt, tickFormat: tickMoney, capLabels: true, capFormat: compactMoney, height: 220, ariaLabel: 'Revenue by seating hour',
    });
  };

  await load();
  document.getElementById('an-days').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-days]');
    if (!b) return;
    days = Number(b.dataset.days);
    document.querySelectorAll('#an-days button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    load();
  });
}

function tile(label, value, sub) {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-sub">${esc(sub)}</div></div>`;
}
