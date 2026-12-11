// 3D tour: walk around Bistro, see which tables are free for your time
// and party, and reserve the one you like.
//   GET  /api/guest/floorplan?date=&time=&partySize=   -> tables with 3D position and status
//   GET  /api/guest/recommendations?...&preference=    -> AI seating suggestions
//   POST /api/guest/bookings  {..., tableId}           -> reserve the chosen table
// The plan refreshes every 5 seconds, so bookings made by other guests or by
// staff show up here without reloading.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { api, showMessage, clearMessage, esc, todayISO, formatDate, guestsText } from '/shared/api.js';
import {
  buildRestaurant, addLights, createTable, styleTable, levelY, tableRadius,
  STATUS_LABELS, FLOOR_H, STAIRS, BAR, GLASS_WALL_Z, BALCONY_EDGE,
} from '/explore-scene.js';

const REFRESH_MS = 5000;
const EYE = 1.6;
const WALK_SPEED = 2.6;
const HELP = {
  orbit: 'Drag to rotate · right-drag, WASD or arrow keys to move · Q/E to turn · scroll to zoom · click a table',
  walk: 'WASD or arrow keys to walk · drag to look · ←/→ or Q/E to turn · Shift to hurry · stairs are on the left',
  top: 'Drag, WASD or arrow keys to move · scroll to zoom · click a table',
};
const PREFERENCE_TAGS = { live: 'AI', simulation: 'Simulation mode', 'simulation-fallback': 'Simulation (AI unavailable)' };

const $ = (id) => document.getElementById(id);
const whenForm = $('when-form');
const reserveForm = $('reserve-form');
const reserveMessage = $('reserve-message');
const syncNote = $('sync-note');
const stage = $('stage');
const tooltip = $('tooltip');

const state = {
  plan: null,
  selectedId: null,
  hoverId: null,
  mode: 'orbit',
  floor: '0',           // '0' | '1' | 'all'
  request: 0,
  listHtml: '',
  detailsKey: '',
};

// ---------------------------------------------------------------- 3D scene

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch {
  renderer = null;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 220);
camera.rotation.order = 'YXZ';
const tableGroups = new Map();   // table id -> THREE.Group
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const keys = new Set();
const walker = { x: 0, z: 6.6, level: 0, yaw: 0, pitch: -0.08 };
let building = null;
let controls = null;
let occluders = { ground: [], upper: [], roof: [] };
let flight = null;
let lastFrame = performance.now();
let dirty = true; // draw a frame only when something changed

function invalidate() {
  dirty = true;
}

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // the room does not move: redraw shadows only when it changes
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  stage.appendChild(renderer.domElement);

  scene.background = new THREE.Color(0xdde8f0);
  scene.fog = new THREE.Fog(0xdde8f0, 55, 130);
  building = buildRestaurant(scene);
  addLights(scene);
  for (const name of Object.keys(occluders)) {
    building[name].traverse((o) => {
      if (o.isMesh && !o.material.transparent) occluders[name].push(o);
    });
  }

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 4;
  controls.maxDistance = 60;
  controls.maxPolarAngle = 1.38;
  controls.zoomToCursor = true;
  controls.addEventListener('change', invalidate);

  new ResizeObserver(resize).observe(stage);
  resize();
  setMode('orbit', { reset: true });
  renderer.setAnimationLoop(tick);
  bindPointer();
} else {
  $('no-webgl').hidden = false;
  document.querySelectorAll('.hud button').forEach((b) => { b.disabled = true; });
}

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  invalidate();
}

// ---------- views ----------

function homeTargetY() {
  return state.floor === '1' ? FLOOR_H + 0.5 : state.floor === 'all' ? FLOOR_H : 0.5;
}

function setMode(mode, { reset = false } = {}) {
  const previous = state.mode;
  state.mode = mode;
  flight = null;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('controls-help').textContent = HELP[mode];
  stage.classList.toggle('grab', true);
  if (mode === 'walk') {
    controls.enabled = false;
    camera.fov = 70;
    if (previous !== 'walk' || reset) spawn(state.floor === '1' ? 1 : 0);
  } else {
    controls.enabled = true;
    camera.fov = 50;
    const target = new THREE.Vector3(0, homeTargetY(), 0.5);
    if (mode === 'top') {
      controls.enableRotate = false;
      controls.screenSpacePanning = true;
      controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
      if (previous === 'walk') target.set(walker.x, homeTargetY(), walker.z);
      controls.target.copy(target);
      camera.position.set(target.x, target.y + 30, target.z + 0.01);
    } else {
      controls.enableRotate = true;
      controls.screenSpacePanning = false;
      controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      if (previous === 'walk' && !reset) target.set(walker.x, homeTargetY(), walker.z);
      controls.target.copy(target);
      camera.position.set(target.x, target.y + 21, target.z + 19);
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(controls.target);
    controls.update();
  }
  camera.updateProjectionMatrix();
  applyVisibility();
}

function setFloor(floor) {
  state.floor = floor;
  document.querySelectorAll('[data-floor]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.floor === floor)));
  if (!renderer) return renderList();
  if (state.mode === 'walk') {
    if (floor !== 'all' && Number(floor) !== walker.level) spawn(Number(floor));
  } else {
    const dy = homeTargetY() - controls.target.y;
    controls.target.y += dy;
    camera.position.y += dy;
  }
  applyVisibility();
  renderList();
}

// Floors hidden in the dollhouse views so you can look inside; walking shows everything.
function applyVisibility() {
  if (!building) return;
  invalidate();
  renderer.shadowMap.needsUpdate = true;
  const walk = state.mode === 'walk';
  building.upper.visible = walk || state.floor !== '0';
  building.roof.visible = walk;
  for (const group of tableGroups.values()) {
    const d = group.userData;
    group.visible = walk || state.floor === 'all' || String(d.floor) === state.floor;
    d.label.material.depthTest = walk || state.floor === 'all';
    d.label.position.y = walk ? 1.3 : 1.65;
  }
}

function spawn(level) {
  Object.assign(walker, level === 1
    ? { x: 0, z: 0.8, level: 1, yaw: Math.PI, pitch: -0.1 }
    : { x: 0, z: 6.6, level: 0, yaw: 0, pitch: -0.08 });
  placeWalker();
}

function zoom(factor) {
  if (!renderer) return;
  invalidate();
  if (state.mode === 'walk') {
    camera.fov = THREE.MathUtils.clamp(camera.fov * factor, 30, 85);
    camera.updateProjectionMatrix();
    return;
  }
  const offset = camera.position.clone().sub(controls.target);
  offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
  camera.position.copy(controls.target).add(offset);
}

function flyTo(table) {
  if (!renderer) return;
  if (state.floor !== 'all' && String(table.floor) !== state.floor) setFloor(String(table.floor));
  if (state.mode === 'walk') return standNear(table);
  const goal = new THREE.Vector3(table.x, levelY(table.floor) + 0.5, table.z);
  const offset = camera.position.clone().sub(controls.target);
  if (state.mode === 'orbit' && offset.length() > 15) offset.setLength(15);
  flight = { fromT: controls.target.clone(), toT: goal, fromP: camera.position.clone(), toP: goal.clone().add(offset), t: 0 };
}

// Walk mode: step to a free spot next to the table and face it.
function standNear(table) {
  const r = tableRadius(table.capacity) + 0.9;
  const towardCentre = Math.atan2(-table.x, (table.floor === 1 ? 0 : 1) - table.z);
  for (let i = 0; i < 12; i++) {
    const a = towardCentre + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6);
    const x = table.x + Math.sin(a) * r;
    const z = table.z + Math.cos(a) * r;
    if (!blocked(x, z, table.floor, x, z)) {
      Object.assign(walker, { x, z, level: table.floor, yaw: Math.atan2(x - table.x, z - table.z), pitch: -0.25 });
      placeWalker();
      return;
    }
  }
}

// ---------- walking: walls, stairs, tables ----------

function inStairs(x, z) {
  return x > STAIRS.x0 && x < STAIRS.x1 && z < STAIRS.zBottom && z > STAIRS.zTop;
}

function stairHeight(z) {
  return FLOOR_H * THREE.MathUtils.clamp((STAIRS.zBottom - z) / (STAIRS.zBottom - STAIRS.zTop), 0, 1);
}

function blocked(x, z, level, fromX, fromZ) {
  const maxZ = level === 1 ? BALCONY_EDGE - 0.35 : 7.65;
  if (x < -11.6 || x > 11.6 || z < -7.6 || z > maxZ) return true;
  const wasOnStairs = inStairs(fromX, fromZ);
  if (inStairs(x, z)) {
    if (wasOnStairs) return false;
    // stairs are entered from the bottom (ground floor) or the top (first floor)
    return level === 0 ? fromZ < STAIRS.zBottom : fromZ > STAIRS.zTop;
  }
  if (wasOnStairs && x >= STAIRS.x1) return true; // railing
  if (level === 0 && x > BAR.x0 - 0.35 && z < BAR.z1 + 0.25) return true;
  if (level === 1) {
    if ((fromZ < GLASS_WALL_Z) !== (z < GLASS_WALL_Z) && Math.abs(x) > 1.0) return true; // glass wall, door in the middle
    if (x > 1.3 && x < 7.7 && z < -6.7) return true; // sofa
  }
  for (const t of state.plan?.tables || []) {
    if (t.floor === level && Math.hypot(x - t.x, z - t.z) < tableRadius(t.capacity) - 0.3) return true;
  }
  return false;
}

function walk(dt) {
  let forward = 0;
  let strafe = 0;
  let turn = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
  if (keys.has('KeyD')) strafe += 1;
  if (keys.has('KeyA')) strafe -= 1;
  if (keys.has('ArrowLeft') || keys.has('KeyQ')) turn += 1;
  if (keys.has('ArrowRight') || keys.has('KeyE')) turn -= 1;
  walker.yaw += turn * 1.9 * dt;
  if (forward || strafe) {
    const speed = WALK_SPEED * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1.9 : 1) * dt;
    const sin = Math.sin(walker.yaw);
    const cos = Math.cos(walker.yaw);
    const dx = (-sin * forward + cos * strafe) * speed;
    const dz = (-cos * forward - sin * strafe) * speed;
    const { x, z } = walker;
    const level = inStairs(x, z) ? (stairHeight(z) > FLOOR_H / 2 ? 1 : 0) : walker.level;
    if (!blocked(x + dx, z + dz, level, x, z)) Object.assign(walker, { x: x + dx, z: z + dz });
    else if (!blocked(x + dx, z, level, x, z)) walker.x = x + dx;
    else if (!blocked(x, z + dz, level, x, z)) walker.z = z + dz;
    if (!inStairs(walker.x, walker.z) && inStairs(x, z)) walker.level = walker.z <= STAIRS.zTop ? 1 : 0;
  }
  placeWalker();
}

function placeWalker() {
  const y = inStairs(walker.x, walker.z) ? stairHeight(walker.z) : levelY(walker.level);
  camera.position.set(walker.x, y + EYE, walker.z);
  camera.rotation.set(walker.pitch, walker.yaw, 0);
  invalidate();
  const floor = String(walker.level);
  if (!inStairs(walker.x, walker.z) && state.floor !== 'all' && state.floor !== floor) {
    state.floor = floor;
    document.querySelectorAll('[data-floor]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.floor === floor)));
    renderList();
  }
}

// Keyboard moves the view in orbit and top-down too.
function pan(dt) {
  let forward = 0;
  let strafe = 0;
  let turn = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;
  if (keys.has('KeyQ')) turn += 1;
  if (keys.has('KeyE')) turn -= 1;
  if (turn && state.mode === 'orbit') {
    invalidate();
    const offset = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * 1.4 * dt);
    camera.position.copy(controls.target).add(offset);
  }
  if (!forward && !strafe) return;
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  dir.y = 0;
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
  dir.normalize();
  const right = new THREE.Vector3(-dir.z, 0, dir.x);
  const speed = Math.max(4, camera.position.distanceTo(controls.target) * 0.6) * dt;
  const move = dir.multiplyScalar(forward * speed).add(right.multiplyScalar(strafe * speed));
  const t = controls.target.clone().add(move);
  t.x = THREE.MathUtils.clamp(t.x, -16, 16);
  t.z = THREE.MathUtils.clamp(t.z, -12, 14);
  camera.position.add(t.clone().sub(controls.target));
  controls.target.copy(t);
  invalidate();
}

// ---------- frame loop ----------

function tick() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastFrame) / 1000); // real-time speed even on slow GPUs
  lastFrame = now;
  if (state.mode === 'walk') {
    if (keys.size) walk(dt);
  } else {
    pan(dt);
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / 0.7);
      const k = 1 - (1 - flight.t) ** 3;
      controls.target.lerpVectors(flight.fromT, flight.toT, k);
      camera.position.lerpVectors(flight.fromP, flight.toP, k);
      if (flight.t === 1) flight = null;
      invalidate();
    }
    controls.update();
  }
  if (!dirty) return;
  dirty = false;
  const scale = state.mode === 'walk' ? 0.55 : THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) / 22, 0.75, 2.2);
  for (const group of tableGroups.values()) {
    const s = scale * (group.userData.selected ? 1.2 : 1);
    group.userData.label.scale.set(1.5 * s, 0.56 * s, 1);
  }
  renderer.render(scene, camera);
}

// ---------- pointer: pick, hover, look ----------

function pick(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const targets = [];
  for (const group of tableGroups.values()) if (group.visible) targets.push(group.userData.hit);
  for (const name of Object.keys(occluders)) if (building[name].visible) targets.push(...occluders[name]);
  const hit = raycaster.intersectObjects(targets, false)[0];
  return hit?.object.userData.tableId ?? null;
}

function bindPointer() {
  const canvas = renderer.domElement;
  let down = null;
  let hoverQueued = null;

  canvas.addEventListener('pointerdown', (event) => {
    stage.focus({ preventScroll: true });
    down = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY };
    flight = null;
    if (state.mode === 'walk') canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (down && state.mode === 'walk') {
      walker.yaw -= (event.clientX - down.lastX) * 0.0045;
      walker.pitch = THREE.MathUtils.clamp(walker.pitch - (event.clientY - down.lastY) * 0.0045, -1.2, 1.0);
      down.lastX = event.clientX;
      down.lastY = event.clientY;
      placeWalker();
      return;
    }
    if (down) return;
    if (!hoverQueued) requestAnimationFrame(() => { hover(hoverQueued); hoverQueued = null; });
    hoverQueued = event;
  });
  canvas.addEventListener('pointerup', (event) => {
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 5) {
      const id = pick(event);
      if (id) select(id);
    }
    down = null;
  });
  canvas.addEventListener('pointerleave', () => { hover(null); });
  canvas.addEventListener('wheel', (event) => {
    if (state.mode !== 'walk') return;
    event.preventDefault();
    zoom(event.deltaY > 0 ? 1.08 : 0.92);
  }, { passive: false });
}

function hover(event) {
  const id = event ? pick(event) : null;
  if (id !== state.hoverId) {
    state.hoverId = id;
    restyleAll();
  }
  stage.classList.toggle('pointing', Boolean(id));
  const t = id && tableById(id);
  if (!t) {
    tooltip.hidden = true;
    return;
  }
  const rect = stage.getBoundingClientRect();
  tooltip.textContent = `${t.label} · ${guestsText(t.capacity).replace('guest', 'seat')} · ${STATUS_LABELS[t.status]}`;
  tooltip.style.left = `${event.clientX - rect.left}px`;
  tooltip.style.top = `${event.clientY - rect.top}px`;
  tooltip.hidden = false;
}

// ---------------------------------------------------------------- data

function tableById(id) {
  return state.plan?.tables.find((t) => t.id === id) || null;
}

function signature(t) {
  return [t.x, t.z, t.floor, t.rotation, t.capacity, t.zone, t.label, t.features.join('|')].join(',');
}

function syncTables(tables) {
  if (!renderer) return;
  const seen = new Set();
  for (const t of tables) {
    seen.add(t.id);
    let group = tableGroups.get(t.id);
    if (group && group.userData.sig !== signature(t)) {
      scene.remove(group);
      group = null;
    }
    if (!group) {
      group = createTable(t);
      group.userData.sig = signature(t);
      group.userData.floor = t.floor;
      tableGroups.set(t.id, group);
      scene.add(group);
    }
  }
  for (const [id, group] of tableGroups) {
    if (!seen.has(id)) {
      scene.remove(group);
      tableGroups.delete(id);
    }
  }
  applyVisibility();
  restyleAll();
}

function restyleAll() {
  if (!state.plan) return;
  invalidate();
  for (const t of state.plan.tables) {
    const group = tableGroups.get(t.id);
    if (group) styleTable(group, { status: t.status, selected: t.id === state.selectedId, hovered: t.id === state.hoverId });
  }
}

function query(extra = {}) {
  const f = whenForm;
  const params = new URLSearchParams({ date: f.date.value, partySize: f.partySize.value, ...extra });
  if (f.time.value) params.set('time', f.time.value);
  return params;
}

async function loadPlan({ silent = false } = {}) {
  if (!whenForm.date.value || !whenForm.partySize.checkValidity()) return;
  const request = ++state.request;
  try {
    const plan = await api(`/api/guest/floorplan?${query()}`);
    if (request !== state.request) return; // a newer request is on its way
    if (plan.slots.length && !plan.slots.includes(plan.time)) {
      whenForm.time.value = '';
      return loadPlan({ silent });
    }
    state.plan = plan;
    fillTimes(plan);
    syncTables(plan.tables);
    renderList();
    renderDetails();
    const free = plan.tables.filter((t) => t.status === 'available').length;
    syncNote.textContent = plan.slots.length
      ? `${free} table${free === 1 ? '' : 's'} free for ${guestsText(plan.partySize)} on ${formatDate(plan.date)} at ${plan.time} · live, updated ${new Date().toLocaleTimeString()}`
      : 'No more times to book today. Please pick another date.';
  } catch (err) {
    if (!silent) syncNote.textContent = err.message;
  }
}

function fillTimes(plan) {
  const select = whenForm.time;
  const wanted = plan.slots.length ? plan.slots : [plan.time];
  const current = [...select.options].map((o) => o.value).join(',');
  if (current !== wanted.join(',')) {
    select.innerHTML = wanted.map((t) => `<option value="${t}">${t}</option>`).join('');
  }
  select.value = plan.time;
}

// ---------------------------------------------------------------- panels

function select(id, { fly = false } = {}) {
  state.selectedId = id;
  clearMessage(reserveMessage);
  $('confirmation').hidden = true;
  restyleAll();
  renderList();
  renderDetails();
  const t = tableById(id);
  if (fly && t) flyTo(t);
  if (window.matchMedia('(max-width: 900px)').matches) $('details').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderDetails() {
  const panel = $('details');
  const t = state.selectedId && tableById(state.selectedId);
  if (!t) {
    panel.hidden = true;
    return;
  }
  if (!$('confirmation').hidden) {
    panel.hidden = true;
    return;
  }
  const plan = state.plan;
  const key = JSON.stringify([t, plan.date, plan.time, plan.partySize, plan.slots.length]);
  if (key === state.detailsKey && !panel.hidden) return; // nothing changed: keep what the guest typed
  state.detailsKey = key;
  panel.hidden = false;
  $('d-title').textContent = `${t.label} · ${t.zone}`;
  const pill = $('d-status');
  pill.textContent = STATUS_LABELS[t.status];
  pill.className = `status-pill ${t.status}`;
  $('d-reason').textContent = t.status === 'available'
    ? `${t.reason} on ${formatDate(plan.date)} from ${plan.time}.`
    : `${t.reason}.`;
  $('d-facts').innerHTML = [
    ['Seats', t.capacity], ['Floor', t.floorName], ['Area', t.zone],
    ['Your visit', `${formatDate(plan.date)}, ${plan.time} · ${guestsText(plan.partySize)}`],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('d-features').innerHTML = t.features.map((f) => `<span class="feature">${esc(f)}</span>`).join('');
  const times = t.openTimes.filter((time) => time !== plan.time);
  $('d-times-wrap').hidden = !times.length;
  $('d-times').innerHTML = times.map((time) => `<button type="button" class="chip small" data-time="${esc(time)}">${esc(time)}</button>`).join('');
  const canBook = t.status === 'available' && plan.slots.length > 0;
  reserveForm.hidden = !canBook;
  $('reserve-title').textContent = `Reserve ${t.label} for ${guestsText(plan.partySize)} · ${formatDate(plan.date)} at ${plan.time}`;
}

function renderList() {
  const plan = state.plan;
  if (!plan) return;
  const floors = plan.floors.filter((f) => !renderer || state.floor === 'all' || String(f.level) === state.floor || state.mode === 'walk');
  const html = floors.map((f) => {
    const rows = plan.tables.filter((t) => t.floor === f.level).map((t) => `
      <button type="button" data-table="${t.id}" aria-current="${t.id === state.selectedId}">
        <span><strong>${esc(t.label)}</strong> · ${t.capacity} seats</span>
        <span class="st"><span class="dot ${t.status}"></span>${esc(STATUS_LABELS[t.status])}</span>
      </button>`).join('');
    return `<h3>${esc(f.name)}</h3><div class="rows">${rows}</div>`;
  }).join('');
  if (html !== state.listHtml) {
    state.listHtml = html;
    $('table-list').innerHTML = html;
  }
}

async function suggest(event) {
  event?.preventDefault();
  const list = $('ai-list');
  const preference = $('ai-form').preference.value;
  list.innerHTML = '<li class="hint">Finding the best tables…</li>';
  try {
    const result = await api(`/api/guest/recommendations?${query({ preference })}`);
    const tag = result.mode === 'live' ? `AI · ${result.model}` : PREFERENCE_TAGS[result.mode] || result.mode;
    $('ai-mode').innerHTML = `<span class="mode-tag ${result.mode === 'live' ? 'live' : ''}">${esc(tag)}</span> for ${esc(guestsText(result.partySize))} at ${esc(result.time)}`;
    list.innerHTML = result.recommendations.length
      ? result.recommendations.map((r, i) => `
        <li><button type="button" data-table="${r.tableId}">
          <strong><span>${i + 1}. ${esc(r.label)} · ${esc(r.zone)}, ${esc(r.floorName)}</span><span class="muted">${r.capacity} seats</span></strong>
          <ul>${r.reasons.map((why) => `<li>${esc(why)}</li>`).join('')}</ul>
        </button></li>`).join('')
      : '<li class="hint">No free table fits your party at this time. Try another time or date.</li>';
  } catch (err) {
    list.innerHTML = `<li class="message" data-kind="error">${esc(err.message)}</li>`;
  }
}

function showConfirmation(b) {
  const panel = $('confirmation');
  $('c-code').textContent = b.code;
  $('c-facts').innerHTML = [
    ['Name', b.guestName], ['Party', guestsText(b.partySize)], ['Date', formatDate(b.date)], ['Time', b.time],
    ['Table', b.tableLabel || 'We pick the best table'],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('c-manage').href = `/booking.html?code=${encodeURIComponent(b.code)}`;
  $('details').hidden = true;
  panel.hidden = false;
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------------------------------------------------------------- events

document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => renderer && setMode(b.dataset.mode)));
document.querySelectorAll('[data-floor]').forEach((b) => b.addEventListener('click', () => setFloor(b.dataset.floor)));
$('zoom-in').addEventListener('click', () => zoom(0.8));
$('zoom-out').addEventListener('click', () => zoom(1.25));
$('reset-view').addEventListener('click', () => renderer && setMode(state.mode, { reset: true }));

whenForm.addEventListener('change', (event) => {
  $('confirmation').hidden = true;
  loadPlan();
  if ($('ai-list').children.length) suggest();
});
whenForm.addEventListener('submit', (event) => event.preventDefault());

$('d-times').addEventListener('click', (event) => {
  const button = event.target.closest('[data-time]');
  if (!button) return;
  whenForm.time.value = button.dataset.time;
  loadPlan();
});

for (const container of [$('table-list'), $('ai-list')]) {
  container.addEventListener('click', (event) => {
    const button = event.target.closest('[data-table]');
    if (button) select(Number(button.dataset.table), { fly: true });
  });
}

$('ai-form').addEventListener('submit', suggest);

reserveForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const t = tableById(state.selectedId);
  if (!t) return;
  const button = reserveForm.querySelector('button[type="submit"]');
  button.disabled = true;
  clearMessage(reserveMessage);
  try {
    const booking = await api('/api/guest/bookings', {
      method: 'POST',
      body: {
        name: reserveForm.name.value, phone: reserveForm.phone.value, notes: reserveForm.notes.value,
        partySize: Number(whenForm.partySize.value), date: whenForm.date.value, time: whenForm.time.value, tableId: t.id,
      },
    });
    reserveForm.reset();
    showConfirmation(booking);
    await loadPlan();
  } catch (err) {
    const alternatives = err.data?.alternatives || [];
    showMessage(reserveMessage, alternatives.length ? `${err.message} Free times for this table: ${alternatives.join(', ')}.` : err.message, 'error');
    loadPlan({ silent: true });
  } finally {
    button.disabled = false;
  }
});

$('c-close').addEventListener('click', () => {
  $('confirmation').hidden = true;
  state.detailsKey = '';
  renderDetails();
});

window.addEventListener('keydown', (event) => {
  if (event.target.closest?.('input, select, textarea')) return; // typing in a form
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    keys.add(event.code);
    if (event.code.startsWith('Arrow')) event.preventDefault();
    flight = null;
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

// ---------------------------------------------------------------- start

const params = new URLSearchParams(location.search);
const today = todayISO();
whenForm.date.min = today;
whenForm.date.value = params.get('date') && params.get('date') >= today ? params.get('date') : today;
whenForm.partySize.value = params.get('partySize') || 2;
if (params.get('time')) whenForm.time.innerHTML = `<option value="${esc(params.get('time'))}">${esc(params.get('time'))}</option>`;
await loadPlan();
if (params.get('table')) {
  const t = state.plan?.tables.find((x) => x.id === Number(params.get('table')) || x.label === params.get('table'));
  if (t) select(t.id, { fly: true });
}
setInterval(() => { if (!document.hidden) loadPlan({ silent: true }); }, REFRESH_MS);
