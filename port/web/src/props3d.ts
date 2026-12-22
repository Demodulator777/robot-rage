// Generated props and backdrops for custom arenas.
//
// The arena ships a handful of scenery models and the builder can only move those. These
// props are built from three.js geometry instead, so they need no extra assets and can be
// placed on any map: the map builder's 3D view and the live arena both build them through
// mapscene.ts, so a prop looks the same while a map is being made and while it is played.
//
// Every prop sits with its base on y = 0 in its own group (mapscene lifts it to the floor),
// is about 300-1800 world units tall (the arena floor is 760 x 800 map pixels of 20 units
// each) and is shaded per face with MeshBasicMaterial: the movie's world uses its own
// shader materials and light rig, so scene lights would not reach these meshes.

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import type { BelowTextures, MapBackground, MapBelow } from './mapdata';
import { mergeOpaqueBasic } from './racebatch';

/** A hole in a flat ground prop, as a polygon in the plate's own (u, v) space. */
export interface GroundHole {
  points: [number, number][];
}

export interface PropDef {
  name: string;
  label: string;
  category: string;
  build: (holes?: GroundHole[]) => THREE.Group;
  /** Scale a newly placed prop starts at (default 1). Ground textures start large. */
  scale?: number;
  /** Elevation a newly placed prop starts at, world units (default 0). */
  elevation?: number;
  /** Width of the prop's footprint, world units, for the builder's floor marker. */
  footprint?: number;
  /** A flat floor texture: the map's pit and floor holes are cut out of it. */
  ground?: boolean;
}

/** A colour scaled towards black (f < 1) or white (f > 1), for per-face shading. */
function shade(color: number, f: number): number {
  const r = Math.max(0, Math.min(255, Math.round(((color >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((color >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((color & 255) * f)));
  return (r << 16) | (g << 8) | b;
}

/**
 * Materials are shared across builds (the builder rebuilds the whole scene on every edit),
 * so a build allocates geometry only. disposeMapScene keeps these alive, as it does for the
 * arena's textures.
 */
const materials = new Map<string, THREE.MeshBasicMaterial>();

function basic(color: number, opacity = 1): THREE.MeshBasicMaterial {
  const key = `${color}:${opacity}`;
  let material = materials.get(key);
  if (material) return material;
  material =
    opacity >= 1
      ? new THREE.MeshBasicMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
      : new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  material.userData.shared = true;
  materials.set(key, material);
  return material;
}

/** A single-colour box: for the backdrop, whose silhouettes need no per-face shading. */
function solidBox(w: number, h: number, d: number, color: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), basic(color));
}

/**
 * A flat slab filling `rect` in world x/z with its top at `topY`, with the floor's openings
 * (the pit and floor holes) cut clean through it. Without this the building below puts a
 * solid lid over the pit: the map's floor is cut, but the cornice/hull under it is not.
 */
function slabWithHoles(
  rect: BelowRect,
  height: number,
  topY: number,
  holes: BelowRect[] | undefined,
  color: number,
): THREE.Mesh {
  if (!holes?.length) {
    const box = solidBox(rect.right - rect.left, height, rect.bottom - rect.top, color);
    box.position.set((rect.left + rect.right) / 2, topY - height / 2, (rect.top + rect.bottom) / 2);
    return box;
  }
  // Same mapping as the floor slab: shape y is the map's -z, then the extrusion is laid
  // flat so its base sits at topY - height.
  const shape = new THREE.Shape();
  shape.moveTo(rect.left, -rect.top);
  shape.lineTo(rect.right, -rect.top);
  shape.lineTo(rect.right, -rect.bottom);
  shape.lineTo(rect.left, -rect.bottom);
  shape.closePath();
  for (const hole of holes) {
    const left = Math.max(rect.left, hole.left);
    const right = Math.min(rect.right, hole.right);
    const top = Math.max(rect.top, hole.top);
    const bottom = Math.min(rect.bottom, hole.bottom);
    if (right - left < 1 || bottom - top < 1) continue;
    const path = new THREE.Path();
    path.moveTo(left, -top);
    path.lineTo(right, -top);
    path.lineTo(right, -bottom);
    path.lineTo(left, -bottom);
    path.closePath();
    shape.holes.push(path);
  }
  const mesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }),
    basic(color),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = topY - height;
  return mesh;
}

/** A box with lit top, mid front and dark sides, so it reads as 3D without scene lights. */
function box(w: number, h: number, d: number, color: number): THREE.Mesh {
  const side = basic(shade(color, 0.74));
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
    side,
    basic(shade(color, 0.62)),
    basic(shade(color, 1.1)),
    basic(shade(color, 0.45)),
    basic(shade(color, 0.95)),
    basic(shade(color, 0.7)),
  ]);
}

/** A cylinder: shaded side, bright cap, dark underside. */
function cyl(radiusTop: number, radiusBottom: number, height: number, color: number, segments = 16): THREE.Mesh {
  return new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), [
    basic(shade(color, 0.8)),
    basic(shade(color, 1.12)),
    basic(shade(color, 0.5)),
  ]);
}

function cone(radius: number, height: number, color: number, segments = 12): THREE.Mesh {
  return new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), [
    basic(shade(color, 0.82)),
    basic(shade(color, 1.1)),
    basic(shade(color, 0.5)),
  ]);
}

function sphere(radius: number, color: number, segments = 16): THREE.Mesh {
  return new THREE.Mesh(new THREE.SphereGeometry(radius, segments, Math.max(6, segments / 2)), basic(color));
}

function torus(radius: number, tube: number, color: number, arc = Math.PI * 2): THREE.Mesh {
  return new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 10, 36, arc), basic(color));
}

/** Put a mesh at (x, y, z) inside a prop group and return it. */
function at<T extends THREE.Object3D>(parent: THREE.Object3D, mesh: T, x = 0, y = 0, z = 0): T {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

const group = () => new THREE.Group();

// ---------------------------------------------------------------- industrial props

function crateStack(): THREE.Group {
  const g = group();
  const wood = 0x9a6b3d;
  const trim = 0x5d3d21;
  const crates: [number, number, number, number, number][] = [
    [0, 0, 0, 420, 0],
    [0, 420, 0, 300, 14],
    [330, 0, 200, 260, -8],
  ];
  for (const [x, y, z, size, turn] of crates) {
    const crate = box(size, size, size, wood);
    crate.position.set(x, y + size / 2, z);
    crate.rotation.y = THREE.MathUtils.degToRad(turn);
    g.add(crate);
    // Corner battens, so a crate reads as planks rather than a plain cube.
    const batten = size * 0.08;
    for (const [dx, dz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const post = box(batten, size, batten, trim);
      post.position.set(x + (dx * size) / 2, y + size / 2, z + (dz * size) / 2);
      post.rotation.y = crate.rotation.y;
      g.add(post);
    }
    const band = box(size * 1.01, size * 0.07, size * 1.01, trim);
    band.position.set(x, y + size * 0.62, z);
    band.rotation.y = crate.rotation.y;
    g.add(band);
  }
  return g;
}

function barrelCluster(): THREE.Group {
  const g = group();
  const places: [number, number, number][] = [
    [0, 0, 0],
    [230, 0, 80],
    [-140, 0, 190],
  ];
  const colors = [0xb8452f, 0x3d6fa8, 0xc7a12b];
  places.forEach(([x, , z], i) => {
    const barrel = cyl(150, 150, 420, colors[i]);
    at(g, barrel, x, 210, z);
    for (const y of [90, 210, 330]) {
      const ring = torus(152, 12, 0x2b2f36);
      ring.rotation.x = Math.PI / 2;
      at(g, ring, x, y, z);
    }
    const lid = cyl(120, 120, 26, 0x8d939b);
    at(g, lid, x, 430, z);
  });
  return g;
}

function container(): THREE.Group {
  const g = group();
  const body = box(1500, 560, 560, 0x2f6d76);
  at(g, body, 0, 280, 0);
  // Corrugation: thin ribs down the long sides.
  for (let i = -6; i <= 6; i++) {
    for (const z of [-282, 282]) {
      const rib = box(36, 520, 22, 0x24545c);
      at(g, rib, i * 110, 280, z);
    }
  }
  for (const x of [-752, 752]) {
    const door = box(26, 500, 500, 0x1d3f47);
    at(g, door, x, 275, 0);
  }
  const roof = box(1520, 30, 580, 0x8aa0a5);
  at(g, roof, 0, 570, 0);
  // Hazard stripe along the base and a big number plate.
  for (let i = 0; i < 8; i++) {
    const stripe = box(150, 60, 6, i % 2 === 0 ? 0xd8a72c : 0x1b1f26);
    at(g, stripe, -620 + i * 175, 80, 288);
  }
  const plate = box(300, 190, 8, 0xe8e2d4);
  at(g, plate, 420, 300, 288);
  return g;
}

function tireStack(): THREE.Group {
  const g = group();
  for (let i = 0; i < 5; i++) {
    const tire = torus(190 - i * 4, 82, 0x22262b);
    tire.rotation.x = Math.PI / 2;
    at(g, tire, (i % 2) * 22 - 11, 90 + i * 150, 0);
  }
  const hub = cyl(70, 70, 30, 0x6d7684);
  at(g, hub, 0, 700, 0);
  return g;
}

function barrier(): THREE.Group {
  const g = group();
  const base = box(900, 90, 320, 0xb8bcc2);
  at(g, base, 0, 45, 0);
  const slope = box(700, 260, 200, 0xcfd3d8);
  at(g, slope, 0, 220, 0);
  const top = box(360, 220, 260, 0xc2c6cc);
  at(g, top, 0, 330, 0);
  for (let i = 0; i < 3; i++) {
    const stripe = box(160, 80, 6, i % 2 === 0 ? 0xd8a72c : 0x2b2f36);
    at(g, stripe, -260 + i * 260, 220, 106);
  }
  return g;
}

function ventUnit(): THREE.Group {
  const g = group();
  const shell = box(700, 380, 520, 0x77808a);
  at(g, shell, 0, 190, 0);
  const lid = box(740, 40, 560, 0x9aa3ad);
  at(g, lid, 0, 400, 0);
  const grille = cyl(170, 170, 18, 0x2a2f36, 24);
  at(g, grille, 0, 421, 0);
  for (let i = 0; i < 7; i++) {
    const slat = box(300, 8, 26, 0x14181d);
    at(g, slat, 0, 428, -140 + i * 47);
  }
  const duct = box(180, 260, 180, 0x5d6670);
  at(g, duct, -330, 320, 160);
  return g;
}

function generator(): THREE.Group {
  const g = group();
  const body = box(620, 320, 400, 0xc28a2c);
  at(g, body, 0, 160, 0);
  const cap = box(640, 34, 420, 0x8a5f1c);
  at(g, cap, 0, 337, 0);
  const exhaust = cyl(46, 52, 300, 0x4b525b);
  at(g, exhaust, -230, 480, -120);
  const pipe = cyl(38, 38, 200, 0x3c424a);
  at(g, pipe, -230, 690, -120);
  for (let i = 0; i < 4; i++) {
    const grille = box(110, 90, 8, 0x2a2f36);
    at(g, grille, -180 + i * 120, 170, 204);
  }
  return g;
}

function waterTower(): THREE.Group {
  const g = group();
  for (const [x, z] of [
    [-260, -260],
    [260, -260],
    [-260, 260],
    [260, 260],
  ]) {
    const leg = cyl(30, 40, 1100, 0x6d7684);
    at(g, leg, x, 550, z);
  }
  const tank = cyl(360, 380, 520, 0x9aa3ad, 20);
  at(g, tank, 0, 1360, 0);
  const roof = cone(410, 240, 0x77808a, 20);
  at(g, roof, 0, 1740, 0);
  const band = torus(370, 18, 0x4b525b, Math.PI * 2);
  band.rotation.x = Math.PI / 2;
  at(g, band, 0, 1160, 0);
  const ladder = box(24, 1000, 24, 0x3c424a);
  at(g, ladder, 0, 620, 300);
  return g;
}

function satelliteDish(): THREE.Group {
  const g = group();
  const base = cyl(220, 260, 90, 0x5d6670, 18);
  at(g, base, 0, 45, 0);
  const mast = cyl(40, 55, 700, 0x77808a, 12);
  at(g, mast, 0, 440, 0);
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(430, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.6),
    basic(0xd6dbe1),
  );
  dish.material.side = THREE.DoubleSide;
  dish.rotation.set(THREE.MathUtils.degToRad(-125), 0, 0);
  at(g, dish, 0, 900, 0);
  const feed = box(26, 400, 26, 0x3c424a);
  feed.rotation.x = THREE.MathUtils.degToRad(35);
  at(g, feed, 0, 1050, 120);
  const tip = sphere(46, 0xff5a3c, 10);
  at(g, tip, 0, 1200, 230);
  return g;
}

function radarTower(): THREE.Group {
  const g = group();
  const legs: [number, number][] = [
    [-300, -300],
    [300, -300],
    [-300, 300],
    [300, 300],
  ];
  for (const [x, z] of legs) {
    const leg = cyl(24, 38, 1400, 0x9aa3ad, 8);
    leg.rotation.z = x > 0 ? -0.06 : 0.06;
    leg.rotation.x = z > 0 ? 0.06 : -0.06;
    at(g, leg, x * 0.75, 700, z * 0.75);
  }
  for (const y of [420, 900, 1280]) {
    const braceA = box(700, 20, 20, 0x77808a);
    braceA.rotation.y = Math.PI / 2;
    at(g, braceA, 0, y, -300 * (1 - y / 2200));
    const braceB = box(700, 20, 20, 0x77808a);
    at(g, braceB, 0, y, 300 * (1 - y / 2200));
  }
  const deck = box(760, 50, 760, 0x6d7684);
  at(g, deck, 0, 1425, 0);
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(340, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2.4),
    basic(0xe4e8ec),
  );
  dish.material.side = THREE.DoubleSide;
  dish.rotation.x = THREE.MathUtils.degToRad(-105);
  at(g, dish, 0, 1720, 0);
  const beacon = sphere(56, 0xff3b2f, 10);
  at(g, beacon, 0, 1900, 0);
  return g;
}

// ---------------------------------------------------------------- neon props

function neonArch(): THREE.Group {
  const g = group();
  for (const x of [-720, 720]) {
    const post = box(160, 1100, 160, 0x2b2f36);
    at(g, post, x, 550, 0);
    const strip = box(40, 900, 40, 0x35e7ff);
    at(g, strip, x - 70, 500, 80);
  }
  const arch = torus(720, 52, 0xff48c8, Math.PI);
  arch.rotation.z = 0;
  at(g, arch, 0, 1100, 0);
  const glow = new THREE.Mesh(new THREE.RingGeometry(620, 700, 40, 1, 0, Math.PI), basic(0x35e7ff, 0.35));
  glow.material.side = THREE.DoubleSide;
  at(g, glow, 0, 1100, -10);
  return g;
}

function neonPylon(): THREE.Group {
  const g = group();
  const base = cyl(300, 360, 120, 0x1d222a, 8);
  at(g, base, 0, 60, 0);
  const core = box(220, 1400, 220, 0x2b2f36);
  at(g, core, 0, 820, 0);
  const colors = [0x35e7ff, 0xff48c8, 0xffd76a, 0x7cff8a];
  for (let i = 0; i < 7; i++) {
    const ring = torus(190, 26, colors[i % colors.length]);
    ring.rotation.x = Math.PI / 2;
    at(g, ring, 0, 260 + i * 175, 0);
  }
  const tip = new THREE.Mesh(new THREE.OctahedronGeometry(160), basic(0xd7fbff));
  at(g, tip, 0, 1700, 0);
  return g;
}

function hologram(): THREE.Group {
  const g = group();
  const base = cyl(300, 340, 90, 0x1d222a, 20);
  at(g, base, 0, 45, 0);
  const ring = torus(280, 20, 0x35e7ff);
  ring.rotation.x = Math.PI / 2;
  at(g, ring, 0, 100, 0);
  const cone1 = new THREE.Mesh(
    new THREE.CylinderGeometry(190, 260, 900, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x35e7ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
  );
  at(g, cone1, 0, 620, 0);
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(150), basic(0xb9fbff, 0.85));
  at(g, core, 0, 700, 0);
  for (const [y, r] of [
    [420, 250],
    [720, 205],
    [1010, 160],
  ] as [number, number][]) {
    const band = torus(r, 12, 0xff48c8);
    band.rotation.x = Math.PI / 2;
    at(g, band, 0, y, 0);
  }
  return g;
}

function portalRing(): THREE.Group {
  const g = group();
  const stand = box(560, 120, 400, 0x2b2f36);
  at(g, stand, 0, 60, 0);
  const ring = torus(520, 78, 0x35e7ff);
  at(g, ring, 0, 700, 0);
  const inner = new THREE.Mesh(
    new THREE.CircleGeometry(450, 36),
    new THREE.MeshBasicMaterial({ color: 0x9a6bff, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }),
  );
  at(g, inner, 0, 700, 0);
  const inner2 = new THREE.Mesh(
    new THREE.CircleGeometry(300, 32),
    new THREE.MeshBasicMaterial({ color: 0xff48c8, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),
  );
  at(g, inner2, 0, 700, 6);
  return g;
}

let billboardTexture: THREE.Texture | null = null;

/** The billboard's screen: a gradient with scan lines and a bright bar, drawn once. */
function screenTexture(): THREE.Texture {
  if (billboardTexture) return billboardTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 256, 128);
    gradient.addColorStop(0, '#10233f');
    gradient.addColorStop(0.5, '#2e6fd0');
    gradient.addColorStop(1, '#ff48c8');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = 'rgba(53, 231, 255, 0.85)';
    for (let y = 0; y < 128; y += 8) ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fillRect(24, 40, 208, 10);
    ctx.fillRect(24, 62, 140, 8);
    ctx.fillRect(24, 82, 180, 8);
  }
  billboardTexture = new THREE.CanvasTexture(canvas);
  billboardTexture.colorSpace = THREE.NoColorSpace;
  return billboardTexture;
}

function billboard(): THREE.Group {
  const g = group();
  for (const x of [-560, 560]) {
    const leg = box(90, 900, 90, 0x4b525b);
    at(g, leg, x, 450, 0);
    const foot = box(220, 90, 300, 0x3c424a);
    at(g, foot, x, 45, 0);
  }
  const frame = box(1600, 900, 90, 0x2b2f36);
  at(g, frame, 0, 1350, 0);
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(1480, 780),
    new THREE.MeshBasicMaterial({ map: screenTexture() }),
  );
  at(g, screen, 0, 1350, 48);
  const lip = box(1660, 40, 120, 0x14181d);
  at(g, lip, 0, 1800, 0);
  return g;
}

// ---------------------------------------------------------------- nature props

function palmTree(): THREE.Group {
  const g = group();
  const trunk = cyl(70, 130, 1500, 0x8a6b45, 10);
  at(g, trunk, 0, 750, 0);
  for (let i = 0; i < 5; i++) {
    const band = torus(105 - i * 8, 14, 0x6d5236, Math.PI * 2);
    band.rotation.x = Math.PI / 2;
    at(g, band, i * 5, 220 + i * 290, 0);
  }
  const crown = sphere(150, 0x5d7a3a, 12);
  at(g, crown, 0, 1500, 0);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const frond = box(560, 26, 130, 0x4f8a3a);
    frond.position.set(Math.cos(angle) * 300, 1560, Math.sin(angle) * 300);
    frond.rotation.y = -angle;
    frond.rotation.z = -0.42;
    g.add(frond);
  }
  return g;
}

function pineTree(): THREE.Group {
  const g = group();
  const trunk = cyl(80, 120, 500, 0x6b4d31, 10);
  at(g, trunk, 0, 250, 0);
  const layers: [number, number, number][] = [
    [800, 900, 700],
    [620, 820, 1250],
    [400, 700, 1750],
  ];
  for (const [radius, height, y] of layers) {
    const tier = cone(radius, height, 0x2f6b3a, 12);
    at(g, tier, 0, y, 0);
  }
  return g;
}

function crystalCluster(): THREE.Group {
  const g = group();
  const colors = [0x35e7ff, 0x9a6bff, 0x48ffd2];
  const shards: [number, number, number, number, number][] = [
    [0, 0, 760, 260, 0],
    [220, 120, 520, 190, 22],
    [-230, 60, 610, 210, -18],
    [120, -260, 380, 150, 40],
    [-160, -220, 300, 130, -32],
  ];
  shards.forEach(([x, z, height, radius, turn], i) => {
    const shard = new THREE.Mesh(new THREE.OctahedronGeometry(1), basic(colors[i % colors.length]));
    shard.scale.set(radius, height / 2, radius);
    shard.position.set(x, height / 2, z);
    shard.rotation.y = THREE.MathUtils.degToRad(turn);
    g.add(shard);
  });
  const base = cyl(300, 360, 90, 0x2b3a44, 10);
  at(g, base, 0, 45, 0);
  return g;
}

function rockCluster(): THREE.Group {
  const g = group();
  const rocks: [number, number, number, number][] = [
    [0, 0, 420, 0],
    [330, 160, 300, 1],
    [-280, 200, 240, 2],
    [140, -320, 210, 3],
  ];
  rocks.forEach(([x, z, size, seed]) => {
    const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), [
      basic(shade(0x7a838f, 1)),
      basic(shade(0x7a838f, 0.9)),
    ]);
    rock.scale.set(size, size * 0.72, size * 0.9);
    rock.position.set(x, size * 0.5, z);
    rock.rotation.set(seed * 0.6, seed * 1.3, seed * 0.35);
    g.add(rock);
  });
  return g;
}

// ---------------------------------------------------------------- structures

function monument(): THREE.Group {
  const g = group();
  const plinth = box(900, 220, 900, 0x8e97a6);
  at(g, plinth, 0, 110, 0);
  const step = box(620, 160, 620, 0xa7b0bd);
  at(g, step, 0, 330, 0);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1, 1, 4), [
    basic(shade(0xcfd6df, 0.8)),
    basic(shade(0xcfd6df, 1.12)),
    basic(shade(0xcfd6df, 0.5)),
  ]);
  shaft.scale.set(230, 1250, 230);
  at(g, shaft, 0, 1035, 0);
  const tip = new THREE.Mesh(new THREE.OctahedronGeometry(130), basic(0xffd76a));
  at(g, tip, 0, 1770, 0);
  return g;
}

function statue(): THREE.Group {
  const g = group();
  const plinth = box(700, 180, 700, 0x77808a);
  at(g, plinth, 0, 90, 0);
  const body = box(300, 620, 220, 0xb04a2f);
  at(g, body, 0, 490, 0);
  const chest = box(360, 220, 250, 0xc25a3a);
  at(g, chest, 0, 700, 0);
  const head = box(190, 190, 190, 0xd2d7dd);
  at(g, head, 0, 910, 0);
  const visor = box(150, 50, 20, 0x35e7ff);
  at(g, visor, 0, 925, 100);
  for (const x of [-260, 260]) {
    const arm = box(110, 520, 110, 0x9a4128);
    arm.rotation.z = x > 0 ? -0.5 : 0.5;
    at(g, arm, x, 650, 0);
    const fist = box(150, 150, 150, 0xb8bcc2);
    at(g, fist, x * 1.42, 950, 0);
  }
  for (const x of [-110, 110]) {
    const leg = box(130, 360, 140, 0x8a3a24);
    at(g, leg, x, 180, 0);
  }
  return g;
}

function turbineFan(): THREE.Group {
  const g = group();
  const housing = torus(520, 90, 0x6d7684);
  at(g, housing, 0, 760, 0);
  const stand = box(220, 620, 260, 0x4b525b);
  at(g, stand, 0, 310, 0);
  const hub = cyl(120, 120, 120, 0x2b2f36, 16);
  hub.rotation.x = Math.PI / 2;
  at(g, hub, 0, 760, 0);
  for (let i = 0; i < 6; i++) {
    const blade = box(110, 430, 26, 0xa7b0bd);
    blade.position.set(0, 760, 0);
    blade.rotation.z = (i / 6) * Math.PI * 2;
    blade.translateY(230);
    g.add(blade);
  }
  return g;
}

function trafficCones(): THREE.Group {
  const g = group();
  const spots: [number, number][] = [
    [0, 0],
    [300, 120],
    [-260, 160],
    [60, -300],
  ];
  for (const [x, z] of spots) {
    const base = box(220, 40, 220, 0x2b2f36);
    at(g, base, x, 20, z);
    const body = cone(120, 380, 0xd8642c, 12);
    at(g, body, x, 240, z);
    const band = cyl(92, 104, 70, 0xf2f2f2, 12);
    at(g, band, x, 300, z);
  }
  return g;
}

// ---------------------------------------------------------------- ground, pit and fence pieces
//
// These props are mostly flat: floor textures are a single textured plane lying just above
// the ground, pit pieces hang down the shaft, and the fire grill is a raised mesh that lets
// the flames show through. They move, turn and scale like every other prop, and because
// they are built from the map they work on the arena as well as on a custom floor.

const decalTextures = new Map<string, THREE.CanvasTexture>();
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** A generated texture, cached so a rebuilt map looks the same and costs nothing new. */
function decalTexture(
  key: string,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture {
  const cached = decalTextures.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  decalTextures.set(key, tex);
  return tex;
}

/** Clip a polygon to the square from -half to half, so a plate's hole outline stays simple. */
function clipToSquare(points: [number, number][], half: number): [number, number][] {
  const clip = (
    poly: [number, number][],
    inside: (p: [number, number]) => boolean,
    cross: (a: [number, number], b: [number, number]) => [number, number],
  ): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const aIn = inside(a);
      const bIn = inside(b);
      if (aIn) out.push(a);
      if (aIn !== bIn) out.push(cross(a, b));
    }
    return out;
  };
  const atU = (a: [number, number], b: [number, number], u: number): [number, number] => {
    const t = (u - a[0]) / (b[0] - a[0] || 1);
    return [u, a[1] + (b[1] - a[1]) * t];
  };
  const atV = (a: [number, number], b: [number, number], v: number): [number, number] => {
    const t = (v - a[1]) / (b[1] - a[1] || 1);
    return [a[0] + (b[0] - a[0]) * t, v];
  };
  let poly = points.slice();
  poly = clip(poly, ([u]) => u >= -half, (a, b) => atU(a, b, -half));
  poly = clip(poly, ([u]) => u <= half, (a, b) => atU(a, b, half));
  poly = clip(poly, ([, v]) => v >= -half, (a, b) => atV(a, b, -half));
  poly = clip(poly, ([, v]) => v <= half, (a, b) => atV(a, b, half));
  return poly;
}

/**
 * A textured plane lying on the floor, `lift` units above the prop's base. The map's
 * openings are `holes` in the plate, in its own (u, v) space before the plane is laid flat:
 * that is how a floor texture can cover the arena without covering its pit.
 */
function floorPlate(
  tex: THREE.Texture,
  size: number,
  lift = 2,
  transparent = false,
  holes?: GroundHole[],
): THREE.Group {
  const g = group();
  const half = size / 2;
  // A hole can stick out of a small plate; clip it to the plate's square so the outline
  // stays simple. That way a plate that only partly covers the pit still cuts its part.
  const cut = (holes ?? [])
    .map((hole) => clipToSquare(hole.points, half))
    .filter((points) => points.length >= 3);
  let geometry: THREE.BufferGeometry;
  if (!cut.length) {
    geometry = new THREE.PlaneGeometry(size, size);
  } else {
    const shape = new THREE.Shape();
    shape.moveTo(-half, -half);
    shape.lineTo(half, -half);
    shape.lineTo(half, half);
    shape.lineTo(-half, half);
    shape.closePath();
    for (const points of cut) {
      const path = new THREE.Path();
      path.moveTo(points[0][0], points[0][1]);
      for (const [u, v] of points.slice(1)) path.lineTo(u, v);
      path.closePath();
      shape.holes.push(path);
    }
    geometry = new THREE.ShapeGeometry(shape);
    // ShapeGeometry's UVs are the shape's coordinates; bring them back to 0..1 so the
    // texture covers the plate once, exactly like the plane geometry it replaces.
    const uv = geometry.getAttribute('uv');
    for (let i = 0; uv && i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) / size + 0.5, uv.getY(i) / size + 0.5);
    }
  }
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent,
      depthWrite: !transparent,
      side: THREE.DoubleSide,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = lift;
  g.add(mesh);
  return g;
}

function brickPattern(ctx: CanvasRenderingContext2D, size: number, mortar: number, bricks: number[]) {
  const random = seeded(17);
  ctx.fillStyle = css(mortar);
  ctx.fillRect(0, 0, size, size);
  const rows = 10;
  const height = size / rows;
  const width = height * 2.4;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 ? -width / 2 : 0;
    for (let col = -1; col * width + offset < size + width; col++) {
      const x = col * width + offset;
      const y = row * height;
      ctx.fillStyle = css(bricks[Math.floor(random() * bricks.length)]);
      ctx.fillRect(x + 2, y + 2, width - 4, height - 4);
      // A pale top edge, so the courses read.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.fillRect(x + 2, y + 2, width - 4, 2);
    }
  }
}

function concretePattern(ctx: CanvasRenderingContext2D, size: number) {
  const random = seeded(29);
  ctx.fillStyle = css(0x8d918d);
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 220; i++) {
    const radius = 8 + random() * 90;
    const light = random() < 0.5;
    ctx.fillStyle = light
      ? `rgba(196, 199, 191, ${0.04 + random() * 0.08})`
      : `rgba(40, 42, 40, ${0.04 + random() * 0.08})`;
    ctx.beginPath();
    ctx.ellipse(
      random() * size,
      random() * size,
      radius,
      radius * (0.4 + random()),
      random() * Math.PI,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  // Expansion joints, one down the middle and one across.
  ctx.strokeStyle = 'rgba(35, 37, 36, 0.5)';
  ctx.lineWidth = 3;
  for (const p of [size / 2]) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  // A few cracks.
  ctx.strokeStyle = 'rgba(30, 30, 30, 0.45)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    let x = random() * size;
    let y = random() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let step = 0; step < 8; step++) {
      x += (random() - 0.5) * 46;
      y += (random() - 0.5) * 46;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function asphaltPattern(ctx: CanvasRenderingContext2D, size: number) {
  const random = seeded(43);
  ctx.fillStyle = css(0x2c2f33);
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 3800; i++) {
    const value = 30 + Math.floor(random() * 120);
    ctx.fillStyle = `rgba(${value}, ${value}, ${value + 4}, ${0.25 + random() * 0.5})`;
    ctx.fillRect(random() * size, random() * size, 1 + random() * 3, 1 + random() * 3);
  }
  // A patched band, and a faded line.
  ctx.fillStyle = 'rgba(18, 19, 21, 0.35)';
  ctx.fillRect(0, size * 0.58, size, size * 0.22);
  ctx.fillStyle = 'rgba(224, 214, 168, 0.28)';
  ctx.fillRect(0, size * 0.68, size, 6);
  ctx.strokeStyle = 'rgba(15, 15, 16, 0.6)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    let x = random() * size;
    let y = random() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let step = 0; step < 7; step++) {
      x += (random() - 0.5) * 60;
      y += (random() - 0.5) * 60;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function platePattern(ctx: CanvasRenderingContext2D, size: number) {
  ctx.fillStyle = css(0x5d6670);
  ctx.fillRect(0, 0, size, size);
  const step = size / 8;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cx = col * step + (row % 2 ? step / 2 : 0);
      const cy = row * step + step / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = css(0x7b8590);
      ctx.fillRect(-step * 0.22, -step * 0.09, step * 0.44, step * 0.18);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fillRect(-step * 0.22, step * 0.09, step * 0.44, step * 0.05);
      ctx.restore();
    }
  }
  // Worn patches and a welded border.
  ctx.fillStyle = 'rgba(30, 33, 37, 0.18)';
  ctx.fillRect(0, size * 0.12, size, size * 0.08);
  ctx.strokeStyle = css(0x8b95a3);
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, size - 8, size - 8);
}

function hazardPattern(ctx: CanvasRenderingContext2D, size: number) {
  ctx.fillStyle = css(0xc9a124);
  ctx.fillRect(0, 0, size, size);
  const band = size / 6;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(-Math.PI / 4);
  ctx.translate(-size / 2, -size / 2);
  ctx.fillStyle = css(0x23262b);
  for (let x = -size; x < size * 2; x += band * 2) ctx.fillRect(x, -size, band, size * 3);
  ctx.restore();
  // Scuffs, so it does not look freshly painted.
  const random = seeded(61);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(40, 42, 45, ${0.1 + random() * 0.2})`;
    ctx.fillRect(random() * size, random() * size, 2 + random() * 12, 1 + random() * 3);
  }
}

function gratePattern(ctx: CanvasRenderingContext2D, size: number) {
  ctx.fillStyle = css(0x24282d);
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = css(0x0b0d0f);
  for (let x = 10; x < size; x += 34) ctx.fillRect(x, 8, 19, size - 16);
  ctx.fillStyle = css(0x626c77);
  for (let y = 0; y <= size; y += size / 6) ctx.fillRect(0, y - 5, size, 10);
  ctx.strokeStyle = css(0x7c8794);
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, size - 8, size - 8);
}

function floorBricks(holes?: GroundHole[]): THREE.Group {
  const tex = decalTexture('floor-bricks', 512, (ctx, size) =>
    brickPattern(ctx, size, 0x3c3431, [0x8a4d38, 0x9a5a41, 0x7b4533, 0xa6674a, 0x6e3f30]),
  );
  return floorPlate(tex, 1000, 2, false, holes);
}

function floorConcrete(holes?: GroundHole[]): THREE.Group {
  return floorPlate(decalTexture('floor-concrete', 512, concretePattern), 1000, 2, false, holes);
}

function floorAsphalt(holes?: GroundHole[]): THREE.Group {
  return floorPlate(decalTexture('floor-asphalt', 512, asphaltPattern), 1000, 2, false, holes);
}

function floorPlateSteel(holes?: GroundHole[]): THREE.Group {
  return floorPlate(decalTexture('floor-plate', 512, platePattern), 1000, 2, false, holes);
}

function floorHazard(holes?: GroundHole[]): THREE.Group {
  return floorPlate(decalTexture('floor-hazard', 512, hazardPattern), 1000, 2, false, holes);
}

function floorGrate(holes?: GroundHole[]): THREE.Group {
  return floorPlate(decalTexture('floor-grate', 512, gratePattern), 1000, 5, false, holes);
}

/** A round, open grill that lets the fire pit's flames show through the bars. */
function fireGrill(): THREE.Group {
  const size = 1500;
  const tex = decalTexture('fire-grill', 512, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    const centre = s / 2;
    const radius = s * 0.47;
    ctx.strokeStyle = css(0x9aa3ae);
    ctx.lineWidth = s * 0.035;
    ctx.beginPath();
    ctx.arc(centre, centre, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = css(0x6b7480);
    ctx.lineWidth = s * 0.018;
    const gap = s * 0.062;
    for (let x = centre - radius + gap; x < centre + radius; x += gap) {
      const half = Math.sqrt(Math.max(0, radius * radius - (x - centre) * (x - centre)));
      ctx.beginPath();
      ctx.moveTo(x, centre - half);
      ctx.lineTo(x, centre + half);
      ctx.stroke();
    }
    ctx.strokeStyle = css(0x8b95a3);
    ctx.lineWidth = s * 0.03;
    for (const dy of [-radius * 0.35, radius * 0.35]) {
      const half = Math.sqrt(Math.max(0, radius * radius - dy * dy));
      ctx.beginPath();
      ctx.moveTo(centre - half, centre + dy);
      ctx.lineTo(centre + half, centre + dy);
      ctx.stroke();
    }
  });
  const g = floorPlate(tex, size, 26, true);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(size * 0.47, 16, 8, 48), basic(0x6b7480));
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 26;
  g.add(rim);
  return g;
}

const PIT_WIDTH = 1360;
const PIT_DEPTH = 2320;

/** Brick lining for a pit's inside, hanging from the opening down the shaft. */
function pitLining(): THREE.Group {
  const g = group();
  const depth = 1600;
  // A little inside the opening, so the lining does not z-fight with the floor's cut edge.
  const width = PIT_WIDTH - 24;
  const length = PIT_DEPTH - 24;
  const base = decalTexture('pit-bricks', 256, (ctx, size) =>
    brickPattern(ctx, size, 0x2e2724, [0x6b4233, 0x7a4d3a, 0x5d392d, 0x835642]),
  );
  const wall = (width: number, x: number, z: number, alongX: boolean) => {
    const map = base.clone();
    map.needsUpdate = true;
    map.repeat.set(width / 420, depth / 420);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }),
    );
    mesh.rotation.y = alongX ? 0 : Math.PI / 2;
    mesh.position.set(x, -depth / 2, z);
    g.add(mesh);
  };
  wall(width, 0, -length / 2, true);
  wall(width, 0, length / 2, true);
  wall(length, -width / 2, 0, false);
  wall(length, width / 2, 0, false);

  const bottomMap = base.clone();
  bottomMap.needsUpdate = true;
  bottomMap.repeat.set(width / 420, length / 420);
  const bottom = new THREE.Mesh(
    new THREE.PlaneGeometry(width, length),
    new THREE.MeshBasicMaterial({ map: bottomMap }),
  );
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = -depth;
  g.add(bottom);
  return g;
}

/** A safety grate across the opening, low enough to sit down inside the shaft. */
function pitGrate(): THREE.Group {
  const g = group();
  const metal = 0x5c646f;
  for (let z = -PIT_DEPTH / 2 + 180; z < PIT_DEPTH / 2; z += 300) {
    at(g, box(PIT_WIDTH, 26, 26, metal), 0, -260, z);
  }
  for (const x of [-PIT_WIDTH / 3, 0, PIT_WIDTH / 3]) {
    at(g, box(34, 40, PIT_DEPTH, 0x6e7884), x, -260, 0);
  }
  // Corner brackets, so it reads as a fixed frame.
  for (const x of [-PIT_WIDTH / 2 + 40, PIT_WIDTH / 2 - 40]) {
    for (const z of [-PIT_DEPTH / 2 + 40, PIT_DEPTH / 2 - 40]) {
      at(g, box(80, 50, 80, 0x4a525c), x, -260, z);
    }
  }
  return g;
}

/** A bed of glowing embers at the bottom of the pit. */
function pitEmbers(): THREE.Group {
  const g = group();
  const tex = decalTexture('pit-embers', 512, (ctx, size) => {
    const random = seeded(71);
    ctx.fillStyle = css(0x1a1310);
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      const glow = random();
      ctx.fillStyle =
        glow > 0.86
          ? `rgba(255, 196, 92, ${0.5 + random() * 0.5})`
          : glow > 0.6
            ? `rgba(219, 93, 31, ${0.35 + random() * 0.4})`
            : `rgba(70, 38, 25, ${0.35 + random() * 0.4})`;
      const radius = 2 + random() * 14;
      ctx.beginPath();
      ctx.arc(random() * size, random() * size, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    // Cracks of brighter heat between the coals.
    ctx.strokeStyle = 'rgba(255, 138, 48, 0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      let x = random() * size;
      let y = random() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let step = 0; step < 6; step++) {
        x += (random() - 0.5) * 80;
        y += (random() - 0.5) * 80;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
  const bed = new THREE.Mesh(
    new THREE.PlaneGeometry(PIT_WIDTH, PIT_DEPTH),
    new THREE.MeshBasicMaterial({ map: tex }),
  );
  bed.rotation.x = -Math.PI / 2;
  bed.position.y = -1450;
  g.add(bed);
  const random = seeded(79);
  for (let i = 0; i < 8; i++) {
    const lump = sphere(50 + random() * 60, 0x4a2c1d, 8);
    lump.scale.y = 0.45;
    at(g, lump, (random() - 0.5) * PIT_WIDTH * 0.8, -1440, (random() - 0.5) * PIT_DEPTH * 0.8);
  }
  return g;
}

/**
 * A plane cut out along its texture's alpha: chain links are a drawing with see-through
 * holes. It is an opaque material that writes depth, so a floor texture laid over the
 * whole arena (a map's image layer) cannot paint the links out when the camera looks
 * through them; the holes have no geometry, so the floor still shows behind the fence.
 */
function cutout(tex: THREE.Texture): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide });
}

function fenceChain(): THREE.Group {
  const g = group();
  const width = 900;
  const height = 520;
  const tex = decalTexture('fence-chain', 256, (ctx, size) => {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(184, 194, 204, 0.85)';
    ctx.lineWidth = 3;
    const step = size / 16;
    for (let i = -size; i < size * 2; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width - 120, height - 80), cutout(tex));
  at(g, mesh, 0, height / 2 + 20, 0);
  for (const x of [-width / 2, width / 2]) {
    at(g, cyl(30, 34, height + 60, 0x6d7684, 8), x, (height + 60) / 2, 0);
  }
  at(g, box(width + 40, 30, 30, 0x8b95a3), 0, height + 30, 0);
  return g;
}

function fencePicket(): THREE.Group {
  const g = group();
  const width = 900;
  const height = 460;
  for (const x of [-width / 2, width / 2]) {
    at(g, box(90, height + 90, 90, 0xd7d2c4), x, (height + 90) / 2, 0);
  }
  for (const y of [height * 0.34, height * 0.76]) {
    at(g, box(width, 70, 40, 0xc7c2b2), 0, y, 18);
  }
  const pickets = 9;
  for (let i = 0; i < pickets; i++) {
    const x = -width / 2 + (i + 0.5) * (width / pickets);
    at(g, box(64, height, 30, 0xe6e1d3), x, height / 2, 26);
    const tip = cone(38, 70, 0xe6e1d3, 4);
    tip.rotation.y = Math.PI / 4;
    at(g, tip, x, height + 30, 26);
  }
  return g;
}

function fenceRailing(): THREE.Group {
  const g = group();
  const width = 900;
  const height = 480;
  for (const x of [-width / 2, width / 2]) {
    at(g, box(46, height, 46, 0x8b95a3), x, height / 2, 0);
  }
  for (const y of [height * 0.46, height * 0.86]) {
    at(g, box(width, 40, 40, 0x9aa3ae), 0, y, 0);
  }
  for (let i = 1; i < 14; i++) {
    const x = -width / 2 + i * (width / 14);
    at(g, box(18, height * 0.42, 18, 0x7c8794), x, height * 0.46, 0);
  }
  return g;
}

// ---------------------------------------------------------------- aged fences
//
// The scrap end of the fence range: posts that lean, rails that have bowed, wire that was
// broken and tied back up, and galvanising that has gone to rust. Each build uses its own
// seeded generator, so a rebuilt map shows the same bent pieces every time.

const RUST = 0x8a5230;
const RUST_DARK = 0x5b3520;
const OLD_GALV = 0x8b9096;
const OLD_WOOD = 0x8a7a63;
const OLD_WOOD_DARK = 0x615444;

/** A thin tube along a curve: sagging wires, and rails that have bowed. */
function wire(points: [number, number, number][], radius: number, color: number): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, 20, radius, 5, false), basic(color));
}

/** Chain-link that has gone brittle: rust bleeding through, and a hole kicked in it. */
function agedChainTexture(): THREE.CanvasTexture {
  return decalTexture('fence-chain-aged', 256, (ctx, size) => {
    const r = seeded(17);
    ctx.clearRect(0, 0, size, size);
    const step = size / 16;
    ctx.lineWidth = 3;
    for (let i = -size; i < size * 2; i += step) {
      ctx.strokeStyle = r() > 0.68 ? 'rgba(120, 68, 40, 0.9)' : 'rgba(166, 172, 180, 0.85)';
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(${Math.round(104 + r() * 46)}, ${Math.round(54 + r() * 30)}, ${Math.round(26 + r() * 22)}, ${(0.2 + r() * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(r() * size, r() * size, 2 + r() * 11, 0, Math.PI * 2);
      ctx.fill();
    }
    // A hole where the mesh has been pushed through.
    ctx.clearRect(size * 0.56, size * 0.24, size * 0.22, size * 0.3);
  });
}

function fenceRustyChain(): THREE.Group {
  const g = group();
  const width = 900;
  const height = 520;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width - 120, height - 90), cutout(agedChainTexture()));
  at(g, mesh, 0, height / 2 + 5, 0);
  // One post leaning out, the other bent over halfway up.
  const lean = box(52, height + 70, 52, shade(RUST_DARK, 1.05));
  lean.rotation.z = 0.1;
  at(g, lean, -width / 2 - 18, (height + 70) / 2 - 20, 0);
  at(g, box(54, height * 0.7, 54, RUST_DARK), width / 2, height * 0.35 - 10, 0);
  const bent = box(50, height * 0.5, 50, shade(RUST_DARK, 0.92));
  bent.rotation.z = -0.36;
  at(g, bent, width / 2 - 52, height * 0.76, 0);
  // The top rail has sagged clear of the posts, with a length of wire tied lower down.
  g.add(wire([[-width / 2, height + 20, 0], [-60, height - 34, 0], [width / 2 - 130, height * 0.96, 0]], 20, RUST));
  g.add(wire([[-width / 2, height * 0.5, 6], [40, height * 0.42, 6], [width / 2 - 90, height * 0.5, 6]], 8, shade(RUST, 0.85)));
  // Loose wire curling away from the broken end.
  g.add(wire([[width / 2 - 130, height * 0.96, 0], [width / 2 - 40, height * 0.76, 22], [width / 2 + 30, height * 0.6, -12]], 6, RUST));
  return g;
}

function fenceBrokenPicket(): THREE.Group {
  const g = group();
  const rnd = seeded(88);
  const width = 900;
  const height = 460;
  for (const [x, tilt] of [
    [-width / 2, 0.07],
    [width / 2, -0.11],
  ] as [number, number][]) {
    const post = box(86, height + 80, 86, OLD_WOOD_DARK);
    post.rotation.z = tilt;
    at(g, post, x, (height + 80) / 2 - 10, 0);
  }
  // Rails, bowed and worn thin in the middle.
  for (const [y, sag] of [
    [height * 0.32, 20],
    [height * 0.74, 12],
  ] as [number, number][]) {
    g.add(wire([[-width / 2, y + sag, 10], [0, y - sag, 14], [width / 2, y + sag * 0.5, 10]], 20, OLD_WOOD_DARK));
  }
  const pickets = 9;
  for (let i = 0; i < pickets; i++) {
    if (i === 3) continue; // kicked out years ago
    const x = -width / 2 + (i + 0.5) * (width / pickets);
    const snapped = i === 5;
    const length = height * (snapped ? 0.45 : 0.86 + rnd() * 0.28);
    const picket = box(56, length, 26, shade(OLD_WOOD, 0.82 + rnd() * 0.3));
    picket.rotation.z = (rnd() - 0.5) * 0.14 + (i === 7 ? -0.2 : 0);
    at(g, picket, x, length / 2, 22);
    if (!snapped) {
      const tip = cone(34, 60, shade(OLD_WOOD, 1.05), 4);
      tip.rotation.y = Math.PI / 4;
      at(g, tip, x, length + 26, 22);
    }
  }
  // A plank that came off and lies in the dirt in front of the gap.
  const fallen = box(260, 22, 58, shade(OLD_WOOD_DARK, 0.95));
  fallen.rotation.y = 0.55;
  at(g, fallen, 30, 12, 150);
  return g;
}

function fenceOldWood(): THREE.Group {
  const g = group();
  const rnd = seeded(207);
  const width = 900;
  for (const [x, tilt] of [
    [-width / 2, -0.05],
    [width / 2, 0.09],
  ] as [number, number][]) {
    const post = box(78, 620, 78, shade(OLD_WOOD_DARK, 0.9 + rnd() * 0.2));
    post.rotation.z = tilt;
    at(g, post, x, 305, 0);
  }
  // Three rails, weathered and none of them level any more.
  for (const [y, tilt, length] of [
    [200, 0.02, 900],
    [370, -0.04, 820],
    [525, 0.06, 640],
  ] as [number, number, number][]) {
    const rail = box(length, 54, 28, shade(OLD_WOOD, 0.88 + rnd() * 0.24));
    rail.rotation.z = tilt;
    at(g, rail, tilt * 100, y, 24);
  }
  // The top rail snapped off one post and hangs from the other.
  const hanging = box(230, 48, 24, shade(OLD_WOOD, 0.8));
  hanging.rotation.z = -0.95;
  at(g, hanging, width / 2 - 150, 330, 24);
  return g;
}

function fenceBarbedWire(): THREE.Group {
  const g = group();
  const rnd = seeded(613);
  const width = 900;
  const posts = [-width / 2, 0, width / 2];
  posts.forEach((x, i) => {
    const post = box(44, 640, 44, shade(0x6b5a48, 0.85 + rnd() * 0.25));
    post.rotation.z = i === 1 ? 0.05 : i === 2 ? -0.07 : 0.02;
    at(g, post, x, 320, 0);
  });
  // Three rusted runs, sagging between the posts, with barbs twisted along them.
  for (const y of [540, 390, 250]) {
    for (let i = 0; i < posts.length - 1; i++) {
      const x0 = posts[i];
      const x1 = posts[i + 1];
      const sag = 42;
      g.add(
        wire([
          [x0, y, 0],
          [(x0 + x1) / 2, y - sag, 0],
          [x1, y, 0],
        ], 7, RUST),
      );
      for (let b = 1; b < 5; b++) {
        const t = b / 5;
        const barb = box(30, 6, 6, shade(RUST, 0.82));
        barb.rotation.z = 0.6;
        barb.rotation.y = t * 3;
        at(g, barb, x0 + (x1 - x0) * t, y - sag * 4 * t * (1 - t), 0);
      }
    }
  }
  return g;
}

function fenceWireGate(): THREE.Group {
  const g = group();
  const width = 820;
  const height = 470;
  // The gate itself: a tube frame with a diagonal brace, hung off one hinge.
  const gate = group();
  at(gate, box(width, 40, 40, OLD_GALV), 0, height - 20, 0);
  at(gate, box(width, 40, 40, OLD_GALV), 0, 20, 0);
  at(gate, box(40, height, 40, shade(OLD_GALV, 0.92)), -width / 2 + 20, height / 2, 0);
  at(gate, box(40, height, 40, shade(OLD_GALV, 0.92)), width / 2 - 20, height / 2, 0);
  const brace = box(Math.round(Math.hypot(width, height) * 0.94), 28, 24, shade(OLD_GALV, 0.86));
  brace.rotation.z = Math.atan2(height, width);
  at(gate, brace, 0, height / 2, 0);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width - 60, height - 70), cutout(agedChainTexture()));
  at(gate, mesh, 0, height / 2, 0);
  // It sags on its hinges, the free end resting in the dirt.
  gate.rotation.z = -0.12;
  g.add(gate);
  // Hinge post, and the post it is meant to latch to, leaning apart.
  const hinge = box(70, 700, 70, OLD_WOOD_DARK);
  hinge.rotation.z = 0.04;
  at(g, hinge, -width / 2 - 40, 350, 0);
  const latch = box(70, 680, 70, shade(OLD_WOOD_DARK, 1.06));
  latch.rotation.z = -0.06;
  at(g, latch, width / 2 + 62, 340, 0);
  // A length of chain and a padlock are all that hold it shut.
  g.add(
    wire([
      [width / 2 - 20, height * 0.72, 20],
      [width / 2 + 34, height * 0.64, 34],
      [width / 2 + 62, height * 0.58, 20],
    ], 7, shade(RUST, 0.9)),
  );
  at(g, box(56, 74, 34, 0x6f747a), width / 2 + 40, height * 0.55, 40);
  return g;
}

function fenceCorrugated(): THREE.Group {
  const g = group();
  const rnd = seeded(512);
  const panels: [number, number, number, number][] = [
    // centre x, lean, width, height
    [-300, 0.01, 300, 540],
    [0, -0.02, 300, 510],
    [300, -0.16, 290, 590],
  ];
  for (const [x, lean, w, h] of panels) {
    const body = box(w, h, 24, shade(0x8a8d88, 0.92 + rnd() * 0.16));
    body.rotation.z = lean;
    body.rotation.y = lean * 1.6;
    at(g, body, x, h / 2, 0);
    // Corrugation: ribs, some of them rusted through.
    for (let i = 0; i < 8; i++) {
      const rib = box(12, h - 12, 14, rnd() < 0.38 ? RUST : shade(OLD_GALV, 0.9 + rnd() * 0.2));
      rib.rotation.z = lean;
      rib.rotation.y = lean * 1.6;
      at(g, rib, x - w / 2 + 20 + i * ((w - 40) / 7), h / 2, 16);
    }
  }
  // The posts behind the sheets: the middle one has snapped off short.
  for (const [x, h] of [
    [-440, 620],
    [0, 430],
    [420, 640],
  ] as [number, number][]) {
    at(g, box(48, h, 48, shade(RUST_DARK, 0.95 + rnd() * 0.15)), x, h / 2, -46);
  }
  return g;
}

/**
 * Welded steel mesh: a square grid of wire, with rust at the welds and streaks running
 * down the panel. `cells` sets how fine the grid is, `rusty` how much of it has gone.
 */
function steelMeshTexture(key: string, cells: number, rusty: number): THREE.CanvasTexture {
  return decalTexture(key, 256, (ctx, size) => {
    const r = seeded(cells * 131 + key.length);
    ctx.clearRect(0, 0, size, size);
    const step = size / cells;
    ctx.lineWidth = Math.max(3, Math.round(step * 0.2));
    for (let i = 0; i <= cells; i++) {
      ctx.strokeStyle = r() < rusty ? 'rgba(128, 74, 44, 0.95)' : 'rgba(180, 188, 195, 0.92)';
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step, size);
      ctx.moveTo(0, i * step);
      ctx.lineTo(size, i * step);
      ctx.stroke();
    }
    // Rust weeping down from the wire, heaviest towards the bottom of the panel.
    for (let i = 0; i < 60; i++) {
      const y = size * (0.3 + r() * 0.7);
      ctx.fillStyle = `rgba(${Math.round(116 + r() * 42)}, ${Math.round(60 + r() * 28)}, ${Math.round(30 + r() * 20)}, ${(0.1 + r() * 0.4).toFixed(3)})`;
      ctx.fillRect(r() * size, y, 2 + r() * 8, 8 + r() * 36);
    }
    // A darker patch where the wire has been mended.
    ctx.fillStyle = 'rgba(90, 96, 102, 0.35)';
    ctx.fillRect(size * 0.62, size * 0.3, size * 0.14, size * 0.16);
  });
}

/** A square steel post on a small base plate, for the mesh fences. */
function steelPost(g: THREE.Group, x: number, h: number, color: number, lean = 0, z = 0) {
  const post = box(54, h, 54, color);
  post.rotation.z = lean;
  at(g, post, x, h / 2, z);
  at(g, box(112, 24, 112, shade(color, 0.76)), x, 12, z);
}

/** Galvanised steel posts carrying welded mesh panels: kept up, only lightly weathered. */
function fenceSteelMesh(): THREE.Group {
  const g = group();
  const rnd = seeded(358);
  const width = 900;
  const height = 600;
  const steel = 0x8b939d;
  const posts = [-width / 2, -width / 6, width / 6, width / 2];
  const tex = steelMeshTexture('fence-steel-mesh', 9, 0.14);
  posts.forEach((x, i) => {
    steelPost(g, x, height + 40, shade(steel, 0.96 + rnd() * 0.12), i === 3 ? 0.02 : 0);
  });
  for (let i = 0; i < posts.length - 1; i++) {
    const x0 = posts[i];
    const x1 = posts[i + 1];
    const mid = (x0 + x1) / 2;
    const bayWidth = x1 - x0 - 60;
    // The frame the mesh is welded into, with its top rail set a little low on one bay.
    const rail = i === 2 ? height - 46 : height - 22;
    const bow = box(bayWidth, 30, 30, shade(steel, 1.06));
    bow.rotation.z = i === 2 ? -0.008 : 0;
    at(g, bow, mid, rail, 0);
    at(g, box(bayWidth, 24, 24, shade(steel, 0.88)), mid, 80 + rnd() * 14, 0);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(bayWidth - 20, rail - 90),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    );
    at(g, mesh, mid, (rail + 90) / 2, 8);
    // A diagonal tension wire, as a mended panel has.
    if (i === 1) {
      g.add(wire([[x0 + 40, 90, 18], [mid, height * 0.5, 18], [x1 - 40, rail - 20, 18]], 6, shade(0x707880, 1.02)));
    }
  }
  return g;
}

/** Bare steel poles with a slack cable strung along them: one pole snapped off short. */
function fenceSteelPoles(): THREE.Group {
  const g = group();
  const rnd = seeded(447);
  const width = 900;
  const steel = 0x7d858f;
  const tops: [number, number][] = [];
  [-width / 2, -width / 6, width / 6, width / 2].forEach((x, i) => {
    const snapped = i === 2;
    const h = snapped ? 300 : 640 + Math.round(rnd() * 70);
    const lean = snapped ? 0.14 : (rnd() - 0.5) * 0.05 + (i === 3 ? 0.045 : 0);
    const pole = cyl(26, 32, h, shade(steel, 0.94 + rnd() * 0.16), 8);
    pole.rotation.z = lean;
    at(g, pole, x, h / 2, 0);
    // The rusted stub of a cap, and a concrete lump round the foot.
    at(g, sphere(34, shade(steel, 1.06), 8), x - Math.sin(lean) * h, h * Math.cos(lean) - 10, 0);
    at(g, box(130, 44, 130, 0x9ea2a5), x, 22, 0);
    tops.push([x - Math.sin(lean) * h, h * Math.cos(lean)]);
  });
  // Two cables, one near the tops and one slack lower down.
  for (const drop of [30, 150]) {
    for (let i = 0; i < tops.length - 1; i++) {
      const [x0, y0] = tops[i];
      const [x1, y1] = tops[i + 1];
      const sag = 30 + rnd() * 26;
      g.add(
        wire(
          [
            [x0, y0 - drop, 0],
            [(x0 + x1) / 2, (y0 + y1) / 2 - drop - sag, 4],
            [x1, y1 - drop, 0],
          ],
          6,
          shade(RUST, 0.9),
        ),
      );
    }
  }
  // A coil of spare wire hung on one pole.
  g.add(wire([[-width / 6 + 22, 380, 30], [-width / 6 + 70, 300, 44], [-width / 6 + 26, 250, 26]], 5, RUST));
  return g;
}

/** Steel mesh panels that have taken a hit: bowed, a bay missing, posts leaning apart. */
function fenceMeshBuckled(): THREE.Group {
  const g = group();
  const rnd = seeded(733);
  const width = 900;
  const height = 560;
  const steel = 0x838a93;
  const tex = steelMeshTexture('fence-mesh-buckled', 11, 0.48);
  const posts = [-width / 2, -width / 6, width / 6, width / 2];
  const leans = [0.07, -0.05, 0.02, -0.11];
  posts.forEach((x, i) => steelPost(g, x, height + 30 - (i === 3 ? 60 : 0), shade(steel, 0.9 + rnd() * 0.18), leans[i]));
  for (let i = 0; i < posts.length - 1; i++) {
    const x0 = posts[i];
    const x1 = posts[i + 1];
    const mid = (x0 + x1) / 2;
    const bayWidth = x1 - x0 - 60;
    if (i === 1) {
      // This bay's mesh was cut out and never replaced: only the frame is left.
      at(g, box(bayWidth, 28, 28, shade(steel, 0.94)), mid, height - 60, 0);
      at(g, box(bayWidth, 24, 24, shade(steel, 0.82)), mid, 120, 0);
      g.add(wire([[x0 + 30, 120, 20], [mid, 70, 40], [x1 - 20, 150, 10]], 5, shade(RUST, 0.8)));
      continue;
    }
    // The panel is bent out of its frame: two halves, hinged along a fold.
    const fold = (rnd() - 0.5) * 70;
    for (const side of [-1, 1]) {
      const half = new THREE.Mesh(
        new THREE.PlaneGeometry(bayWidth / 2 - 8, height - 150),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
      );
      const panel = group();
      panel.add(half);
      half.position.set(side * (bayWidth / 4 - 4), height / 2 - 10, 0);
      panel.rotation.y = side * 0.1;
      at(g, panel, mid + (side * fold) / 2, 0, 18 + side * 8);
    }
    at(g, box(bayWidth, 28, 28, shade(steel, 1.04)), mid, height - 40, 0);
  }
  return g;
}

function palletStack(): THREE.Group {
  const g = group();
  const wood = 0x9a7748;
  const dark = 0x6d5232;
  for (let level = 0; level < 4; level++) {
    const y = level * 150;
    const turn = level % 2 ? Math.PI / 2 : 0;
    for (const dy of [0, 110]) {
      const board = box(760, 30, 620, wood);
      board.position.set(0, y + dy, 0);
      board.rotation.y = turn;
      g.add(board);
    }
    for (const dx of [-320, 0, 320]) {
      const block = box(90, 90, 110, dark);
      block.position.set(dx, y + 60, 0);
      block.rotation.y = turn;
      g.add(block);
    }
  }
  return g;
}

function pipeStack(): THREE.Group {
  const g = group();
  const rust = 0x8a6a52;
  const steel = 0x6a747f;
  // Three pipes on the ground, two on top of them, one on top of those.
  const rows: [number, number, number][] = [
    [0, 140, -470],
    [0, 140, 0],
    [0, 140, 470],
    [245, 140, -235],
    [245, 140, 235],
    [490, 140, 0],
  ];
  for (const [height, radius, z] of rows) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1400, 14), [
      basic(shade(steel, 0.82)),
      basic(shade(steel, 1.1)),
      basic(shade(steel, 0.55)),
    ]);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(0, radius + height, z);
    g.add(pipe);
    // Rust bands around the pipe.
    for (const x of [-420, 380]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.02, radius * 1.02, 70, 14), basic(rust));
      band.rotation.z = Math.PI / 2;
      band.position.set(x, radius + height, z);
      g.add(band);
    }
  }
  return g;
}

function dumpster(): THREE.Group {
  const g = group();
  const green = 0x2f6a4a;
  at(g, box(1000, 520, 700, green), 0, 260, 0);
  at(g, box(1040, 70, 740, shade(green, 0.75)), 0, 540, 0);
  const lid = box(980, 60, 700, 0x3a7c58);
  lid.position.set(0, 620, -30);
  lid.rotation.x = -0.16;
  g.add(lid);
  for (const x of [-420, 420]) {
    for (const z of [-260, 260]) {
      const wheel = cyl(70, 70, 70, 0x1c2024, 12);
      wheel.rotation.z = Math.PI / 2;
      at(g, wheel, x, 70, z);
    }
  }
  at(g, box(420, 40, 26, 0xd8c26a), 0, 330, 356);
  return g;
}

function floodlight(): THREE.Group {
  const g = group();
  at(g, cyl(120, 160, 120, 0x4b525b, 8), 0, 60, 0);
  at(g, cyl(46, 56, 1500, 0x6d7684, 10), 0, 810, 0);
  const head = box(420, 220, 180, 0x2b2f36);
  head.position.set(0, 1620, 30);
  head.rotation.x = 0.22;
  g.add(head);
  const lamp = new THREE.Mesh(
    new THREE.PlaneGeometry(360, 160),
    new THREE.MeshBasicMaterial({ color: 0xffe7a8, side: THREE.DoubleSide }),
  );
  lamp.position.set(0, 1612, 122);
  lamp.rotation.x = 0.22;
  g.add(lamp);
  return g;
}

function deadTree(): THREE.Group {
  const g = group();
  const bark = 0x5b4636;
  at(g, cyl(90, 160, 900, bark, 8), 0, 450, 0);
  const branches: [number, number, number, number, number][] = [
    [-260, 760, 0, 0.7, 0],
    [240, 880, 0, -0.8, 0.4],
    [-120, 1050, 0, 0.5, -0.6],
    [150, 620, 0, -0.55, 0.2],
  ];
  for (const [x, y, z, tilt, turn] of branches) {
    const branch = cyl(30, 58, 520, bark, 7);
    branch.position.set(x, y, z);
    branch.rotation.z = tilt;
    branch.rotation.y = turn;
    g.add(branch);
    const twig = cyl(16, 30, 300, bark, 6);
    twig.position.set(x * 1.5, y + 180, z);
    twig.rotation.z = tilt + (x < 0 ? 0.5 : -0.5);
    g.add(twig);
  }
  return g;
}

function shrub(): THREE.Group {
  const g = group();
  const green = 0x3f6b3d;
  const light = 0x54844c;
  const random = seeded(31);
  for (let i = 0; i < 7; i++) {
    const radius = 140 + random() * 160;
    const leaf = sphere(radius, i % 2 ? green : light, 10);
    leaf.position.set((random() - 0.5) * 520, radius * 0.8, (random() - 0.5) * 520);
    g.add(leaf);
  }
  at(g, cyl(50, 70, 220, 0x4a3a2a, 7), 0, 110, 0);
  return g;
}

function boulder(): THREE.Group {
  const g = group();
  const stone = 0x6d7278;
  const main = new THREE.Mesh(new THREE.DodecahedronGeometry(430, 0), basic(stone));
  main.scale.set(1.15, 0.78, 1);
  at(g, main, 0, 250, 0);
  const small = new THREE.Mesh(new THREE.DodecahedronGeometry(210, 0), basic(shade(stone, 0.82)));
  small.scale.set(1, 0.7, 0.9);
  at(g, small, 430, 120, -120);
  const pebble = new THREE.Mesh(new THREE.DodecahedronGeometry(120, 0), basic(shade(stone, 1.12)));
  at(g, pebble, -380, 70, 180);
  return g;
}

// ---------------------------------------------------------------- rooftop props
//
// A tired Detroit rooftop: a staved water tank on steel legs, a soot-stained brick stack,
// an old air handler, a stair hut with a tagged steel door, a painted tire ad and a
// skylight with the glass gone. Each build draws its own canvas texture, so no two pieces
// of the rooftop repeat the same pattern.

/** A texture with its own shape, for a flat face that carries a painted picture. */
const panelTextures = new Map<string, THREE.CanvasTexture>();

function panelTexture(
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture {
  const cached = panelTextures.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  panelTextures.set(key, tex);
  return tex;
}

/** A box with textured sides: the top is a little brighter, the base dark, so it reads 3D. */
function texBox(w: number, h: number, d: number, map: THREE.Texture, ru: number, rv: number): THREE.Mesh {
  const face = (factor: number, u = ru, v = rv) => {
    const tex = map.clone();
    tex.needsUpdate = true;
    tex.repeat.set(u, v);
    return new THREE.MeshBasicMaterial({ map: tex, color: shade(0xffffff, factor) });
  };
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
    face(0.84),
    face(0.7),
    face(1.12),
    basic(shade(0xffffff, 0.42)),
    face(0.96, ru * 1.25),
    face(0.78, ru * 1.25),
  ]);
}

/** Sawn staves and flaking grey paint, for the tank on its stilts. */
function tankStaveTexture(): THREE.CanvasTexture {
  return decalTexture('roof-tank-staves', 512, (ctx, size) => {
    const r = seeded(413);
    ctx.fillStyle = '#4a3a2a';
    ctx.fillRect(0, 0, size, size);
    const planks = 16;
    const w = size / planks;
    for (let i = 0; i < planks; i++) {
      const tone = 0.72 + r() * 0.46;
      ctx.fillStyle = `rgb(${Math.round(122 * tone)}, ${Math.round(99 * tone)}, ${Math.round(72 * tone)})`;
      ctx.fillRect(i * w + 1, 0, w - 2, size);
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = `rgba(58, 40, 26, ${(0.1 + r() * 0.16).toFixed(3)})`;
        ctx.fillRect(i * w + 3 + r() * (w - 8), 0, 1 + r() * 2, size);
      }
    }
    // Weather-beaten paint left in patches between the staves.
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(150, 148, 136, ${(0.12 + r() * 0.3).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(r() * size, r() * size, 8 + r() * 40, 5 + r() * 24, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Rust weeping down from the ironwork above.
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(122, 62, 32, ${(0.14 + r() * 0.34).toFixed(3)})`;
      ctx.fillRect(r() * size, 0, 2 + r() * 7, 40 + r() * 260);
    }
  });
}

/** Brick with soot down it, lime bloom and a few cracks: a stack that has burned for years. */
function grimyBrickTexture(key: string, mortar: number, bricks: number[]): THREE.CanvasTexture {
  return decalTexture(key, 512, (ctx, size) => {
    brickPattern(ctx, size, mortar, bricks);
    const r = seeded(71 + key.length * 37);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(24, 22, 21, ${(0.08 + r() * 0.18).toFixed(3)})`;
      ctx.fillRect(r() * size, 0, 10 + r() * 60, 120 + r() * 380);
    }
    ctx.strokeStyle = 'rgba(205, 198, 182, 0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 12; i++) {
      let x = r() * size;
      let y = r() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += (r() - 0.5) * 70;
        y += 20 + r() * 40;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
}

/** Painted steel sheet with seams, run marks and rust at the foot. */
function hvacPanelTexture(): THREE.CanvasTexture {
  return decalTexture('roof-hvac-panel', 256, (ctx, size) => {
    const r = seeded(83);
    ctx.fillStyle = '#7c8388';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(40, 44, 46, 0.55)';
    ctx.lineWidth = 3;
    for (const t of [0.34, 0.67]) {
      ctx.beginPath();
      ctx.moveTo(0, size * t);
      ctx.lineTo(size, size * t);
      ctx.stroke();
    }
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(34, 38, 41, ${(0.06 + r() * 0.14).toFixed(3)})`;
      ctx.fillRect(r() * size, size * 0.1, 1 + r() * 4, size * (0.3 + r() * 0.5));
    }
    // Rust along the bottom edge, where water sat.
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = `rgba(${Math.round(108 + r() * 40)}, ${Math.round(58 + r() * 26)}, ${Math.round(28 + r() * 20)}, ${(0.18 + r() * 0.4).toFixed(3)})`;
      ctx.fillRect(r() * size, size * (0.72 + r() * 0.28), 3 + r() * 14, 4 + r() * 20);
    }
  });
}

/** The louvred intake, dark slats behind a raised frame. */
function hvacLouvreTexture(): THREE.CanvasTexture {
  return decalTexture('roof-hvac-louvre', 256, (ctx, size) => {
    const r = seeded(151);
    ctx.fillStyle = '#8a9196';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#20252a';
    for (let y = size * 0.06; y < size * 0.94; y += 9) ctx.fillRect(size * 0.05, y, size * 0.9, 4.5);
    // Both sides of the grille are in their own shadow.
    ctx.fillStyle = 'rgba(18, 21, 24, 0.55)';
    ctx.fillRect(0, 0, size * 0.05, size);
    ctx.fillRect(size * 0.95, 0, size * 0.05, size);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(120, 64, 32, ${(0.1 + r() * 0.3).toFixed(3)})`;
      ctx.fillRect(r() * size, size * (0.6 + r() * 0.4), 2 + r() * 12, 2 + r() * 10);
    }
  });
}

/** A steel stair door: panels, rust, a spray tag and a handle. */
function roofDoorTexture(): THREE.CanvasTexture {
  return panelTexture('roof-stair-door', 256, 448, (ctx, w, h) => {
    const r = seeded(619);
    ctx.fillStyle = '#5d6165';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(30, 34, 36, 0.55)';
    ctx.lineWidth = 5;
    ctx.strokeRect(w * 0.13, h * 0.08, w * 0.74, h * 0.3);
    ctx.strokeRect(w * 0.13, h * 0.44, w * 0.74, h * 0.44);
    // Rust bleeding up from the floor line.
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(${Math.round(112 + r() * 46)}, ${Math.round(58 + r() * 28)}, ${Math.round(26 + r() * 20)}, ${(0.16 + r() * 0.4).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(r() * w, h * (0.66 + r() * 0.34), 2 + r() * 14, 0, Math.PI * 2);
      ctx.fill();
    }
    // A fat pink tag looped across the panels.
    ctx.strokeStyle = 'rgba(214, 62, 148, 0.82)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(w * 0.2, h * 0.62);
    ctx.bezierCurveTo(w * 0.36, h * 0.4, w * 0.48, h * 0.72, w * 0.62, h * 0.5);
    ctx.bezierCurveTo(w * 0.72, h * 0.34, w * 0.8, h * 0.58, w * 0.78, h * 0.66);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(58, 196, 206, 0.7)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w * 0.22, h * 0.7);
    ctx.lineTo(w * 0.74, h * 0.74);
    ctx.stroke();
    // Handle and a kick plate.
    ctx.fillStyle = '#22262a';
    ctx.fillRect(w * 0.76, h * 0.47, w * 0.09, h * 0.025);
    ctx.fillStyle = 'rgba(28, 31, 34, 0.6)';
    ctx.fillRect(w * 0.08, h * 0.91, w * 0.84, h * 0.06);
  });
}

/** A faded paint ad for tyres and batteries, with the paint flaking off it. */
function roofAdTexture(): THREE.CanvasTexture {
  return panelTexture('roof-ad-board', 1024, 512, (ctx, w, h) => {
    const r = seeded(907);
    ctx.fillStyle = '#cfc6ae';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(120, 112, 96, 0.14)' : 'rgba(236, 232, 214, 0.16)';
      ctx.beginPath();
      ctx.ellipse(r() * w, r() * h, 6 + r() * 60, 4 + r() * 30, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#2c3f52';
    ctx.font = 'bold 128px sans-serif';
    ctx.fillText('MOTOR CITY', w / 2, h * 0.42);
    ctx.fillStyle = '#8a3b2c';
    ctx.font = 'bold 76px sans-serif';
    ctx.fillText('DETROIT', w / 2, h * 0.6);
    ctx.fillStyle = '#3f4a54';
    ctx.font = '38px sans-serif';
    ctx.fillText('TIRES  ·  BATTERY  ·  SERVICE', w / 2, h * 0.76);
    // Panels of paint that came away with the weather.
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(${Math.round(96 + r() * 30)}, ${Math.round(88 + r() * 26)}, ${Math.round(74 + r() * 22)}, ${(0.25 + r() * 0.4).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(r() * w, r() * h, 8 + r() * 46, 6 + r() * 26, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Rusted bolt heads along the frame.
    ctx.fillStyle = 'rgba(92, 54, 32, 0.85)';
    for (let x = 24; x < w; x += 64) {
      ctx.beginPath();
      ctx.arc(x, 16, 6, 0, Math.PI * 2);
      ctx.arc(x, h - 16, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Dirty wired glass: smudged, cracked, with only a dull sky left in it. */
function skylightGlassTexture(): THREE.CanvasTexture {
  return decalTexture('roof-skylight-glass', 256, (ctx, size) => {
    const r = seeded(331);
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, 'rgba(128, 152, 162, 1)');
    gradient.addColorStop(0.55, 'rgba(46, 60, 66, 1)');
    gradient.addColorStop(1, 'rgba(26, 34, 38, 1)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(28, 32, 30, ${(0.08 + r() * 0.22).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(r() * size, r() * size, 3 + r() * 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(198, 210, 214, 0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      let x = r() * size;
      let y = r() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += (r() - 0.5) * 90;
        y += (r() - 0.5) * 90;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
}

/** A wooden water tank on steel stilts: staves, iron hoops, a shingle roof, a ladder. */
function roofWaterTank(): THREE.Group {
  const g = group();
  const steel = 0x6a727c;
  const legH = 820;
  for (const [x, z] of [
    [-300, -300],
    [300, -300],
    [-300, 300],
    [300, 300],
  ]) {
    const leg = box(66, legH, 66, steel);
    leg.rotation.z = (x > 0 ? -1 : 1) * 0.035;
    at(g, leg, x, legH / 2, z);
    at(g, box(230, 40, 230, shade(steel, 0.78)), x, 20, z);
  }
  // Cross bracing on the two open sides.
  for (const z of [-300, 300]) {
    for (const lean of [0.55, -0.55]) {
      const brace = box(760, 26, 26, shade(steel, 0.9));
      brace.rotation.z = lean;
      at(g, brace, 0, legH * 0.5, z);
    }
  }
  at(g, box(940, 50, 940, 0x565d66), 0, legH + 25, 0);
  // The tank itself: vertical staves, hooped with iron.
  const staves = tankStaveTexture().clone();
  staves.needsUpdate = true;
  staves.repeat.set(4, 1);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(420, 440, 700, 24), [
    new THREE.MeshBasicMaterial({ map: staves, color: shade(0xffffff, 0.98) }),
    basic(0x4f4234),
    basic(0x332a21),
  ]);
  at(g, tank, 0, legH + 400, 0);
  for (const y of [950, 1180, 1420]) {
    const hoop = torus(440, 15, 0x484a4d, Math.PI * 2);
    hoop.rotation.x = Math.PI / 2;
    at(g, hoop, 0, y, 0);
  }
  // Roof, finial and a vent pipe over the edge.
  at(g, cone(478, 310, 0x5b3f2e, 24), 0, 1725, 0);
  at(g, sphere(44, 0x4a4a4c, 8), 0, 1890, 0);
  at(g, cyl(26, 26, 260, 0x566070, 8), 330, 1660, 0);
  // Ladder from the deck up the tank side.
  for (const x of [-95, 95]) at(g, box(18, 780, 18, 0x4b5058), x, 1240, 452);
  for (let i = 0; i < 9; i++) at(g, box(200, 14, 14, 0x4b5058), 0, 880 + i * 92, 452);
  return g;
}

/** A tall brick stack, sooted black at the top, with two clay pots. */
function roofChimney(): THREE.Group {
  const g = group();
  const brick = grimyBrickTexture('roof-chimney-brick', 0x423d36, [0x69392a, 0x5a3123, 0x7a4634, 0x4e2b1f]);
  at(g, texBox(600, 200, 600, brick, 2.6, 1), 0, 100, 0);
  at(g, texBox(460, 1300, 460, brick, 2.6, 6), 0, 850, 0);
  at(g, box(540, 80, 540, 0x3d3934), 0, 1540, 0);
  at(g, box(500, 60, 500, 0x332f2b), 0, 1600, 0);
  for (const x of [-120, 120]) {
    at(g, cyl(80, 100, 320, 0x8a5a44, 12), x, 1780, 0);
    at(g, cyl(96, 96, 26, 0x6b4233, 12), x, 1640, 0);
  }
  // A steel strap and its staples hold the old shaft together.
  at(g, box(492, 40, 492, 0x4b4d4c), 0, 1060, 0);
  at(g, box(492, 40, 492, 0x4b4d4c), 0, 380, 0);
  return g;
}

/** An old roof air handler: painted panels, a louvred intake, a fan guard and a duct. */
function roofHvac(): THREE.Group {
  const g = group();
  at(g, box(980, 70, 780, 0x4a4e50), 0, 35, 0);
  at(g, texBox(900, 500, 700, hvacPanelTexture(), 1.6, 1), 0, 320, 0);
  const louvre = new THREE.Mesh(
    new THREE.PlaneGeometry(620, 300),
    new THREE.MeshBasicMaterial({ map: hvacLouvreTexture() }),
  );
  at(g, louvre, 0, 340, 352);
  // Fan ring with a spoke guard on the roof of the unit.
  const ring = torus(190, 22, 0x565b5f, Math.PI * 2);
  ring.rotation.x = Math.PI / 2;
  at(g, ring, -160, 590, 0);
  for (let i = 0; i < 8; i++) {
    const bar = box(380, 12, 12, 0x3a3e41);
    bar.rotation.y = (i / 8) * Math.PI;
    at(g, bar, -160, 590, 0);
  }
  at(g, cyl(150, 150, 24, 0x1c1f22, 20), -160, 566, 0);
  // A duct running off the back, and a thick pipe lying at the kerb.
  at(g, box(200, 380, 200, 0x6b7175), 300, 440, -260);
  const pipe = cyl(34, 34, 520, 0x4d5357, 10);
  pipe.rotation.z = Math.PI / 2;
  at(g, pipe, 0, 86, -390);
  return g;
}

/** The brick stair hut every roof has: a flat lid, a tagged steel door, a vent. */
function roofStairHut(): THREE.Group {
  const g = group();
  const brick = grimyBrickTexture('roof-hut-brick', 0x4d473e, [0x7c4632, 0x6b3c2b, 0x895039, 0x5b3222]);
  at(g, texBox(940, 900, 780, brick, 4.6, 4), 0, 450, 0);
  at(g, box(1000, 70, 840, 0x585349), 0, 935, 0);
  // Door frame and the door itself, set a little proud of the wall.
  for (const x of [-200, 200]) at(g, box(40, 600, 40, 0x4a4038), x, 300, 402);
  at(g, box(440, 40, 40, 0x4a4038), 0, 600, 402);
  const door = new THREE.Mesh(
    new THREE.PlaneGeometry(340, 560),
    new THREE.MeshBasicMaterial({ map: roofDoorTexture() }),
  );
  at(g, door, 0, 290, 397);
  // A hood lamp over the door, with the warm light still on.
  at(g, box(220, 60, 120, 0x3a3f43), 0, 660, 350);
  const lamp = new THREE.Mesh(
    new THREE.PlaneGeometry(150, 24),
    new THREE.MeshBasicMaterial({ color: 0xffcf87 }),
  );
  lamp.rotation.x = -Math.PI / 2;
  at(g, lamp, 0, 628, 380);
  // A vent pipe climbing the corner, with an elbow at the top.
  at(g, cyl(46, 46, 520, 0x6d7378, 10), -380, 700, -300);
  const elbow = cyl(46, 46, 200, 0x6d7378, 10);
  elbow.rotation.z = Math.PI / 2;
  at(g, elbow, -300, 950, -300);
  return g;
}

/** A painted ad board on legs at the roof edge, paint flaking and frame rusted. */
function roofAdSign(): THREE.Group {
  const g = group();
  for (const x of [-620, 620]) {
    at(g, box(84, 760, 84, 0x4a5058), x, 380, 0);
    at(g, box(240, 50, 300, 0x3d4247), x, 25, 0);
  }
  at(g, box(1560, 840, 74, 0x394049), 0, 1160, 0);
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(1460, 740),
    new THREE.MeshBasicMaterial({ map: roofAdTexture() }),
  );
  at(g, board, 0, 1160, 46);
  // A service walk and three uprights behind the board.
  at(g, box(1640, 30, 90, 0x4a5058), 0, 760, 90);
  at(g, box(1440, 26, 24, 0x535a61), 0, 1570, 0);
  for (const x of [-560, 0, 560]) at(g, box(20, 520, 20, 0x5a6169), x, 1300, -60);
  return g;
}

/** A skylight with the glass mostly gone: a steel kerb, mullions and one empty pane. */
function roofSkylight(): THREE.Group {
  const g = group();
  const frame = 0x5c615e;
  const w = 900;
  const d = 700;
  for (const z of [-d / 2, d / 2]) at(g, box(w, 220, 70, frame), 0, 110, z);
  for (const x of [-w / 2, w / 2]) at(g, box(70, 220, d, frame), x, 110, 0);
  // The dark shaft below, so the opening reads as a hole in the roof.
  const well = new THREE.Mesh(new THREE.PlaneGeometry(w - 110, d - 110), basic(0x14171a));
  well.rotation.x = -Math.PI / 2;
  at(g, well, 0, 40, 0);
  const glass = new THREE.MeshBasicMaterial({ map: skylightGlassTexture(), side: THREE.DoubleSide });
  const panes: [number, number][] = [
    [-225, -165],
    [0, -165],
    [225, -165],
    [-225, 165],
    [0, 165],
    [225, 165],
  ];
  panes.forEach(([x, z], i) => {
    if (i === 4) return; // this pane fell out years ago
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(212, 312), glass);
    pane.rotation.x = -Math.PI / 2;
    at(g, pane, x, 196, z);
  });
  // Mullions between the panes, and a raised ridge bar across the middle.
  for (const x of [-112, 112]) at(g, box(28, 40, d - 130, 0x4b504d), x, 196, 0);
  for (const z of [-30, 30]) at(g, box(w - 130, 40, 28, 0x4b504d), 0, 196, z);
  return g;
}

export const PROP_CATALOG: PropDef[] = [
  { name: 'container', label: 'Shipping container', category: 'Industrial', build: container },
  { name: 'crate-stack', label: 'Crate stack', category: 'Industrial', build: crateStack },
  { name: 'barrel-cluster', label: 'Oil drums', category: 'Industrial', build: barrelCluster },
  { name: 'tire-stack', label: 'Tire stack', category: 'Industrial', build: tireStack },
  { name: 'barrier', label: 'Concrete barrier', category: 'Industrial', build: barrier },
  { name: 'vent-unit', label: 'Air vent unit', category: 'Industrial', build: ventUnit },
  { name: 'generator', label: 'Generator', category: 'Industrial', build: generator },
  { name: 'water-tower', label: 'Water tower', category: 'Industrial', build: waterTower },
  { name: 'satellite-dish', label: 'Satellite dish', category: 'Industrial', build: satelliteDish },
  { name: 'radar-tower', label: 'Radar tower', category: 'Industrial', build: radarTower },
  { name: 'neon-arch', label: 'Neon arch', category: 'Neon', build: neonArch },
  { name: 'neon-pylon', label: 'Neon pylon', category: 'Neon', build: neonPylon },
  { name: 'hologram', label: 'Hologram column', category: 'Neon', build: hologram },
  { name: 'portal-ring', label: 'Portal ring', category: 'Neon', build: portalRing },
  { name: 'billboard', label: 'Holo billboard', category: 'Neon', build: billboard },
  { name: 'palm-tree', label: 'Palm tree', category: 'Scenery', build: palmTree },
  { name: 'pine-tree', label: 'Pine tree', category: 'Scenery', build: pineTree },
  { name: 'crystal-cluster', label: 'Crystal cluster', category: 'Scenery', build: crystalCluster },
  { name: 'rock-cluster', label: 'Rock cluster', category: 'Scenery', build: rockCluster },
  { name: 'monument', label: 'Monument', category: 'Structures', build: monument },
  { name: 'statue', label: 'Robot statue', category: 'Structures', build: statue },
  { name: 'turbine-fan', label: 'Turbine fan', category: 'Structures', build: turbineFan },
  { name: 'traffic-cones', label: 'Traffic cones', category: 'Structures', build: trafficCones },
  { name: 'pallet-stack', label: 'Pallet stack', category: 'Industrial', build: palletStack },
  { name: 'pipe-stack', label: 'Pipe stack', category: 'Industrial', build: pipeStack },
  { name: 'dumpster', label: 'Dumpster', category: 'Industrial', build: dumpster },
  { name: 'floodlight', label: 'Floodlight', category: 'Industrial', build: floodlight },
  { name: 'dead-tree', label: 'Dead tree', category: 'Scenery', build: deadTree },
  { name: 'shrub', label: 'Shrub', category: 'Scenery', build: shrub },
  { name: 'boulder', label: 'Boulder', category: 'Scenery', build: boulder },
  { name: 'fence-chain', label: 'Chain-link fence', category: 'Fences', build: fenceChain, footprint: 900 },
  { name: 'fence-picket', label: 'Picket fence', category: 'Fences', build: fencePicket, footprint: 900 },
  { name: 'fence-railing', label: 'Metal railing', category: 'Fences', build: fenceRailing, footprint: 900 },
  { name: 'fence-rusty-chain', label: 'Rusted chain-link', category: 'Fences', build: fenceRustyChain, footprint: 900 },
  { name: 'fence-broken-picket', label: 'Broken picket fence', category: 'Fences', build: fenceBrokenPicket, footprint: 900 },
  { name: 'fence-old-wood', label: 'Old field fence', category: 'Fences', build: fenceOldWood, footprint: 900 },
  { name: 'fence-barbed', label: 'Barbed wire fence', category: 'Fences', build: fenceBarbedWire, footprint: 900 },
  { name: 'fence-wire-gate', label: 'Crooked wire gate', category: 'Fences', build: fenceWireGate, footprint: 900 },
  { name: 'fence-corrugated', label: 'Rusty sheet fence', category: 'Fences', build: fenceCorrugated, footprint: 900 },
  { name: 'fence-steel-mesh', label: 'Steel mesh fence', category: 'Fences', build: fenceSteelMesh, footprint: 900 },
  { name: 'fence-steel-poles', label: 'Steel pole fence', category: 'Fences', build: fenceSteelPoles, footprint: 900 },
  { name: 'fence-mesh-buckled', label: 'Buckled mesh fence', category: 'Fences', build: fenceMeshBuckled, footprint: 900 },
  { name: 'fire-grill', label: 'Fire pit grill', category: 'Pit', build: fireGrill, footprint: 1500 },
  { name: 'pit-lining', label: 'Pit brick lining', category: 'Pit', build: pitLining, footprint: 2320 },
  { name: 'pit-grate', label: 'Pit safety grate', category: 'Pit', build: pitGrate, footprint: 2320 },
  { name: 'pit-embers', label: 'Pit embers', category: 'Pit', build: pitEmbers, footprint: 2320 },
  { name: 'roof-water-tank', label: 'Rooftop water tank', category: 'Rooftop', build: roofWaterTank, footprint: 1000 },
  { name: 'roof-brick-chimney', label: 'Brick chimney', category: 'Rooftop', build: roofChimney, footprint: 620 },
  { name: 'roof-hvac', label: 'Roof air handler', category: 'Rooftop', build: roofHvac, footprint: 1000 },
  { name: 'roof-stair-hut', label: 'Stair hut', category: 'Rooftop', build: roofStairHut, footprint: 1000 },
  { name: 'roof-ad-sign', label: 'Painted roof sign', category: 'Rooftop', build: roofAdSign, footprint: 1600 },
  { name: 'roof-skylight', label: 'Broken skylight', category: 'Rooftop', build: roofSkylight, footprint: 950 },
  { name: 'floor-bricks', label: 'Brick paving', category: 'Textures', build: floorBricks, scale: 4, footprint: 1000, ground: true },
  { name: 'floor-concrete', label: 'Dirty concrete', category: 'Textures', build: floorConcrete, scale: 4, footprint: 1000, ground: true },
  { name: 'floor-asphalt', label: 'Worn asphalt', category: 'Textures', build: floorAsphalt, scale: 4, footprint: 1000, ground: true },
  { name: 'floor-plate', label: 'Steel checker plate', category: 'Textures', build: floorPlateSteel, scale: 3, footprint: 1000, ground: true },
  { name: 'floor-hazard', label: 'Hazard stripes', category: 'Textures', build: floorHazard, scale: 2, footprint: 1000, ground: true },
  { name: 'floor-grate', label: 'Floor grating', category: 'Textures', build: floorGrate, scale: 2, footprint: 1000, ground: true },
];

/** The catalogue's categories, in the order the menus show them. */
export const PROP_CATEGORIES = ['Textures', 'Fences', 'Pit', 'Industrial', 'Rooftop', 'Neon', 'Scenery', 'Structures'];

const byName = new Map(PROP_CATALOG.map((p) => [p.name, p]));


/** Whether a generated prop is a flat floor texture, so its plate can be cut. */
export function isGroundProp(name: string): boolean {
  return byName.get(name.toLowerCase())?.ground === true;
}

// ---------------------------------------------------------------- custom props
//
// Props a user builds in the editor: a 2D polygon extruded to a height, with a colour (and
// later a texture). They are stored locally (and, in time, on the server) and registered
// here so the editor's prop menu, the 3D preview and the live arena all build them the
// same way as the built-in generated props.

/** One piece of a prop that is built from more than one shape, like a dish on a pole. */
export interface CustomPropPart {
  // Points are 3D vertices (x, y, z) in the prop's own space.
  points: number[][];
  depth?: number;
  color?: number;
  texture?: string;
}

export interface CustomPropDef {
  name: string;
  label: string;
  category: string;
  // Points are 3D vertices (x, y, z). Legacy props may store 2D points (x, z).
  points: number[][];
  height: number;
  color: number;
  texture?: string;
  scale?: number;
  footprint?: number;
  // How thick the outline is when it is more than a flat pane. 0 or missing means a pane.
  depth?: number;
  // Several pieces (a post and a dish); used instead of points when present.
  parts?: CustomPropPart[];
  // An imported 3D model (a Blender export) used instead of points and parts.
  model?: { url: string; format?: string; height?: number; texture?: string };
}

const CUSTOM_PROPS = new Map<string, CustomPropDef>();

export function registerCustomProp(def: CustomPropDef) {
  if (!def || !def.name) return;
  const single = Array.isArray(def.points) && def.points.length >= 3;
  const multi = Array.isArray(def.parts) && def.parts.some((p) => Array.isArray(p?.points) && p.points.length >= 3);
  const model = !!def.model?.url;
  if (!single && !multi && !model) return;
  CUSTOM_PROPS.set(def.name.toLowerCase(), { ...def, category: def.category || 'Custom', scale: def.scale ?? 1, footprint: def.footprint });
}

export function unregisterCustomProp(name: string) {
  CUSTOM_PROPS.delete(String(name).toLowerCase());
}

export function customProps(): CustomPropDef[] {
  return [...CUSTOM_PROPS.values()];
}

export function isCustomProp(name: string): boolean {
  return CUSTOM_PROPS.has(String(name).toLowerCase());
}

/**
 * Geometry for a prop outline: a flat pane, or a solid when depth is more than 1. A solid
 * copies the outline to each side of the pane and joins the two copies along every edge, so
 * a square becomes a box, a circle a cylinder and a star a star-shaped block.
 */
/** Whether the points leave a single plane, so they can make a real solid on their own. */
export function isThreeDimensional(points: number[][]): boolean {
  if (!Array.isArray(points) || points.length < 4) return false;
  const a = points[0];
  const b = points[1];
  const c = points[2];
  if (!a || !b || !c) return false;
  const abx = (b[0] ?? 0) - (a[0] ?? 0), aby = (b[1] ?? 0) - (a[1] ?? 0), abz = (b[2] ?? 0) - (a[2] ?? 0);
  const acx = (c[0] ?? 0) - (a[0] ?? 0), acy = (c[1] ?? 0) - (a[1] ?? 0), acz = (c[2] ?? 0) - (a[2] ?? 0);
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const nlen = Math.hypot(nx, ny, nz);
  if (nlen < 1e-6) return false;
  nx /= nlen; ny /= nlen; nz /= nlen;
  for (const p of points) {
    const d = ((p[0] ?? 0) - (a[0] ?? 0)) * nx + ((p[1] ?? 0) - (a[1] ?? 0)) * ny + ((p[2] ?? 0) - (a[2] ?? 0)) * nz;
    if (Math.abs(d) > 1) return true;
  }
  return false;
}

/** Simple box projection, so a texture covers a solid without stretching on one face. */
function addBoxUvs(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  if (!pos) return geo;
  const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
  const size = new THREE.Vector3();
  box.getSize(size);
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - box.min.x) / (size.x || 1);
    const y = (pos.getY(i) - box.min.y) / (size.y || 1);
    const z = (pos.getZ(i) - box.min.z) / (size.z || 1);
    const ax = nrm ? Math.abs(nrm.getX(i)) : 0;
    const ay = nrm ? Math.abs(nrm.getY(i)) : 1;
    const az = nrm ? Math.abs(nrm.getZ(i)) : 0;
    // Pick the plane the face mostly runs in: X gives (z, y), Y (x, z), Z (x, y).
    if (ax >= ay && ax >= az) { uvs[i * 2] = z; uvs[i * 2 + 1] = y; }
    else if (ay >= ax && ay >= az) { uvs[i * 2] = x; uvs[i * 2 + 1] = z; }
    else { uvs[i * 2] = x; uvs[i * 2 + 1] = y; }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/** A solid through all the points: the shape wraps the points like a shell. */
export function buildHullGeometry(points: number[][]): THREE.BufferGeometry | null {
  if (!Array.isArray(points) || points.length < 4) return null;
  try {
    const vecs = points.map((p) => new THREE.Vector3(Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0));
    const geo = new ConvexGeometry(vecs);
    if (!geo.getAttribute('position') || geo.getAttribute('position').count < 3) return null;
    geo.computeVertexNormals();
    return addBoxUvs(geo);
  } catch {
    return null;
  }
}

export function buildPointGeometry(points: number[][], depth = 0): THREE.BufferGeometry | null {
  if (!Array.isArray(points) || points.length < 3) return null;
  const pts = points.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0]);
  const count = pts.length;
  // Points in 3D space make a solid of their own (a box from its corners, a ball from its
  // surface points); a flat outline uses the panels below.
  if (isThreeDimensional(pts)) {
    const hull = buildHullGeometry(pts);
    if (hull) return hull;
  }

  // The pane's own axes: u and v run across it, n points out of it.
  const a = pts[0], b = pts[1], c = pts[2];
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const nlen = Math.hypot(nx, ny, nz) || 1;
  nx /= nlen; ny /= nlen; nz /= nlen;
  let ux = -nz, uy = 0, uz = nx;
  const ulen = Math.hypot(ux, uy, uz) || 1;
  ux /= ulen; uy /= ulen; uz /= ulen;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  const vlen = Math.hypot(vx, vy, vz) || 1;
  const vxn = vx / vlen, vyn = vy / vlen, vzn = vz / vlen;

  const us: number[] = [], vs: number[] = [];
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of pts) {
    const dx = p[0] - a[0], dy = p[1] - a[1], dz = p[2] - a[2];
    const u = dx * ux + dy * uy + dz * uz;
    const v = dx * vxn + dy * vyn + dz * vzn;
    us.push(u); vs.push(v);
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  const ru = (maxU - minU) || 1;
  const rv = (maxV - minV) || 1;
  const capUvs: number[] = [];
  us.forEach((u, i) => { capUvs.push((u - minU) / ru, (vs[i] - minV) / rv); });

  // A star and other concave outlines need a real triangulation; a fan would fold them.
  const faces: number[] = [];
  try {
    const contour = us.map((u, i) => new THREE.Vector2(u, vs[i]));
    for (const face of THREE.ShapeUtils.triangulateShape(contour, [])) faces.push(face[0], face[1], face[2]);
  } catch { /* fall back to the fan below */ }
  if (!faces.length) for (let i = 1; i < count - 1; i++) faces.push(0, i, i + 1);

  const half = depth > 1 ? depth / 2 : 0;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pushCap = (offset: number) => {
    for (const p of pts) positions.push(p[0] + nx * offset, p[1] + ny * offset, p[2] + nz * offset);
    for (const uv of capUvs) uvs.push(uv);
  };

  pushCap(half);
  for (const f of faces) indices.push(f);
  if (half > 0) {
    // The second outline, with its faces turned the other way.
    pushCap(-half);
    for (let i = 0; i < faces.length; i += 3) indices.push(count + faces[i + 2], count + faces[i + 1], count + faces[i]);
    // One quad per edge, joining the two outlines.
    let run = 0;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const u0 = run / ru;
      run += Math.hypot(us[j] - us[i], vs[j] - vs[i]);
      const u1 = run / ru;
      const start = positions.length / 3;
      positions.push(
        pts[i][0] + nx * half, pts[i][1] + ny * half, pts[i][2] + nz * half,
        pts[j][0] + nx * half, pts[j][1] + ny * half, pts[j][2] + nz * half,
        pts[j][0] - nx * half, pts[j][1] - ny * half, pts[j][2] - nz * half,
        pts[i][0] - nx * half, pts[i][1] - ny * half, pts[i][2] - nz * half,
      );
      uvs.push(u0, 0, u1, 0, u1, 1, u0, 1);
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * An imported 3D model, sized to stand on the floor at the requested height. The model's own
 * materials are swapped for plain colour materials, because the arena's light rig may not
 * reach them (the same reason the built-in props are unlit).
 */
export function buildModelGroup(model: { url: string; format?: string; height?: number; texture?: string }): THREE.Group {
  const g = group();
  g.userData.importedModel = true;
  const target = model.height && model.height > 1 ? model.height : 900;
  const fit = (root: THREE.Object3D) => {
    const loader = model.texture ? new THREE.TextureLoader() : null;
    const tex = loader ? loader.load(model.texture as string) : null;
    root.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      const src = Array.isArray(o.material) ? o.material[0] : o.material;
      const map = src?.map ?? null;
      const material = new THREE.MeshBasicMaterial({
        color: tex ? 0xffffff : (map ? 0xffffff : (src?.color ?? 0xffffff)),
        map: tex ?? map,
        side: THREE.DoubleSide,
        transparent: !!src?.transparent,
        opacity: src?.opacity ?? 1,
      });
      o.material = material;
      o.frustumCulled = false;
    });
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    box.getSize(size);
    const s = target / Math.max(1, size.y);
    root.scale.setScalar(s);
    const centre = new THREE.Vector3();
    box.getCenter(centre);
    root.position.set(-centre.x * s, -box.min.y * s, -centre.z * s);
    g.add(root);
    const pending = g.userData?.pendingSkin;
    if (pending) {
      applyPropSkin(g, pending.src, pending.tile);
      delete g.userData.pendingSkin;
    }
  };
  if (model.format === 'obj') {
    new OBJLoader().load(model.url, (obj) => { try { fit(obj); } catch (e) { console.error('fit threw', model.url, e); } }, undefined, (e) => console.warn('model load error', model.url, e));
  } else {
    new GLTFLoader().load(model.url, (gltf) => { try { fit(gltf.scene); } catch (e) { console.error('fit threw', model.url, e); } }, undefined, (e) => console.warn('model load error', model.url, e));
  }
  return g;
}

/** A material for one piece: its own colour or texture, else the prop's. */
function partMaterial(color: number, texture?: string): THREE.MeshBasicMaterial {
  if (texture) {
    const loader = new THREE.TextureLoader();
    loader.crossOrigin = 'anonymous';
    return new THREE.MeshBasicMaterial({ map: loader.load(texture), side: THREE.DoubleSide });
  }
  return new THREE.MeshBasicMaterial({ color: color ?? 0x8899aa, side: THREE.DoubleSide });
}

function buildCustomPropGroup(def: CustomPropDef): THREE.Group {
  const g = group();
  // An imported model, from Blender or another editor.
  if (def.model?.url) return buildModelGroup({ ...def.model, height: def.model.height ?? def.height });
  // A prop made of several pieces: a dish on a pole, a table with legs, a tree.
  if (Array.isArray(def.parts) && def.parts.length) {
    for (const part of def.parts) {
      if (!Array.isArray(part?.points) || part.points.length < 3) continue;
      const is3D = Array.isArray(part.points[0]) && part.points[0].length >= 3;
      if (!is3D) continue;
      const geo = buildPointGeometry(part.points, part.depth ?? 0);
      if (!geo) continue;
      g.add(new THREE.Mesh(geo, partMaterial(part.color ?? def.color, part.texture ?? def.texture)));
    }
    return g;
  }
  const pts = def.points;
  if (!Array.isArray(pts) || pts.length < 3) return g;
  const is3D = Array.isArray(pts[0]) && pts[0].length >= 3;
  const material = def.texture
    ? new THREE.MeshBasicMaterial({ map: (() => { const l = new THREE.TextureLoader(); l.crossOrigin = 'anonymous'; return l.load(def.texture as string); })(), side: THREE.DoubleSide })
    : new THREE.MeshBasicMaterial({ color: def.color ?? 0x8899aa, side: THREE.DoubleSide });
  // Points in 3D space make a solid of their own; a flat outline with a depth is a prism.
  if (is3D && isThreeDimensional(pts as number[][])) {
    const hull = buildHullGeometry(pts as number[][]);
    if (hull) { g.add(new THREE.Mesh(hull, material)); return g; }
  }
  if (is3D && (def.depth ?? 0) > 1) {
    const geo = buildPointGeometry(pts as number[][], def.depth);
    if (geo) { g.add(new THREE.Mesh(geo, material)); return g; }
  }
  if (is3D) {
    const positions = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => {
      positions[i * 3] = p[0] ?? 0;
      positions[i * 3 + 1] = p[1] ?? 0;
      positions[i * 3 + 2] = p[2] ?? 0;
    });
    // Planar UVs so a texture maps across the pane instead of collapsing to one colour.
    const uvs = new Float32Array(pts.length * 2);
    const indices: number[] = [];
    {
      const a = pts[0] ?? [0, 0, 0];
      const b = pts[1] ?? a;
      const c = pts[2] ?? a;
      const ax = (b[0] ?? 0) - (a[0] ?? 0);
      const ay = (b[1] ?? 0) - (a[1] ?? 0);
      const az = (b[2] ?? 0) - (a[2] ?? 0);
      const cx = (c[0] ?? 0) - (a[0] ?? 0);
      const cy = (c[1] ?? 0) - (a[1] ?? 0);
      const cz = (c[2] ?? 0) - (a[2] ?? 0);
      let nx = ay * cz - az * cy;
      let ny = az * cx - ax * cz;
      let nz = ax * cy - ay * cx;
      const nlen = Math.hypot(nx, ny, nz) || 1;
      nx /= nlen; ny /= nlen; nz /= nlen;
      let ux = -nz, uy = 0, uz = nx;
      const ulen = Math.hypot(ux, uy, uz) || 1;
      ux /= ulen; uy /= ulen; uz /= ulen;
      const vx = ny * uz - nz * uy;
      const vy = nz * ux - nx * uz;
      const vz = nx * uy - ny * ux;
      const vlen = Math.hypot(vx, vy, vz) || 1;
      const vxn = vx / vlen, vyn = vy / vlen, vzn = vz / vlen;
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      const us: number[] = [], vs: number[] = [];
      pts.forEach((p) => {
        const dx = (p[0] ?? 0) - (a[0] ?? 0);
        const dy = (p[1] ?? 0) - (a[1] ?? 0);
        const dz = (p[2] ?? 0) - (a[2] ?? 0);
        const u = dx * ux + dy * uy + dz * uz;
        const v = dx * vxn + dy * vyn + dz * vzn;
        us.push(u); vs.push(v);
        if (u < minU) minU = u; if (u > maxU) maxU = u;
        if (v < minV) minV = v; if (v > maxV) maxV = v;
      });
      const ru = (maxU - minU) || 1;
      const rv = (maxV - minV) || 1;
      us.forEach((u, i) => { uvs[i * 2] = (u - minU) / ru; uvs[i * 2 + 1] = (vs[i] - minV) / rv; });
      // A star and other concave outlines need a real triangulation; a fan would fold them.
      try {
        const contour = us.map((u, i) => new THREE.Vector2(u, vs[i]));
        for (const face of THREE.ShapeUtils.triangulateShape(contour, [])) {
          indices.push(face[0], face[1], face[2]);
        }
      } catch { /* fall back to the fan below */ }
    }
    if (!indices.length) for (let i = 1; i < pts.length - 1; i++) indices.push(0, i, i + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    g.add(mesh);
  } else {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
    shape.closePath();
    const mesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: Math.max(1, def.height || 400), bevelEnabled: false }),
      material,
    );
    mesh.rotation.x = Math.PI / 2;
    g.add(mesh);
  }
  return g;
}

export function isGeneratedProp(name: string): boolean {
  return byName.has(name.toLowerCase()) || CUSTOM_PROPS.has(name.toLowerCase());
}

export function buildProp(name: string, holes?: GroundHole[]): THREE.Group | null {
  const lower = name.toLowerCase();
  const custom = CUSTOM_PROPS.get(lower);
  if (custom) {
    const built = buildCustomPropGroup(custom);
    built.name = `prop-${custom.name}`;
    return built;
  }
  const def = byName.get(lower);
  if (!def) return null;
  const built = def.build(holes);
  built.name = `prop-${def.name}`;
  return built;
}

export function propDefaults(name: string): { scale: number; elevation: number; footprint: number } {
  const def = byName.get(name.toLowerCase());
  if (def) return { scale: def.scale ?? 1, elevation: def.elevation ?? 0, footprint: def.footprint ?? 0 };
  const custom = CUSTOM_PROPS.get(name.toLowerCase());
  if (custom) return { scale: custom.scale ?? 1, elevation: 0, footprint: custom.footprint ?? 0 };
  return { scale: 1, elevation: 0, footprint: 0 };
}

// Storage helpers for custom props (local, until server sync is added).
const CUSTOM_PROPS_KEY = 'robotrage.customProps';
export function loadCustomProps() {
  try {
    const raw = localStorage.getItem(CUSTOM_PROPS_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    for (const d of arr) if (d && d.name) registerCustomProp(d as CustomPropDef);
  } catch { /* ignore */ }
}

export function persistCustomProps() {
  try { localStorage.setItem(CUSTOM_PROPS_KEY, JSON.stringify(customProps())); } catch { /* ignore */ }
}

loadCustomProps();

// ---------------------------------------------------------------- prop skins
//
// A map can give one prop an image to wear: rust over a chain fence, soot up a chimney,
// moss on a roof. The image repeats over the parts that are shaded flat colour; a part
// that already has a drawn texture of its own (a chain-link panel) keeps that shape and
// takes the image's average colour, so the links stay links.

/** The skin image per repeat count, shared by every mesh that repeats it the same way. */
const skinSources = new Map<string, THREE.Texture>();
const skinTints = new Map<string, number>();
const skinTintWaiters = new Map<string, ((color: number) => void)[]>();

function skinTexture(src: string, repeat: number): THREE.Texture {
  const key = `${src}|${repeat}`;
  const cached = skinSources.get(key);
  if (cached) return cached;
  const _loader = new THREE.TextureLoader(); _loader.crossOrigin = 'anonymous'; const tex = _loader.load(src);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.NoColorSpace;
  skinSources.set(key, tex);
  return tex;
}

/** The largest side of a mesh's geometry, in world units as the prop is built. */
function meshSize(mesh: THREE.Mesh): number {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox;
  if (!box) return 0;
  const size = new THREE.Vector3();
  box.getSize(size);
  return Math.max(size.x, size.y, size.z) * Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z);
}

/**
 * The skin's average colour, for a part that keeps its own draught texture. It is read
 * once per image and brightened, so a dark, weathered image does not swallow the drawing.
 */
function skinTint(src: string, apply: (color: number) => void): void {
  const ready = skinTints.get(src);
  if (ready !== undefined) {
    apply(ready);
    return;
  }
  let waiters = skinTintWaiters.get(src);
  if (!waiters) {
    waiters = [];
    skinTintWaiters.set(src, waiters);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.addEventListener('load', () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const bright = (v: number) => Math.min(255, Math.round(v * 1.5));
      const color = (bright(r) << 16) | (bright(g) << 8) | bright(b);
      skinTints.set(src, color);
      for (const wait of skinTintWaiters.get(src) ?? []) wait(color);
      skinTintWaiters.delete(src);
    });
    img.addEventListener('error', () => skinTintWaiters.delete(src));
    img.src = src;
  }
  waiters.push(apply);
}

/**
 * Make a built prop wear `src`: the image repeats over every flat-shaded part, one repeat
 * per `tile` world units, and every part with its own drawn texture takes its colour.
 */
export function applyPropSkin(root: THREE.Object3D, src: string, tile = 400): void {
  if (!src) return;
  const imported = !!(root as any)?.userData?.importedModel;
  let hasMesh = false;
  root.traverse((node) => { if ((node as any).isMesh) hasMesh = true; });
  if (!hasMesh) {
    root.userData = root.userData || {};
    root.userData.pendingSkin = { src, tile };
    return;
  }
  const step = Math.max(60, tile);
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const repeat = Math.max(1, Math.min(8, Math.round(meshSize(mesh) / step)));
    const wear = (material: THREE.Material) => {
      const next = material.clone() as THREE.MeshBasicMaterial;
      next.userData.shared = false;
      // An imported model wears the skin as its texture: the skin replaces whatever
      // the model brought, so changing the texture in the map builder is visible.
      if (imported) {
        next.map = skinTexture(src, repeat);
        next.color.setHex(0xffffff);
        next.needsUpdate = true;
        return next;
      }
      if (next.map) {
        skinTint(src, (color) => next.color.setHex(color));
      } else {
        next.map = skinTexture(src, repeat);
        // The prop's own colour would tint the texture, so reset it to white.
        next.color.setHex(0xffffff);
        next.needsUpdate = true;
      }
      return next;
    };
    const material = mesh.material;
    mesh.material = Array.isArray(material) ? material.map(wear) : wear(material);
  });
}


// ---------------------------------------------------------------- backdrops

interface Theme {
  label: string;
  /** Sky gradient: top, horizon. */
  sky: [number, number];
  /** Silhouette colour of the distant scenery, or null for none. */
  silhouettes: number | null;
  /** Stars, light pillars, etc. */
  stars?: boolean;
  pillars?: boolean;
}

const THEMES: Record<Exclude<MapBackground, 'none'>, Theme> = {
  'city-night': { label: 'Neon city at night', sky: [0x050a18, 0x1d3f6b], silhouettes: 0x0a1322, stars: true, pillars: true },
  sunset: { label: 'Sunset skyline', sky: [0x2a1038, 0xff7a3c], silhouettes: 0x1c1220 },
  industrial: { label: 'Industrial dusk', sky: [0x141a1d, 0x5c6a63], silhouettes: 0x1a2220 },
  desert: { label: 'Desert horizon', sky: [0x2d4a6b, 0xe8b06a], silhouettes: 0x8a6238 },
  space: { label: 'Deep space', sky: [0x000004, 0x101a3a], silhouettes: null, stars: true },
  grid: { label: 'Virtual grid', sky: [0x000000, 0x0a2a44], silhouettes: null, pillars: true },
  canyon: { label: 'Canyon sunset', sky: [0x221832, 0xe09962], silhouettes: null },
  harbor: { label: 'Harbour dusk', sky: [0x0b1c2e, 0xd98a52], silhouettes: 0x122330, stars: true },
  alpine: { label: 'Alpine daylight', sky: [0x1a2c52, 0x9fc3e8], silhouettes: null },
  volcano: { label: 'Volcanic glare', sky: [0x140608, 0x9a2b16], silhouettes: null },
  arctic: { label: 'Arctic twilight', sky: [0x040b1e, 0x5fa4cf], silhouettes: null, stars: true },
  metro: { label: 'Metro evening', sky: [0x070f1d, 0x33568c], silhouettes: 0x0d1624, stars: true },
  zenith: { label: 'Grand prix night', sky: [0x060b1a, 0x2c4f86], silhouettes: null, stars: true },
};

export const BACKGROUNDS: { id: MapBackground; label: string }[] = [
  { id: 'none', label: 'None' },
  ...(Object.keys(THEMES) as Exclude<MapBackground, 'none'>[]).map((id) => ({ id, label: THEMES[id].label })),
];

/** A small deterministic generator, so a rebuilt backdrop looks the same every time. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const skyTextures = new Map<string, THREE.Texture>();

/** The sky gradient, as a texture on the inside of a huge sphere. */
function skyTexture(id: string, theme: Theme): THREE.Texture {
  let tex = skyTextures.get(id);
  if (tex) return tex;
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    const top = new THREE.Color(theme.sky[0]);
    const horizon = new THREE.Color(theme.sky[1]);
    // Above the horizon: sky. Around it: a bright band. Below it: dark ground, so the
    // arena sits on a horizon rather than floating in a coloured void.
    const ground = new THREE.Color(theme.sky[0]).multiplyScalar(0.4);
    const deep = new THREE.Color(theme.sky[0]).multiplyScalar(0.16);
    gradient.addColorStop(0, `#${top.getHexString()}`);
    gradient.addColorStop(0.34, `#${top.clone().lerp(horizon, 0.45).getHexString()}`);
    gradient.addColorStop(0.48, `#${horizon.getHexString()}`);
    gradient.addColorStop(0.53, `#${ground.getHexString()}`);
    gradient.addColorStop(1, `#${deep.getHexString()}`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 8, 256);
  }
  tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  skyTextures.set(id, tex);
  return tex;
}

/**
 * A map's backdrop: a gradient sky dome, distant silhouettes and a few lights, all just
 * outside the arena so they are inside any sane camera's far plane. Built around the
 * floor's centre at the floor's height.
 */
export function buildBackdrop(
  id: MapBackground,
  centreX: number,
  centreZ: number,
  spread = 8000,
): THREE.Group | null {
  if (id === 'none') return null;
  const theme = THEMES[id];
  if (!theme) return null;
  const g = new THREE.Group();
  g.name = 'backdrop';

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(spread * 3.4, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(id, theme), side: THREE.BackSide, depthWrite: false }),
  );
  at(g, sky, centreX, 0, centreZ);
  sky.renderOrder = -20;

  const random = seeded(id.length * 7919 + theme.sky[1]);

  if (theme.silhouettes !== null) {
    // A ring of distant blocks: a city skyline that also frames the arena.
    const count = 60;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + random() * 0.03;
      // Two rings, so some towers stand further out and read as distance, both beyond
      // the city that stands under the arena's rooftop (buildBelow).
      const radius = (i % 3 === 0 ? spread * 2.4 : spread * 1.75) + random() * spread * 0.2;
      const width = 700 + random() * 1600;
      const height = 1400 + random() * 8600;
      const shadeFar = radius > spread * 2.2;
      const tower = solidBox(
        width,
        height,
        width,
        shadeFar ? new THREE.Color(theme.silhouettes).multiplyScalar(0.7).getHex() : theme.silhouettes,
      );
      // They stand on the ground the arena's building rises from, not in mid air.
      tower.position.set(
        centreX + Math.cos(angle) * radius,
        STREET_Y + height / 2 + random() * 900,
        centreZ + Math.sin(angle) * radius,
      );
      tower.rotation.y = -angle;
      g.add(tower);
      // A narrower rooftop block or two breaks up the plain slabs.
      if (random() > 0.45) {
        const cap = solidBox(width * 0.4, 260 + random() * 700, width * 0.4, theme.silhouettes);
        cap.position.set(tower.position.x, tower.position.y + height / 2 + 130, tower.position.z);
        cap.rotation.y = -angle;
        g.add(cap);
      }
      // A few lit windows on the nearer towers.
      if (id === 'city-night' && random() > 0.55) {
        const windows = Math.max(2, Math.round(height / 900));
        for (let w = 0; w < windows; w++) {
          if (random() > 0.6) continue;
          const light = solidBox(width * 0.16, 90, 20, random() > 0.5 ? 0xffd76a : 0x35e7ff);
          light.position.set(tower.position.x, tower.position.y - height / 2 + 500 + w * 700, tower.position.z);
          light.rotation.y = -angle;
          light.translateZ(width / 2 + 14);
          g.add(light);
        }
      }
    }
  }

  if (theme.stars) {
    const count = 320;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const elevation = 0.12 + random() * 0.88;
      const radius = spread * 2.4;
      const y = Math.sin(elevation * Math.PI * 0.5) * radius;
      const horizontal = Math.cos(elevation * Math.PI * 0.5) * radius;
      positions[i * 3] = centreX + Math.cos(angle) * horizontal;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = centreZ + Math.sin(angle) * horizontal;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const stars = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ color: 0xdfefff, size: 90, sizeAttenuation: true, depthWrite: false }),
    );
    g.add(stars);
  }

  if (theme.pillars) {
    // Light pillars stand behind the skyline's front row, framing the arena rather than
    // growing out of its floor.
    const count = 24;
    const colors = [0x35e7ff, 0xff48c8, 0x9a6bff];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const radius = spread * 1.6 + random() * spread * 0.2;
      const height = 3000 + random() * 6000;
      const pillar = solidBox(220, height, 220, colors[i % colors.length]);
      pillar.position.set(
        centreX + Math.cos(angle) * radius,
        STREET_Y + height / 2,
        centreZ + Math.sin(angle) * radius,
      );
      g.add(pillar);
    }
  }

  // All skyline blocks share one vertex-coloured mesh instead of one draw call each.
  mergeOpaqueBasic(g, { side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  return g;
}

// ---------------------------------------------------------------- beneath the rooftop
//
// The arena's floor is a rooftop, so a robot that drives off its edge falls past the
// walls of the building it stood on and down to the city below. A map picks one of these
// looks with GameMap.below; everything here is built inside the sky dome, and the street
// grid matches the blocks' spacing so the roads run between them.

export interface BelowRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface BelowTheme {
  label: string;
  /** The building under the roof: its wall colour and the colour of a lit window. */
  facade: number;
  window: number;
  /** Asphalt at street level, and the blocks that stand on it. */
  street: number;
  block: number;
  /** Street lights, traffic and neon signs. */
  lights: number[];
  /** Low warehouses and chimneys rather than towers. */
  low?: boolean;
  /** No building and no city: the platform hangs over open space. */
  float?: boolean;
  /** What the ground far below is: a road grid, water or cracked lava (default road). */
  ground?: 'road' | 'water' | 'lava';
}

const BELOW: Record<Exclude<MapBelow, 'none'>, BelowTheme> = {
  plain: {
    label: 'Plain tower',
    facade: 0x39424d,
    window: 0x76838f,
    street: 0x1b2026,
    block: 0x2b333c,
    lights: [0xffd76a, 0xdfefff],
  },
  city: {
    label: 'City street',
    facade: 0x3a4450,
    window: 0xffd9a0,
    street: 0x1a1f26,
    block: 0x2e3742,
    lights: [0xffd9a0, 0xff9a4a, 0xdfefff],
  },
  neon: {
    label: 'Neon district',
    facade: 0x241d33,
    window: 0x35e7ff,
    street: 0x14101f,
    block: 0x2a2140,
    lights: [0x35e7ff, 0xff48c8, 0x9a6bff],
  },
  industrial: {
    label: 'Industrial block',
    facade: 0x4a3a30,
    window: 0xffb86a,
    street: 0x22201c,
    block: 0x3a322b,
    lights: [0xffb86a, 0xd8a72c],
    low: true,
  },
  space: {
    label: 'Floating platform',
    facade: 0x2b2f3a,
    window: 0x35e7ff,
    street: 0x05060a,
    block: 0x1b2230,
    lights: [0x35e7ff, 0x9a6bff],
    float: true,
  },
  dusk: {
    label: 'Dusk skyline',
    facade: 0x4a3550,
    window: 0xffb070,
    street: 0x241a2a,
    block: 0x3a2a42,
    lights: [0xffb070, 0xff5a7a, 0xffe0a0],
  },
  arctic: {
    label: 'Arctic station',
    facade: 0x4a6070,
    window: 0xbff0ff,
    street: 0x5a7a8c,
    block: 0x8aa4b4,
    lights: [0xbff0ff, 0xffffff],
    low: true,
    ground: 'water',
  },
  lava: {
    label: 'Lava foundry',
    facade: 0x3a2420,
    window: 0xff7a2a,
    street: 0x2a1210,
    block: 0x33201c,
    lights: [0xff7a2a, 0xffc040],
    low: true,
    ground: 'lava',
  },
  harbor: {
    label: 'Harbor docks',
    facade: 0x3a4a55,
    window: 0xffe2a0,
    street: 0x14243a,
    block: 0x2c3e4a,
    lights: [0xffe2a0, 0x66d9ff],
    low: true,
    ground: 'water',
  },
  bazaar: {
    label: 'Night bazaar',
    facade: 0x5a3a24,
    window: 0xffc24a,
    street: 0x241c18,
    block: 0x44342a,
    lights: [0xffc24a, 0xff6a3a, 0x6affc8],
    low: true,
  },
};

/** The looks the editor offers, in the order its menu shows them. */
export const BELOW_OPTIONS: { id: MapBelow; label: string }[] = [
  { id: 'none', label: 'Nothing (open drop)' },
  ...(Object.keys(BELOW) as Exclude<MapBelow, 'none'>[]).map((id) => ({ id, label: BELOW[id].label })),
];

/** How far the street is below the roof's underside, in world units. */
const BELOW_DROP = 8000;
/**
 * The street's height: the arena's floor (GROUND in mapscene, -530) less the floor slab and
 * the drop. The backdrop's skyline and light pillars stand on it too.
 */
const STREET_Y = -530 - 200 - BELOW_DROP;
/** One block and the road beside it: the street texture repeats on this grid. */
const CITY_STEP = 3000;
/** The street's size, in whole city steps, so the roads line up across its repeats. */
const CITY_SIZE = CITY_STEP * 8;
/** How many blocks out from the arena the city runs. */
const CITY_CELLS = 4;

const belowTextures = new Map<string, THREE.Texture>();
const belowUrlTextures = new Map<string, THREE.Texture>();

/** A map's own image for one of the walls, blocks or ground under the arena. */
function belowImageTexture(src: string): THREE.Texture {
  let tex = belowUrlTextures.get(src);
  if (tex) return tex;
  tex = new THREE.TextureLoader().load(src);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  belowUrlTextures.set(src, tex);
  return tex;
}

/** A tiled facade: a dark wall with a grid of windows, some of them lit. */
function facadeTexture(id: string, theme: BelowTheme): THREE.Texture {
  let tex = belowTextures.get(id);
  if (tex) return tex;
  const cells = 4;
  const size = cells * 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const hex = (color: THREE.Color) => `#${color.getHexString()}`;
    const facade = new THREE.Color(theme.facade);
    ctx.fillStyle = hex(facade);
    ctx.fillRect(0, 0, size, size);
    // A darker spandrel under each floor's windows, so the storeys read.
    ctx.fillStyle = hex(facade.clone().multiplyScalar(0.7));
    for (let r = 0; r < cells; r++) ctx.fillRect(0, r * 32 + 27, size, 5);
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        // Two windows in five are lit, and there is a pattern to them, not noise.
        const lit = (r * 7 + c * 11) % 5 < 2;
        const window = new THREE.Color(theme.window);
        ctx.fillStyle = hex(lit ? window : window.multiplyScalar(0.18));
        ctx.fillRect(c * 32 + 7, r * 32 + 7, 18, 18);
      }
    }
  }
  tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.NearestFilter;
  belowTextures.set(id, tex);
  return tex;
}

/** Scale a box's 0..1 face UVs so its facade repeats every `tile` world units. */
function tileFacade(box: THREE.BoxGeometry, width: number, height: number, depth: number, tile: number) {
  const uv = box.getAttribute('uv');
  if (!uv) return;
  const faces: [number, number][] = [
    [depth, height],
    [depth, height],
    [width, depth],
    [width, depth],
    [width, height],
    [width, height],
  ];
  for (const group of box.groups) {
    const [faceW, faceH] = faces[group.materialIndex ?? 0] ?? [width, height];
    for (let i = group.start; i < group.start + group.count; i++) {
      uv.setXY(i, uv.getX(i) * (faceW / tile), uv.getY(i) * (faceH / tile));
    }
  }
  uv.needsUpdate = true;
}

/** A windowed building block: one facade texture, tiled at a constant storey size.
 * `custom` is a map's own image for this wall or for the city blocks. */
function facadeBox(w: number, h: number, d: number, id: string, theme: BelowTheme, custom?: string): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, d);
  // One texture repeat is four windows wide and four storeys tall.
  tileFacade(geometry, w, h, d, 1600);
  const map = custom ? belowImageTexture(custom) : facadeTexture(id, theme);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
}

/**
 * The street: asphalt with a road crossing each tile, so the roads run between the blocks
 * rather than through them. The texture repeats on the same grid the blocks are placed on.
 */
function streetTexture(id: string, theme: BelowTheme): THREE.Texture {
  const key = `street:${id}`;
  let tex = belowTextures.get(key);
  if (tex) return tex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const hex = (color: number) => `#${new THREE.Color(color).getHexString()}`;
    ctx.fillStyle = hex(theme.street);
    ctx.fillRect(0, 0, 128, 128);
    if (theme.ground === 'water') {
      // Water: lighter ripples across the surface instead of roads.
      ctx.fillStyle = hex(shade(theme.street, 1.6));
      for (let i = 4; i < 128; i += 12) {
        for (let j = (i % 24 === 4 ? 0 : 8); j < 128; j += 32) ctx.fillRect(j, i, 18, 3);
      }
    } else if (theme.ground === 'lava') {
      // Lava: glowing cracks between dark rock plates.
      ctx.strokeStyle = hex(theme.lights[0]);
      ctx.lineWidth = 3;
      for (let i = 0; i < 128; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 16, 64);
        ctx.lineTo(i, 128);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(64, i + 16);
        ctx.lineTo(128, i);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = hex(shade(theme.street, 1.45));
      ctx.fillRect(48, 0, 32, 128);
      ctx.fillRect(0, 48, 128, 32);
      // Lane dashes down the middle of each road.
      ctx.fillStyle = hex(theme.lights[0]);
      for (let i = 0; i < 128; i += 32) {
        ctx.fillRect(62, i + 6, 4, 16);
        ctx.fillRect(i + 6, 62, 16, 4);
      }
      // Kerbs: a pale line along each road's edges.
      ctx.fillStyle = hex(shade(theme.street, 2.4));
      ctx.fillRect(46, 0, 2, 128);
      ctx.fillRect(80, 0, 2, 128);
      ctx.fillRect(0, 46, 128, 2);
      ctx.fillRect(0, 80, 128, 2);
    }
  }
  tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.repeat.set(CITY_SIZE / CITY_STEP, CITY_SIZE / CITY_STEP);
  belowTextures.set(key, tex);
  return tex;
}

/**
 * The building the arena's floor tops, and the city below it, or null for no drop.
 * `rect` is the floor's edge in world units, `roofY` the underside of its slab, and `holes`
 * the floor's openings (the pit and floor holes) in world x/z: the building's top is cut
 * through them so it never puts a lid under the pit.
 */
export function buildBelow(
  id: MapBelow,
  rect: BelowRect,
  roofY: number,
  holes?: BelowRect[],
  textures?: BelowTextures,
): THREE.Group | null {
  if (id === 'none') return null;
  const theme = BELOW[id];
  if (!theme) return null;
  const g = new THREE.Group();
  g.name = 'below';

  const w = rect.right - rect.left;
  const d = rect.bottom - rect.top;
  const cx = (rect.left + rect.right) / 2;
  const cz = (rect.top + rect.bottom) / 2;
  const streetY = roofY - BELOW_DROP;
  const random = seeded(id.length * 104729 + id.charCodeAt(0) * 7919);

  if (theme.float) {
    buildFloatBase(g, cx, cz, w, d, roofY, holes, random);
    mergeOpaqueBasic(g, { side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    return g;
  }

  // Four facade walls, flush with the floor's edge, running down to the street.
  // Their top sits a few units below the roof so it does not share a plane with the
  // floor's underside or the cornice above it (z-fighting under the log-depth buffer).
  const height = roofY - streetY - 6;
  const thick = 260;
  const wall = (x: number, z: number, bw: number, bd: number, custom?: string) => {
    const mesh = facadeBox(bw, height, bd, id, theme, custom);
    mesh.position.set(x, streetY + height / 2, z);
    g.add(mesh);
  };
  wall(cx, rect.top - thick / 2, w + thick * 2, thick, textures?.top);
  wall(cx, rect.bottom + thick / 2, w + thick * 2, thick, textures?.bottom);
  wall(rect.left - thick / 2, cz, thick, d, textures?.left);
  wall(rect.right + thick / 2, cz, thick, d, textures?.right);

  // A dark cornice under the roof's edge, so the roof reads as sitting on the building. The
  // pit is cut through it, or its top face would be the "lid" seen down in the pit.
  const cornice = slabWithHoles(
    { left: rect.left - 350, top: rect.top - 350, right: rect.right + 350, bottom: rect.bottom + 350 },
    240,
    roofY - 12,
    holes,
    shade(theme.facade, 0.55),
  );
  g.add(cornice);
  if (id === 'neon') {
    const plinth = slabWithHoles(
      { left: rect.left - 390, top: rect.top - 390, right: rect.right + 390, bottom: rect.bottom + 390 },
      60,
      roofY - 240,
      holes,
      theme.lights[0],
    );
    g.add(plinth);
  }

  // The street, with a larger dark skirt under it so the ground has no visible edge.
  let streetMap = streetTexture(id, theme);
  if (textures?.ground) {
    // A clone, so the ground's repeat does not change a wall that wears the same image.
    streetMap = belowImageTexture(textures.ground).clone();
    streetMap.needsUpdate = true;
    streetMap.repeat.set(CITY_SIZE / CITY_STEP, CITY_SIZE / CITY_STEP);
  }
  const street = new THREE.Mesh(
    new THREE.PlaneGeometry(CITY_SIZE, CITY_SIZE),
    new THREE.MeshBasicMaterial({ map: streetMap, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  street.rotation.x = -Math.PI / 2;
  // A couple of units below the blocks' bases, so the asphalt and the block bottoms do
  // not share a plane (z-fighting under the log-depth buffer).
  street.position.set(cx, streetY - 2, cz);
  g.add(street);
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(CITY_SIZE * 3, CITY_SIZE * 3), basic(shade(theme.street, 0.6)));
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.set(cx, streetY - 40, cz);
  g.add(skirt);

  // The city: blocks on the street grid, skipping the building's own footprint.
  for (let i = -CITY_CELLS; i <= CITY_CELLS; i++) {
    for (let j = -CITY_CELLS; j <= CITY_CELLS; j++) {
      const bx = cx + i * CITY_STEP;
      const bz = cz + j * CITY_STEP;
      if (Math.abs(i * CITY_STEP) < w / 2 + 900 && Math.abs(j * CITY_STEP) < d / 2 + 900) continue;
      const fw = 1500 + random() * 900;
      const fd = 1500 + random() * 900;
      const bh = theme.low ? 700 + random() * 1500 : 2200 + random() * 5600;
      const block = facadeBox(fw, bh, fd, id, theme, textures?.blocks);
      block.position.set(bx, streetY + bh / 2, bz);
      g.add(block);
      // A lighter roof slab, a lit plant box, then an aerial or a chimney on some of them:
      // from the roof next door these are mostly what is seen of the city below.
      const cap = solidBox(fw * 0.94, 140, fd * 0.94, shade(theme.block, 1.9));
      cap.position.set(bx, streetY + bh + 72, bz);
      g.add(cap);
      const plant = solidBox(fw * 0.34, 200, fd * 0.3, shade(theme.block, 1.45));
      plant.position.set(bx - fw * 0.2, streetY + bh + 242, bz + fd * 0.2);
      g.add(plant);
      if (theme.low && random() > 0.55) {
        const chimney = cyl(120, 160, 1200, shade(theme.block, 1.05), 10);
        at(g, chimney, bx + fw * 0.2, streetY + bh + 740, bz);
        const stripe = cyl(128, 132, 140, 0xd8a72c, 10);
        at(g, stripe, bx + fw * 0.2, streetY + bh + 1220, bz);
      } else if (random() > 0.7) {
        const mast = cyl(28, 40, 700, 0x6d7684, 6);
        at(g, mast, bx + fw * 0.25, streetY + bh + 490, bz - fd * 0.25);
        at(g, sphere(46, 0xff3b2f, 8), bx + fw * 0.25, streetY + bh + 860, bz - fd * 0.25);
      }
      // Neon signs hang on the faces turned towards the arena.
      if (id === 'neon' && random() > 0.4) {
        const sign = solidBox(80, 600 + random() * 1400, 80, theme.lights[Math.floor(random() * theme.lights.length)]);
        sign.position.set(bx - Math.sign(i) * (fw / 2 + 60), streetY + bh * 0.62, bz - Math.sign(j) * (fd / 2 + 60));
        g.add(sign);
      }
    }
  }

  // Traffic and street lights: small bright boxes along the roads.
  for (let i = 0; i < 70; i++) {
    const alongX = random() > 0.5;
    const lane = Math.round(random() * CITY_CELLS * 2) - CITY_CELLS + 0.5;
    const travel = (random() * 2 - 1) * (CITY_STEP * CITY_CELLS - 400);
    const x = alongX ? cx + travel : cx + lane * CITY_STEP;
    const z = alongX ? cz + lane * CITY_STEP : cz + travel;
    const car = solidBox(alongX ? 300 : 120, 80, alongX ? 120 : 300, theme.lights[i % theme.lights.length]);
    car.position.set(x, streetY + 60, z);
    g.add(car);
  }

  mergeOpaqueBasic(g, { side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  return g;
}

/**
 * A platform with nothing under it: a stepped hull hanging below the roof, glowing rims and
 * struts, stars and a few floating rocks, for maps set in space.
 */
function buildFloatBase(
  g: THREE.Group,
  cx: number,
  cz: number,
  w: number,
  d: number,
  roofY: number,
  holes: BelowRect[] | undefined,
  random: () => number,
) {
  const steps: [number, number, number][] = [
    [0.97, 420, 0],
    [0.84, 420, 420],
    [0.68, 560, 840],
    [0.46, 800, 1400],
    [0.26, 1500, 2200],
  ];
  steps.forEach(([scale, height, drop], i) => {
    const sw = w * scale;
    const sd = d * scale;
    // The pit is cut through every step of the hull, so it opens to the space below.
    const step = slabWithHoles(
      { left: cx - sw / 2, top: cz - sd / 2, right: cx + sw / 2, bottom: cz + sd / 2 },
      height,
      roofY - drop,
      holes,
      shade(0x2b2f3a, 0.9 - i * 0.1),
    );
    g.add(step);
  });

  // Glowing rims where the hull steps in, and a lit band around the roof itself.
  for (const [y, scale] of [
    [-500, 0.98],
    [-1400, 0.6],
  ] as [number, number][]) {
    for (const [bx, bz, bw, bd] of [
      [cx, cz - (d * scale) / 2, w * scale, 80],
      [cx, cz + (d * scale) / 2, w * scale, 80],
      [cx - (w * scale) / 2, cz, 80, d * scale],
      [cx + (w * scale) / 2, cz, 80, d * scale],
    ] as [number, number, number, number][]) {
      const rim = solidBox(bw, 60, bd, 0x35e7ff);
      rim.position.set(bx, roofY + y, bz);
      g.add(rim);
    }
  }

  // Struts reaching down from the hull, each with a glowing exhaust.
  for (const [sx, sz] of [
    [-0.3, -0.32],
    [0.3, -0.32],
    [-0.3, 0.32],
    [0.3, 0.32],
  ]) {
    at(g, cyl(120, 200, 2600, 0x39404d, 8), cx + sx * w, roofY - 2000, cz + sz * d);
    at(g, cyl(70, 110, 400, 0x35e7ff, 8), cx + sx * w, roofY - 3400, cz + sz * d);
  }

  // Stars below the platform, and a few rocks drifting past it.
  const count = 420;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = random() * Math.PI * 2;
    const elevation = -0.05 - random() * 0.95;
    const radius = 20000;
    const y = Math.sin(elevation * Math.PI * 0.5) * radius;
    const horizontal = Math.cos(elevation * Math.PI * 0.5) * radius;
    positions[i * 3] = cx + Math.cos(angle) * horizontal;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = cz + Math.sin(angle) * horizontal;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.add(
    new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ color: 0xdfefff, size: 90, sizeAttenuation: true, depthWrite: false }),
    ),
  );
  for (let i = 0; i < 10; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 3200 + random() * 9000;
    const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(200 + random() * 500, 0), basic(shade(0x5b6270, 0.9)));
    rock.position.set(cx + Math.cos(angle) * radius, roofY - 1200 - random() * 5000, cz + Math.sin(angle) * radius);
    rock.rotation.set(random() * 3, random() * 3, random() * 3);
    g.add(rock);
  }
}

/** The editor's background colour for a theme, used behind the 3D preview. */
export function backdropColor(id: MapBackground): number {
  if (id === 'none') return 0x0b0d10;
  const theme = THEMES[id];
  return theme ? theme.sky[0] : 0x0b0d10;
}
