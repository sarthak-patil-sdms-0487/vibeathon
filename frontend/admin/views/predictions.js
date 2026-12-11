// Predictions: 7-day demand, tonight by slot, wait times, no-show risk, average dining time.
import { api, esc, formatDate, guestsText } from '/shared/api.js';
import { money, compactMoney, num, pct, badge, setCurrency, errorText } from '/admin/util.js';
import { mountChart, SERIES } from '/admin/charts.js';

const LEVEL = { busy: 'Busy', normal: 'Normal', quiet: 'Quiet' };

export async function render(root, _param, ctx, alive) {
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Predictions</h1><p>Forecasts from the last weeks of bookings and bills. Updated every time you open this page.</p></div>
      <button type="button" class="secondary" id="pr-refresh">Refresh</button>
    </div>
    <div id="pr-body"><p class="muted">Loading…</p></div>`;
  const body = document.getElementById('pr-body');

  const load = async () => {
    try {
      const d = await api('/api/admin/predictions');
      if (!alive()) return;
      setCurrency(d.currency);
      draw(d);
    } catch (err) {
      ctx.toast(errorText(err), 'error');
    }
  };

  const draw = (d) => {
    const today = d.demand[0];
    const tonightBooked = d.tonight.reduce((s, r) => s + r.bookedCovers, 0);
    const tonightExpected = d.tonight.reduce((s, r) => s + r.expectedCovers, 0);
    body.innerHTML = `
      <div class="kpi-grid">
        ${tile('Covers expected today', num(today?.forecastCovers), `${num(today?.bookedCovers)} booked so far`)}
        ${tile('Expected revenue today', compactMoney(today?.expectedRevenue), `${money(d.avgSpendPerCover)} per guest`)}
        ${tile('Average dining time', `${d.avgDiningMinutes} min`, 'From past seatings')}
        ${tile('Tonight by slot', `${num(tonightBooked)} / ${num(tonightExpected)}`, 'Booked / expected covers')}
      </div>
      <section class="card">
        <h2>Covers for the next 7 days: booked and forecast</h2>
        <div id="pr-demand"></div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Day</th><th class="num">Booked</th><th class="num">Forecast</th><th class="num">Expected revenue</th><th>Level</th></tr></thead>
        <tbody>${d.demand.map((r) => `<tr><td>${esc(formatDate(r.date))}</td><td class="num">${num(r.bookedCovers)}</td><td class="num">${num(r.forecastCovers)}</td><td class="num">${money(r.expectedRevenue, 0)}</td><td>${badge(r.level, LEVEL[r.level] || r.level)}</td></tr>`).join('')}</tbody></table></div>
      </section>
      <div class="grid-2">
        <section class="card"><h2>Tonight by slot: booked and expected covers</h2><div id="pr-tonight"></div></section>
        <section class="card">
          <h2>Walk-in wait right now</h2>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Party</th><th class="num">Wait</th><th class="num">Ready at</th></tr></thead>
          <tbody>${d.waitTimes.map((w) => `<tr><td>${esc(guestsText(w.partySize))}</td><td class="num">${w.waitMinutes ? `${w.waitMinutes} min` : 'Now'}</td><td class="num">${esc(w.readyAt)}</td></tr>`).join('')}</tbody></table></div>
        </section>
      </div>
      <section class="card">
        <h2>No-show risk for today's bookings</h2>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Guest</th><th>Party</th><th>Table</th><th>Risk</th><th class="num">Chance</th><th>Why</th></tr></thead>
        <tbody>${d.noShowRisk.map((r) => `<tr><td>${esc(r.time)}</td><td>${esc(r.guestName)}<div class="sub">${esc(r.code)}</div></td><td>${esc(guestsText(r.partySize))}</td><td>${esc(r.table)}</td>
          <td>${badge(r.risk, `${r.risk.charAt(0).toUpperCase()}${r.risk.slice(1)} risk`)}</td><td class="num">${pct(r.probability, 1)}</td><td class="small-text">${esc(r.reasons.join(' · '))}</td></tr>`).join('')
          || '<tr><td colspan="7" class="empty">No upcoming bookings to score.</td></tr>'}</tbody></table></div>
      </section>`;

    mountChart(document.getElementById('pr-demand'), {
      type: 'columns', labels: d.demand.map((r) => r.date), labelName: 'Day',
      xLabel: (i) => `${d.demand[i].weekday} ${Number(d.demand[i].date.slice(8))}`, tipTitle: (i) => formatDate(d.demand[i].date),
      series: [
        { name: 'Booked', color: SERIES[0], values: d.demand.map((r) => r.bookedCovers) },
        { name: 'Forecast', color: SERIES[1], values: d.demand.map((r) => r.forecastCovers) },
      ],
      format: (v) => `${num(v)} covers`, tickFormat: num, height: 220, noTable: true, ariaLabel: 'Booked and forecast covers for the next 7 days',
    });
    mountChart(document.getElementById('pr-tonight'), {
      type: 'columns', labels: d.tonight.map((r) => r.time), labelName: 'Slot',
      series: [
        { name: 'Booked', color: SERIES[0], values: d.tonight.map((r) => r.bookedCovers) },
        { name: 'Expected', color: SERIES[1], values: d.tonight.map((r) => r.expectedCovers) },
      ],
      format: (v) => `${num(v)} covers`, tickFormat: num, height: 220, ariaLabel: 'Booked and expected covers for each slot tonight',
    });
  };

  await load();
  document.getElementById('pr-refresh').addEventListener('click', load);
}

function tile(label, value, sub) {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-sub">${esc(sub)}</div></div>`;
}
