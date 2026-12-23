// Texture and colour overrides for the weapon model GLBs, edited in the asset
// editor (asseteditor.ts). The server keeps them in DATA_DIR/asset-textures.json;
// the runtime applies them after a GLB loads so the game shows the edited look.

import * as THREE from 'three';

export interface FirePoint {
  x: number;
  y: number;
  z: number;
}

export interface MaterialOverride {
  color?: string;
  texture?: string;
  /** How many times the texture repeats across (default 1). */
  repeatX?: number;
  /** How many times the texture repeats down (default 1). */
  repeatY?: number;
  /** How far the texture is shifted left/right (default 0). */
  offsetX?: number;
  /** How far the texture is shifted up/down (default 0). */
  offsetY?: number;
  /** Counter-clockwise texture rotation in degrees (default 0). */
  rotation?: number;
  /** Separate texture overrides for each side of the mesh. */
  sides?: Partial<Record<SideKey, SideOverride>>;
  // Model placement and lighting, stored under the reserved "__model" key.
  posX?: number;
  posY?: number;
  posZ?: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  brightness?: number;
  glow?: number;
  /** Fire points: where the weapon shoots from, in the model's own coordinates. */
  firePoint?: boolean;
  firePoints?: FirePoint[];
  fireX?: number;
  fireY?: number;
  fireZ?: number;
}

/** The reserved material key that holds a model's placement and lighting. */
export const MODEL_SETTINGS_KEY = '__model';

/** The six mesh sides, in the order of the material array used for side splits. */
export const SIDE_KEYS = ['front', 'back', 'left', 'right', 'top', 'bottom'] as const;
export type SideKey = (typeof SIDE_KEYS)[number];

/** A material override for one side: same fields as a normal texture override. */
export interface SideOverride {
  color?: string;
  texture?: string;
  repeatX?: number;
  repeatY?: number;
  offsetX?: number;
  offsetY?: number;
  rotation?: number;
}

/** Top-level key in the asset store that holds workshop preview images. */
export const PREVIEWS_KEY = '__previews';

/** Workshop preview images: path under /assets (e.g. "robotwars/bitmaps/1-210.png") -> image URL. */
export type PreviewOverrides = Record<string, string>;

export type WeaponTextureOverrides = Record<string, Record<string, MaterialOverride>>;

let overridesPromise: Promise<WeaponTextureOverrides> | null = null;
let cachedOverrides: WeaponTextureOverrides | null = null;

/** All saved weapon texture overrides, fetched once per page session. */
export function loadWeaponOverrides(): Promise<WeaponTextureOverrides> {
  if (!overridesPromise) {
    overridesPromise = fetch('/asset-textures')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((doc) => {
        const result = doc && typeof doc === 'object' ? (doc as WeaponTextureOverrides) : {};
        cachedOverrides = result;
        return result;
      });
  }
  return overridesPromise;
}

/** Replace the cached overrides with the ones the editor just saved. */
export function setWeaponOverridesCache(overrides: WeaponTextureOverrides) {
  cachedOverrides = overrides;
  overridesPromise = Promise.resolve(overrides);
}

const clampRepeat = (n: number | undefined) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(0.1, Math.min(64, n)) : 1;
const clampOffset = (n: number | undefined) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;

const clampNum = (n: number | undefined, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;

const textureLoader = new THREE.TextureLoader();

/** Build the override texture: compares as colour, repeats, rotates, and has mipmaps. */
export function makeOverrideTexture(url: string, repeatX?: number, repeatY?: number, offsetX?: number, offsetY?: number, rotation?: number): THREE.Texture {
  const tex = textureLoader.load(
    url,
    (loaded) => {
      loaded.needsUpdate = true;
    },
    undefined,
    () => { /* ignore */ },
  );
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.center.set(0.5, 0.5);
  tex.repeat.set(clampRepeat(repeatX), clampRepeat(repeatY));
  tex.offset.set(clampOffset(offsetX), clampOffset(offsetY));
  tex.rotation = (clampNum(rotation, -360, 360, 0) * Math.PI) / 180;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  return tex;
}

/**
 * A mesh with no UVs would sample the texture's corner pixel for every vertex, so a
 * texture would show as one flat colour. Give it box-projected UVs from its position
 * and normal instead: one copy of the texture across the largest side of the mesh.
 */
export function ensureMeshUv(mesh: THREE.Mesh) {
  const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
  if (!geometry || geometry.getAttribute('uv')) return;
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const nor = geometry.getAttribute('normal');
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const size = new THREE.Vector3();
  const min = new THREE.Vector3();
  if (box) {
    box.getSize(size);
    min.copy(box.min);
  } else {
    size.set(1, 1, 1);
  }
  const span = Math.max(size.x, size.y, size.z, 1e-6);
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - min.x) / span;
    const y = (pos.getY(i) - min.y) / span;
    const z = (pos.getZ(i) - min.z) / span;
    const nx = nor ? Math.abs(nor.getX(i)) : 0;
    const ny = nor ? Math.abs(nor.getY(i)) : 0;
    const nz = nor ? Math.abs(nor.getZ(i)) : 1;
    let u: number;
    let v: number;
    if (nx >= ny && nx >= nz) {
      u = z;
      v = y;
    } else if (ny >= nz) {
      u = x;
      v = z;
    } else {
      u = x;
      v = y;
    }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Apply one material override to a standard material. Returns true if a texture was set. */
export function applyMaterialOverride(mat: THREE.MeshStandardMaterial, ov: MaterialOverride): boolean {
  if (ov.texture) {
    mat.map = makeOverrideTexture(ov.texture, ov.repeatX, ov.repeatY, ov.offsetX, ov.offsetY, ov.rotation);
    // The model's own colour would tint the texture into a flat colour, so use white
    // unless the editor picked a tint. Emissive glow would also wash out the details.
    mat.color.set(ov.color || '#ffffff');
    mat.emissive?.set?.('#000000');
    mat.needsUpdate = true;
    return true;
  }
  if (ov.color) {
    mat.color.set(ov.color);
    mat.needsUpdate = true;
  }
  return false;
}

interface BaseTransform {
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
}

/** Move, rotate and scale a loaded model around its own starting transform. */
function sideIndexOf(nx: number, ny: number, nz: number): number {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ax >= ay && ax >= az) return nx >= 0 ? 3 : 2; // right : left
  if (ay >= az) return ny >= 0 ? 4 : 5; // top : bottom
  return nz >= 0 ? 0 : 1; // front : back
}

/**
 * Split a mesh's triangles into six groups by their dominant normal direction,
 * so each side can use its own material and texture.
 */
export function splitGeometrySides(geometry: THREE.BufferGeometry): boolean {
  const pos = geometry.getAttribute('position');
  if (!pos) return false;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const nor = geometry.getAttribute('normal');
  if (!nor) return false;
  const index = geometry.getIndex();
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  if (triCount <= 0) return false;
  const sides = new Uint8Array(triCount);
  const at = (k: number) => (index ? index.getX(k) : k);
  for (let t = 0; t < triCount; t++) {
    const a = at(t * 3);
    const b = at(t * 3 + 1);
    const c = at(t * 3 + 2);
    const nx = nor.getX(a) + nor.getX(b) + nor.getX(c);
    const ny = nor.getY(a) + nor.getY(b) + nor.getY(c);
    const nz = nor.getZ(a) + nor.getZ(b) + nor.getZ(c);
    sides[t] = sideIndexOf(nx, ny, nz);
  }
  geometry.clearGroups();
  let start = 0;
  let current = sides[0];
  for (let t = 1; t <= triCount; t++) {
    if (t === triCount || sides[t] !== current) {
      geometry.addGroup(start * 3, (t - start) * 3, current);
      if (t < triCount) {
        start = t;
        current = sides[t];
      }
    }
  }
  return true;
}

function hasSideOverrides(ov: MaterialOverride): boolean {
  return !!ov.sides && SIDE_KEYS.some((k) => {
    const s = ov.sides?.[k];
    return !!s && Object.keys(s).length > 0;
  });
}

function needsSideUv(ov: MaterialOverride): boolean {
  if (ov.texture) return true;
  return SIDE_KEYS.some((k) => !!ov.sides?.[k]?.texture);
}

export function applyModelPlacement(root: THREE.Object3D, settings: MaterialOverride | undefined) {
  const base = (root.userData.rrBaseTransform ??= {
    px: root.position.x,
    py: root.position.y,
    pz: root.position.z,
    rx: root.rotation.x,
    ry: root.rotation.y,
    rz: root.rotation.z,
    sx: root.scale.x,
    sy: root.scale.y,
    sz: root.scale.z,
  }) as BaseTransform;
  const s = settings ?? {};
  const deg = Math.PI / 180;
  root.position.set(
    base.px + clampNum(s.posX, -100000, 100000, 0),
    base.py + clampNum(s.posY, -100000, 100000, 0),
    base.pz + clampNum(s.posZ, -100000, 100000, 0),
  );
  root.rotation.set(
    base.rx + clampNum(s.rotX, -3600, 3600, 0) * deg,
    base.ry + clampNum(s.rotY, -3600, 3600, 0) * deg,
    base.rz + clampNum(s.rotZ, -3600, 3600, 0) * deg,
  );
  const uniform = clampNum(s.scale, 0.05, 20, 1);
  const sx = clampNum(s.scaleX, 0.05, 20, 1) * uniform;
  const sy = clampNum(s.scaleY, 0.05, 20, 1) * uniform;
  const sz = clampNum(s.scaleZ, 0.05, 20, 1) * uniform;
  root.scale.set(base.sx * sx, base.sy * sy, base.sz * sz);
}

/** Multiply every material's colour (brightness) and emissive glow (lighting). */
export function applyModelLighting(root: THREE.Object3D, settings: MaterialOverride | undefined) {
  const s = settings ?? {};
  const brightness = clampNum(s.brightness, 0.1, 5, 1);
  const glow = clampNum(s.glow, 0, 5, 1);
  if (brightness === 1 && glow === 1) return;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const mat = m as THREE.MeshStandardMaterial | undefined;
      if (!mat || !mat.color) continue;
      mat.color.multiplyScalar(brightness);
      if (mat.emissive) mat.emissive.multiplyScalar(glow);
      mat.needsUpdate = true;
    }
  });
}

const clampFirePoint = (p: { x?: number; y?: number; z?: number }): FirePoint => ({
  x: clampNum(p.x, -100000, 100000, 0),
  y: clampNum(p.y, -100000, 100000, 0),
  z: clampNum(p.z, -100000, 100000, 0),
});

/** All fire points in a model's settings (model coordinates), or undefined when they are off. */
export function firePointsOf(settings: MaterialOverride | undefined): FirePoint[] | undefined {
  if (!settings || settings.firePoint === false) return undefined;
  if (Array.isArray(settings.firePoints)) {
    const list = settings.firePoints.filter((p) => p && typeof p === 'object').map(clampFirePoint);
    if (list.length) return list;
  }
  if (settings.firePoint) return [clampFirePoint({ x: settings.fireX, y: settings.fireY, z: settings.fireZ })];
  return undefined;
}

/** The fire point in a model's settings (model coordinates), or undefined when it is off. */
export function firePointOf(settings: MaterialOverride | undefined): FirePoint | undefined {
  return firePointsOf(settings)?.[0];
}

/** All saved fire points of a model (model coordinates), or undefined when it has none. */
export function savedFirePoints(key: string): FirePoint[] | undefined {
  return firePointsOf(cachedOverrides?.[key]?.[MODEL_SETTINGS_KEY]);
}

/** The saved fire point of a model (model coordinates), or undefined when it has none. */
export function savedFirePoint(key: string): FirePoint | undefined {
  return savedFirePoints(key)?.[0];
}

/**
 * Find the barrel tips in a model's own coordinates. Prefers meshes named "tip..."
 * and otherwise uses the front end of each long barrel mesh, so a model whose tip
 * part was removed still gets one fire point per barrel.
 */
export function detectFirePoints(root: THREE.Object3D): FirePoint[] {
  root.updateWorldMatrix(true, true);
  const rootInv = root.matrixWorld.clone().invert();
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const toRoot = (world: THREE.Vector3) => world.applyMatrix4(rootInv);

  const named: FirePoint[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const n = (o.name || '').toLowerCase();
    if (n.startsWith('tip') && !n.includes('cone')) {
      const p = toRoot(new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld));
      named.push({ x: round(p.x), y: round(p.y), z: round(p.z) });
    }
  });
  if (named.length) {
    named.sort((a, b) => a.x - b.x || a.z - b.z);
    return named;
  }

  interface MeshInfo {
    mesh: THREE.Mesh;
    min: THREE.Vector3;
    max: THREE.Vector3;
  }
  const infos: MeshInfo[] = [];
  const allMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const allMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const v = new THREE.Vector3();
  const transformOf = (mesh: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.count === 0) return;
    const m = transformOf(mesh);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      min.min(v);
      max.max(v);
    }
    allMin.min(min);
    allMax.max(max);
    infos.push({ mesh, min, max });
  });
  const spanZ = allMax.z - allMin.z;
  if (!(spanZ > 0)) return [];
  const minLength = spanZ * 0.25;
  const frontWindow = spanZ * 0.15;
  // The barrels are the long meshes whose front ends reach near the front of the model.
  const candidates = infos.filter(
    (info) => info.max.z - info.min.z >= minLength && info.max.z >= allMax.z - frontWindow,
  );
  const out: FirePoint[] = [];
  for (const info of candidates) {
    const pos = info.mesh.geometry.getAttribute('position');
    const m = transformOf(info.mesh);
    const tol = Math.max(0.05, (info.max.z - info.min.z) * 0.01);
    const cutoff = info.max.z - tol;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      if (v.z < cutoff) continue;
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    if (!Number.isFinite(minX)) continue;
    out.push({ x: round((minX + maxX) / 2), y: round((minY + maxY) / 2), z: round(info.max.z) });
  }
  out.sort((a, b) => a.x - b.x || a.z - b.z);
  return out;
}

/** Apply one model's saved overrides to its loaded GLB scene (before cloning). */
export function applyWeaponOverrides(root: THREE.Object3D, key: string, overrides: WeaponTextureOverrides) {
  const list = overrides[key];
  if (!list) return;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const single = !Array.isArray(mesh.material);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let uvReady = false;
    for (let i = 0; i < mats.length; i++) {
      const mat = mats[i] as THREE.MeshStandardMaterial | undefined;
      if (!mat) continue;
      if (mat.name === MODEL_SETTINGS_KEY) continue;
      const matName = mat.name || 'material';
      const ov = list[matName];
      if (!ov) continue;
      if (needsSideUv(ov) && !uvReady) {
        ensureMeshUv(mesh);
        uvReady = true;
      }
      if (single && hasSideOverrides(ov) && mesh.geometry && splitGeometrySides(mesh.geometry as THREE.BufferGeometry)) {
        const base = mat.clone();
        applyMaterialOverride(base, ov);
        mesh.material = SIDE_KEYS.map((key) => {
          const so = ov.sides?.[key];
          if (!so || Object.keys(so).length === 0) return base;
          const sideMat = base.clone();
          applyMaterialOverride(sideMat, { ...ov, ...so, sides: undefined });
          return sideMat;
        });
        break;
      }
      applyMaterialOverride(mat, ov);
    }
  });
  const settings = list[MODEL_SETTINGS_KEY];
  if (settings) {
    applyModelPlacement(root, settings);
    applyModelLighting(root, settings);
  }
}
