// The twelve race track environments.
//
// Each built-in track gets its own configuration: the racing surface material, the
// surrounding outside floor (a continuous drivable area with several ground materials),
// optional water around the land, a unique kerb design, and themed scenery.
//
// The outside floor has two jobs:
//   * Visual: layered planes (water, far terrain, near apron, accent patches) plus
//     props, terrain formations and buildings, all outside the racing surface.
//   * Collision: mapFloorRects() (mapdata.ts) adds the drivable rectangle around the
//     track, so the robot can leave the road and keep driving on the surrounding
//     ground. The kerbs stop the robot by default (solidKerbs: false makes them visual
//     only); the existing fall rule still applies past the drivable edge.
//
// Map pixels are the game's own locH/locV. World units are 20 per pixel, x = (h - 1200)
// * 20 and z = (v - 200) * 20, with the ground at y = -530 (see mapscene.ts).

import * as THREE from 'three';
import { buildProp, propDefaults } from './props3d';
import { groundMaterial, glowMaterial, type KerbStyle, type SurfaceKind, type SurfaceSpec } from './racetextures';
import * as RP from './raceprops';
import { mergeTriangles } from './racebatch';
import type { GameMap, Rect } from './mapdata';
import { onSettingChange, setting } from './settings';

const GROUND = -530;
const PX = 20;
const sx = (h: number) => (h - 1200) * PX;
const sz = (v: number) => (v - 200) * PX;

// ------------------------------------------------------------------ geometry helpers

function expand(r: Rect, n: number): Rect {
  return { left: r.left - n, top: r.top - n, right: r.right + n, bottom: r.bottom + n };
}

function insideRect(r: Rect, h: number, v: number): boolean {
  return h >= r.left && h <= r.right && v >= r.top && v <= r.bottom;
}

function cornersOf(r: Rect & { rotation?: number }): [number, number][] {
  const rot = r.rotation ?? 0;
  const cx = (r.left + r.right) / 2;
  const cy = (r.top + r.bottom) / 2;
  const hw = (r.right - r.left) / 2;
  const hh = (r.bottom - r.top) / 2;
  if (!rot) return [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]];
  const rad = (rot * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(
    ([x, y]) => [cx + x * c - y * s, cy + x * s + y * c] as [number, number],
  );
}

function insideRotated(r: Rect & { rotation?: number }, h: number, v: number): boolean {
  const rot = r.rotation ?? 0;
  if (!rot) return h >= r.left && h <= r.right && v >= r.top && v <= r.bottom;
  const cx = (r.left + r.right) / 2;
  const cy = (r.top + r.bottom) / 2;
  const rad = (-rot * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = h - cx;
  const dy = v - cy;
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  return Math.abs(lx) <= (r.right - r.left) / 2 && Math.abs(ly) <= (r.bottom - r.top) / 2;
}

function boundsOf(rects: (Rect & { rotation?: number })[]): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    for (const [h, v] of cornersOf(r)) {
      if (h < left) left = h;
      if (h > right) right = h;
      if (v < top) top = v;
      if (v > bottom) bottom = v;
    }
  }
  if (!Number.isFinite(left)) return { left: 0, top: 0, right: 0, bottom: 0 };
  return { left, top, right, bottom };
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

// ------------------------------------------------------------------ environment types

export interface MoatSpec {
  kind: SurfaceKind;
  color?: number;
  tile?: number;
  level?: number;
}

export interface RaceEnvironment {
  /** The racing surface the floor pieces wear. */
  surface: SurfaceSpec;
  /** Colour of the racing slab's cut sides. */
  surfaceSide: number;
  /** Ground immediately around the track (drivable). */
  near: SurfaceSpec;
  /** Ground further out (drivable near the edge, scenery beyond). */
  far: SurfaceSpec;
  /** Patches of a second ground material on the near apron. */
  accent?: SurfaceSpec;
  /** Patches of a second ground material on the far terrain. */
  accent2?: SurfaceSpec;
  /** Map pixels the near apron extends past the track's bounding box. */
  nearWidth: number;
  /** Map pixels the drivable outside floor extends past the track's bounding box. */
  drivableMargin: number;
  /** Map pixels the visible terrain extends past the track's bounding box. */
  outerMargin: number;
  /** Water (or frozen sea) surrounding the land, for harbour and arctic. */
  moat?: MoatSpec;
  /** Border colour of the drivable floor edge. */
  edgeColor?: number;
  /** Kerb design for this track. */
  kerb: KerbStyle;
  /** Kerbs stop the robot by default; set false to make them visual only. */
  solidKerbs?: boolean;
  layout: (ctx: EnvContext) => void;
}

export interface EnvItem {
  name: string;
  /** Footprint radius in map pixels at scale 1, used to keep items off the road. */
  radius: number;
  /** Approximate height in world units (for tall/short decisions in layouts). */
  height: number;
  build: () => THREE.Group;
}

/** A prop from the generated catalogue (props3d.ts). */
export function cat(model: string, opts: { radius?: number; height?: number } = {}): EnvItem {
  const d = propDefaults(model);
  return {
    name: model,
    radius: opts.radius ?? Math.max(22, (d.footprint || 1100) / 40),
    height: opts.height ?? 700,
    build: () => buildProp(model) ?? new THREE.Group(),
  };
}

/** A custom environment prop made in raceprops.ts. */
export function mk(name: string, build: () => THREE.Group, radius: number, height = 1000): EnvItem {
  return { name, radius, height, build };
}

export interface SideOptions {
  spacing?: number;
  offset: number;
  chance?: number;
  face?: 'road' | 'along' | 'center';
  minLen?: number;
  scale?: [number, number];
  jitter?: number;
}

export interface RingOptions {
  count: number;
  margin: number;
  jitter?: number;
  scale?: [number, number];
  faceCenter?: boolean;
  yawJitter?: number;
}

export interface ScatterOptions {
  count: number;
  zone: 'near' | 'drivable' | 'outer';
  scale?: [number, number];
  margin?: [number, number];
  padRoad?: number;
}

export interface PlaceOptions {
  scale?: number;
  yaw?: number;
  elevation?: number;
}

export interface EnvContext {
  readonly map: GameMap;
  readonly core: Rect;
  readonly drivableRect: Rect;
  readonly nearRect: Rect;
  readonly outerRect: Rect;
  readonly rng: () => number;
  /** Place one item at a map position, if it fits and clears the road. */
  add(item: EnvItem, h: number, v: number, opts?: PlaceOptions): boolean;
  /** Line items along both sides of every road segment. */
  sides(items: EnvItem[], opts: SideOptions): void;
  /** Evenly space items around the track's bounding box at the given margin. */
  ring(items: EnvItem[], opts: RingOptions): void;
  /** Scatter items randomly in a zone, keeping them off the road and apart. */
  scatter(items: EnvItem[], opts: ScatterOptions): void;
  /** Thin glowing guide strips along both road edges. */
  glowSides(colors: string[], opts?: { offset?: number; width?: number; dash?: number; gap?: number }): void;
  /** A glowing lava pool on the ground (volcano terrain, outside the road). */
  lavaPools(count: number, minMargin: number, maxMargin: number, radius?: [number, number]): void;
}

// ------------------------------------------------------------------ the scene builder

const skirtMaterials = new Map<number, THREE.MeshBasicMaterial>();
function skirtMaterial(color: number): THREE.MeshBasicMaterial {
  let mat = skirtMaterials.get(color);
  if (!mat) {
    mat = materialsSharedFlag(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }), true);
    skirtMaterials.set(color, mat);
  }
  return mat;
}

/** Merge same-material ground meshes (patches) into one draw call, keeping baked UVs. */
function mergeSurfaceMeshes(meshes: THREE.Mesh[]): THREE.Mesh | null {
  if (!meshes.length) return null;
  for (const m of meshes) m.updateMatrix();
  const geometry = mergeTriangles(
    meshes.map((m) => ({ geometry: m.geometry as THREE.BufferGeometry, matrix: m.matrix.clone() })),
    { uv: true },
  );
  return new THREE.Mesh(geometry, meshes[0].material as THREE.Material);
}

function planeFor(rect: Rect, y: number, spec: SurfaceSpec): THREE.Mesh {
  const w = Math.max(1, (rect.right - rect.left) * PX);
  const d = Math.max(1, (rect.bottom - rect.top) * PX);
  const geo = new THREE.PlaneGeometry(w, d);
  const tile = Math.max(40, spec.tile ?? 800);
  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / tile), uv.getY(i) * (d / tile));
    uv.needsUpdate = true;
  }
  const mesh = new THREE.Mesh(geo, groundMaterial(spec));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(sx((rect.left + rect.right) / 2), y, sz((rect.top + rect.bottom) / 2));
  return mesh;
}

/** A textured ground slab with a dark skirt under its outer edge, so the terrain has depth. */
function slabFor(rect: Rect, topY: number, depth: number, spec: SurfaceSpec, sideColor: number): THREE.Group {
  const w = Math.max(1, (rect.right - rect.left) * PX);
  const d = Math.max(1, (rect.bottom - rect.top) * PX);
  const geo = new THREE.PlaneGeometry(w, d);
  const tile = Math.max(40, spec.tile ?? 800);
  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / tile), uv.getY(i) * (d / tile));
    uv.needsUpdate = true;
  }
  const top = new THREE.Mesh(geo, groundMaterial(spec));
  top.rotation.x = -Math.PI / 2;
  top.position.set(sx((rect.left + rect.right) / 2), topY, sz((rect.top + rect.bottom) / 2));
  // A thin dark skirt under the ground's outer edge, so the terrain has visible depth.
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(w, depth, d), skirtMaterial(sideColor));
  skirt.position.set(top.position.x, topY - depth / 2 - 2, top.position.z);
  const g = new THREE.Group();
  g.add(skirt);
  g.add(top);
  return g;
}

function materialsSharedFlag<T extends THREE.Material>(mat: T, shared: boolean): T {
  mat.userData.shared = shared;
  return mat;
}

function patchMesh(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  sides: number,
  rng: () => number,
  spec: SurfaceSpec,
  y: number,
): THREE.Mesh {
  const shape = new THREE.Shape();
  const phase = rng() * Math.PI * 2;
  for (let i = 0; i < sides; i++) {
    const a = phase + (i / sides) * Math.PI * 2;
    const wobble = 0.72 + rng() * 0.4;
    const x = Math.cos(a) * rx * wobble;
    const yy = Math.sin(a) * rz * wobble;
    if (i === 0) shape.moveTo(x, yy);
    else shape.lineTo(x, yy);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const tile = Math.max(40, spec.tile ?? 800);
  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / tile, uv.getY(i) / tile);
    uv.needsUpdate = true;
  }
  const mesh = new THREE.Mesh(geo, groundMaterial(spec));
  mesh.rotation.x = -Math.PI / 2;
  mesh.rotation.z = rng() * Math.PI * 2;
  mesh.position.set(sx(cx), y, sz(cz));
  return mesh;
}

interface Placed {
  h: number;
  v: number;
  r: number;
}

function createContext(map: GameMap, env: RaceEnvironment, group: THREE.Group, propsGroup: THREE.Group): EnvContext {
  const pieces = (map.floorPieces ?? []).filter((p) => p.right > p.left && p.bottom > p.top);
  const core = boundsOf(pieces);
  const drivableRect = expand(core, env.drivableMargin);
  const nearRect = expand(core, env.nearWidth);
  const outerRect = expand(core, env.outerMargin);
  const rng = seeded(seedOf(map.name) ^ 0x9e3779b9);
  const placed: Placed[] = [];
  const centerH = (core.left + core.right) / 2;
  const centerV = (core.top + core.bottom) / 2;

  const onRoad = (h: number, v: number, r: number) => {
    const pad = r + 7;
    for (const p of pieces) {
      const wide = { left: p.left - pad, top: p.top - pad, right: p.right + pad, bottom: p.bottom + pad, rotation: p.rotation };
      if (insideRotated(wide, h, v)) return true;
    }
    return false;
  };

  const groundYAt = (h: number, v: number) => {
    if (env.moat && !insideRect(drivableRect, h, v)) return GROUND - 14;
    if (insideRect(nearRect, h, v)) return GROUND - 3.5;
    return GROUND - 9;
  };

  const fits = (h: number, v: number, r: number, bounds: Rect, padRoad = 0) => {
    if (h - r < bounds.left || h + r > bounds.right || v - r < bounds.top || v + r > bounds.bottom) return false;
    if (onRoad(h, v, r + padRoad)) return false;
    for (const p of placed) {
      const dx = p.h - h;
      const dy = p.v - v;
      const min = (p.r + r) * 0.86;
      if (dx * dx + dy * dy < min * min) return false;
    }
    return true;
  };

  const addItem = (item: EnvItem, h: number, v: number, opts: PlaceOptions = {}, bounds = outerRect, padRoad = 0): boolean => {
    const scale = opts.scale ?? 1;
    const r = item.radius * scale;
    if (!fits(h, v, r, bounds, padRoad)) return false;
    const built = item.build();
    if (opts.scale !== undefined) built.scale.setScalar(opts.scale);
    built.position.set(sx(h), (opts.elevation ?? 0) + groundYAt(h, v), sz(v));
    built.rotation.y = THREE.MathUtils.degToRad(opts.yaw ?? 0);
    built.name = `env-${item.name}`;
    // Collected here and merged into one static mesh after the layout runs.
    propsGroup.add(built);
    placed.push({ h, v, r });
    return true;
  };

  const ctx: EnvContext = {
    map,
    core,
    drivableRect,
    nearRect,
    outerRect,
    rng,
    add: (item, h, v, opts) => addItem(item, h, v, opts),

    sides(items, opts) {
      if (!items.length) return;
      const spacing = opts.spacing ?? 700;
      const face = opts.face ?? 'road';
      const minLen = opts.minLen ?? 90;
      let pick = Math.floor(rng() * items.length);
      for (const p of pieces) {
        const rot = p.rotation ?? 0;
        const rad = (rot * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const L = p.right - p.left;
        const W = p.bottom - p.top;
        if (L < minLen) continue;
        const cx = (p.left + p.right) / 2;
        const cy = (p.top + p.bottom) / 2;
        const slots = Math.max(1, Math.floor(L / spacing));
        for (let k = 0; k < slots; k++) {
          if (rng() > (opts.chance ?? 1)) continue;
          const along = -L / 2 + ((k + 0.5) / slots) * L + (rng() - 0.5) * (opts.jitter ?? 0);
          for (const side of [1, -1]) {
            const item = items[pick % items.length];
            pick++;
            const scale = opts.scale ? opts.scale[0] + rng() * (opts.scale[1] - opts.scale[0]) : 1;
            const r = item.radius * scale;
            const beyond = W / 2 + Math.max(opts.offset, r + 9);
            const yLocal = side * beyond;
            const h = cx + along * cos - yLocal * sin;
            const v = cy + along * sin + yLocal * cos;
            let yaw: number;
            if (face === 'along') yaw = -rot;
            else if (face === 'center') yaw = (Math.atan2(centerH - h, centerV - v) * 180) / Math.PI;
            else yaw = side > 0 ? 180 - rot : -rot;
            yaw += (rng() - 0.5) * 8;
            addItem(item, h, v, { scale, yaw }, outerRect, 0);
          }
        }
      }
    },

    ring(items, opts) {
      if (!items.length) return;
      const rect = expand(core, opts.margin);
      const w = rect.right - rect.left;
      const d = rect.bottom - rect.top;
      const perim = 2 * (w + d);
      let pick = 0;
      for (let i = 0; i < opts.count; i++) {
        const item = items[pick % items.length];
        pick++;
        const t = ((i + 0.5) / opts.count) * perim + (rng() - 0.5) * (opts.jitter ?? 80);
        const tt = ((t % perim) + perim) % perim;
        let h: number;
        let v: number;
        if (tt < w) {
          h = rect.left + tt;
          v = rect.top;
        } else if (tt < w + d) {
          h = rect.right;
          v = rect.top + (tt - w);
        } else if (tt < 2 * w + d) {
          h = rect.right - (tt - w - d);
          v = rect.bottom;
        } else {
          h = rect.left;
          v = rect.bottom - (tt - 2 * w - d);
        }
        const scale = opts.scale ? opts.scale[0] + rng() * (opts.scale[1] - opts.scale[0]) : 1;
        let yaw = opts.faceCenter === false ? rng() * 360 : (Math.atan2(centerH - h, centerV - v) * 180) / Math.PI;
        yaw += (rng() - 0.5) * (opts.yawJitter ?? 16);
        // Try the ring first, then step inward a few times if the spot is taken.
        let ok = false;
        for (let step = 0; step < 4 && !ok; step++) {
          const k = 1 - step * (60 / Math.max(80, opts.margin));
          if (k <= 0.3) break;
          const ph = centerH + (h - centerH) * k;
          const pv = centerV + (v - centerV) * k;
          ok = addItem(item, ph, pv, { scale, yaw });
        }
      }
    },

    scatter(items, opts) {
      if (!items.length) return;
      const attempts = opts.count * 60;
      let done = 0;
      let pick = Math.floor(rng() * items.length);
      for (let a = 0; a < attempts && done < opts.count; a++) {
        const rect = opts.margin
          ? expand(core, opts.margin[0] + rng() * (opts.margin[1] - opts.margin[0]))
          : opts.zone === 'near' ? nearRect : opts.zone === 'drivable' ? drivableRect : outerRect;
        const h = rect.left + rng() * (rect.right - rect.left);
        const v = rect.top + rng() * (rect.bottom - rect.top);
        const item = items[pick % items.length];
        pick++;
        const scale = opts.scale ? opts.scale[0] + rng() * (opts.scale[1] - opts.scale[0]) : 1;
        const yaw = rng() * 360;
        if (addItem(item, h, v, { scale, yaw }, rect, opts.padRoad ?? 0)) done++;
      }
    },

    glowSides(colors, opts = {}) {
      const offset = opts.offset ?? 16;
      const width = opts.width ?? 1.2;
      const dash = opts.dash ?? 0;
      const gap = opts.gap ?? 0;
      // One instanced mesh per glow colour, instead of one mesh per dash.
      const batches = new Map<number, THREE.Matrix4[]>();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const euler = new THREE.Euler();
      const scale = new THREE.Vector3();
      let colorIndex = 0;
      for (const p of pieces) {
        const rot = p.rotation ?? 0;
        const rad = (rot * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const L = p.right - p.left;
        const W = p.bottom - p.top;
        const cx = (p.left + p.right) / 2;
        const cy = (p.top + p.bottom) / 2;
        for (const side of [1, -1]) {
          const color = new THREE.Color(colors[colorIndex % colors.length]);
          colorIndex++;
          const segments: [number, number][] = [];
          if (dash > 0 && gap > 0) {
            for (let s = -L / 2; s < L / 2; s += dash + gap) {
              const len = Math.min(dash, L / 2 - s);
              if (len > 4) segments.push([s + len / 2, len]);
            }
          } else {
            segments.push([0, L]);
          }
          const hex = color.getHex();
          let list = batches.get(hex);
          if (!list) {
            list = [];
            batches.set(hex, list);
          }
          for (const [mid, len] of segments) {
            const yLocal = side * (W / 2 + offset);
            // Mid point in map space, so the strip runs along the road in world x/z.
            const mh = cx + mid * cos - yLocal * sin;
            const mv = cy + mid * sin + yLocal * cos;
            pos.set(sx(mh), GROUND - 1.0, sz(mv));
            euler.set(0, -rad, 0);
            quat.setFromEuler(euler);
            scale.set(len * PX, 3, width * PX);
            list.push(new THREE.Matrix4().compose(pos, quat, scale));
          }
        }
      }
      for (const [hex, matrices] of batches) {
        if (!matrices.length) continue;
        const strips = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), glowMaterial(hex), matrices.length);
        matrices.forEach((m, i) => strips.setMatrixAt(i, m));
        strips.instanceMatrix.needsUpdate = true;
        strips.frustumCulled = false;
        strips.renderOrder = 2;
        strips.name = 'env-glow';
        group.add(strips);
      }
    },

    lavaPools(count, minMargin, maxMargin, radius = [40, 95]) {
      const spots: { h: number; v: number; r: number }[] = [];
      for (let i = 0; i < count; i++) {
        const r = radius[0] + rng() * (radius[1] - radius[0]);
        let ok = false;
        for (let a = 0; a < 30 && !ok; a++) {
          const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 1.1;
          const margin = minMargin + rng() * (maxMargin - minMargin);
          const rx = (core.right - core.left) / 2 + margin;
          const rz = (core.bottom - core.top) / 2 + margin;
          const h = centerH + Math.cos(angle) * rx;
          const v = centerV + Math.sin(angle) * rz;
          if (h - r < outerRect.left || h + r > outerRect.right || v - r < outerRect.top || v + r > outerRect.bottom) continue;
          if (onRoad(h, v, r)) continue;
          if (placed.some((p) => Math.hypot(p.h - h, p.v - v) < p.r + r)) continue;
          spots.push({ h, v, r });
          placed.push({ h, v, r });
          ok = true;
        }
      }
      if (!spots.length) return;
      const pools = new THREE.InstancedMesh(
        new THREE.CircleGeometry(PX, 18),
        groundMaterial({ kind: 'lava', tile: 900 }),
        spots.length,
      );
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      const scale = new THREE.Vector3();
      spots.forEach((spot, i) => {
        pos.set(sx(spot.h), groundYAt(spot.h, spot.v) + 2.6, sz(spot.v));
        scale.set(spot.r, spot.r, 1);
        pools.setMatrixAt(i, new THREE.Matrix4().compose(pos, quat, scale));
      });
      pools.instanceMatrix.needsUpdate = true;
      pools.frustumCulled = false;
      pools.name = 'env-lava';
      group.add(pools);
    },
  };
  return ctx;
}

function addQuay(group: THREE.Group, rect: Rect, color: number, ice: boolean) {
  const thickness = ice ? 34 : 26;
  const height = ice ? 62 : 46;
  const mat = new THREE.MeshBasicMaterial({ color });
  const l = sx(rect.left) - thickness / 2;
  const r = sx(rect.right) + thickness / 2;
  const t = sz(rect.top) - thickness / 2;
  const b = sz(rect.bottom) + thickness / 2;
  const y = GROUND - 14 + height / 2;
  // Four quay walls, each just outside the drivable floor's edge.
  const topWall = new THREE.Mesh(new THREE.BoxGeometry(r - l + thickness, height, thickness), mat);
  topWall.position.set((l + r) / 2, y, t);
  group.add(topWall);
  const bottomWall = new THREE.Mesh(new THREE.BoxGeometry(r - l + thickness, height, thickness), mat);
  bottomWall.position.set((l + r) / 2, y, b);
  group.add(bottomWall);
  const sideLen = b - t;
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(thickness, height, sideLen + thickness), mat);
  leftWall.position.set(l, y, (t + b) / 2);
  group.add(leftWall);
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(thickness, height, sideLen + thickness), mat);
  rightWall.position.set(r, y, (t + b) / 2);
  group.add(rightWall);
}

function addEdgeRim(group: THREE.Group, rect: Rect, color: number) {
  const mat = new THREE.MeshBasicMaterial({ color });
  const height = 16;
  const thickness = 30;
  const l = sx(rect.left);
  const r = sx(rect.right);
  const t = sz(rect.top);
  const b = sz(rect.bottom);
  const horizontal = (z: number, w: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w + thickness, height, thickness), mat);
    mesh.position.set((l + r) / 2, GROUND - 9 + height / 2, z);
    group.add(mesh);
  };
  horizontal(t, r - l);
  horizontal(b, r - l);
  const vertical = (x: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, height, b - t), mat);
    mesh.position.set(x, GROUND - 9 + height / 2, (t + b) / 2);
    group.add(mesh);
  };
  vertical(l);
  vertical(r);
}

// ------------------------------------------------------------------ direction arrows

// Floating hologram signs above the road show the race direction. Each is an upright
// chevron facing the driver, held clear of the road; they are separate from the road
// paint and can be hidden in Settings (raceArrows).
const ARROW_Y = GROUND + 1450;
const arrowShape = new THREE.Shape();
arrowShape.moveTo(740, 0);
arrowShape.lineTo(-680, 560);
arrowShape.lineTo(-680, 270);
arrowShape.lineTo(-40, 0);
arrowShape.lineTo(-680, -270);
arrowShape.lineTo(-680, -560);
arrowShape.closePath();
const ARROW_GEO = new THREE.ShapeGeometry(arrowShape);
const ARROW_MAT = new THREE.MeshBasicMaterial({
  color: 0xffe14d,
  transparent: true,
  opacity: 0.92,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const ARROW_GLOW_MAT = new THREE.MeshBasicMaterial({
  color: 0xffb300,
  transparent: true,
  opacity: 0.35,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
let arrowRoot: THREE.Group | null = null;
onSettingChange('raceArrows', (v) => {
  if (arrowRoot) arrowRoot.visible = v;
});
// Low graphics hides the scenery props around the track: hidden nodes cost no draw calls.
let propsRoot: THREE.Group | null = null;
onSettingChange('graphics', (v) => {
  if (propsRoot) propsRoot.visible = v === 'high';
});

/** Floating direction arrows along the longer straights, all merged into two meshes. */
export function buildRaceArrows(map: GameMap): THREE.Group | null {
  const spots: { x: number; y: number; z: number; rad: number }[] = [];
  for (const p of map.floorPieces ?? []) {
    const len = p.right - p.left;
    const width = p.bottom - p.top;
    if (len < 320 || width < 100) continue;
    const count = Math.max(1, Math.floor(len / 620));
    const cx = (p.left + p.right) / 2;
    const cy = (p.top + p.bottom) / 2;
    const rad = ((p.rotation ?? 0) * Math.PI) / 180;
    for (let k = 0; k < count; k++) {
      const along = -len / 2 + len * ((k + 0.5) / count);
      spots.push({
        x: sx(cx + Math.cos(rad) * along),
        y: ARROW_Y,
        z: sz(cy + Math.sin(rad) * along),
        rad,
      });
    }
  }
  if (!spots.length) return null;
  const matrixAt = (s: { x: number; y: number; z: number; rad: number }, scale: number, yOffset: number) => {
    const c = Math.cos(s.rad);
    const sn = Math.sin(s.rad);
    // Local X points along the race direction, local Y points up, local Z across the road.
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(c, 0, sn),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-sn, 0, c),
    );
    return basis
      .multiply(new THREE.Matrix4().makeScale(scale, scale, 1))
      .setPosition(s.x, s.y + yOffset, s.z);
  };
  const main = new THREE.Mesh(
    mergeTriangles(spots.map((s) => ({ geometry: ARROW_GEO, matrix: matrixAt(s, 1.15, 0) }))),
    ARROW_MAT,
  );
  main.name = 'race-arrows-main';
  main.renderOrder = 5;
  const glow = new THREE.Mesh(
    mergeTriangles(spots.map((s) => ({ geometry: ARROW_GEO, matrix: matrixAt(s, 1.32, 0) }))),
    ARROW_GLOW_MAT,
  );
  glow.name = 'race-arrows-glow';
  glow.renderOrder = 4;
  const group = new THREE.Group();
  group.name = 'race-arrows';
  group.add(glow, main);
  group.visible = setting('raceArrows');
  arrowRoot = group;
  return group;
}

/** Build the full environment for a built-in track: ground layers, water, patches and scenery. */
export function buildRaceEnvironment(map: GameMap, env: RaceEnvironment): THREE.Group {
  const group = new THREE.Group();
  group.name = 'race-environment';
  const propsGroup = new THREE.Group();
  propsGroup.name = 'env-props';
  group.add(propsGroup);
  const pieces = (map.floorPieces ?? []).filter((p) => p.right > p.left && p.bottom > p.top);
  const core = boundsOf(pieces);
  const drivableRect = expand(core, env.drivableMargin);
  const nearRect = expand(core, env.nearWidth);
  const outerRect = expand(core, env.outerMargin);

  const sideColor = 0x2b2f36;

  if (env.moat) {
    // Water surrounds the land; the floor only covers the drivable land rectangle.
    const waterY = GROUND - 14;
    const water = planeFor(outerRect, waterY, { kind: env.moat.kind, color: env.moat.color, tile: env.moat.tile ?? 1300 });
    water.renderOrder = -6;
    group.add(water);
    const land = slabFor(drivableRect, GROUND - 9, 60, env.far, sideColor);
    group.add(land);
  } else {
    const far = slabFor(outerRect, GROUND - 9, 60, env.far, sideColor);
    group.add(far);
  }

  const near = slabFor(nearRect, GROUND - 3.5, 8, env.near, sideColor);
  group.add(near);

  // Accent ground patches: break up flat ground with other materials (dirt, gravel,
  // rock, ice, paving). They sit on or below the apron, so nothing z-fights.
  const rng = seeded(seedOf(map.name) ^ 0x51ed270b);
  const patchBase = (cx: number, cy: number, r: number) => {
    if (cx - r < nearRect.left || cx + r > nearRect.right || cy - r < nearRect.top || cy + r > nearRect.bottom) return false;
    for (const p of pieces) {
      const wide = { left: p.left - r * 0.25, top: p.top - r * 0.25, right: p.right + r * 0.25, bottom: p.bottom + r * 0.25, rotation: p.rotation };
      if (insideRotated(wide, cx, cy)) return false;
    }
    return true;
  };
  const patchSpots: { h: number; v: number; r: number }[] = [];
  const patchOverlaps = (h: number, v: number, r: number) =>
    patchSpots.some((p) => Math.hypot(p.h - h, p.v - v) < (p.r + r) * 0.82);
  const accentPatches: THREE.Mesh[] = [];
  const accent2Patches: THREE.Mesh[] = [];
  if (env.accent) {
    let placedPatches = 0;
    for (let i = 0; i < 140 && placedPatches < 14; i++) {
      const r = 55 + rng() * 125;
      const h = nearRect.left + r + rng() * Math.max(1, nearRect.right - nearRect.left - r * 2);
      const v = nearRect.top + r + rng() * Math.max(1, nearRect.bottom - nearRect.top - r * 2);
      if (!patchBase(h, v, r) || patchOverlaps(h, v, r)) continue;
      accentPatches.push(patchMesh(h, v, r, r * (0.55 + rng() * 0.45), 9, rng, env.accent, GROUND - 2.0));
      patchSpots.push({ h, v, r });
      placedPatches++;
    }
  }
  if (env.accent2) {
    const farBounds = env.moat ? drivableRect : outerRect;
    let placedPatches = 0;
    for (let i = 0; i < 160 && placedPatches < 16; i++) {
      const r = 70 + rng() * 200;
      const h = farBounds.left + r + rng() * Math.max(1, farBounds.right - farBounds.left - r * 2);
      const v = farBounds.top + r + rng() * Math.max(1, farBounds.bottom - farBounds.top - r * 2);
      // Keep far patches in the outer band, not under the near apron.
      if (insideRect(nearRect, h, v) || patchOverlaps(h, v, r)) continue;
      let clear = true;
      for (const p of pieces) {
        const wide = { left: p.left - r * 0.2, top: p.top - r * 0.2, right: p.right + r * 0.2, bottom: p.bottom + r * 0.2, rotation: p.rotation };
        if (insideRotated(wide, h, v)) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      accent2Patches.push(patchMesh(h, v, r, r * (0.5 + rng() * 0.5), 10, rng, env.accent2, GROUND - 7.2));
      patchSpots.push({ h, v, r });
      placedPatches++;
    }
  }
  const patchBatch = mergeSurfaceMeshes(accentPatches);
  if (patchBatch) group.add(patchBatch);
  const patchBatch2 = mergeSurfaceMeshes(accent2Patches);
  if (patchBatch2) group.add(patchBatch2);

  if (env.moat) addQuay(group, drivableRect, env.edgeColor ?? 0x8d949c, env.moat.kind !== 'water');
  else {
    const rimColor = env.edgeColor !== undefined ? env.edgeColor : new THREE.Color(env.kerb.a).getHex();
    addEdgeRim(group, drivableRect, rimColor);
  }

  const ctx = createContext(map, env, group, propsGroup);
  env.layout(ctx);
  // All opaque, untextured prop parts become chunked meshes (culled by the camera frustum);
  // textured and transparent parts stay where they are.
  RP.mergeStaticProp(propsGroup);
  propsRoot = propsGroup;
  propsGroup.visible = setting('graphics') === 'high';
  const arrows = buildRaceArrows(map);
  if (arrows) group.add(arrows);
  return group;
}

// ------------------------------------------------------------------ configs for all built-in tracks

function envForTrack(_name: string, env: RaceEnvironment) {
  return env;
}

export const TRACK_ENVIRONMENTS: Record<string, RaceEnvironment> = {
  speedway: envForTrack('speedway', {
    surface: { kind: 'darkasphalt', color: 0xe2e6ec, tile: 850 },
    surfaceSide: 0x2a2e35,
    near: { kind: 'grass', color: 0xa9cf82, tile: 700 },
    far: { kind: 'grass', color: 0x78965f, tile: 1000 },
    accent: { kind: 'dirt', color: 0xcaa87a, tile: 620 },
    accent2: { kind: 'gravel', color: 0xbbb3a5, tile: 820 },
    nearWidth: 270,
    drivableMargin: 430,
    outerMargin: 1200,
    edgeColor: 0x40464e,
    kerb: { pattern: 'blocks', a: '#ffd400', b: '#161a22', glow: '#ff3b30' },
    layout: (ctx) => {
      const gs = mk('grandstand', () => RP.grandstand({ length: 2500, seatColor: 0x2f6fd6, accent: 0xffd23f }), 78, 1300);
      const gs2 = mk('grandstand-2', () => RP.grandstand({ length: 2000, seatColor: 0xe23b3b, accent: 0xffffff }), 64, 1200);
      const pit = mk('pit', () => RP.pitBuilding({ length: 2600, accent: 0xffd400 }), 78, 900);
      const barrier = cat('barrier', { radius: 10 });
      const billboard = cat('billboard', { radius: 34 });
      const flood = cat('floodlight', { radius: 20 });
      const tire = cat('tire-stack', { radius: 18 });
      const cone = cat('traffic-cones', { radius: 14 });
      const gen = cat('generator', { radius: 24 });
      ctx.sides([gs, gs2], { spacing: 1500, offset: 150, chance: 0.4, minLen: 500, face: 'road' });
      ctx.sides([pit], { spacing: 2800, offset: 170, chance: 0.38, minLen: 700, face: 'road' });
      ctx.sides([barrier], { spacing: 340, offset: 22, chance: 0.78, face: 'along' });
      ctx.sides([billboard, flood], { spacing: 1050, offset: 62, chance: 0.34, face: 'road' });
      ctx.sides([tire, cone], { spacing: 780, offset: 42, chance: 0.42, face: 'road' });
      ctx.sides([gen], { spacing: 1900, offset: 58, chance: 0.3, face: 'along' });
      ctx.scatter([cat('palm-tree', { radius: 20 }), cat('pine-tree', { radius: 20 }), mk('tree', () => RP.tree(0x3f8a3d, 0x6b4a2f, 1), 24, 900), cat('shrub', { radius: 18 })], { count: 26, zone: 'drivable', scale: [0.8, 1.15] });
      ctx.scatter([cat('shrub', { radius: 18 }), mk('tree', () => RP.tree(0x3d7a3b, 0x5c3f28, 2), 24, 900)], { count: 14, zone: 'outer', margin: [520, 760] });
      ctx.ring([flood], { count: 12, margin: 860, scale: [0.9, 1.1] });
    },
  }),

  neon: envForTrack('neon', {
    surface: { kind: 'darkasphalt', color: 0x9aa2ba, tile: 780 },
    surfaceSide: 0x1e2230,
    near: { kind: 'concrete', color: 0x545b6a, tile: 600 },
    far: { kind: 'neonfloor', tile: 820 },
    accent: { kind: 'neonpanel', color: 0xb8bdd4, tile: 420 },
    accent2: { kind: 'neonfloor', tile: 620 },
    nearWidth: 250,
    drivableMargin: 400,
    outerMargin: 1150,
    edgeColor: 0x2e6f8f,
    kerb: { pattern: 'neon', a: '#00f0ff', b: '#ff2bd6', glow: '#b388ff' },
    layout: (ctx) => {
      const pylon = cat('neon-pylon', { radius: 22 });
      const holo = cat('hologram', { radius: 24 });
      const arch = cat('neon-arch', { radius: 44 });
      const portal = cat('portal-ring', { radius: 42 });
      const billboard = cat('billboard', { radius: 34 });
      const towerA = mk('neon-tower-a', () => RP.neonTower({ width: 1400, height: 5600, accent: 0x00f0ff, glow: 0xff2bd6 }), 48, 5600);
      const towerB = mk('neon-tower-b', () => RP.neonTower({ width: 1500, height: 4200, accent: 0xff2bd6, glow: 0x9a6bff }), 50, 4200);
      const towerC = mk('neon-tower-c', () => RP.neonTower({ width: 1200, height: 6800, accent: 0x9a6bff, glow: 0x00f0ff }), 44, 6800);
      ctx.sides([pylon, holo], { spacing: 560, offset: 58, chance: 0.55, face: 'road' });
      ctx.sides([arch, portal], { spacing: 1750, offset: 105, chance: 0.42, face: 'along' });
      ctx.sides([billboard], { spacing: 1150, offset: 68, chance: 0.4, face: 'road' });
      ctx.sides([cat('barrier', { radius: 10 })], { spacing: 380, offset: 22, chance: 0.65, face: 'along' });
      ctx.glowSides(['#00f0ff', '#ff2bd6'], { offset: 13, width: 1.1, dash: 26, gap: 14 });
      ctx.glowSides(['#9a6bff'], { offset: 20, width: 0.7 });
      ctx.scatter([pylon, cat('crystal-cluster', { radius: 20 }), cat('hologram', { radius: 24 })], { count: 12, zone: 'drivable' });
      ctx.ring([towerA, towerB, towerC], { count: 11, margin: 760, scale: [0.85, 1.15], jitter: 130 });
      ctx.ring([towerA, towerC], { count: 8, margin: 1010, scale: [1, 1.35], jitter: 120 });
    },
  }),

  canyon: envForTrack('canyon', {
    surface: { kind: 'lightasphalt', color: 0xddbb90, tile: 950 },
    surfaceSide: 0x5c3f2b,
    near: { kind: 'dirt', color: 0xb47d52, tile: 640 },
    far: { kind: 'rock', color: 0x9c6c4a, tile: 900 },
    accent: { kind: 'gravel', color: 0xcdb089, tile: 640 },
    accent2: { kind: 'drygrass', color: 0xbaa268, tile: 720 },
    nearWidth: 230,
    drivableMargin: 380,
    outerMargin: 1350,
    edgeColor: 0x6b4a32,
    kerb: { pattern: 'chevrons', a: '#ffb347', b: '#5a2d1a', glow: '#ffe0a3' },
    layout: (ctx) => {
      const rock = cat('rock-cluster', { radius: 24 });
      const boulder = cat('boulder', { radius: 20 });
      const dead = cat('dead-tree', { radius: 20 });
      const shrub = cat('shrub', { radius: 16 });
      const barrier = cat('barrier', { radius: 10 });
      const palm = cat('palm-tree', { radius: 20 });
      const mesa = (seed: number, color: number, h: number) =>
        mk('mesa', () => RP.cliff({ radius: 1500, height: h, color, seed, topRadius: 900 }), 82, h);
      const mount = (seed: number, color: number, h: number) =>
        mk('canyon-mountain', () => RP.mountain({ radius: 3300, height: h, color, seed, peaks: 2 }), 140, h);
      ctx.sides([rock, boulder], { spacing: 720, offset: 62, chance: 0.44, face: 'center' });
      ctx.sides([barrier], { spacing: 560, offset: 22, chance: 0.48, face: 'along' });
      ctx.sides([dead, palm], { spacing: 1150, offset: 58, chance: 0.34, face: 'road' });
      ctx.scatter([shrub, boulder, dead, rock], { count: 30, zone: 'drivable', scale: [0.8, 1.3] });
      ctx.ring([mesa(1, 0xb0764b, 2300), mesa(2, 0xa4693f, 2900), mesa(3, 0xb98052, 1900)], { count: 12, margin: 790, scale: [0.8, 1.35], jitter: 150 });
      ctx.ring([mount(4, 0xa2704b, 4300), mount(5, 0x8f5c3c, 3600)], { count: 7, margin: 1120, scale: [0.85, 1.2], jitter: 140 });
    },
  }),

  harbor: envForTrack('harbor', {
    surface: { kind: 'asphalt', color: 0xa7adb4, tile: 900 },
    surfaceSide: 0x424850,
    near: { kind: 'concrete', color: 0xb0b7bf, tile: 650 },
    far: { kind: 'concrete', color: 0x8c939b, tile: 820 },
    accent: { kind: 'gravel', color: 0xb9b2a5, tile: 700 },
    accent2: { kind: 'metal', color: 0xa4adb7, tile: 700 },
    nearWidth: 230,
    drivableMargin: 450,
    outerMargin: 1400,
    moat: { kind: 'water', tile: 1400 },
    edgeColor: 0x9aa1a9,
    kerb: { pattern: 'stripes', a: '#f5f7fa', b: '#0e5a8a', glow: '#ffd23f' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const container = cat('container', { radius: 42 });
      const barrel = cat('barrel-cluster', { radius: 24 });
      const flood = cat('floodlight', { radius: 20 });
      const billboard = cat('billboard', { radius: 34 });
      const crate = cat('crate-stack', { radius: 26 });
      const pallet = cat('pallet-stack', { radius: 22 });
      const dumpster = cat('dumpster', { radius: 24 });
      const bollard = mk('bollard', () => RP.streetLight(0xffe27a, 0x3b4650, 420), 12, 420);
      const crane = mk('crane', () => RP.crane(0xf2b632, 0x1e5f8a), 86, 3100);
      const warehouse = mk('warehouse', () => RP.warehouse({ width: 2500, height: 800, color: 0x8595a1, accent: 0x1f8fc4 }), 74, 800);
      const tank = mk('tank', () => RP.storageTank(520, 1300, 0xc8cdd3), 34, 1500);
      ctx.sides([barrier, bollard], { spacing: 330, offset: 22, chance: 0.66, face: 'along' });
      ctx.sides([container, crate], { spacing: 760, offset: 78, chance: 0.5, face: 'along' });
      ctx.sides([barrel, pallet, dumpster], { spacing: 950, offset: 50, chance: 0.4, face: 'road' });
      ctx.sides([flood, billboard], { spacing: 1050, offset: 64, chance: 0.38, face: 'road' });
      ctx.ring([crane], { count: 5, margin: 335, scale: [0.9, 1.1], jitter: 120 });
      ctx.ring([warehouse, tank], { count: 7, margin: 365, scale: [0.8, 1.1], jitter: 100 });
      ctx.scatter([container, barrel, crate, pallet, dumpster], { count: 20, zone: 'drivable', scale: [0.8, 1.1] });
      ctx.scatter([cat('water-tower', { radius: 34 }), cat('generator', { radius: 24 })], { count: 5, zone: 'drivable' });
      ctx.ring([mk('seagull-marker', () => RP.streetLight(0xff6a3d, 0x40505c, 700), 14, 700)], { count: 5, margin: 465, scale: [1, 1] });
    },
  }),

  alpine: envForTrack('alpine', {
    surface: { kind: 'asphalt', color: 0xaeb8c2, tile: 950 },
    surfaceSide: 0x3c434c,
    near: { kind: 'grass', color: 0x8fb06f, tile: 650 },
    far: { kind: 'rock', color: 0x8f96a0, tile: 900 },
    accent: { kind: 'rock', color: 0x9aa2ab, tile: 760 },
    accent2: { kind: 'snow', color: 0xeaf2fa, tile: 880 },
    nearWidth: 240,
    drivableMargin: 390,
    outerMargin: 1400,
    edgeColor: 0x535c68,
    kerb: { pattern: 'panels', a: '#e63946', b: '#f1faee', glow: '#4ea8de' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const pine = cat('pine-tree', { radius: 20 });
      const crystal = cat('crystal-cluster', { radius: 22 });
      const rock = cat('rock-cluster', { radius: 24 });
      const boulder = cat('boulder', { radius: 20 });
      const shrub = cat('shrub', { radius: 16 });
      const dead = cat('dead-tree', { radius: 20 });
      const mount = (seed: number, h: number) =>
        mk('alpine-mountain', () => RP.mountain({ radius: 3800, height: h, color: 0x6e7886, snow: 0xf4f8fc, snowLine: 0.48, seed, peaks: 2 }), 150, h);
      ctx.sides([barrier], { spacing: 420, offset: 22, chance: 0.55, face: 'along' });
      ctx.sides([pine, rock], { spacing: 520, offset: 66, chance: 0.55, face: 'center', scale: [0.85, 1.2] });
      ctx.sides([crystal, boulder, dead], { spacing: 1050, offset: 56, chance: 0.36, face: 'road' });
      ctx.scatter([pine, shrub, boulder, rock, crystal], { count: 34, zone: 'drivable', scale: [0.8, 1.25] });
      ctx.ring([mount(1, 4800), mount(2, 3900), mount(3, 5400)], { count: 10, margin: 1090, scale: [0.85, 1.2], jitter: 140 });
      ctx.scatter([pine, cat('rock-cluster', { radius: 24 })], { count: 16, zone: 'outer', margin: [520, 900], scale: [0.9, 1.4] });
    },
  }),

  desert: envForTrack('desert', {
    surface: { kind: 'lightasphalt', color: 0xe1c291, tile: 1000 },
    surfaceSide: 0x6f5538,
    near: { kind: 'sand', color: 0xe6cd9e, tile: 700 },
    far: { kind: 'sand', color: 0xd2ad75, tile: 980 },
    accent: { kind: 'gravel', color: 0xccb590, tile: 660 },
    accent2: { kind: 'drygrass', color: 0xb9a36b, tile: 760 },
    nearWidth: 250,
    drivableMargin: 430,
    outerMargin: 1350,
    edgeColor: 0x9c7a4d,
    kerb: { pattern: 'dashes', a: '#ff8c1a', b: '#3a2410', glow: '#ffd766' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const palm = cat('palm-tree', { radius: 20 });
      const dead = cat('dead-tree', { radius: 20 });
      const boulder = cat('boulder', { radius: 20 });
      const rock = cat('rock-cluster', { radius: 24 });
      const shrub = cat('shrub', { radius: 16 });
      const tire = cat('tire-stack', { radius: 18 });
      const dune = (seed: number, color: number) =>
        mk('dune', () => RP.dune(2300, 620, color, seed), 115, 620);
      const sandstone = (seed: number, h: number) =>
        mk('sandstone', () => RP.cliff({ radius: 1450, height: h, color: 0xc49062, seed, topRadius: 880 }), 80, h);
      const mount = (seed: number) =>
        mk('desert-mountain', () => RP.mountain({ radius: 3200, height: 3200, color: 0xb58960, seed, peaks: 2 }), 135, 3200);
      ctx.sides([barrier], { spacing: 620, offset: 22, chance: 0.34, face: 'along' });
      ctx.sides([palm, dead], { spacing: 640, offset: 62, chance: 0.46, face: 'road' });
      ctx.sides([boulder, rock, tire], { spacing: 880, offset: 52, chance: 0.38, face: 'center' });
      ctx.sides([cat('billboard', { radius: 34 })], { spacing: 1550, offset: 68, chance: 0.3, face: 'road' });
      ctx.scatter([shrub, boulder, palm, rock, dead], { count: 32, zone: 'drivable', scale: [0.8, 1.25] });
      ctx.ring([dune(1, 0xdcb982), dune(2, 0xd2a973), dune(3, 0xe2c390)], { count: 10, margin: 820, scale: [0.85, 1.35], jitter: 150 });
      ctx.ring([sandstone(2, 2400), sandstone(3, 1800)], { count: 10, margin: 1050, scale: [0.8, 1.3], jitter: 140 });
      ctx.ring([mount(4), mount(5)], { count: 6, margin: 1190, scale: [0.8, 1.1], jitter: 120 });
    },
  }),

  volcano: envForTrack('volcano', {
    surface: { kind: 'darkasphalt', color: 0x787880, tile: 900 },
    surfaceSide: 0x1c1918,
    near: { kind: 'ash', color: 0x615b57, tile: 620 },
    far: { kind: 'volcanicrock', tile: 840 },
    accent: { kind: 'volcanicrock', tile: 700 },
    accent2: { kind: 'ash', color: 0x4e4946, tile: 700 },
    nearWidth: 230,
    drivableMargin: 380,
    outerMargin: 1300,
    edgeColor: 0x5a2c1d,
    kerb: { pattern: 'glow', a: '#ff5722', b: '#141414', glow: '#ffb300' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const rock = cat('rock-cluster', { radius: 24 });
      const boulder = cat('boulder', { radius: 20 });
      const dead = cat('dead-tree', { radius: 20 });
      const gen = cat('generator', { radius: 24 });
      const container = cat('container', { radius: 42 });
      const flood = cat('floodlight', { radius: 20 });
      const volcano = (seed: number, radius: number, h: number) =>
        mk('volcano', () => RP.volcano({ radius, height: h, color: 0x3b312e, lava: 0xff6a1a, seed }), Math.round(radius / 20), h);
      const basalt = (seed: number, h: number) =>
        mk('basalt-cliff', () => RP.cliff({ radius: 1450, height: h, color: 0x3b3330, seed, topRadius: 760 }), 78, h);
      const mount = (seed: number, h: number) =>
        mk('basalt-mountain', () => RP.mountain({ radius: 3300, height: h, color: 0x403633, seed, peaks: 2 }), 140, h);
      ctx.sides([barrier], { spacing: 480, offset: 22, chance: 0.55, face: 'along' });
      ctx.sides([rock, boulder], { spacing: 680, offset: 56, chance: 0.46, face: 'center' });
      ctx.sides([dead], { spacing: 1150, offset: 58, chance: 0.34, face: 'road' });
      ctx.sides([flood, gen, container], { spacing: 1400, offset: 68, chance: 0.32, face: 'along' });
      ctx.scatter([rock, boulder, dead], { count: 26, zone: 'drivable', scale: [0.8, 1.3] });
      ctx.lavaPools(9, 660, 1150, [45, 115]);
      ctx.ring([volcano(1, 4300, 4800), volcano(2, 3000, 3100)], { count: 3, margin: 1010, scale: [0.8, 1.05], jitter: 150 });
      ctx.ring([basalt(3, 2200), basalt(4, 2700)], { count: 12, margin: 720, scale: [0.8, 1.3], jitter: 140 });
      ctx.ring([mount(5, 4200), mount(6, 3500)], { count: 6, margin: 1130, scale: [0.8, 1.15], jitter: 120 });
    },
  }),

  arctic: envForTrack('arctic', {
    surface: { kind: 'ice', color: 0xc6d6e8, tile: 950 },
    surfaceSide: 0x4c5a6e,
    near: { kind: 'snow', color: 0xf2f7fc, tile: 700 },
    far: { kind: 'snow', color: 0xdbe7f4, tile: 1000 },
    accent: { kind: 'ice', color: 0xc2e4ff, tile: 700 },
    accent2: { kind: 'rock', color: 0x88929e, tile: 780 },
    nearWidth: 250,
    drivableMargin: 420,
    outerMargin: 1450,
    moat: { kind: 'water', color: 0x7fb6d8, tile: 1500 },
    edgeColor: 0xcfe6f5,
    kerb: { pattern: 'chevrons', a: '#ff8a00', b: '#ffffff', glow: '#00d4ff' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const pine = cat('pine-tree', { radius: 20 });
      const crystal = cat('crystal-cluster', { radius: 22 });
      const boulder = cat('boulder', { radius: 20 });
      const rock = cat('rock-cluster', { radius: 24 });
      const radar = cat('radar-tower', { radius: 30 });
      const dish = cat('satellite-dish', { radius: 24 });
      const flood = cat('floodlight', { radius: 20 });
      const iceberg = (seed: number, r: number, h: number) =>
        mk('iceberg', () => RP.iceberg(r, h, seed), Math.round(r * 0.8 / 20), h);
      const mount = (seed: number, h: number) =>
        mk('arctic-mountain', () => RP.mountain({ radius: 3600, height: h, color: 0x8fa3b8, snow: 0xffffff, snowLine: 0.34, seed, peaks: 2 }), 150, h);
      ctx.sides([barrier, flood], { spacing: 480, offset: 22, chance: 0.58, face: 'along' });
      ctx.sides([pine, crystal], { spacing: 540, offset: 58, chance: 0.5, face: 'center', scale: [0.8, 1.2] });
      ctx.sides([boulder, rock], { spacing: 820, offset: 44, chance: 0.42, face: 'center' });
      ctx.sides([radar, dish], { spacing: 2100, offset: 68, chance: 0.3, face: 'road' });
      ctx.scatter([pine, crystal, boulder, rock, cat('shrub', { radius: 16 })], { count: 32, zone: 'drivable', scale: [0.8, 1.25] });
      ctx.ring([iceberg(1, 1300, 1600), iceberg(2, 1800, 2300), iceberg(3, 1000, 1200)], { count: 12, margin: 760, scale: [0.8, 1.35], jitter: 140 });
      ctx.ring([mount(4, 4600), mount(5, 3600), mount(6, 5200)], { count: 9, margin: 1120, scale: [0.85, 1.2], jitter: 140 });
    },
  }),

  metro: envForTrack('metro', {
    surface: { kind: 'asphalt', color: 0x7f858e, tile: 900 },
    surfaceSide: 0x2f343c,
    near: { kind: 'sidewalk', color: 0x9ea4ac, tile: 600 },
    far: { kind: 'concrete', color: 0x5d636c, tile: 850 },
    accent: { kind: 'asphalt', color: 0x6f757e, tile: 760 },
    accent2: { kind: 'sidewalk', color: 0x8f959d, tile: 660 },
    nearWidth: 240,
    drivableMargin: 390,
    outerMargin: 1280,
    edgeColor: 0x3f4750,
    kerb: { pattern: 'blocks', a: '#2b6cff', b: '#eef2f7', glow: '#00f0ff' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const lamp = mk('streetlight', () => RP.streetLight(0xbfe9ff, 0x3d4651, 1150), 14, 1150);
      const billboard = cat('billboard', { radius: 34 });
      const holo = cat('hologram', { radius: 24 });
      const pylon = cat('neon-pylon', { radius: 22 });
      const cone = cat('traffic-cones', { radius: 14 });
      const dumpster = cat('dumpster', { radius: 24 });
      const tower = (w: number, h: number, color: number, glow: number, accent: number) =>
        mk('city-tower', () => RP.cityTower({ width: w, height: h, color, glow, accent }), Math.round(w / 40) + 10, h);
      ctx.sides([barrier], { spacing: 520, offset: 22, chance: 0.36, face: 'along' });
      ctx.sides([lamp, pylon], { spacing: 500, offset: 46, chance: 0.58, face: 'road' });
      ctx.sides([billboard, holo], { spacing: 1000, offset: 66, chance: 0.42, face: 'road' });
      ctx.sides([cone, dumpster], { spacing: 1100, offset: 40, chance: 0.26, face: 'along' });
      ctx.glowSides(['#00f0ff'], { offset: 24, width: 0.8, dash: 40, gap: 22 });
      ctx.scatter([cone, dumpster, cat('neon-pylon', { radius: 22 })], { count: 12, zone: 'drivable' });
      ctx.ring([
        tower(1300, 4200, 0x27354a, 0x8fd6ff, 0x35e7ff),
        tower(1500, 5600, 0x2b3042, 0xffd98a, 0xff4fd8),
        tower(1200, 3400, 0x303a4c, 0x9fe6ff, 0x00f0ff),
      ], { count: 13, margin: 760, scale: [0.8, 1.2], jitter: 130 });
      ctx.ring([
        tower(1700, 6800, 0x202a3c, 0xa9dcff, 0x6a7cff),
        tower(1500, 5200, 0x28324a, 0xffe0a0, 0xff5ad0),
      ], { count: 9, margin: 1040, scale: [0.9, 1.25], jitter: 120 });
    },
  }),

  industrial: envForTrack('industrial', {
    surface: { kind: 'asphalt', color: 0x9da3a8, tile: 900 },
    surfaceSide: 0x33383e,
    near: { kind: 'concrete', color: 0x9aa0a7, tile: 650 },
    far: { kind: 'metal', color: 0x8c9299, tile: 800 },
    accent: { kind: 'gravel', color: 0xa8a59e, tile: 700 },
    accent2: { kind: 'rustmetal', color: 0x9a8a7d, tile: 760 },
    nearWidth: 240,
    drivableMargin: 400,
    outerMargin: 1350,
    edgeColor: 0x5b5f63,
    kerb: { pattern: 'panels', a: '#f5c518', b: '#1f1f1f', glow: '#ff7a00' },
    layout: (ctx) => {
      const barrier = cat('barrier', { radius: 10 });
      const container = cat('container', { radius: 42 });
      const gen = cat('generator', { radius: 24 });
      const barrel = cat('barrel-cluster', { radius: 24 });
      const pipe = cat('pipe-stack', { radius: 28 });
      const flood = cat('floodlight', { radius: 20 });
      const pallet = cat('pallet-stack', { radius: 22 });
      const dumpster = cat('dumpster', { radius: 24 });
      const crate = cat('crate-stack', { radius: 26 });
      const factory = (seed: number) =>
        mk('factory', () => RP.factory({ width: 2800, height: 1400 + seed * 150, color: seed % 2 === 0 ? 0x6f7880 : 0x77808a, accent: 0xd8a72c, roof: 0x38414a }), 90, 2200);
      const warehouse = mk('warehouse', () => RP.warehouse({ width: 2500, height: 800, color: 0x8b98a3, accent: 0xf5c518 }), 74, 800);
      const tank = mk('tank', () => RP.storageTank(560, 1400, 0xbfc5cb), 36, 1600);
      ctx.sides([barrier], { spacing: 360, offset: 22, chance: 0.65, face: 'along' });
      ctx.sides([container, crate, pipe], { spacing: 660, offset: 82, chance: 0.5, face: 'along' });
      ctx.sides([gen, barrel, pallet, dumpster], { spacing: 860, offset: 52, chance: 0.42, face: 'road' });
      ctx.sides([flood], { spacing: 800, offset: 58, chance: 0.45, face: 'road' });
      ctx.scatter([container, barrel, crate, pallet, dumpster, gen], { count: 22, zone: 'drivable', scale: [0.85, 1.1] });
      ctx.ring([factory(1), factory(2)], { count: 6, margin: 880, scale: [0.85, 1.15], jitter: 130 });
      ctx.ring([warehouse, tank], { count: 8, margin: 720, scale: [0.8, 1.15], jitter: 110 });
      ctx.ring([cat('water-tower', { radius: 34 })], { count: 4, margin: 990, scale: [0.9, 1.2] });
    },
  }),

  zenith: envForTrack('zenith', {
    surface: { kind: 'darkasphalt', color: 0xf2f4f8, tile: 820 },
    surfaceSide: 0x242a33,
    near: { kind: 'grass', color: 0x9bcb83, tile: 650 },
    far: { kind: 'concrete', color: 0xc8cdd3, tile: 900 },
    accent: { kind: 'sidewalk', color: 0xc4c9cf, tile: 700 },
    accent2: { kind: 'gravel', color: 0xb9b3a5, tile: 820 },
    nearWidth: 260,
    drivableMargin: 410,
    outerMargin: 1400,
    edgeColor: 0x6b7a76,
    kerb: { pattern: 'glow', a: '#00e0c6', b: '#ffffff', glow: '#ffd166' },
    layout: (ctx) => {
      const gs = mk('grandstand', () => RP.grandstand({ length: 2800, seatColor: 0x0e7c74, accent: 0xffd166, roof: 0x232b36, color: 0xd7dce2 }), 86, 1400);
      const gs2 = mk('grandstand-2', () => RP.grandstand({ length: 2200, seatColor: 0x225577, accent: 0xf2f2f2, roof: 0x1f2731, color: 0xcdd3da }), 70, 1250);
      const pit = mk('pit', () => RP.pitBuilding({ length: 2800, accent: 0xffd166, color: 0xdfe3e8, roof: 0x2b3440 }), 86, 950);
      const barrier = cat('barrier', { radius: 10 });
      const lamp = mk('premium-light', () => RP.streetLight(0xfff0c0, 0x3d4650, 1300, true), 16, 1300);
      const billboard = cat('billboard', { radius: 34 });
      const flood = cat('floodlight', { radius: 20 });
      const tree = mk('tree', () => RP.tree(0x4c9a4a, 0x6b4a2f, 3), 26, 900);
      const pine = cat('pine-tree', { radius: 20 });
      const palm = cat('palm-tree', { radius: 20 });
      const shrub = cat('shrub', { radius: 16 });
      const tower = (w: number, h: number) => mk('skyline-tower', () => RP.cityTower({ width: w, height: h, color: 0x263247, glow: 0xffe1a6, accent: 0xffd166 }), Math.round(w / 40) + 10, h);
      ctx.sides([gs, gs2], { spacing: 1650, offset: 160, chance: 0.42, minLen: 500, face: 'road' });
      ctx.sides([pit], { spacing: 3000, offset: 180, chance: 0.4, minLen: 700, face: 'road' });
      ctx.sides([barrier], { spacing: 330, offset: 22, chance: 0.72, face: 'along' });
      ctx.sides([lamp, flood], { spacing: 520, offset: 56, chance: 0.55, face: 'road' });
      ctx.sides([billboard], { spacing: 1150, offset: 68, chance: 0.36, face: 'road' });
      ctx.scatter([tree, pine, palm, shrub], { count: 36, zone: 'drivable', scale: [0.8, 1.2] });
      ctx.scatter([cat('monument', { radius: 26 }), cat('statue', { radius: 22 })], { count: 4, zone: 'drivable', padRoad: 12 });
      ctx.ring([tower(1500, 4600), tower(1300, 3600)], { count: 8, margin: 1080, scale: [0.85, 1.15], jitter: 130 });
    },
  }),

  'temple of speed': envForTrack('temple of speed', {
    surface: { kind: 'asphalt', color: 0xc2c7cc, tile: 900 },
    surfaceSide: 0x343a42,
    near: { kind: 'grass', color: 0x8fbc7c, tile: 680 },
    far: { kind: 'grass', color: 0x6d9565, tile: 1000 },
    accent: { kind: 'gravel', color: 0xcec2ae, tile: 640 },
    accent2: { kind: 'dirt', color: 0xa9855f, tile: 760 },
    nearWidth: 260,
    drivableMargin: 420,
    outerMargin: 1350,
    edgeColor: 0x48515a,
    kerb: { pattern: 'photo', a: '#c0392b', b: '#f2f2f2', glow: '#ffd23f', dark: '#1c2027' },
    layout: (ctx) => {
      const gs = mk('grandstand', () => RP.grandstand({ length: 2800, seatColor: 0xc0392b, accent: 0xf2f2f2, color: 0xd9dde2, roof: 0x2e3540 }), 86, 1350);
      const gs2 = mk('grandstand-2', () => RP.grandstand({ length: 2100, seatColor: 0x1f6b45, accent: 0xf2f2f2, color: 0xcfd5db, roof: 0x37404b }), 64, 1200);
      const pit = mk('pit', () => RP.pitBuilding({ length: 2800, accent: 0xc0392b, color: 0xe4e7ea, roof: 0x303843 }), 86, 950);
      const barrier = cat('barrier', { radius: 10 });
      const billboard = cat('billboard', { radius: 34 });
      const flood = cat('floodlight', { radius: 20 });
      const tire = cat('tire-stack', { radius: 18 });
      const cone = cat('traffic-cones', { radius: 14 });
      const tree = mk('tree', () => RP.tree(0x3f8a3d, 0x6b4a2f, 5), 26, 900);
      const tree2 = mk('park-tree', () => RP.tree(0x2f6f3a, 0x5a3b27, 7), 28, 1000);
      const pine = cat('pine-tree', { radius: 20 });
      const shrub = cat('shrub', { radius: 16 });
      // Pit building on the inside of the main straight and the main grandstand opposite,
      // as at the real Monza start/finish.
      const line = ctx.map.lapLine;
      if (line) {
        const ang = ((line.rotation - 90) * Math.PI) / 180;
        const dx = Math.cos(ang);
        const dy = Math.sin(ang);
        const rot = (ang * 180) / Math.PI;
        ctx.add(pit, line.h + dx * 90 - dy * 190, line.v + dy * 90 + dx * 190, { yaw: 180 - rot });
        ctx.add(gs, line.h + dx * 20 + dy * 205, line.v + dy * 20 - dx * 205, { yaw: -rot });
      }
      ctx.sides([gs, gs2], { spacing: 1550, offset: 150, chance: 0.4, minLen: 500, face: 'road' });
      ctx.sides([pit], { spacing: 2600, offset: 170, chance: 0.25, minLen: 700, face: 'road' });
      ctx.sides([barrier], { spacing: 360, offset: 22, chance: 0.7, face: 'along' });
      ctx.sides([billboard, flood], { spacing: 1050, offset: 64, chance: 0.38, face: 'road' });
      ctx.sides([tire, cone], { spacing: 820, offset: 42, chance: 0.38, face: 'road' });
      ctx.sides([tree, tree2, pine], { spacing: 620, offset: 62, chance: 0.46, face: 'road', scale: [0.85, 1.25] });
      ctx.scatter([tree, tree2, pine, shrub], { count: 54, zone: 'drivable', scale: [0.8, 1.3] });
      ctx.scatter([tree, tree2, pine, shrub], { count: 18, zone: 'outer', margin: [540, 880], scale: [0.9, 1.4] });
      ctx.ring([flood], { count: 12, margin: 900, scale: [0.9, 1.1] });
    },
  }),

  track: envForTrack('track', {
    surface: { kind: 'asphalt', color: 0xbfc4ca, tile: 900 },
    surfaceSide: 0x383d44,
    near: { kind: 'grass', color: 0xa8c98a, tile: 680 },
    far: { kind: 'grass', color: 0x7c9a68, tile: 1000 },
    accent: { kind: 'dirt', color: 0xb28c60, tile: 660 },
    accent2: { kind: 'gravel', color: 0xb5ad9e, tile: 820 },
    nearWidth: 250,
    drivableMargin: 410,
    outerMargin: 1300,
    edgeColor: 0x4a515a,
    kerb: { pattern: 'photo', a: '#c0392b', b: '#f2f2f2', glow: '#ffd23f', dark: '#1c2027' },
    layout: (ctx) => {
      const gs = mk('grandstand', () => RP.grandstand({ length: 2400, seatColor: 0x2f6fd6, accent: 0xffd23f }), 76, 1300);
      const pit = mk('pit', () => RP.pitBuilding({ length: 2500, accent: 0x00c2ff }), 76, 900);
      const barrier = cat('barrier', { radius: 10 });
      const billboard = cat('billboard', { radius: 34 });
      const flood = cat('floodlight', { radius: 20 });
      const tire = cat('tire-stack', { radius: 18 });
      const cone = cat('traffic-cones', { radius: 14 });
      const gen = cat('generator', { radius: 24 });
      const container = cat('container', { radius: 42 });
      const tree = mk('tree', () => RP.tree(0x3f8a3d, 0x6b4a2f, 4), 26, 900);
      const pine = cat('pine-tree', { radius: 20 });
      const palm = cat('palm-tree', { radius: 20 });
      const shrub = cat('shrub', { radius: 16 });
      ctx.sides([gs], { spacing: 1700, offset: 150, chance: 0.38, minLen: 500, face: 'road' });
      ctx.sides([pit], { spacing: 2900, offset: 170, chance: 0.36, minLen: 700, face: 'road' });
      ctx.sides([barrier], { spacing: 360, offset: 22, chance: 0.66, face: 'along' });
      ctx.sides([billboard, flood], { spacing: 1050, offset: 64, chance: 0.36, face: 'road' });
      ctx.sides([tire, cone], { spacing: 800, offset: 42, chance: 0.36, face: 'road' });
      ctx.sides([gen, container], { spacing: 1750, offset: 68, chance: 0.26, face: 'along' });
      ctx.scatter([tree, pine, palm, shrub], { count: 36, zone: 'drivable', scale: [0.8, 1.2] });
      ctx.scatter([tree, pine, shrub], { count: 14, zone: 'outer', margin: [540, 860] });
      ctx.ring([flood], { count: 12, margin: 900, scale: [0.9, 1.1] });
    },
  }),
};

/** The environment configuration for a track name, or null for other maps. */
export function raceEnvironment(name: string): RaceEnvironment | null {
  return TRACK_ENVIRONMENTS[name.trim().toLowerCase()] ?? null;
}

/** The drivable outside-floor rectangle for a track's core bounding box. */
export function environmentDrivableRect(name: string, core: Rect): Rect | null {
  const env = raceEnvironment(name);
  if (!env) return null;
  return expand(core, env.drivableMargin);
}

/** The visible outer terrain rectangle for a track's core bounding box. */
export function environmentOuterRect(name: string, core: Rect): Rect | null {
  const env = raceEnvironment(name);
  if (!env) return null;
  return expand(core, env.outerMargin);
}

/** The scene centre and spread for a track's backdrop, covering its whole terrain. */
export function environmentBackdropBounds(name: string, core: Rect): { centreX: number; centreZ: number; spread: number } | null {
  const env = raceEnvironment(name);
  if (!env) return null;
  const outer = expand(core, env.outerMargin);
  return {
    centreX: sx((outer.left + outer.right) / 2),
    centreZ: sz((outer.top + outer.bottom) / 2),
    spread: Math.max((outer.right - outer.left) * PX, (outer.bottom - outer.top) * PX) / 2,
  };
}
