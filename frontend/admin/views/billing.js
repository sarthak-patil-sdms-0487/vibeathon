// Billing: tables with open bills, bill editor with menu picker, payment, today's bills, new menu items.
import { api, esc, todayISO, guestsText } from '/shared/api.js';
import { money, badge, STATUS_TEXT, setHtml, errorText, formValues, setCurrency } from '/admin/util.js';

const METHODS = [['card', 'Card'], ['cash', 'Cash'], ['upi', 'UPI'], ['other', 'Other']];

export async function render(root, param, ctx, alive) {
  const state = { bookingId: Number(param) || null, bill: null, menu: [], tables: null, date: todayISO() };
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Billing</h1><p>Table-wise bills for today. Pick a table, add dishes, take payment.</p></div>
      <div class="kpi" style="min-width:180px"><div class="kpi-label">Collected today (incl. tax)</div><div class="kpi-value" id="bl-paid">—</div><div class="kpi-sub" id="bl-paid-sub"></div></div>
    </div>
    <div class="split">
      <div class="stack">
        <section class="card">
          <div class="card-head"><h2>Tables</h2><span class="muted small-text">Seated tables and unpaid bills</span></div>
          <div class="bill-grid" id="bl-grid"></div>
        </section>
        <section class="card">
          <div class="card-head"><h2>Bills for the day</h2><label class="small-text">Date <input type="date" id="bl-date"></label></div>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Table</th><th>Guest</th><th>Time</th><th>Status</th><th class="num">Total</th><th></th></tr></thead><tbody id="bl-bills"></tbody></table></div>
        </section>
      </div>
      <aside class="stack">
        <section class="card" id="bl-panel"><p class="empty">Choose a table with a bill, or press “Bill” on a seated booking in Reservations.</p></section>
        <section class="card">
          <h2>Add a menu item</h2>
          <form id="bl-menu-form" class="form-stack">
            <label>Name <input name="name" required maxlength="60"></label>
            <div class="form-row"><label>Category <input name="category" list="bl-cats" value="Mains" maxlength="30"></label></div>
            <datalist id="bl-cats"></datalist>
            <div class="form-row"><label>Price <input type="number" name="price" min="0" step="0.01" required></label><label>Food cost <input type="number" name="cost" min="0" step="0.01" value="0"></label></div>
            <button type="submit" class="secondary">Add to menu</button>
            <p class="message" role="status" id="bl-menu-msg"></p>
          </form>
        </section>
      </aside>
    </div>`;

  const $ = (id) => document.getElementById(id);
  $('bl-date').value = state.date;

  const loadTables = async () => {
    const data = await api('/api/admin/billing/tables');
    if (!alive()) return;
    setCurrency(data.currency);
    state.tables = data;
    $('bl-paid').textContent = money(data.collectedToday);
    $('bl-paid-sub').textContent = `${money(data.paidToday)} before tax`;
    setHtml($('bl-grid'), data.tables.map((t) => {
      const b = t.booking;
      const bill = t.bill;
      if (!b) return `<button type="button" class="bill-tile" disabled><span class="t-label">${esc(t.label)} <span class="muted small-text">${t.capacity} seats</span></span><span class="small-text">No open bill</span></button>`;
      const stateBadge = bill && bill.status === 'paid' ? badge('done', 'Paid') : badge(b.status, STATUS_TEXT[b.status] || b.status);
      return `<button type="button" class="bill-tile" data-id="${b.id}" aria-pressed="${state.bookingId === b.id}">
        <span class="t-label">${esc(t.label)} ${stateBadge}</span>
        <span class="small-text">${esc(b.guestName)} · ${esc(guestsText(b.partySize))} · ${esc(b.time)}</span>
        <span class="t-total">${bill ? `${money(bill.total)} · ${bill.items.length} ${bill.items.length === 1 ? 'item' : 'items'}` : 'No items yet'}</span>
      </button>`;
    }).join(''));
  };

  const loadBills = async () => {
    const data = await api(`/api/admin/bills?date=${encodeURIComponent(state.date)}`);
    if (!alive()) return;
    setHtml($('bl-bills'), data.bills.length ? data.bills.map((b) => `<tr class="${state.bookingId === b.bookingId ? 'selected' : ''}">
      <td>${esc(b.table)}</td><td>${esc(b.guestName)}<div class="sub">${esc(b.code)}</div></td><td>${esc(b.time)}</td>
      <td>${b.status === 'paid' ? badge('done', `Paid · ${b.method || ''}`) : badge('booked', 'Open')}</td>
      <td class="num">${money(b.total)}</td><td><button type="button" class="small secondary" data-open="${b.bookingId}">Open</button></td></tr>`).join('')
      : '<tr><td colspan="6" class="empty">No bills on this day.</td></tr>');
  };

  const loadMenu = async () => {
    const data = await api('/api/admin/menu');
    state.menu = data.items;
    const cats = [...new Set(data.items.map((i) => i.category))];
    $('bl-cats').innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join('');
  };

  const drawPanel = () => {
    const panel = $('bl-panel');
    const b = state.bill;
    if (!b) return;
    const paid = b.status === 'paid';
    const groups = {};
    state.menu.forEach((m) => { (groups[m.category] ||= []).push(m); });
    panel.innerHTML = `
      <div class="card-head"><h2>${esc(b.table)} · ${esc(b.guestName)}</h2>${paid ? badge('done', `Paid · ${b.method}`) : badge('booked', 'Open bill')}</div>
      <p class="muted small-text" style="margin-top:-0.4rem">${esc(b.code)} · ${esc(b.date)} ${esc(b.time)} · ${esc(guestsText(b.partySize))} · booking ${esc(STATUS_TEXT[b.bookingStatus] || b.bookingStatus)}${b.paidAt ? ` · paid ${esc(b.paidAt)}` : ''}</p>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th>${paid ? '' : '<th></th>'}</tr></thead>
        <tbody>${b.items.length ? b.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${money(i.unitPrice)}</td><td class="num">${money(i.lineTotal)}</td>
          ${paid ? '' : `<td><button type="button" class="small secondary" data-remove="${i.id}" aria-label="Remove ${esc(i.name)}">Remove</button></td>`}</tr>`).join('')
          : `<tr><td colspan="${paid ? 4 : 5}" class="empty">No items yet.</td></tr>`}</tbody></table></div>
      <div class="totals">
        <span>Subtotal</span><span>${money(b.subtotal)}</span>
        <span>Tax (${Math.round(b.taxRate * 1000) / 10}%)</span><span>${money(b.tax)}</span>
        <span class="grand">Total</span><span class="grand">${money(b.total)}</span>
      </div>
      ${paid ? '' : `
      <form id="bl-add" class="form-row" style="margin-bottom:0.75rem">
        <label style="flex:1">Add item <select name="menuItemId" required>${Object.entries(groups).map(([cat, items]) => `<optgroup label="${esc(cat)}">${items
          .map((m) => `<option value="${m.id}">${esc(m.name)} · ${money(m.price)}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label style="width:80px">Qty <input type="number" name="qty" min="1" max="50" value="1" required></label>
        <button type="submit">Add</button>
      </form>
      <form id="bl-pay" class="form-row">
        <label>Payment <select name="method">${METHODS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
        <button type="submit" ${b.items.length ? '' : 'disabled'}>Take payment ${money(b.total)}</button>
      </form>`}
      <p class="message" role="status" id="bl-msg"></p>`;
  };

  const openBill = async (bookingId, { quiet = false } = {}) => {
    state.bookingId = bookingId;
    if (location.hash !== `#billing/${bookingId}`) history.replaceState(null, '', `#billing/${bookingId}`);
    try {
      state.bill = await api(`/api/admin/bills/${bookingId}`);
      if (!alive()) return;
      drawPanel();
      $('bl-grid').querySelectorAll('.bill-tile[data-id]').forEach((t) => t.setAttribute('aria-pressed', String(Number(t.dataset.id) === bookingId)));
    } catch (err) {
      state.bill = null;
      $('bl-panel').innerHTML = '<p class="empty">This booking has no bill.</p>';
      if (!quiet) ctx.toast(errorText(err), 'error');
    }
  };

  const refreshAll = async () => { await Promise.all([loadTables(), loadBills()]); };

  try {
    await Promise.all([loadMenu(), refreshAll()]);
  } catch (err) {
    ctx.toast(errorText(err), 'error');
  }
  if (state.bookingId) await openBill(state.bookingId);
  ctx.every(() => loadTables().catch(() => {}), 15000);

  $('bl-grid').addEventListener('click', (e) => {
    const t = e.target.closest('.bill-tile[data-id]');
    if (t) openBill(Number(t.dataset.id));
  });
  $('bl-bills').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-open]');
    if (b) openBill(Number(b.dataset.open));
  });
  $('bl-date').addEventListener('change', () => { state.date = $('bl-date').value || todayISO(); loadBills().catch((err) => ctx.toast(errorText(err), 'error')); });

  $('bl-panel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    const id = state.bookingId;
    try {
      if (form.id === 'bl-add') {
        const v = formValues(form);
        state.bill = await api(`/api/admin/bills/${id}/items`, { method: 'POST', body: { menuItemId: Number(v.menuItemId), qty: Number(v.qty) } });
        const keep = v.menuItemId;
        drawPanel();
        const sel = $('bl-panel').querySelector('select[name=menuItemId]');
        if (sel) sel.value = keep;
      } else if (form.id === 'bl-pay') {
        const v = formValues(form);
        if (!confirm(`Take ${money(state.bill.total)} by ${v.method.toUpperCase()} for ${state.bill.table}?`)) { btn.disabled = false; return; }
        state.bill = await api(`/api/admin/bills/${id}/pay`, { method: 'POST', body: { method: v.method } });
        drawPanel();
        ctx.toast(`Paid ${money(state.bill.total)} by ${state.bill.method} for ${state.bill.table}.`);
      }
      await refreshAll();
    } catch (err) {
      const msg = $('bl-msg');
      if (msg) { msg.textContent = errorText(err); msg.dataset.kind = 'error'; }
      btn.disabled = false;
    }
  });

  $('bl-panel').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-remove]');
    if (!b) return;
    b.disabled = true;
    try {
      state.bill = await api(`/api/admin/bills/${state.bookingId}/items/${b.dataset.remove}/remove`, { method: 'POST', body: {} });
      drawPanel();
      await refreshAll();
    } catch (err) {
      ctx.toast(errorText(err), 'error');
      b.disabled = false;
    }
  });

  $('bl-menu-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const v = formValues(form);
    const msg = $('bl-menu-msg');
    try {
      const item = await api('/api/admin/menu', { method: 'POST', body: { name: v.name, category: v.category || 'Mains', price: Number(v.price), cost: Number(v.cost || 0) } });
      msg.textContent = `Added ${item.name ?? v.name} to the menu.`;
      msg.dataset.kind = 'success';
      form.name.value = '';
      form.price.value = '';
      form.cost.value = '0';
      await loadMenu();
      if (state.bill) drawPanel();
    } catch (err) {
      msg.textContent = errorText(err);
      msg.dataset.kind = 'error';
    }
  });
}
