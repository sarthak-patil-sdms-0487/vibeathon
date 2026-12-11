// Reservations: filterable day list, status actions, edit, new booking (with AI table suggestion), walk-ins.
import { api, esc, todayISO, guestsText } from '/shared/api.js';
import { badge, STATUS_TEXT, SOURCE_TEXT, setHtml, errorText, formValues, nextSlot, modeBadge } from '/admin/util.js';

const PREFS = ['any', 'window', 'outdoor', 'quiet', 'bar', 'step-free', 'view', 'group', 'romantic'];

export async function render(root, _param, ctx, alive) {
  const state = { date: todayISO(), status: '', q: '', bookings: [], tables: [], editing: null };
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Reservations</h1><p>Every booking for the day. Changes are saved straight to the shared database.</p></div>
    </div>
    <form class="toolbar card" id="rs-filters" style="margin-bottom:1rem">
      <label>Date <input type="date" name="date" required></label>
      <label>Status
        <select name="status">
          <option value="">All</option>${Object.entries(STATUS_TEXT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>
      </label>
      <label>Search <input type="search" name="q" placeholder="Name, code, phone or table" autocomplete="off"></label>
      <button type="button" class="secondary" id="rs-today">Today</button>
      <span class="muted small-text" id="rs-count" aria-live="polite"></span>
    </form>
    <div class="split">
      <section class="card">
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>Time</th><th>Guest</th><th>Party</th><th>Table</th><th>Source</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="rs-rows"><tr><td colspan="7" class="empty">Loading…</td></tr></tbody>
        </table></div>
      </section>
      <aside class="stack">
        <section class="card" id="rs-edit-card" hidden>
          <div class="card-head"><h2 id="rs-edit-title">Edit booking</h2><button type="button" class="secondary small" id="rs-edit-close">Close</button></div>
          <form id="rs-edit" class="form-stack">
            <div class="form-row"><label>Date <input type="date" name="date" required></label><label>Time <input type="time" name="time" step="300" required></label></div>
            <div class="form-row"><label>Guests <input type="number" name="partySize" min="1" max="20" required></label>
              <label>Table <select name="tableId"></select></label></div>
            <label>Name <input name="name" required maxlength="60"></label>
            <label>Phone <input name="phone" type="tel" maxlength="30"></label>
            <label>Notes <textarea name="notes" rows="2" maxlength="200"></textarea></label>
            <button type="submit">Save changes</button>
            <p class="message" role="status" id="rs-edit-msg"></p>
          </form>
        </section>
        <section class="card">
          <h2>New booking</h2>
          <form id="rs-new" class="form-stack">
            <label>Name <input name="name" required maxlength="60" autocomplete="off"></label>
            <label>Phone <input name="phone" type="tel" required maxlength="30" autocomplete="off"></label>
            <div class="form-row"><label>Date <input type="date" name="date" required></label><label>Time <input type="time" name="time" step="300" required></label></div>
            <div class="form-row"><label>Guests <input type="number" name="partySize" min="1" max="20" value="2" required></label>
              <label>Preference <select name="preference">${PREFS.map((p) => `<option value="${p}">${p === 'any' ? 'No preference' : p}</option>`).join('')}</select></label></div>
            <label>Table <select name="tableId"></select></label>
            <button type="button" class="secondary" id="rs-suggest">AI suggest table</button>
            <div id="rs-suggestions"></div>
            <label>Notes <textarea name="notes" rows="2" maxlength="200"></textarea></label>
            <button type="submit">Create booking</button>
            <p class="message" role="status" id="rs-new-msg"></p>
          </form>
        </section>
        <section class="card">
          <h2>Seat a walk-in</h2>
          <form id="rs-walk" class="form-stack">
            <div class="form-row"><label>Guests <input type="number" name="partySize" min="1" max="20" value="2" required></label>
              <label>Name <input name="name" maxlength="60" placeholder="Optional"></label></div>
            <p class="hint" id="rs-wait" aria-live="polite"></p>
            <button type="submit">Seat now</button>
            <p class="message" role="status" id="rs-walk-msg"></p>
          </form>
        </section>
      </aside>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const filters = $('rs-filters');
  filters.date.value = state.date;
  const newForm = $('rs-new');
  newForm.date.value = todayISO();
  newForm.time.value = nextSlot();
  const editForm = $('rs-edit');

  const tableOptions = (selectedId, auto = true) => `${auto ? '<option value="">Auto (best fit)</option>' : ''}${state.tables
    .filter((t) => t.serviceStatus !== 'out_of_service' || t.id === selectedId)
    .map((t) => `<option value="${t.id}" ${t.id === selectedId ? 'selected' : ''}>${esc(t.label)} · ${t.capacity} seats · ${esc(t.floorName)} ${esc(t.zone)}${t.serviceStatus !== 'available' ? ` (${t.serviceStatus.replace(/_/g, ' ')})` : ''}</option>`).join('')}`;

  const actionsFor = (b) => {
    const btn = (status, text, cls = 'secondary') => `<button type="button" class="small ${cls}" data-act="status" data-status="${status}" data-id="${b.id}">${text}</button>`;
    const out = [];
    if (b.status === 'booked') out.push(btn('seated', 'Seat', ''), `<button type="button" class="small secondary" data-act="edit" data-id="${b.id}">Edit</button>`, btn('no_show', 'No-show'), btn('cancelled', 'Cancel', 'danger'));
    if (b.status === 'seated') out.push(btn('done', 'Done', ''), `<button type="button" class="small secondary" data-act="bill" data-id="${b.id}">Bill</button>`);
    if (b.status === 'done') out.push(`<button type="button" class="small secondary" data-act="bill" data-id="${b.id}">Bill</button>`);
    return out.join(' ');
  };

  const drawRows = () => {
    const rows = state.bookings;
    $('rs-count').textContent = `${rows.length} ${rows.length === 1 ? 'booking' : 'bookings'}`;
    setHtml($('rs-rows'), rows.length ? rows.map((b) => `<tr class="${['cancelled', 'no_show', 'done'].includes(b.status) ? 'inactive' : ''} ${state.editing === b.id ? 'selected' : ''}">
        <td><strong>${esc(b.time)}</strong><div class="sub">until ${esc(b.endTime)}</div></td>
        <td>${esc(b.guestName)}<div class="sub">${esc(b.code)}${b.phone ? ` · ${esc(b.phone)}` : ''}</div>${b.notes ? `<div class="sub">“${esc(b.notes)}”</div>` : ''}</td>
        <td>${esc(guestsText(b.partySize))}</td>
        <td>${esc(b.table)}</td>
        <td><span class="tag ${esc(b.source)}">${esc(SOURCE_TEXT[b.source] || b.source)}</span></td>
        <td>${badge(b.status, b.statusLabel || STATUS_TEXT[b.status])}${b.runningLate && b.status === 'booked' ? ` ${badge('late', 'Running late')}` : ''}</td>
        <td class="row-actions">${actionsFor(b)}</td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">No bookings match these filters.</td></tr>');
  };

  const load = async () => {
    const qs = new URLSearchParams({ date: state.date, status: state.status, q: state.q });
    try {
      const data = await api(`/api/staff/bookings?${qs}`);
      if (!alive()) return;
      state.bookings = data.bookings;
      drawRows();
    } catch (err) {
      if (alive()) ctx.toast(errorText(err), 'error');
    }
  };

  const loadTables = async () => {
    const data = await api('/api/admin/tables');
    state.tables = data.tables;
    newForm.tableId.innerHTML = tableOptions(null);
  };

  await Promise.all([load(), loadTables().catch((err) => ctx.toast(errorText(err), 'error'))]);
  ctx.every(load, 15000);

  // Filters
  let searchTimer;
  filters.addEventListener('input', (e) => {
    state.date = filters.date.value || todayISO();
    state.status = filters.status.value;
    state.q = filters.q.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(load, e.target.name === 'q' ? 250 : 0);
  });
  filters.addEventListener('submit', (e) => e.preventDefault());
  $('rs-today').addEventListener('click', () => { filters.date.value = todayISO(); state.date = todayISO(); load(); });

  // Row actions
  $('rs-rows').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = Number(b.dataset.id);
    const booking = state.bookings.find((x) => x.id === id);
    if (b.dataset.act === 'bill') { ctx.go(`#billing/${id}`); return; }
    if (b.dataset.act === 'edit') { openEdit(booking); return; }
    const status = b.dataset.status;
    if (status === 'cancelled' && !confirm(`Cancel the booking for ${booking.guestName} at ${booking.time}?`)) return;
    b.disabled = true;
    try {
      await api(`/api/staff/bookings/${id}/status`, { method: 'POST', body: { status } });
      ctx.toast(`${booking.guestName}: ${STATUS_TEXT[status]}.`);
      await load();
    } catch (err) {
      ctx.toast(errorText(err), 'error');
    } finally {
      b.disabled = false;
    }
  });

  // Edit
  const openEdit = (b) => {
    state.editing = b.id;
    $('rs-edit-card').hidden = false;
    $('rs-edit-title').textContent = `Edit ${b.code}`;
    editForm.date.value = b.date;
    editForm.time.value = b.time;
    editForm.partySize.value = b.partySize;
    editForm.tableId.innerHTML = tableOptions(b.tableId, false);
    editForm.name.value = b.guestName;
    editForm.phone.value = b.phone || '';
    editForm.notes.value = b.notes || '';
    $('rs-edit-msg').textContent = '';
    drawRows();
    $('rs-edit-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    editForm.name.focus({ preventScroll: true });
  };
  const closeEdit = () => { state.editing = null; $('rs-edit-card').hidden = true; drawRows(); };
  $('rs-edit-close').addEventListener('click', closeEdit);
  editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(editForm, false);
    const body = { date: v.date, time: v.time, partySize: Number(v.partySize), tableId: Number(v.tableId), name: v.name, phone: v.phone, notes: v.notes };
    const btn = editForm.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const saved = await api(`/api/admin/bookings/${state.editing}`, { method: 'POST', body });
      ctx.toast(`Saved ${saved.code}: ${saved.date} ${saved.time}, ${saved.table}, ${guestsText(saved.partySize)}.`);
      closeEdit();
      await load();
    } catch (err) {
      const msg = $('rs-edit-msg');
      msg.textContent = errorText(err);
      msg.dataset.kind = 'error';
    } finally {
      btn.disabled = false;
    }
  });

  // AI table suggestion
  $('rs-suggest').addEventListener('click', async () => {
    const box = $('rs-suggestions');
    const v = formValues(newForm);
    const qs = new URLSearchParams({ date: v.date || todayISO(), time: v.time || nextSlot(), partySize: v.partySize || 2, preference: v.preference || 'any' });
    box.innerHTML = '<p class="hint">Finding the best tables…</p>';
    try {
      const data = await api(`/api/admin/ai/seating?${qs}`);
      box.innerHTML = data.recommendations.length
        ? `<div class="row small-text" style="margin-bottom:0.35rem">${modeBadge(data.mode, data.model)}<span class="muted">Click a table to use it.</span></div>
           <div class="stack" style="gap:0.4rem">${data.recommendations.map((r) => `<button type="button" class="secondary small" data-table="${r.tableId}" style="text-align:left">
             <strong>${esc(r.label)}</strong> · ${r.capacity} seats · ${esc(r.floorName)} ${esc(r.zone)} · score ${r.score}<br><span class="muted">${esc(r.reasons.join(' · '))}</span></button>`).join('')}</div>`
        : '<p class="hint">No free table fits that time. Try another time or party size.</p>';
    } catch (err) {
      box.innerHTML = '';
      ctx.toast(errorText(err), 'error');
    }
  });
  $('rs-suggestions').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-table]');
    if (!b) return;
    newForm.tableId.value = b.dataset.table;
    ctx.toast(`Table ${newForm.tableId.selectedOptions[0].textContent.split(' · ')[0]} selected.`, 'info');
  });

  // New booking
  newForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(newForm);
    const body = { name: v.name, phone: v.phone, date: v.date, time: v.time, partySize: Number(v.partySize), notes: v.notes || '' };
    if (v.tableId) body.tableId = Number(v.tableId);
    const msg = $('rs-new-msg');
    const btn = newForm.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const b = await api('/api/staff/bookings', { method: 'POST', body });
      msg.textContent = `Booked ${b.guestName} · ${b.date} ${b.time} · ${b.table} · code ${b.code}`;
      msg.dataset.kind = 'success';
      newForm.name.value = '';
      newForm.phone.value = '';
      newForm.notes.value = '';
      $('rs-suggestions').innerHTML = '';
      newForm.tableId.value = '';
      if (b.date === state.date) await load();
    } catch (err) {
      msg.textContent = errorText(err);
      msg.dataset.kind = 'error';
    } finally {
      btn.disabled = false;
    }
  });

  // Walk-ins with live wait estimate
  const walk = $('rs-walk');
  const updateWait = async () => {
    const n = Number(walk.partySize.value);
    if (!n) return;
    try {
      const w = await api(`/api/guest/wait-time?partySize=${n}`);
      $('rs-wait').textContent = `Wait for ${guestsText(n)}: ${w.message}`;
    } catch (err) {
      $('rs-wait').textContent = errorText(err);
    }
  };
  walk.partySize.addEventListener('input', updateWait);
  updateWait();
  walk.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(walk);
    const msg = $('rs-walk-msg');
    const btn = walk.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const b = await api('/api/staff/walk-ins', { method: 'POST', body: { partySize: Number(v.partySize), name: v.name || '' } });
      msg.textContent = `Seated ${b.guestName} (${guestsText(b.partySize)}) at ${b.table}.`;
      msg.dataset.kind = 'success';
      walk.name.value = '';
      if (state.date === b.date) await load();
      updateWait();
    } catch (err) {
      msg.textContent = errorText(err);
      msg.dataset.kind = 'error';
    } finally {
      btn.disabled = false;
    }
  });
}
