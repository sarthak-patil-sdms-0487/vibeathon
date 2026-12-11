// Floor management: top-down plan per floor, table editor, service status and new tables.
import { api, esc, guestsText } from '/shared/api.js';
import { badge, SERVICE_TEXT, errorText, formValues } from '/admin/util.js';

const SCALE = 40; // px per metre in the plan
const PAD = 26;
const FILL = { available: '#e3f4ea', cleaning: '#fdf1d6', out_of_service: '#e9e9e9' };
const EDGE = { available: '#1f7a4d', cleaning: '#8a5a00', out_of_service: '#6b6b6b' };
const STATE_TEXT = { free: 'Free now', reserved: 'Reserved soon', seated: 'Seated now' };

export async function render(root, _param, ctx, alive) {
  const state = { floor: 0, tables: [], floors: [], bounds: null, board: {}, selected: null, mode: 'edit' };
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Floor management</h1><p>Top-down plan. Street side is at the bottom. Click a table to edit it, or click empty floor to place a new one.</p></div>
      <div class="row"><div class="segmented" id="fl-floors" role="group" aria-label="Floor"></div><a class="button-link" href="/explore.html">Open 3D view</a></div>
    </div>
    <div class="split">
      <section class="card">
        <div class="plan-wrap" id="fl-plan"></div>
        <div class="plan-legend">
          <span class="badge available">Available</span><span class="badge cleaning">Cleaning</span><span class="badge out_of_service">Out of service</span>
          <span class="muted small-text">Colour shows service status. Live seating is shown in the table panel.</span>
        </div>
      </section>
      <aside class="stack">
        <section class="card">
          <div class="card-head"><h2 id="fl-form-title">Add a table</h2><button type="button" class="secondary small" id="fl-new">New table</button></div>
          <div id="fl-live"></div>
          <form id="fl-form" class="form-stack">
            <div class="form-row"><label>Label <input name="label" required maxlength="12"></label><label>Seats <input type="number" name="capacity" min="1" max="20" required value="4"></label></div>
            <div class="form-row"><label>Floor <select name="floor"></select></label><label>Zone <input name="zone" maxlength="30" value="Main" list="fl-zones"></label></div>
            <datalist id="fl-zones"><option value="Main"><option value="Window"><option value="Balcony"><option value="Lounge"><option value="Bar"><option value="Terrace"></datalist>
            <div class="form-row"><label>X (m) <input type="number" name="x" step="0.1" required></label><label>Z (m) <input type="number" name="z" step="0.1" required></label><label>Rotation° <input type="number" name="rotation" step="15" value="0"></label></div>
            <label>Features <input name="features" maxlength="120" placeholder="window, quiet, step-free"></label>
            <button type="submit" id="fl-save">Add table</button>
            <p class="message" role="status" id="fl-msg"></p>
          </form>
          <div id="fl-service" hidden>
            <h3 style="margin-top:1rem">Service status</h3>
            <div class="row" id="fl-service-btns">
              <button type="button" class="small secondary" data-status="available">Available</button>
              <button type="button" class="small secondary" data-status="cleaning">Cleaning</button>
              <button type="button" class="small danger" data-status="out_of_service">Out of service</button>
            </div>
          </div>
        </section>
        <section class="card">
          <h2>Tables on this floor</h2>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Table</th><th>Seats</th><th>Zone</th><th>Status</th></tr></thead><tbody id="fl-list"></tbody></table></div>
        </section>
      </aside>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const form = $('fl-form');

  const load = async () => {
    const [data, board] = await Promise.all([api('/api/admin/tables'), api('/api/staff/board').catch(() => ({ tables: [] }))]);
    if (!alive()) return;
    state.tables = data.tables;
    state.floors = data.floors;
    state.bounds = data.bounds;
    state.board = Object.fromEntries(board.tables.map((t) => [t.id, t]));
    if (!form.floor.options.length) {
      form.floor.innerHTML = data.floors.map((f) => `<option value="${f.level}">${esc(f.name)}</option>`).join('');
      $('fl-floors').innerHTML = data.floors.map((f) => `<button type="button" data-floor="${f.level}" aria-pressed="${f.level === state.floor}">${esc(f.name)}</button>`).join('');
      form.x.min = data.bounds.x[0]; form.x.max = data.bounds.x[1];
      form.z.min = data.bounds.z[0]; form.z.max = data.bounds.z[1];
    }
    drawPlan();
    drawList();
    if (state.selected) {
      const t = state.tables.find((x) => x.id === state.selected);
      if (t) drawLive(t);
    }
  };

  const toPlan = (x, z) => [PAD + (x - state.bounds.x[0]) * SCALE, PAD + (z - state.bounds.z[0]) * SCALE];

  const drawPlan = () => {
    const [x0, x1] = state.bounds.x;
    const [z0, z1] = state.bounds.z;
    const W = (x1 - x0) * SCALE + PAD * 2;
    const H = (z1 - z0) * SCALE + PAD * 2;
    const ground = state.floor === 0;
    const tables = state.tables.filter((t) => t.floor === state.floor);
    const shapes = tables.map((t) => {
      const [cx, cy] = toPlan(t.x, t.z);
      const w = (t.capacity <= 2 ? 1.1 : t.capacity <= 4 ? 1.5 : t.capacity <= 6 ? 2.1 : 2.7) * SCALE;
      const h = (t.capacity <= 2 ? 1.1 : 1.3) * SCALE;
      const live = state.board[t.id];
      const shape = t.capacity <= 2
        ? `<circle class="shape" r="${w / 2}" fill="${FILL[t.serviceStatus]}" stroke="${EDGE[t.serviceStatus]}" stroke-width="1.5"/>`
        : `<rect class="shape" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="8" fill="${FILL[t.serviceStatus]}" stroke="${EDGE[t.serviceStatus]}" stroke-width="1.5" transform="rotate(${t.rotation})"/>`;
      const word = SERVICE_TEXT[t.serviceStatus] === 'Out of service' ? 'Out of service' : live && live.state !== 'free' && t.serviceStatus === 'available' ? STATE_TEXT[live.state] : SERVICE_TEXT[t.serviceStatus];
      return `<g class="tbl ${state.selected === t.id ? 'selected' : ''}" data-id="${t.id}" transform="translate(${cx},${cy})" tabindex="0" role="button"
          aria-label="${esc(`${t.label}, ${t.capacity} seats, ${t.zone}, ${SERVICE_TEXT[t.serviceStatus]}`)}">
        ${shape}
        <text y="-3" text-anchor="middle" font-size="16" font-weight="700" fill="#1f2328">${esc(t.label)}</text>
        <text y="14" text-anchor="middle" font-size="12" fill="#3d4148">${t.capacity} · ${esc(word)}</text>
        ${t.observedPeople != null ? `<text y="${h / 2 + 13}" text-anchor="middle" font-size="12" fill="#5b616b">camera: ${t.observedPeople} seen</text>` : ''}
        <title>${esc(`${t.label} · ${t.capacity} seats · ${t.zone} · ${SERVICE_TEXT[t.serviceStatus]}`)}</title>
      </g>`;
    }).join('');
    const [ex] = toPlan(0, z1);
    const balcony = !ground ? `<rect x="${PAD}" y="${toPlan(0, 4.4)[1]}" width="${W - PAD * 2}" height="${toPlan(0, z1)[1] - toPlan(0, 4.4)[1]}" fill="#f3efe6" stroke="#d8cfbf" stroke-dasharray="0"/>
      <text x="${W - PAD - 8}" y="${toPlan(0, z1)[1] - 8}" text-anchor="end" font-size="11" fill="#6b5726">Balcony (street side)</text>` : '';
    $('fl-plan').innerHTML = `<svg class="plan-svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(state.floors.find((f) => f.level === state.floor)?.name || '')} plan">
      <rect class="floor-area" x="${PAD}" y="${PAD}" width="${W - PAD * 2}" height="${H - PAD * 2}" fill="#fff" stroke="#3a332d" stroke-width="4"/>
      ${balcony}
      ${ground ? `<rect x="${ex - 50}" y="${H - PAD - 3}" width="100" height="6" fill="#fff"/><text x="${ex}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5b616b">Entrance · street</text>
        <line x1="${PAD + 40}" x2="${PAD + 220}" y1="${H - PAD}" y2="${H - PAD}" stroke="#8fb8d8" stroke-width="5"/><line x1="${W - PAD - 220}" x2="${W - PAD - 40}" y1="${H - PAD}" y2="${H - PAD}" stroke="#8fb8d8" stroke-width="5"/>
        <text x="${PAD + 8}" y="${PAD + 16}" font-size="11" fill="#5b616b">Kitchen · back of house</text>`
        : `<text x="${PAD + 8}" y="${PAD + 16}" font-size="11" fill="#5b616b">Stairs · back</text>`}
      ${shapes}
    </svg>`;
  };

  const drawList = () => {
    const rows = state.tables.filter((t) => t.floor === state.floor);
    $('fl-list').innerHTML = rows.map((t) => `<tr class="${state.selected === t.id ? 'selected' : ''}" data-id="${t.id}" style="cursor:pointer">
      <td><strong>${esc(t.label)}</strong></td><td>${t.capacity}</td><td>${esc(t.zone)}</td><td>${badge(t.serviceStatus, SERVICE_TEXT[t.serviceStatus])}</td></tr>`).join('')
      || '<tr><td colspan="4" class="empty">No tables on this floor yet.</td></tr>';
  };

  const drawLive = (t) => {
    const live = state.board[t.id];
    let html = `<p class="row" style="margin:0 0 0.6rem">${badge(t.serviceStatus, SERVICE_TEXT[t.serviceStatus])}`;
    if (live) {
      html += badge(live.state === 'free' ? 'free' : live.state, STATE_TEXT[live.state] || live.state);
      if (live.booking) html += `<span class="small-text">${esc(live.booking.guestName || '')}${live.booking.partySize ? `, ${esc(guestsText(live.booking.partySize))}` : ''}</span>`;
      else if (live.next) html += `<span class="small-text muted">Next: ${esc(live.next.time)} ${esc(live.next.guestName)} (${esc(guestsText(live.next.partySize))})</span>`;
    }
    html += '</p>';
    if (t.observedAt) html += `<p class="hint" style="margin-top:-0.3rem">Camera saw ${t.observedPeople} at ${esc(t.observedAt)}.</p>`;
    $('fl-live').innerHTML = html;
  };

  const select = (id) => {
    const t = state.tables.find((x) => x.id === id);
    if (!t) return;
    state.selected = id;
    $('fl-form-title').textContent = `Edit ${t.label}`;
    $('fl-save').textContent = 'Save table';
    form.label.value = t.label;
    form.capacity.value = t.capacity;
    form.floor.value = t.floor;
    form.zone.value = t.zone;
    form.x.value = t.x;
    form.z.value = t.z;
    form.rotation.value = t.rotation;
    form.features.value = t.featuresText;
    $('fl-msg').textContent = '';
    $('fl-service').hidden = false;
    $('fl-service-btns').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === t.serviceStatus)));
    drawLive(t);
    drawPlan();
    drawList();
  };

  const startNew = (x = 0, z = 0) => {
    state.selected = null;
    $('fl-form-title').textContent = 'Add a table';
    $('fl-save').textContent = 'Add table';
    $('fl-live').innerHTML = '';
    $('fl-service').hidden = true;
    const used = new Set(state.tables.map((t) => t.label));
    let n = state.tables.length + 1;
    while (used.has(`T${n}`)) n += 1;
    form.label.value = `T${n}`;
    form.capacity.value = 4;
    form.floor.value = state.floor;
    form.zone.value = state.floor === 0 ? 'Main' : 'Lounge';
    form.x.value = x;
    form.z.value = z;
    form.rotation.value = 0;
    form.features.value = '';
    $('fl-msg').textContent = '';
    drawPlan();
    drawList();
  };

  try {
    await load();
  } catch (err) {
    ctx.toast(errorText(err), 'error');
    return;
  }
  startNew();
  ctx.every(() => load().catch(() => {}), 15000);

  $('fl-floors').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-floor]');
    if (!b) return;
    state.floor = Number(b.dataset.floor);
    $('fl-floors').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (!state.selected) form.floor.value = state.floor;
    drawPlan();
    drawList();
  });

  $('fl-plan').addEventListener('click', (e) => {
    const g = e.target.closest('.tbl');
    if (g) { select(Number(g.dataset.id)); return; }
    const svg = e.target.closest('svg');
    if (!svg) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const x = Math.round(((p.x - PAD) / SCALE + state.bounds.x[0]) * 10) / 10;
    const z = Math.round(((p.y - PAD) / SCALE + state.bounds.z[0]) * 10) / 10;
    if (x < state.bounds.x[0] || x > state.bounds.x[1] || z < state.bounds.z[0] || z > state.bounds.z[1]) return;
    if (state.selected) {
      // Move the selected table: fill the position, saved on "Save table".
      form.x.value = x; form.z.value = z;
      ctx.toast(`New position x ${x}, z ${z}. Press “Save table” to keep it.`, 'info');
    } else {
      startNew(x, z);
    }
  });
  $('fl-plan').addEventListener('keydown', (e) => {
    const g = e.target.closest('.tbl');
    if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(Number(g.dataset.id)); }
  });
  $('fl-list').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) select(Number(tr.dataset.id));
  });
  $('fl-new').addEventListener('click', () => startNew());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formValues(form, false);
    const body = { label: v.label, capacity: Number(v.capacity), floor: Number(v.floor), zone: v.zone, x: Number(v.x), z: Number(v.z), rotation: Number(v.rotation || 0), features: v.features };
    const msg = $('fl-msg');
    const btn = $('fl-save');
    btn.disabled = true;
    try {
      const t = state.selected
        ? await api(`/api/admin/tables/${state.selected}`, { method: 'POST', body })
        : await api('/api/admin/tables', { method: 'POST', body });
      ctx.toast(`${state.selected ? 'Saved' : 'Added'} ${t.label} (${t.capacity} seats, ${t.floorName}).`);
      state.floor = t.floor;
      $('fl-floors').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.floor) === t.floor)));
      await load();
      select(t.id);
    } catch (err) {
      msg.textContent = errorText(err);
      msg.dataset.kind = 'error';
    } finally {
      btn.disabled = false;
    }
  });

  $('fl-service-btns').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-status]');
    if (!b || !state.selected) return;
    b.disabled = true;
    try {
      const t = await api(`/api/admin/tables/${state.selected}/service`, { method: 'POST', body: { status: b.dataset.status } });
      ctx.toast(`${t.label} is now ${SERVICE_TEXT[t.serviceStatus].toLowerCase()}.`);
      await load();
      select(t.id);
    } catch (err) {
      ctx.toast(errorText(err), 'error');
    } finally {
      b.disabled = false;
    }
  });
}
