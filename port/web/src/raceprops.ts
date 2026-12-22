// Environment scenery made for the twelve race tracks: grandstands, pit buildings,
// city towers, factories, harbours, mountains, cliffs, volcanoes, dunes and more.
//
// Every prop sits with its base at y = 0 and uses the same unlit, per-face shaded
// MeshBasicMaterial look as props3d.ts, so it reads the same in the map builder's 3D
// view and in the race. Materials and textures are shared across builds.

import * as THREE from 'three';

// ------------------------------------------------------------------ shared helpers

const mats = new Map<string, THREE.MeshBasicMaterial>();

function col(color: number, shade = 1): number {
  const r = Math.max(0, Math.min(255, Math.round(((color >> 16) & 255) * shade)));
  const g = Math.max(0, Math.min(255, Math.round(((color >> 8) & 255) * shade)));
  const b = Math.max(0, Math.min(255, Math.round((color & 255) * shade)));
  return (r << 16) | (g << 8) | b;
}

export function flat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  const key = `${color}|${opacity}`;
  const cached = mats.get(key);
  if (cached) return cached;
  const mat =
    opacity >= 1
      ? new THREE.MeshBasicMaterial({ color })
      : new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  mat.userData.shared = true;
  mats.set(key, mat);
  return mat;
}

/** A box with lit top, mid faces and dark sides, so it reads in 3D without lights. */
export function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
    flat(col(color, 0.8)),
    flat(col(color, 0.68)),
    flat(col(color, 1.12)),
    flat(col(color, 0.5)),
    flat(col(color, 0.92)),
    flat(col(color, 0.74)),
  ]);
}

export function cyl(rTop: number, rBottom: number, h: number, color: number, seg = 14): THREE.Mesh {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), [
    flat(col(color, 0.82)),
    flat(col(color, 1.1)),
    flat(col(color, 0.55)),
  ]);
}

function add<T extends THREE.Object3D>(parent: THREE.Object3D, mesh: T, x = 0, y = 0, z = 0): T {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function group(name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  return g;
}

// ------------------------------------------------------------------ window textures

const windowTextures = new Map<string, THREE.Texture>();

function windowTexture(body: number, glow: number, litChance = 0.55): THREE.Texture {
  const key = `${body}|${glow}|${litChance}`;
  const cached = windowTextures.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `#${col(body, 0.9).toString(16).padStart(6, '0')}`;
    ctx.fillRect(0, 0, 128, 128);
    // Vertical pilasters to break the glass into bays.
    ctx.fillStyle = `#${col(body, 0.62).toString(16).padStart(6, '0')}`;
    for (let i = 0; i < 4; i++) ctx.fillRect(i * 32, 0, 4, 128);
    let seed = Math.imul(body ^ glow, 2654435761) >>> 0;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 4; x++) {
        const lit = rnd() < litChance;
        const bright = 0.5 + rnd() * 0.5;
        ctx.fillStyle = lit
          ? `rgba(${(glow >> 16) & 255},${(glow >> 8) & 255},${glow & 255},${bright.toFixed(2)})`
          : `rgba(${col(body, 0.35) >> 16 & 255},${(col(body, 0.35) >> 8) & 255},${col(body, 0.35) & 255},0.85)`;
        ctx.fillRect(x * 32 + 6, y * 16 + 3, 22, 10);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  windowTextures.set(key, tex);
  return tex;
}

function windowMaterial(body: number, glow: number, litChance = 0.55): THREE.MeshBasicMaterial {
  const key = `win|${body}|${glow}|${litChance}`;
  const cached = mats.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({ map: windowTexture(body, glow, litChance), side: THREE.DoubleSide });
  mat.userData.shared = true;
  mats.set(key, mat);
  return mat;
}

// ------------------------------------------------------------------ grandstands and paddock

export interface GrandstandOptions {
  length?: number;
  color?: number;
  seatColor?: number;
  accent?: number;
  roof?: number;
}

/** A modern grandstand: stepped seating, roof canopy, back wall and an ad banner. */
export function grandstand(opts: GrandstandOptions = {}): THREE.Group {
  const length = opts.length ?? 2400;
  const color = opts.color ?? 0xb8bec7;
  const seat = opts.seatColor ?? 0x2f6fd6;
  const accent = opts.accent ?? 0xffd23f;
  const roof = opts.roof ?? 0x2a303a;
  const g = group('grandstand');
  const rows = 5;
  const depth = 150;
  const rise = 115;
  for (let i = 0; i < rows; i++) {
    const y = i * rise;
    const step = add(g, box(length, rise, depth, color), 0, y + rise / 2, i * depth);
    void step;
    // Seat strip on each tier, split into blocks so it reads as seating sections.
    for (let b = -2; b <= 2; b++) {
      const seatBlock = add(g, box(length / 5.4, 26, depth * 0.62, seat), b * (length / 5), y + rise + 13, i * depth - depth * 0.06);
      void seatBlock;
    }
  }
  // Back wall with an accent stripe.
  const backZ = rows * depth - depth / 2 + 20;
  add(g, box(length, rows * rise + 260, 70, col(color, 0.75)), 0, (rows * rise + 260) / 2, backZ);
  add(g, box(length * 0.92, 44, 16, accent), 0, rows * rise + 150, backZ - 46);
  // Front wall and ad banner.
  add(g, box(length, 170, 46, col(color, 0.86)), 0, 85, -depth / 2 - 24);
  add(g, box(length * 0.86, 86, 12, accent), 0, 112, -depth / 2 - 52);
  // Roof canopy on pillars, with a bright front lip.
  const roofY = rows * rise + 320;
  for (const x of [-length / 2 + 70, -length / 6, length / 6, length / 2 - 70]) {
    add(g, cyl(20, 24, roofY, 0x4a515c, 8), x, roofY / 2, backZ - 40);
  }
  const canopy = add(g, box(length + 160, 54, rows * depth + 240, roof), 0, roofY + 20, rows * depth * 0.44);
  canopy.rotation.x = -0.06;
  add(g, box(length + 120, 18, 22, accent), 0, roofY + 2, -depth / 2 - 80);
  return g;
}

export interface PitBuildingOptions {
  length?: number;
  color?: number;
  accent?: number;
  roof?: number;
}

/** A pit / paddock building: garage doors, glass control room and roof equipment. */
export function pitBuilding(opts: PitBuildingOptions = {}): THREE.Group {
  const length = opts.length ?? 2500;
  const color = opts.color ?? 0xd5d9df;
  const accent = opts.accent ?? 0x00c2ff;
  const roof = opts.roof ?? 0x3a414c;
  const g = group('pit-building');
  const height = 560;
  const depth = 760;
  add(g, box(length, height, depth, color), 0, height / 2, 0);
  // Garage doors along the front.
  const doors = 5;
  for (let i = 0; i < doors; i++) {
    const x = -length / 2 + (length / doors) * (i + 0.5);
    add(g, box((length / doors) * 0.68, 330, 22, 0x20262f), x, 175, -depth / 2 - 10);
    add(g, box((length / doors) * 0.68, 18, 26, accent), x, 348, -depth / 2 - 12);
  }
  // Upper control room: glass band and a canopy.
  add(g, box(length * 0.9, 130, 20, 0x1c2735), 0, 465, -depth / 2 - 12);
  for (let i = 0; i < 9; i++) {
    const x = -length * 0.4 + (length * 0.8 / 8) * i;
    add(g, box(length * 0.066, 92, 24, accent), x, 465, -depth / 2 - 14);
  }
  add(g, box(length + 120, 44, 220, roof), 0, height + 22, -depth / 2 - 50);
  // Roof equipment and a mast.
  add(g, box(length * 0.25, 90, 260, col(roof, 0.85)), -length * 0.24, height + 60, 80);
  add(g, box(length * 0.2, 70, 240, col(roof, 0.85)), length * 0.26, height + 50, 80);
  add(g, cyl(14, 18, 420, 0x7d8694, 8), length * 0.36, height + 210, depth * 0.2);
  add(g, box(120, 14, 14, 0xff5a4a), length * 0.36, height + 420, depth * 0.2);
  return g;
}

// ------------------------------------------------------------------ buildings

export interface TowerOptions {
  width?: number;
  height?: number;
  depth?: number;
  color?: number;
  glow?: number;
  accent?: number;
  neon?: boolean;
}

/** A futuristic city tower with lit windows and rooftop details. */
export function cityTower(opts: TowerOptions = {}): THREE.Group {
  const width = opts.width ?? 1300;
  const height = opts.height ?? 4200;
  const depth = opts.depth ?? width;
  const color = opts.color ?? 0x27354a;
  const glow = opts.glow ?? 0x8fd6ff;
  const accent = opts.accent ?? 0x35e7ff;
  const g = group('city-tower');
  const win = windowMaterial(color, glow, 0.5);
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), [
    win,
    win,
    flat(col(color, 0.65)),
    flat(col(color, 0.35)),
    win,
    win,
  ]);
  add(g, body, 0, height / 2, 0);
  // Setback crown.
  add(g, box(width * 0.62, 150, depth * 0.62, col(color, 0.85)), 0, height + 75, 0);
  add(g, box(width * 0.2, 80, depth * 0.2, col(color, 0.7)), 0, height + 190, 0);
  // Corner light strips and a mast.
  if (opts.neon !== false) {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      add(g, box(34, height * 0.88, 34, accent), (sx * width) / 2, height * 0.44, (sz * depth) / 2);
    }
  }
  add(g, cyl(10, 14, height * 0.16, 0x6e7784, 6), 0, height + 280, 0);
  add(g, box(26, 26, 26, 0xff4a3d), 0, height + 280 + height * 0.08, 0);
  return g;
}

/** A dark tower wrapped in glowing neon bands. */
export function neonTower(opts: TowerOptions = {}): THREE.Group {
  const width = opts.width ?? 1400;
  const height = opts.height ?? 5200;
  const depth = opts.depth ?? width;
  const color = opts.color ?? 0x111726;
  const accent = opts.accent ?? 0x00f0ff;
  const accent2 = opts.glow ?? 0xff2bd6;
  const g = group('neon-tower');
  add(g, box(width, height, depth, color), 0, height / 2, 0);
  // Vertical neon fins on each corner, alternating cyan and magenta.
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const c = sx * sz > 0 ? accent : accent2;
    add(g, box(46, height * 0.96, 46, c), (sx * width) / 2, height * 0.48, (sz * depth) / 2);
  }
  // Horizontal light bands up the tower.
  const bands = Math.max(3, Math.min(9, Math.round(height / 650)));
  for (let i = 0; i < bands; i++) {
    const y = (height * (i + 0.6)) / bands;
    add(g, box(width * 1.03, 34, depth * 0.14, i % 2 === 0 ? accent : accent2), 0, y, depth / 2);
    add(g, box(width * 0.14, 34, depth * 1.03, i % 2 === 0 ? accent2 : accent), width / 2, y, 0);
  }
  // Bright crown and a hologram pylon.
  add(g, box(width * 0.72, 120, depth * 0.72, accent), 0, height + 60, 0);
  add(g, box(width * 0.4, 40, depth * 0.4, accent2), 0, height + 140, 0);
  add(g, cyl(18, 22, height * 0.2, accent2, 8), 0, height + 140 + height * 0.1, 0);
  return g;
}

export interface FactoryOptions {
  width?: number;
  height?: number;
  depth?: number;
  color?: number;
  accent?: number;
  roof?: number;
}

/** A factory block with a sawtooth roof, chimneys and pipe runs. */
export function factory(opts: FactoryOptions = {}): THREE.Group {
  const width = opts.width ?? 2800;
  const height = opts.height ?? 1500;
  const depth = opts.depth ?? 1700;
  const color = opts.color ?? 0x6f7880;
  const accent = opts.accent ?? 0xd8a72c;
  const roof = opts.roof ?? 0x38414a;
  const g = group('factory');
  add(g, box(width, height, depth, color), 0, height / 2, 0);
  // Sawtooth roof: a row of slanted panels and lit clerestory glass.
  const teeth = 5;
  const tw = width / teeth;
  for (let i = 0; i < teeth; i++) {
    const x = -width / 2 + tw * (i + 0.5);
    const slope = add(g, box(tw * 1.02, 70, depth * 0.94, roof), x, height + 150, 0);
    slope.rotation.z = -0.42;
    add(g, box(tw * 0.12, 190, depth * 0.9, 0x9fd9ff), x - tw * 0.42, height + 180, 0);
  }
  // Window strips along the long sides.
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 6; i++) {
      add(g, box(width / 8, 130, 20, 0x8fd0f2), -width * 0.4 + i * (width / 7), height * (0.35 + r * 0.34), -depth / 2 - 10);
    }
  }
  // Warning stripe at the base.
  add(g, box(width * 0.98, 70, 16, accent), 0, 70, -depth / 2 - 14);
  // Two striped chimneys.
  for (const dx of [-width * 0.3, -width * 0.14]) {
    const ch = 2600;
    add(g, cyl(110, 150, ch, 0x8b9199, 10), dx, height + ch / 2, depth * 0.22);
    for (let k = 0; k < 5; k++) add(g, cyl(132, 136, 90, k % 2 === 0 ? 0xd94b3a : 0xf2f2f2, 10), dx, height + ch * 0.45 + k * 320, depth * 0.22);
  }
  // Roof pipes and vents.
  for (const dx of [width * 0.18, width * 0.34]) {
    add(g, box(300, 240, 360, col(color, 0.72)), dx, height + 120, depth * 0.12);
    add(g, cyl(90, 90, 90, 0x2b323a, 10), dx, height + 285, depth * 0.12);
  }
  return g;
}

export interface WarehouseOptions {
  width?: number;
  height?: number;
  depth?: number;
  color?: number;
  accent?: number;
}

/** A low harbour or industrial warehouse with roller doors and a curved roof band. */
export function warehouse(opts: WarehouseOptions = {}): THREE.Group {
  const width = opts.width ?? 2600;
  const height = opts.height ?? 820;
  const depth = opts.depth ?? 1300;
  const color = opts.color ?? 0x8b98a3;
  const accent = opts.accent ?? 0x1f8fc4;
  const g = group('warehouse');
  add(g, box(width, height, depth, color), 0, height / 2, 0);
  add(g, box(width * 1.04, 90, depth * 1.04, col(color, 0.6)), 0, height + 45, 0);
  add(g, box(width * 0.98, 50, depth * 0.98, accent), 0, height - 110, 0);
  for (let i = 0; i < 3; i++) {
    const x = -width * 0.3 + i * width * 0.3;
    add(g, box(width * 0.2, height * 0.62, 24, 0x2b333c), x, height * 0.31, -depth / 2 - 14);
    add(g, box(width * 0.2, 18, 30, accent), x, height * 0.63, -depth / 2 - 16);
  }
  for (let i = 0; i < 4; i++) {
    add(g, box(width * 0.22, 80, 120, col(color, 0.7)), -width * 0.36 + i * width * 0.24, height + 130, 0);
  }
  return g;
}

// ------------------------------------------------------------------ harbour and industry

export function storageTank(radius = 520, height = 1300, color = 0xc8cdd3): THREE.Group {
  const g = group('storage-tank');
  add(g, cyl(radius, radius, height, color, 18), 0, height / 2, 0);
  add(g, cyl(radius * 0.92, radius * 0.92, 120, col(color, 0.82), 18), 0, height + 60, 0);
  for (const y of [height * 0.25, height * 0.55, height * 0.85]) {
    add(g, cyl(radius * 1.03, radius * 1.03, 46, col(color, 0.62), 18), 0, y, 0);
  }
  // Ladder and a roof vent.
  add(g, box(70, height, 60, 0x4a525c), radius * 0.86, height / 2, 0);
  add(g, cyl(90, 110, 220, 0x5c6570, 10), 0, height + 230, 0);
  return g;
}

export function crane(color = 0xf2b632, accent = 0x1e5f8a): THREE.Group {
  const g = group('crane');
  const span = 2200;
  const legH = 1500;
  const top = 3000;
  // Four legs.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(g, box(130, legH, 130, color), (sx * span) / 2, legH / 2, sz * 420);
    }
  }
  // Portal beams and cross braces.
  for (const sz of [-1, 1]) {
    add(g, box(span + 160, 130, 140, accent), 0, legH, sz * 420);
  }
  for (const sx of [-1, 1]) {
    add(g, box(140, 130, 980, accent), (sx * span) / 2, legH, 0);
  }
  // A-frame and top girder.
  add(g, box(span * 0.9, 160, 220, color), 0, top, 0);
  for (const sx of [-1, 1]) {
    const strut = add(g, box(90, 1400, 90, accent), sx * span * 0.24, top + 300, 0);
    strut.rotation.z = sx * 0.34;
  }
  // Trolley, cab, cable and a hanging container load.
  const tx = span * 0.12;
  add(g, box(360, 150, 300, 0x363d46), tx, top - 90, 0);
  add(g, box(280, 240, 240, 0xf2f4f6), tx + 160, top - 240, 0);
  add(g, box(28, 1050, 28, 0x20242a), tx, top - 650, 0);
  add(g, box(520, 300, 300, accent), tx, top - 1320, 0);
  add(g, box(540, 34, 320, 0xf2f2f2), tx, top - 1155, 0);
  return g;
}

export function streetLight(glow = 0xffe9a8, poleColor = 0x4b5560, height = 1150, twin = false): THREE.Group {
  const g = group('street-light');
  add(g, cyl(40, 62, 120, col(poleColor, 0.8), 8), 0, 60, 0);
  add(g, cyl(26, 34, height, poleColor, 8), 0, height / 2, 0);
  const arms: [number, number][] = twin ? [[-1, 0], [1, 0]] : [[1, 0]];
  for (const [sx] of arms) {
    add(g, box(360, 34, 34, col(poleColor, 0.86)), sx * 170, height - 20, 0);
    add(g, box(240, 44, 120, 0x2b3138), sx * 340, height - 34, 0);
    add(g, box(190, 22, 90, glow), sx * 340, height - 62, 0);
  }
  return g;
}

// ------------------------------------------------------------------ terrain forms

function faceShadeColor(color: number, normal: THREE.Vector3, heightRatio: number, seed: number): number {
  // A fixed sun direction so every mountain reads with the same light.
  const sun = new THREE.Vector3(0.55, 0.6, 0.35).normalize();
  const lit = Math.max(0, normal.dot(sun));
  let k = 0.55 + lit * 0.6;
  k *= 0.9 + heightRatio * 0.16;
  // Small deterministic variation, so faces do not look machine-made.
  const n = Math.sin((normal.x * 12.9898 + normal.z * 78.233 + seed * 0.137) * 43758.5453) * 0.5 + 0.5;
  k *= 0.93 + n * 0.14;
  return col(color, k);
}

function colorByFaces(geometry: THREE.BufferGeometry, color: number, snowColor?: number, snowLine = 0.62, seed = 1, strata?: { band: number; dark: number }): THREE.BufferGeometry {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const minY = box.min.y;
  const maxY = box.max.y;
  const span = Math.max(1, maxY - minY);
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const temp = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    normal.crossVectors(ab, ac).normalize();
    const cy = (a.y + b.y + c.y) / 3;
    const ratio = (cy - minY) / span;
    let base = color;
    if (strata) {
      const band = Math.floor(ratio * strata.band + Math.sin(ratio * 17 + seed) * 0.35);
      base = col(color, band % 2 === 0 ? 1 : strata.dark);
    }
    let out = faceShadeColor(base, normal, ratio, seed);
    if (snowColor !== undefined && (ratio > snowLine || normal.y > 0.55)) {
      const k = Math.min(1, Math.max(0, (ratio - snowLine + 0.08) / 0.24 + (normal.y > 0.55 ? 0.4 : 0)));
      const snowy = faceShadeColor(snowColor, normal, ratio, seed + 3);
      out = mixHex(out, snowy, k * 0.92);
    }
    temp.setHex(out);
    colors[i * 3] = temp.r;
    colors[i * 3 + 1] = temp.g;
    colors[i * 3 + 2] = temp.b;
    colors[i * 3 + 3] = temp.r;
    colors[i * 3 + 4] = temp.g;
    colors[i * 3 + 5] = temp.b;
    colors[i * 3 + 6] = temp.r;
    colors[i * 3 + 7] = temp.g;
    colors[i * 3 + 8] = temp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function mixHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

const vertexMats = new Map<string, THREE.MeshBasicMaterial>();
function vertexMaterial(opacity = 1): THREE.MeshBasicMaterial {
  const key = `vertex|${opacity}`;
  const cached = vertexMats.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    side: THREE.DoubleSide,
  });
  mat.userData.shared = true;
  vertexMats.set(key, mat);
  return mat;
}

export interface MountainOptions {
  radius?: number;
  height?: number;
  color?: number;
  snow?: number;
  snowLine?: number;
  seed?: number;
  peaks?: number;
}

/** A low-poly mountain with optional snow cap and a couple of shoulders. */
export function mountain(opts: MountainOptions = {}): THREE.Group {
  const radius = opts.radius ?? 3600;
  const height = opts.height ?? 4200;
  const color = opts.color ?? 0x7d838c;
  const seed = opts.seed ?? 1;
  const g = group('mountain');
  const peaks = opts.peaks ?? 2;
  for (let p = 0; p < peaks; p++) {
    const s = p === 0 ? 1 : 0.62 + (Math.sin(seed * 3.1 + p) * 0.5 + 0.5) * 0.25;
    const r = radius * s;
    const h = height * (p === 0 ? 1 : 0.68);
    const geo = new THREE.ConeGeometry(r, h, 9, 4);
    // Slight twist, so no two peaks are identical.
    if (p > 0) geo.rotateY(seed * 0.7 + p);
    const colored = colorByFaces(geo, color, opts.snow, opts.snowLine ?? 0.6, seed + p * 7);
    const mesh = new THREE.Mesh(colored, vertexMaterial());
    const ox = p === 0 ? 0 : (Math.cos(seed + p * 2.1) * radius) * 0.55;
    const oz = p === 0 ? 0 : (Math.sin(seed + p * 2.1) * radius) * 0.55;
    mesh.position.set(ox, h / 2, oz);
    g.add(mesh);
  }
  return g;
}

export interface CliffOptions {
  radius?: number;
  height?: number;
  color?: number;
  topRadius?: number;
  seed?: number;
  sides?: number;
}

/** A layered rock mesa / cliff formation (flat top, stratified sides). */
export function cliff(opts: CliffOptions = {}): THREE.Group {
  const radius = opts.radius ?? 1800;
  const height = opts.height ?? 2400;
  const color = opts.color ?? 0xb0764b;
  const topRadius = opts.topRadius ?? radius * 0.62;
  const seed = opts.seed ?? 1;
  const sides = opts.sides ?? 7;
  const g = group('cliff');
  const geo = new THREE.CylinderGeometry(topRadius, radius, height, sides, 4);
  // Stretch the sides slightly, so the outline looks eroded rather than geometric.
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const f = 1 + Math.sin(y * 0.004 + seed + Math.atan2(z, x) * 3) * 0.07;
    pos.setX(i, x * f);
    pos.setZ(i, z * f);
  }
  pos.needsUpdate = true;
  const colored = colorByFaces(geo, color, undefined, 0, seed, { band: 5, dark: 0.78 });
  const mesh = new THREE.Mesh(colored, vertexMaterial());
  mesh.position.y = height / 2;
  mesh.rotation.y = seed * 0.9;
  g.add(mesh);
  // A cap rock, so the top reads as layered stone.
  const capGeo = new THREE.CylinderGeometry(topRadius * 0.8, topRadius * 0.97, height * 0.12, sides, 1);
  const cap = new THREE.Mesh(colorByFaces(capGeo, col(color, 1.08), undefined, 0, seed + 4, { band: 2, dark: 0.84 }), vertexMaterial());
  cap.position.y = height + height * 0.05;
  g.add(cap);
  return g;
}

export interface VolcanoOptions {
  radius?: number;
  height?: number;
  color?: number;
  lava?: number;
  seed?: number;
}

/** A dark volcanic cone with a glowing crater and lava streams down its flanks. */
export function volcano(opts: VolcanoOptions = {}): THREE.Group {
  const radius = opts.radius ?? 4200;
  const height = opts.height ?? 4600;
  const color = opts.color ?? 0x3b312e;
  const lava = opts.lava ?? 0xff6a1a;
  const seed = opts.seed ?? 1;
  const g = group('volcano');
  const crater = radius * 0.24;
  const geo = new THREE.CylinderGeometry(crater, radius, height, 11, 4);
  const colored = colorByFaces(geo, color, undefined, 0, seed, { band: 5, dark: 0.76 });
  const cone = new THREE.Mesh(colored, vertexMaterial());
  cone.position.y = height / 2;
  g.add(cone);
  // Glowing pool in the crater.
  const pool = new THREE.Mesh(new THREE.CircleGeometry(crater * 0.88, 18), flat(lava));
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = height - 24;
  g.add(pool);
  const core = new THREE.Mesh(new THREE.CircleGeometry(crater * 0.5, 14), flat(0xffe27a));
  core.rotation.x = -Math.PI / 2;
  core.position.y = height - 16;
  g.add(core);
  // Lava streams running down from the rim.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + seed * 0.6;
    const stream = new THREE.Mesh(new THREE.BoxGeometry(crater * 0.28, height * 1.02, 60), flat(i % 2 === 0 ? lava : 0xffa326));
    const rMid = (crater + radius) * 0.5;
    stream.position.set(Math.cos(a) * rMid, height * 0.5, Math.sin(a) * rMid);
    stream.lookAt(0, height * 0.5, 0);
    // Tilt the strip along the cone slope.
    stream.rotateX(Math.PI / 2 - Math.atan2(height, radius - crater));
    g.add(stream);
  }
  // A wide soft glow disc around the summit.
  const halo = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.55, 20), flat(0xff7a22, 0.22));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = height - 8;
  g.add(halo);
  return g;
}

export function dune(radius = 2400, height = 700, color = 0xd9b57e, seed = 1): THREE.Group {
  const g = group('dune');
  const geo = new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  const colored = colorByFaces(geo, color, undefined, 0, seed);
  const mesh = new THREE.Mesh(colored, vertexMaterial());
  mesh.scale.set(radius, height, radius * (0.65 + (Math.sin(seed) * 0.5 + 0.5) * 0.4));
  g.add(mesh);
  return g;
}

export function iceberg(radius = 1400, height = 1900, seed = 1): THREE.Group {
  const g = group('iceberg');
  const geo = new THREE.ConeGeometry(radius, height, 6, 2);
  const colored = colorByFaces(geo, 0x9fd3ec, 0xffffff, 0.2, seed);
  const mesh = new THREE.Mesh(colored, vertexMaterial());
  mesh.position.y = height / 2;
  mesh.rotation.y = seed * 1.3;
  g.add(mesh);
  return g;
}

export function tree(foliage = 0x3f7d3a, trunk = 0x6b4a2f, seed = 1): THREE.Group {
  const g = group('tree');
  const h = 760 + (Math.sin(seed) * 0.5 + 0.5) * 260;
  add(g, cyl(50, 80, h * 0.55, trunk, 8), 0, h * 0.275, 0);
  const root = add(g, new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), flat(col(foliage, 0.92))), 0, h * 0.68, 0);
  root.scale.set(430, 360, 430);
  const top = add(g, new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), flat(col(foliage, 1.12))), 40, h * 0.94, -30);
  top.scale.set(300, 260, 300);
  const side = add(g, new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), flat(col(foliage, 0.78))), -230, h * 0.6, 120);
  side.scale.set(270, 230, 270);
  return g;
}

// ------------------------------------------------------------------ static merge

/**
 * Merge a generated prop's flat-coloured meshes into one vertex-coloured mesh.
 * Generated props are built from many small boxes (tens per building); drawn one by
 * one they cost one draw call each. Textured and transparent meshes stay separate, so
 * window glass, signs and lamps keep their look.
 */
export function mergeStaticProp(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const positions: number[] = [];
  const colors: number[] = [];
  const toRemove: THREE.Mesh[] = [];
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshBasicMaterial[];
    const mergeable = mats.length > 0 && mats.every((m) => m && (m as any).isMeshBasicMaterial && !(m as any).map && !m.transparent && !(m as any).vertexColors);
    if (!mergeable) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.index;
    const total = index ? index.count : pos.count;
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const matrix = mesh.matrixWorld;
    for (const g of groups) {
      const material = mats[Math.min(g.materialIndex ?? 0, mats.length - 1)];
      if (!material) continue;
      const color = material.color;
      const end = Math.min(total, g.start + g.count);
      for (let i = g.start; i + 2 < end; i += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = index ? index.getX(i + k) : i + k;
          v.fromBufferAttribute(pos, vi).applyMatrix4(matrix);
          positions.push(v.x, v.y, v.z);
          colors.push(color.r, color.g, color.b);
        }
      }
    }
    toRemove.push(mesh);
  });
  if (toRemove.length < 2) return root;
  for (const mesh of toRemove) mesh.parent?.remove(mesh);
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = 'merged-static';
  root.add(mesh);
  return root;
}
