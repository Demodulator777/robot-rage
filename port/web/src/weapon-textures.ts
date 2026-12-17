// Texture and colour overrides for the weapon model GLBs, edited in the asset
// editor (asseteditor.ts). The server keeps them in DATA_DIR/asset-textures.json;
// the runtime applies them after a GLB loads so the game shows the edited look.

import * as THREE from 'three';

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
  brightness?: number;
  glow?: number;
  /** Fire point: where the weapon shoots from, in the model's own coordinates. */
  firePoint?: boolean;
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
  const tex = textureLoader.load(url);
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
  tex.needsUpdate = true;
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
  const scale = clampNum(s.scale, 0.05, 20, 1);
  root.scale.set(base.sx * scale, base.sy * scale, base.sz * scale);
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

/** The fire point in a model's settings (model coordinates), or undefined when it is off. */
export function firePointOf(settings: MaterialOverride | undefined): { x: number; y: number; z: number } | undefined {
  if (!settings?.firePoint) return undefined;
  return {
    x: clampNum(settings.fireX, -100000, 100000, 0),
    y: clampNum(settings.fireY, -100000, 100000, 0),
    z: clampNum(settings.fireZ, -100000, 100000, 0),
  };
}

/** The saved fire point of a model (model coordinates), or undefined when it has none. */
export function savedFirePoint(key: string): { x: number; y: number; z: number } | undefined {
  return firePointOf(cachedOverrides?.[key]?.[MODEL_SETTINGS_KEY]);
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
      const ov = list[mat.name];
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
