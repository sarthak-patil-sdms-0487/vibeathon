// 3D model of Bistro: two floors, walls with windows, the entrance,
// a balcony, stairs, the bar and kitchen, and one 3D table per real table.
// Units are metres. x runs left-right, z runs back (-) to street (+), y is up.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const FLOOR_H = 3.6;            // first-floor surface height
export const GROUND_WALL_H = 3.4;      // ground-floor walls stop under the slab
export const UPPER_WALL_H = 3.0;
export const BALCONY_EDGE = 9.2;       // the balcony overhangs the entrance
export const GLASS_WALL_Z = 3;         // first floor: lounge | balcony glass wall
export const STAIRS = { x0: -11.9, x1: -10.1, zBottom: -1.0, zTop: -6.0 };
export const BAR = { x0: 8.6, x1: 11.9, z0: -7.9, z1: -2.2 };

export const STATUS_COLORS = {
  available: 0x2e9e5b,
  reserved: 0xe0a10a,
  occupied: 0xd64541,
  unavailable: 0x8a8f98,
};
export const STATUS_LABELS = { available: 'Available', reserved: 'Reserved', occupied: 'Occupied', unavailable: 'Unavailable' };

// ---------- materials and textures ----------

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function canvasTexture(size, draw, repeat = [1, 1]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(...repeat);
  texture.anisotropy = 4;
  return texture;
}

function planks(base, seed) {
  return (g, size) => {
    const rand = seeded(seed);
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      let x = -rand() * size;
      while (x < size) {
        const len = size * (0.35 + rand() * 0.4);
        const shade = 0.85 + rand() * 0.25;
        g.fillStyle = `rgb(${base.map((c) => Math.min(255, Math.round(c * shade))).join(',')})`;
        g.fillRect(x, (r * size) / rows, len - 2, size / rows - 2);
        x += len;
      }
    }
  };
}

const textures = {};
function tex(name) {
  if (textures[name]) return textures[name];
  const make = {
    wood: () => canvasTexture(512, planks([176, 128, 86], 7), [12, 8]),
    upperWood: () => canvasTexture(512, planks([150, 108, 74], 11), [12, 8]),
    deck: () => canvasTexture(512, planks([168, 150, 128], 3), [6, 2]),
    tiles: () => canvasTexture(256, (g, s) => {
      g.fillStyle = '#d9d6d0'; g.fillRect(0, 0, s, s);
      g.strokeStyle = '#b9b4ab'; g.lineWidth = 3;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(0, (i * s) / 4); g.lineTo(s, (i * s) / 4); g.stroke(); g.beginPath(); g.moveTo((i * s) / 4, 0); g.lineTo((i * s) / 4, s); g.stroke(); }
    }, [4, 2]),
    brick: () => canvasTexture(256, (g, s) => {
      const rand = seeded(5);
      g.fillStyle = '#d8cfc4'; g.fillRect(0, 0, s, s);
      const rows = 8;
      for (let r = 0; r < rows; r++) {
        const off = r % 2 ? s / 8 : 0;
        for (let c = -1; c < 4; c++) {
          const shade = 0.85 + rand() * 0.2;
          g.fillStyle = `rgb(${Math.round(166 * shade)},${Math.round(92 * shade)},${Math.round(70 * shade)})`;
          g.fillRect(c * (s / 4) + off + 2, r * (s / rows) + 2, s / 4 - 4, s / rows - 4);
        }
      }
    }, [6, 2]),
    street: () => canvasTexture(256, (g, s) => {
      g.fillStyle = '#4b4f55'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#e8e2c8';
      for (let x = 0; x < s; x += 64) g.fillRect(x + 8, s / 2 - 3, 36, 6);
    }, [8, 1]),
  };
  textures[name] = make[name]();
  return textures[name];
}

// Lambert shading: looks right for this soft, matte style and keeps small
// laptop GPUs fast. (roughness/metalness are kept below as design notes only.)
const materials = {};
function mat(key, { roughness, metalness, ...params }) {
  if (!materials[key]) materials[key] = new THREE.MeshLambertMaterial(params);
  return materials[key];
}

const M = {
  plaster: () => mat('plaster', { color: 0xf1ebe2, roughness: 0.95 }),
  plasterUp: () => mat('plasterUp', { color: 0xe9e4dc, roughness: 0.95 }),
  brick: () => mat('brick', { map: tex('brick'), roughness: 0.9 }),
  ceiling: () => mat('ceiling', { color: 0xfaf7f2, roughness: 1 }),
  floor: () => mat('floor', { map: tex('wood'), roughness: 0.7 }),
  upperFloor: () => mat('upperFloor', { map: tex('upperWood'), roughness: 0.7 }),
  deck: () => mat('deck', { map: tex('deck'), roughness: 0.85 }),
  tiles: () => mat('tiles', { map: tex('tiles'), roughness: 0.6 }),
  darkWood: () => mat('darkWood', { color: 0x5a3a24, roughness: 0.6 }),
  tableTop: () => mat('tableTop', { color: 0x8b5a34, roughness: 0.45 }),
  outdoorTop: () => mat('outdoorTop', { color: 0xd9d2c5, roughness: 0.5 }),
  loungeTop: () => mat('loungeTop', { color: 0x3c2f2a, roughness: 0.4 }),
  metal: () => mat('metal', { color: 0x2b2d31, roughness: 0.35, metalness: 0.7 }),
  chair: () => mat('chair', { color: 0x6b4a33, roughness: 0.7 }),
  outdoorChair: () => mat('outdoorChair', { color: 0xf3f1ec, roughness: 0.6 }),
  velvet: () => mat('velvet', { color: 0x2f4a43, roughness: 0.95 }),
  cushion: () => mat('cushion', { color: 0x9c4a2f, roughness: 0.95 }),
  plant: () => mat('plant', { color: 0x3f7d4a, roughness: 0.9 }),
  pot: () => mat('pot', { color: 0xb86b4b, roughness: 0.8 }),
  ground: () => mat('ground', { color: 0xc8c2b6, roughness: 1 }),
  sidewalk: () => mat('sidewalk', { color: 0xd8d3ca, roughness: 1 }),
  street: () => mat('street', { map: tex('street'), roughness: 0.9 }),
  lampShade: () => mat('lampShade', { color: 0xffe2b0, emissive: 0xffb45a, emissiveIntensity: 1.6, roughness: 0.5 }),
  bottle: () => mat('bottle', { color: 0x2f6b4f, roughness: 0.2, metalness: 0.1 }),
  kitchenSteel: () => mat('kitchenSteel', { color: 0xbfc3c7, roughness: 0.25, metalness: 0.8 }),
};

function glassMaterial() {
  if (!materials.glass) {
    materials.glass = new THREE.MeshBasicMaterial({
      color: 0xcfe6f2, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide,
    });
  }
  return materials.glass;
}

function box(w, h, d, material, x = 0, y = 0, z = 0, { cast = true, receive = true } = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function cylinder(rTop, rBottom, h, material, x = 0, y = 0, z = 0, segments = 16) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, segments), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// A straight wall from (x0, z0) to (x1, z1) with openings measured along it:
// [{ from, to, bottom, top, glass }]. Glass openings get a pane and a thin frame.
function wall(parent, { x0, z0, x1, z1, y = 0, h, t = 0.2, openings = [], material }) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const holder = new THREE.Group();
  holder.position.set(x0, y, z0);
  holder.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
  const piece = (a, b, bottom, top) => {
    if (b - a > 0.001 && top - bottom > 0.001) holder.add(box(b - a, top - bottom, t, material, (a + b) / 2, (bottom + top) / 2, 0));
  };
  let cursor = 0;
  for (const o of [...openings].sort((a, b) => a.from - b.from)) {
    piece(cursor, o.from, 0, h);
    piece(o.from, o.to, 0, o.bottom);
    piece(o.from, o.to, o.top, h);
    if (o.glass) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(o.to - o.from, o.top - o.bottom), glassMaterial());
      pane.position.set((o.from + o.to) / 2, (o.bottom + o.top) / 2, 0);
      holder.add(pane);
      const frame = M.metal();
      holder.add(box(o.to - o.from, 0.05, t + 0.04, frame, (o.from + o.to) / 2, o.bottom, 0, { cast: false }));
      holder.add(box(o.to - o.from, 0.05, t + 0.04, frame, (o.from + o.to) / 2, o.top, 0, { cast: false }));
      const mullions = Math.max(1, Math.round((o.to - o.from) / 2.2));
      for (let i = 0; i <= mullions; i++) {
        holder.add(box(0.05, o.top - o.bottom, t + 0.04, frame, o.from + ((o.to - o.from) * i) / mullions, (o.bottom + o.top) / 2, 0, { cast: false }));
      }
    }
    cursor = o.to;
  }
  piece(cursor, len, 0, h);
  parent.add(holder);
  return holder;
}

function plant(parent, x, y, z, scale = 1) {
  const g = new THREE.Group();
  g.add(cylinder(0.22 * scale, 0.17 * scale, 0.45 * scale, M.pot(), 0, 0.225 * scale, 0));
  const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42 * scale, 1), M.plant());
  leaves.position.y = 0.85 * scale;
  leaves.castShadow = true;
  g.add(leaves);
  g.position.set(x, y, z);
  parent.add(g);
}

function textSign(text, { width = 3, height = 0.6, bg = '#2b2118', fg = '#f6e7c8' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = Math.round((1024 * height) / width);
  const g = canvas.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = fg;
  g.font = `600 ${Math.round(canvas.height * 0.5)}px Georgia, serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture }));
}

// ---------- building ----------

export function buildRestaurant(scene, restaurantName = 'Bistro') {
  const ground = new THREE.Group();
  const upper = new THREE.Group();
  const roof = new THREE.Group();
  const outside = new THREE.Group();
  scene.add(ground, upper, roof, outside);

  // Outside: ground, sidewalk, street, trees, lamp posts.
  const land = new THREE.Mesh(new THREE.PlaneGeometry(90, 70), M.ground());
  land.rotation.x = -Math.PI / 2; land.position.set(0, -0.02, 2); land.receiveShadow = true;
  outside.add(land);
  outside.add(box(60, 0.08, 4.2, M.sidewalk(), 0, 0.02, 10.4, { cast: false }));
  const street = new THREE.Mesh(new THREE.PlaneGeometry(60, 8), M.street());
  street.rotation.x = -Math.PI / 2; street.position.set(0, 0.0, 16.5); street.receiveShadow = true;
  outside.add(street);
  for (const x of [-17, -10, 10, 17]) {
    outside.add(cylinder(0.12, 0.16, 2.6, M.darkWood(), x, 1.3, 11.6, 8));
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), M.plant());
    crown.position.set(x, 3.0, 11.6); crown.castShadow = true;
    outside.add(crown);
  }

  // Ground floor: wooden floor, walls with windows, entrance, brick back wall.
  const floor0 = new THREE.Mesh(new THREE.PlaneGeometry(24, 16), M.floor());
  floor0.rotation.x = -Math.PI / 2; floor0.receiveShadow = true;
  ground.add(floor0);
  const H = GROUND_WALL_H;
  wall(ground, { x0: -12, z0: -8, x1: 12, z1: -8, h: H, material: M.brick(),
    openings: [{ from: 9, to: 15, bottom: 1.0, top: 2.2 }] }); // kitchen pass
  wall(ground, { x0: -12, z0: 8, x1: 12, z1: 8, h: H, material: M.plaster(),
    openings: [{ from: 1, to: 9.5, bottom: 0.45, top: 2.9, glass: true }, { from: 10.6, to: 13.4, bottom: 0, top: 2.7 },
               { from: 14.5, to: 23, bottom: 0.45, top: 2.9, glass: true }] });
  wall(ground, { x0: -12, z0: 8, x1: -12, z1: -8, h: H, material: M.plaster(),
    openings: [{ from: 2, to: 7.5, bottom: 0.6, top: 2.8, glass: true }] });
  wall(ground, { x0: 12, z0: -8, x1: 12, z1: 8, h: H, material: M.plaster(),
    openings: [{ from: 9.2, to: 14.5, bottom: 0.6, top: 2.8, glass: true }] });

  // Entrance: open glass doors and a sign above them.
  for (const side of [-1, 1]) {
    const leaf = new THREE.Group();
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 2.6), glassMaterial());
    pane.position.set(side * -0.675, 1.3, 0);
    leaf.add(pane, box(0.06, 2.6, 0.06, M.metal(), side * -1.35, 1.3, 0, { cast: false }));
    leaf.position.set(side * 1.4, 0, 8.05);
    leaf.rotation.y = side * 1.15;
    ground.add(leaf);
  }
  const sign = textSign(restaurantName.toUpperCase(), { width: 3.4, height: 0.5 });
  sign.position.set(0, 3.05, 8.12);
  ground.add(sign);
  ground.add(box(3.2, 0.04, 1.6, M.cushion(), 0, 0.02, 6.9, { cast: false })); // door mat
  plant(ground, -2.2, 0, 7.3); plant(ground, 2.2, 0, 7.3);
  plant(ground, -11.3, 0, 7.3, 1.2); plant(ground, 11.3, 0, 7.3, 1.2); plant(ground, 7.0, 0, -7.4, 1.1);

  // Bar on the right, with stools and bottles.
  ground.add(box(0.7, 1.1, 5.2, M.darkWood(), 9.2, 0.55, -5.0));
  ground.add(box(0.9, 0.06, 5.4, M.loungeTop(), 9.2, 1.13, -5.0));
  ground.add(box(0.35, 2.2, 5.4, M.darkWood(), 11.75, 1.6, -5.0));
  for (let i = 0; i < 3; i++) ground.add(box(0.3, 0.04, 5.2, M.metal(), 11.5, 1.2 + i * 0.55, -5.0, { cast: false }));
  for (let i = 0; i < 24; i++) {
    const b = cylinder(0.04, 0.04, 0.3, M.bottle(), 11.5, 1.37 + (i % 3) * 0.55, -7.3 + Math.floor(i / 3) * 0.6, 8);
    ground.add(b);
  }
  for (let z = -7.0; z <= -3.0; z += 1.0) {
    ground.add(cylinder(0.03, 0.03, 0.75, M.metal(), 8.45, 0.375, z, 8));
    ground.add(cylinder(0.2, 0.2, 0.07, M.cushion(), 8.45, 0.78, z));
  }

  // Kitchen behind the pass.
  const kitchenFloor = new THREE.Mesh(new THREE.PlaneGeometry(10, 3.2), M.tiles());
  kitchenFloor.rotation.x = -Math.PI / 2; kitchenFloor.position.set(0, 0.005, -9.6);
  ground.add(kitchenFloor);
  wall(ground, { x0: -5, z0: -11.2, x1: 5, z1: -11.2, h: H, material: M.plaster() });
  wall(ground, { x0: -5, z0: -8, x1: -5, z1: -11.2, h: H, material: M.plaster() });
  wall(ground, { x0: 5, z0: -11.2, x1: 5, z1: -8, h: H, material: M.plaster() });
  ground.add(box(6.2, 0.95, 0.7, M.kitchenSteel(), 0, 0.475, -8.55));
  ground.add(box(8, 0.95, 0.7, M.kitchenSteel(), 0, 0.475, -10.7));
  for (const x of [-2, 0, 2]) {
    const lamp = cylinder(0.12, 0.25, 0.2, M.lampShade(), x, 2.3, -8.55);
    lamp.castShadow = false;
    ground.add(lamp);
  }

  // Stairs along the left wall, from the main hall up to the first floor.
  const steps = 12;
  const run = (STAIRS.zBottom - STAIRS.zTop) / steps;
  for (let i = 0; i < steps; i++) {
    const h = ((i + 1) * FLOOR_H) / steps;
    ground.add(box(STAIRS.x1 - STAIRS.x0, h, run, M.darkWood(), (STAIRS.x0 + STAIRS.x1) / 2, h / 2, STAIRS.zBottom - (i + 0.5) * run));
  }
  const rail = cylinder(0.035, 0.035, Math.hypot(STAIRS.zBottom - STAIRS.zTop, FLOOR_H), M.metal(), STAIRS.x1, FLOOR_H / 2 + 0.95, (STAIRS.zBottom + STAIRS.zTop) / 2, 8);
  rail.rotation.x = Math.atan2(STAIRS.zBottom - STAIRS.zTop, FLOOR_H);
  ground.add(rail);

  // First floor slab (ceiling of the ground floor) with the stair opening.
  const slabY = FLOOR_H - 0.1;
  const slab = (x0, x1, z0, z1, top) => {
    upper.add(box(x1 - x0, 0.2, z1 - z0, M.ceiling(), (x0 + x1) / 2, slabY, (z0 + z1) / 2, { cast: true, receive: false }));
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), top);
    surface.rotation.x = -Math.PI / 2; surface.position.set((x0 + x1) / 2, FLOOR_H + 0.002, (z0 + z1) / 2);
    surface.receiveShadow = true;
    upper.add(surface);
  };
  slab(-12, 12, -8, STAIRS.zTop, M.upperFloor());
  slab(STAIRS.x1, 12, STAIRS.zTop, STAIRS.zBottom, M.upperFloor());
  slab(-12, 12, STAIRS.zBottom, GLASS_WALL_Z, M.upperFloor());
  slab(-12, 12, GLASS_WALL_Z, BALCONY_EDGE, M.deck());

  // First floor walls: lounge behind glass, open-air balcony in front.
  const UH = UPPER_WALL_H;
  wall(upper, { x0: -12, z0: -8, x1: 12, z1: -8, y: FLOOR_H, h: UH, material: M.plasterUp(),
    openings: [{ from: 3, to: 9, bottom: 0.7, top: 2.5, glass: true }, { from: 15, to: 21, bottom: 0.7, top: 2.5, glass: true }] });
  wall(upper, { x0: -12, z0: GLASS_WALL_Z, x1: -12, z1: -8, y: FLOOR_H, h: UH, material: M.plasterUp(),
    openings: [{ from: 1.5, to: 4.5, bottom: 0.7, top: 2.5, glass: true }] });
  wall(upper, { x0: 12, z0: -8, x1: 12, z1: GLASS_WALL_Z, y: FLOOR_H, h: UH, material: M.plasterUp(),
    openings: [{ from: 2, to: 9, bottom: 0.7, top: 2.5, glass: true }] });
  wall(upper, { x0: -12, z0: GLASS_WALL_Z, x1: 12, z1: GLASS_WALL_Z, y: FLOOR_H, h: UH, t: 0.12, material: M.plasterUp(),
    openings: [{ from: 0.3, to: 10.8, bottom: 0.05, top: 2.7, glass: true }, { from: 10.8, to: 13.2, bottom: 0, top: 2.5 },
               { from: 13.2, to: 23.7, bottom: 0.05, top: 2.7, glass: true }] });

  // Balcony glass railing with a metal handrail.
  const railing = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const g = new THREE.Group();
    g.position.set((x0 + x1) / 2, FLOOR_H, (z0 + z1) / 2);
    g.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.95), glassMaterial());
    pane.position.y = 0.5;
    g.add(pane, box(len, 0.06, 0.08, M.metal(), 0, 1.02, 0, { cast: false }));
    upper.add(g);
  };
  railing(-12, BALCONY_EDGE, 12, BALCONY_EDGE);
  railing(-12, GLASS_WALL_Z, -12, BALCONY_EDGE);
  railing(12, GLASS_WALL_Z, 12, BALCONY_EDGE);
  railing(STAIRS.x1, STAIRS.zTop, STAIRS.x1, STAIRS.zBottom);
  railing(STAIRS.x0, STAIRS.zBottom, STAIRS.x1, STAIRS.zBottom);
  for (const x of [-11.3, -4.5, 4.0, 11.3]) plant(upper, x, FLOOR_H, 8.6, 0.9);
  plant(upper, 11.2, FLOOR_H, -7.3, 1.2); plant(upper, -9.0, FLOOR_H, -7.3, 1.1);

  // Lounge sofa along the back wall and a small bar cart.
  upper.add(box(6, 0.45, 0.9, M.velvet(), 4.5, FLOOR_H + 0.225, -7.4));
  upper.add(box(6, 0.6, 0.25, M.velvet(), 4.5, FLOOR_H + 0.6, -7.8));

  // Roof over the first-floor lounge: shown in Walk view only, so the
  // dollhouse views can look inside.
  roof.add(box(24.4, 0.25, 11.4, M.ceiling(), 0, FLOOR_H + UH + 0.12, (-8 + GLASS_WALL_Z) / 2));
  roof.add(box(24.4, 0.25, 3.4, M.ceiling(), 0, GROUND_WALL_H + 0.12, -9.6)); // kitchen
  roof.visible = false;

  for (const group of [ground, upper, roof, outside]) mergeByMaterial(group);
  return { ground, upper, roof, outside };
}

// ---------- lights ----------

export function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xfdf6ec, 0x8b7d6b, 1.5));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  sun.position.set(14, 26, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 70 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  // Two warm room lights only: every extra light costs on small laptop GPUs.
  for (const [x, y, z] of [[0, 2.5, 0], [0, 6.0, -2.5]]) {
    const lamp = new THREE.PointLight(0xffc98a, 24, 22, 2);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }
}

// Bakes every mesh under `root` into one mesh per material, so the GPU draws
// a few big meshes instead of hundreds of small ones. Meshes marked
// userData.keep (things restyled later) stay as they are.
export function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const buckets = new Map();
  const merged = [];
  root.traverse((o) => {
    if (!o.isMesh || o.userData.keep) return;
    const geometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(geometry.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name);
    }
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    if (!buckets.has(o.material)) buckets.set(o.material, { geometries: [], cast: false, receive: false });
    const bucket = buckets.get(o.material);
    bucket.geometries.push(geometry);
    bucket.cast ||= o.castShadow;
    bucket.receive ||= o.receiveShadow;
    merged.push(o);
  });
  for (const o of merged) {
    o.geometry.dispose();
    o.removeFromParent();
  }
  for (const [material, bucket] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(bucket.geometries), material);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    root.add(mesh);
    bucket.geometries.forEach((g) => g.dispose());
  }
}

// ---------- tables ----------

function tableShape(capacity) {
  if (capacity <= 2) return { round: true, r: 0.45 };
  if (capacity <= 4) return { w: 1.0, d: 1.0 };
  if (capacity <= 6) return { w: 1.9, d: 0.95 };
  if (capacity <= 8) return { w: 2.6, d: 1.0 };
  return { w: capacity * 0.33, d: 1.05 };
}

function chairPositions(capacity, shape) {
  const spots = [];
  if (shape.round || capacity <= 4) {
    const radius = (shape.round ? shape.r : shape.w / 2) + 0.42;
    const start = capacity === 2 ? Math.PI / 2 : capacity <= 4 ? Math.PI / 4 : 0;
    for (let i = 0; i < capacity; i++) {
      const a = start + (i * 2 * Math.PI) / capacity;
      spots.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius });
    }
    if (!shape.round && capacity <= 4) {
      // square tables: one chair centred on each side
      return spots.slice(0, capacity).map((_, i) => {
        const a = (i * 2 * Math.PI) / 4 + Math.PI / 2;
        return { x: Math.round(Math.cos(a) * 100) / 100 * (shape.w / 2 + 0.42), z: Math.round(Math.sin(a) * 100) / 100 * (shape.d / 2 + 0.42) };
      });
    }
    return spots;
  }
  const ends = capacity >= 5 ? 2 : 0;
  const perSide = Math.ceil((capacity - ends) / 2);
  const otherSide = capacity - ends - perSide;
  const along = (count) => Array.from({ length: count }, (_, i) => -shape.w / 2 + ((i + 0.5) * shape.w) / count);
  along(perSide).forEach((x) => spots.push({ x, z: shape.d / 2 + 0.42 }));
  along(otherSide).forEach((x) => spots.push({ x, z: -(shape.d / 2 + 0.42) }));
  if (ends) spots.push({ x: shape.w / 2 + 0.42, z: 0 }, { x: -(shape.w / 2 + 0.42), z: 0 });
  return spots;
}

function chair(outdoor, lounge) {
  const g = new THREE.Group();
  const body = outdoor ? M.outdoorChair() : lounge ? M.velvet() : M.chair();
  g.add(box(0.44, 0.06, 0.42, body, 0, 0.46, 0));
  g.add(box(0.44, 0.5, 0.05, body, 0, 0.72, -0.2));
  for (const [x, z] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) {
    g.add(box(0.035, 0.46, 0.035, outdoor ? M.metal() : M.darkWood(), x, 0.23, z, { receive: false }));
  }
  return g;
}

function labelTexture(text, color, selected) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 96;
  const g = canvas.getContext('2d');
  const hex = `#${color.toString(16).padStart(6, '0')}`;
  g.fillStyle = hex;
  g.strokeStyle = selected ? '#ffffff' : 'rgba(0,0,0,0.25)';
  g.lineWidth = selected ? 10 : 4;
  g.beginPath();
  g.roundRect(8, 8, 240, 80, 40);
  g.fill(); g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '700 44px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 50);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function levelY(floor) {
  return floor * FLOOR_H;
}

export function tableRadius(capacity) {
  const s = tableShape(capacity);
  return s.round ? s.r + 0.75 : Math.max(s.w, s.d) / 2 + 0.6;
}

// One table group: top, base, chairs, a coloured halo on the floor, a floating label
// and an invisible box that makes it easy to click.
export function createTable(t) {
  const shape = tableShape(t.capacity);
  const outdoor = t.features.includes('outdoor');
  const lounge = t.zone === 'Lounge';
  const group = new THREE.Group();
  group.position.set(t.x, levelY(t.floor), t.z);
  group.rotation.y = THREE.MathUtils.degToRad(t.rotation || 0);
  const topMaterial = (outdoor ? M.outdoorTop() : lounge ? M.loungeTop() : M.tableTop()).clone();
  const top = shape.round
    ? cylinder(shape.r, shape.r, 0.05, topMaterial, 0, 0.75, 0, 24)
    : box(shape.w, 0.05, shape.d, topMaterial, 0, 0.75, 0);
  top.userData.keep = true;
  group.add(top);
  if (shape.round) {
    group.add(cylinder(0.05, 0.05, 0.72, M.metal(), 0, 0.36, 0, 8), cylinder(0.25, 0.28, 0.03, M.metal(), 0, 0.015, 0));
  } else {
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      group.add(box(0.06, 0.72, 0.06, outdoor ? M.metal() : M.darkWood(), x * (shape.w / 2 - 0.08), 0.36, z * (shape.d / 2 - 0.08), { receive: false }));
    }
  }
  for (const spot of chairPositions(t.capacity, shape)) {
    const c = chair(outdoor, lounge);
    c.position.set(spot.x, 0, spot.z);
    c.rotation.y = Math.atan2(-spot.x, -spot.z) + Math.PI; // back faces away from the table
    group.add(c);
  }
  if (!outdoor) { // pendant lamp
    const ceiling = t.floor === 0 ? GROUND_WALL_H - 0.1 : UPPER_WALL_H;
    group.add(cylinder(0.008, 0.008, ceiling - 2.3, M.metal(), 0, (ceiling + 2.3) / 2, 0, 4));
    const shade = cylinder(0.08, 0.2, 0.18, M.lampShade(), 0, 2.25, 0, 16);
    shade.castShadow = false;
    group.add(shade);
  }
  const haloRadius = tableRadius(t.capacity);
  const halo = new THREE.Mesh(new THREE.CircleGeometry(haloRadius, 40),
    new THREE.MeshBasicMaterial({ color: STATUS_COLORS[t.status], transparent: true, opacity: 0.42, depthWrite: false }));
  halo.rotation.x = -Math.PI / 2; halo.position.y = 0.015; halo.userData.keep = true;
  group.add(halo);
  const ring = new THREE.Mesh(new THREE.RingGeometry(haloRadius + 0.05, haloRadius + 0.22, 48),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.visible = false; ring.userData.keep = true;
  group.add(ring);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(`${t.label} · ${t.capacity}`, STATUS_COLORS[t.status], false), depthTest: false }));
  label.scale.set(1.5, 0.56, 1);
  label.position.y = 1.65;
  label.renderOrder = 10;
  group.add(label);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(haloRadius * 2, 1.4, haloRadius * 2), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = 0.7;
  hit.userData.tableId = t.id;
  hit.userData.keep = true;
  group.add(hit);
  mergeByMaterial(group); // chairs, legs and lamp become a few meshes
  group.userData = { tableId: t.id, halo, ring, label, top, hit, status: t.status, selected: false, hovered: false, text: `${t.label} · ${t.capacity}` };
  return group;
}

// Recolour a table for a new status / selection / hover state.
export function styleTable(group, { status, selected, hovered, text }) {
  const d = group.userData;
  const changedLabel = status !== d.status || selected !== d.selected || (text && text !== d.text);
  d.status = status; d.selected = selected; d.hovered = hovered;
  if (text) d.text = text;
  d.halo.material.color.setHex(STATUS_COLORS[status]);
  d.halo.material.opacity = selected ? 0.7 : hovered ? 0.6 : 0.42;
  d.ring.visible = selected;
  d.top.material.emissive.setHex(hovered || selected ? 0x332211 : 0x000000);
  if (changedLabel) {
    d.label.material.map.dispose();
    d.label.material.map = labelTexture(d.text, STATUS_COLORS[status], selected);
    d.label.material.needsUpdate = true;
  }
  d.label.scale.set(selected ? 1.8 : 1.5, selected ? 0.67 : 0.56, 1);
}
