// The asset editor: pick a weapon model and edit its materials' colours and textures.
//
//   index.html?assets          open the asset editor
//   index.html?editor&assets   the same (linked from the map builder)
//
// The weapon models are the editable GLBs in public/weapon-models. The overrides
// are saved on the server (server/index.mjs, /asset-textures) and applied when the
// game loads a model (weapon-textures.ts), so an edited texture shows up in play.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { boot, G } from './director';
import { LList, LPropList, propList, sym } from './lingo';
import { member3d } from './director/s3d';
import { buildRobot, type RobotDescription } from './robot';
import { createPartDescription } from './movies/robotwars/s049-part-description';
import { adminToken } from './mapdata';
import {
  applyMaterialOverride,
  applyModelPlacement,
  detectFirePoints,
  ensureMeshUv,
  firePointsOf,
  loadWeaponOverrides,
  MODEL_SETTINGS_KEY,
  PREVIEWS_KEY,
  SIDE_KEYS,
  setWeaponOverridesCache,
  splitGeometrySides,
  type FirePoint,
  type MaterialOverride,
  type PreviewOverrides,
  type SideKey,
  type WeaponTextureOverrides,
} from './weapon-textures';

/** The weapon models the asset editor offers, with the names the garage shows. */
const MODELS: [key: string, label: string][] = [
  ['arclance', 'Arc Lance'],
  ['ghost', 'Ghost Protocol Projector'],
  ['ionlance', 'Ion Lance'],
  ['fracture', 'Fracture Ward'],
  ['nanocloud', 'Nano-Regen Cloud'],
  ['phasestep', 'Phase Step'],
  ['empslug', 'Sticky EMP Slug'],
  ['floater', 'Anti-Grav Pods'],
  ['frontwing', 'Front Wing'],
  ['rearwing', 'Rear Wing'],
  ['bargeboards', 'Bargeboards'],
  ['racingchassi', 'Racing Chassis'],
];

/** The models that fire from a point (the others have no fire point to set). */
const FIRE_POINT_MODELS = new Set(['arclance', 'ionlance', 'empslug']);

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);

/** The workshop pictures the asset editor can replace: part name, image path under /assets. */
const PREVIEWS: [label: string, path: string][] = [
  ['Arc Lance', 'robotwars/bitmaps/1-210.png'],
  ['Ghost Protocol Projector', 'robotwars/bitmaps/1-211.png'],
  ['Ion Lance', 'robotwars/bitmaps/1-212.png'],
  ['Fracture Ward', 'robotwars/bitmaps/1-213.png'],
  ['Nano-Regen Cloud', 'robotwars/bitmaps/1-214.png'],
  ['Phase Step', 'robotwars/bitmaps/1-215.png'],
  ['Sticky EMP Slug', 'robotwars/bitmaps/1-216.png'],
  ['Anti-Grav Pods', 'robotwars/bitmaps/1-136.png'],
];

// The workshop icon frame: an 89 x 85 picture with a 75 x 57 inner well at (7, 7).
const PREVIEW_W = 89;
const PREVIEW_H = 85;
const PREVIEW_WELL_X = 7;
const PREVIEW_WELL_Y = 7;
const PREVIEW_WELL_W = 75;
const PREVIEW_WELL_H = 57;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const CSS = `
#asseteditor { position: fixed; inset: 0; display: flex; background: #0b0d10; color: #d7dde4; font: 13px/1.4 system-ui, sans-serif; user-select: none; }
#asseteditor canvas { flex: 1; min-width: 0; height: 100%; display: block; cursor: grab; touch-action: none; }
#asseteditor aside { width: 340px; box-sizing: border-box; padding: 0 16px 18px; overflow-y: auto; background: linear-gradient(180deg, #161a20, #111419); border-left: 1px solid #262c34; box-shadow: -18px 0 40px rgba(0, 0, 0, 0.35); }
#asseteditor .aenav { position: sticky; top: 0; z-index: 5; display: flex; gap: 6px; margin: 0 -16px 14px; padding: 10px 16px; background: rgba(12, 15, 19, 0.92); border-bottom: 1px solid #262c34; }
#asseteditor .aenav a { color: #6f8aa6; text-decoration: none; font-size: 12px; padding: 4px 8px; border: 1px solid #333c47; border-radius: 4px; background: #1d222a; }
#asseteditor .aenav a:hover { border-color: #4b5968; color: #fff; }
#asseteditor h1 { margin: 0 0 2px; font-size: 17px; color: #fff; }
#asseteditor .sub { margin: 0 0 12px; color: #7c8794; font-size: 12px; }
#asseteditor h2 { margin: 16px 0 6px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8fa0b1; }
#asseteditor button { font: inherit; color: #ddd; background: #1b2129; border: 1px solid #3a4553; border-radius: 4px; padding: 6px 8px; cursor: pointer; text-align: left; transition: background 0.12s ease, border-color 0.12s ease; }
#asseteditor button:hover { background: #232a34; border-color: #50606f; color: #fff; }
#asseteditor button.on { background: linear-gradient(180deg, #2c3a48, #243040); border-color: #7fa6c9; color: #fff; }
#asseteditor .ae-models { display: flex; flex-direction: column; gap: 4px; }
#asseteditor .ae-models button { display: flex; justify-content: space-between; gap: 8px; }
#asseteditor .ae-models .n { color: #7c8794; font-size: 11px; }
#asseteditor .ae-materials { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
#asseteditor .ae-mat { padding: 8px; background: rgba(255, 255, 255, 0.03); border: 1px solid #262c34; border-radius: 6px; }
#asseteditor .ae-mat-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
#asseteditor .ae-swatch { width: 18px; height: 18px; border-radius: 3px; border: 1px solid #3a4553; flex: none; }
#asseteditor .ae-mat-name { font-size: 12px; color: #cfe4f7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#asseteditor .ae-mat-row { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
#asseteditor .ae-mat-row label { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #93a1b0; }
#asseteditor input[type=color] { width: 40px; height: 26px; padding: 2px; background: #1b2129; border: 1px solid #3a4553; border-radius: 4px; }
#asseteditor input[type=number] { width: 56px; padding: 4px 5px; background: #1b2129; color: #ddd; border: 1px solid #3a4553; border-radius: 4px; font: inherit; }
#asseteditor .ae-mat-row button { flex: 1; text-align: center; font-size: 12px; }
#asseteditor .ae-placement { display: flex; flex-direction: column; gap: 6px; }
#asseteditor .ae-placement .ae-mat-row { margin-top: 0; }
#asseteditor .ae-placement input[type=number] { width: 46px; }
#asseteditor .ae-firepoint-panel[hidden] { display: none; }
#asseteditor .ae-firepoint-panel h2 { margin-top: 16px; }
#asseteditor .ae-firepoint-panel .ae-hint { margin: 0; color: #7c8794; font-size: 11px; }
#asseteditor .ae-mat-tex { margin-top: 6px; display: flex; align-items: center; gap: 8px; color: #7c8794; font-size: 11px; }
#asseteditor .ae-mat-tex img { width: 60px; height: 44px; object-fit: cover; border-radius: 3px; background: #0b0d10; border: 1px solid #262c34; }
#asseteditor .ae-sides { margin-top: 8px; padding-top: 6px; border-top: 1px solid #262c34; }
#asseteditor .ae-side-title { font-size: 11px; color: #93a1b0; margin-bottom: 4px; }
#asseteditor .ae-side-row { display: flex; align-items: center; gap: 6px; margin-top: 5px; }
#asseteditor .ae-side-name { width: 46px; flex: none; font-size: 11px; color: #93a1b0; }
#asseteditor .ae-side-row input[type=number] { width: 48px; }
#asseteditor .ae-side-row button { flex: 1; text-align: center; font-size: 11px; padding: 4px 6px; }
#asseteditor .ae-side-row button:disabled { opacity: 0.45; cursor: default; }
#asseteditor .ae-row { display: flex; gap: 6px; margin-top: 12px; }
#asseteditor .ae-row button { flex: 1; text-align: center; }
#asseteditor .ae-row .ae-primary { background: linear-gradient(180deg, #2c3a48, #243040); border-color: #7fa6c9; }
#asseteditor .ae-status { margin: 10px 0 0; padding-left: 10px; border-left: 2px solid rgba(143, 185, 143, 0.5); color: #8fb98f; font-size: 12px; min-height: 16px; white-space: pre-wrap; }
#asseteditor .ae-tabs { display: flex; gap: 6px; margin: 0 0 12px; }
#asseteditor .ae-tabs button { flex: 1; text-align: center; }
#asseteditor .ae-panel[hidden] { display: none; }
#asseteditor .ae-previews { display: flex; flex-direction: column; gap: 6px; }
#asseteditor .ae-preview { display: flex; align-items: center; gap: 8px; padding: 6px; background: rgba(255, 255, 255, 0.03); border: 1px solid #262c34; border-radius: 6px; }
#asseteditor .ae-preview img { width: 89px; height: 85px; flex: none; border-radius: 3px; background: #0b0d10; border: 1px solid #262c34; }
#asseteditor .ae-preview-info { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; }
#asseteditor .ae-preview-name { font-size: 12px; color: #cfe4f7; }
#asseteditor .ae-preview-state { font-size: 11px; color: #7c8794; }
#asseteditor .ae-preview-info button { flex: none; font-size: 12px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
}

/** Load an image from a URL, for the preview compositing. */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/**
 * Put an uploaded picture into the workshop icon's inner well, keeping the frame
 * exactly as the game has it. Uploads the finished 89 x 85 PNG and returns its URL.
 */
async function uploadPreviewImage(path: string, file: File): Promise<string> {
  const frame = await loadImage(`/assets/${path}`);
  const objectUrl = URL.createObjectURL(file);
  try {
    const art = await loadImage(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = PREVIEW_W;
    canvas.height = PREVIEW_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    // Copy the original icon (frame included), then clear only the inner well.
    ctx.drawImage(frame, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(PREVIEW_WELL_X, PREVIEW_WELL_Y, PREVIEW_WELL_W, PREVIEW_WELL_H);
    const aw = art.naturalWidth || 1;
    const ah = art.naturalHeight || 1;
    // Fit the whole picture inside the well, centred.
    const scale = Math.min(PREVIEW_WELL_W / aw, PREVIEW_WELL_H / ah);
    const w = aw * scale;
    const h = ah * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(art, PREVIEW_WELL_X + (PREVIEW_WELL_W - w) / 2, PREVIEW_WELL_Y + (PREVIEW_WELL_H - h) / 2, w, h);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no png'))), 'image/png');
    });
    const res = await fetch('/asset-texture/upload.png', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Admin-Token': adminToken() ?? '' },
      body: blob,
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    if (typeof data?.url !== 'string' || !data.url) throw new Error('no url');
    return data.url;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** A thumbnail URL for a material's texture, when it has one. */
async function textureThumbUrl(map: THREE.Texture | null | undefined): Promise<string | null> {
  if (!map) return null;
  const img = map.image as HTMLImageElement | ImageBitmap | undefined;
  if (!img) return null;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && img.src) return img.src;
  try {
    const canvas = document.createElement('canvas');
    const w = (img as ImageBitmap).width ?? 64;
    const h = (img as ImageBitmap).height ?? 64;
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img as CanvasImageSource, 0, 0, Math.min(w, 64), Math.min(h, 64));
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export async function openAssetEditor() {
  const loader = new GLTFLoader();
  // Boot a minimal Director context so the original chassis/tower W3D models
  // are available for the robot preview.
  const stage = document.createElement('div');
  stage.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;overflow:hidden;';
  document.body.append(stage);
  try { createPartDescription(); } catch { /* ignore */ }
  // Give the arena movie a valid robot so InitRobot does not crash.
  try {
    const keys = ['ram', 'torn', 'hjul', 'motor', 'batteri', 'vapen', 'wpnPos', 'special', 'ammunition'];
    const lists = new Map(keys.map((k) => [k, new LList()]));
    lists.get('ram')!.append(sym('r1'));
    lists.get('hjul')!.append(sym('h2'));
    lists.get('motor')!.append(sym('ma1'));
    lists.get('batteri')!.append(sym('b1'));
    const rd = new LPropList(keys.map((k) => [sym(k), lists.get(k)!]));
    const pl = propList(sym('robotDescription'), rd, sym('inventory'), new LList(), sym('money'), 50, sym('space'), 100, sym('spaceleft'), 10, sym('maxSpeed'), 40, sym('pansar'), 50, sym('info1'), 1112 - 50, sym('saveMap'), 0, sym('soldweapons'), new LList());
    G.gUserData = propList(sym('err'), 0, sym('robotid'), 0, sym('robotname'), 'Crusher', sym('propertyList'), pl);
  } catch { /* ignore */ }
  const player = boot(stage, '/assets');
  player.onFrame = (p) => p.go(9);
  await player.start('arena104', 9);
  const membersReady = (async () => {
    // Wait for the chassis members to finish loading.
    for (let i = 0; i < 200; i++) {
      try {
        const states = [1, 2, 3].map((n) => (member3d('robot' + n) as any)?.state);
        if (i === 0 || i % 20 === 0) console.log('robot member states:', states);
        if (states.every((s) => s === 4)) return;
      } catch (e) { console.warn('member check error', e); }
      await new Promise((r) => setTimeout(r, 50));
    }
    console.warn('robot members did not reach ready state');
  })();
  void membersReady;
  const overrides: WeaponTextureOverrides = await loadWeaponOverrides();
  // Preview images live in the same saved document under the reserved "__previews" key.
  const previews: PreviewOverrides = {};
  {
    const store = overrides as unknown as Record<string, unknown>;
    const saved = store[PREVIEWS_KEY];
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      for (const [path, url] of Object.entries(saved as Record<string, unknown>)) {
        if (typeof url === 'string' && url) previews[path] = url;
      }
    }
    delete store[PREVIEWS_KEY];
  }

  if (!document.getElementById('asseteditor-style')) {
    document.head.append(el('style', { id: 'asseteditor-style', textContent: CSS }));
  }

  const canvas = el('canvas');
  const modelsList = el('div', { className: 'ae-models' });
  const placementList = el('div', { className: 'ae-placement' });
  const firePointList = el('div', { className: 'ae-firepoint-panel', hidden: true });
  const materialsList = el('div', { className: 'ae-materials' });
  const previewsList = el('div', { className: 'ae-previews' });
  const status = el('p', { className: 'ae-status' });
  const saveBtn = el('button', { textContent: 'Save', className: 'ae-primary' });
  const reloadBtn = el('button', { textContent: 'Reload model' });
  const nav = el(
    'div',
    { className: 'aenav' },
    el('a', { href: '/platform', textContent: '← Platform' }),
    el('a', { href: '/index', textContent: 'Home' }),
    el('a', { href: '/index?editor', textContent: 'Map builder' }),
  );
  const modelsTab = el('button', { textContent: 'Models', className: 'on' });
  const previewsTab = el('button', { textContent: 'Preview images' });
  const modelsPanel = el(
    'div',
    { className: 'ae-panel' },
    el('h2', { textContent: 'Weapon models' }),
    modelsList,
    el('h2', { textContent: 'Placement and lighting' }),
    placementList,
    firePointList,
    el('h2', { textContent: 'Materials and textures' }),
    materialsList,
  );
  const previewsPanel = el(
    'div',
    { className: 'ae-panel', hidden: true },
    el('p', {
      className: 'sub',
      textContent: 'These are the pictures the workshop shows for each part. Upload an image and only the picture inside the frame changes.',
    }),
    previewsList,
  );
  const side = el(
    'aside',
    {},
    nav,
    el('h1', { textContent: 'Asset editor' }),
    el('p', { className: 'sub', textContent: 'Edit weapon models, and the pictures the workshop shows for them. Save shows the changes in the game.' }),
    el('div', { className: 'ae-tabs' }, modelsTab, previewsTab),
    modelsPanel,
    previewsPanel,
    el('div', { className: 'ae-row' }, saveBtn, reloadBtn),
    status,
  );
  const root = el('div', { id: 'asseteditor' }, canvas, side);
  document.body.append(root);

  function showTab(tab: 'models' | 'previews') {
    modelsTab.classList.toggle('on', tab === 'models');
    previewsTab.classList.toggle('on', tab === 'previews');
    modelsPanel.hidden = tab !== 'models';
    previewsPanel.hidden = tab !== 'previews';
  }
  modelsTab.addEventListener('click', () => showTab('models'));
  previewsTab.addEventListener('click', () => showTab('previews'));

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0d10);
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 100000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x263040, 1.4));
  const dir = new THREE.DirectionalLight(0xffffff, 2.2);
  dir.position.set(120, 240, 180);
  scene.add(dir);
  const grid = new THREE.GridHelper(200, 20, 0x333333, 0x222222);
  scene.add(grid);
  // Fire point markers (small balls at the set points, drawn through the model).
  const fireMarkers: THREE.Mesh[] = [];
  const fireMarkerGeometry = new THREE.SphereGeometry(1, 12, 8);
  const fireMarkerMaterial = new THREE.MeshBasicMaterial({ color: 0xff3b6b, depthTest: false, transparent: true, opacity: 0.95 });
  let fireMarkerScale = 1;
  function ensureFireMarkers(count: number) {
    while (fireMarkers.length < count) {
      const marker = new THREE.Mesh(fireMarkerGeometry, fireMarkerMaterial);
      marker.renderOrder = 999;
      marker.visible = false;
      scene.add(marker);
      fireMarkers.push(marker);
    }
  }
  function hideFireMarkers() {
    for (const marker of fireMarkers) marker.visible = false;
  }

  let currentKey = '';
  let model: THREE.Object3D | null = null;
  const original = new Map<string, { map: THREE.Texture | null; color: string; emissive: string }>();
  const grouped = new Map<string, THREE.MeshStandardMaterial[]>();
  const sideGrouped = new Map<string, Map<SideKey, THREE.MeshStandardMaterial[]>>();

  // The colour picker for each material row, so a live edit updates it too.
  const colorInputs = new Map<string, HTMLInputElement>();

  function resize() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function disposeModel() {
    hideFireMarkers();
    if (model) {
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose?.();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) (m as THREE.Material)?.dispose?.();
        }
      });
      scene.remove(model);
      model = null;
    }
    original.clear();
    grouped.clear();
    sideGrouped.clear();
    colorInputs.clear();
    materialsList.replaceChildren();
  }

  function frameModel(obj: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    camera.near = Math.max(0.05, maxDim / 1000);
    camera.far = maxDim * 100;
    camera.position.set(center.x + maxDim * 1.6, center.y + maxDim * 1.1, center.z + maxDim * 1.9);
    camera.updateProjectionMatrix();
    controls.target.copy(center);
    controls.update();
    grid.scale.setScalar(Math.max(0.25, maxDim / 100));
    fireMarkerScale = Math.max(0.5, maxDim * 0.02);
    for (const marker of fireMarkers) marker.scale.setScalar(fireMarkerScale);
  }

  function overridesFor(key: string): Record<string, MaterialOverride> {
    overrides[key] ??= {};
    return overrides[key];
  }

  function applyOverrideToMaterials(name: string, ov: MaterialOverride | undefined) {
    const settings = overrides[currentKey]?.[MODEL_SETTINGS_KEY];
    const brightness = clamp(settings?.brightness ?? 1, 0.1, 5);
    const glow = clamp(settings?.glow ?? 1, 0, 5);
    const applyOne = (mat: THREE.MeshStandardMaterial, matOv: MaterialOverride | undefined) => {
      const orig = original.get(name);
      if (!matOv || (!matOv.color && !matOv.texture)) {
        mat.map = orig?.map ?? null;
        mat.color.set(orig?.color ?? '#ffffff').multiplyScalar(brightness);
        mat.emissive.set(orig?.emissive ?? '#000000').multiplyScalar(glow);
        mat.needsUpdate = true;
        return;
      }
      if (matOv.texture) {
        // Give meshes without UVs a box projection, so the texture shows its details.
        model?.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mm = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          if (mm.some((m) => (m as THREE.Material) === mat)) ensureMeshUv(mesh);
        });
        applyMaterialOverride(mat, matOv);
        mat.color.multiplyScalar(brightness);
        mat.emissive.multiplyScalar(glow);
        mat.needsUpdate = true;
      } else {
        mat.map = orig?.map ?? null;
        mat.emissive.set(orig?.emissive ?? '#000000').multiplyScalar(glow);
        mat.color.set(matOv.color || orig?.color || '#ffffff').multiplyScalar(brightness);
        mat.needsUpdate = true;
      }
    };
    const sideMap = sideGrouped.get(name);
    if (sideMap) {
      const baseOv = ov ?? {};
      for (const sideKey of SIDE_KEYS) {
        const mats = sideMap.get(sideKey) ?? [];
        const so = baseOv.sides?.[sideKey];
        const merged = so && Object.keys(so).length ? { ...baseOv, ...so, sides: undefined } : baseOv;
        for (const mat of mats) applyOne(mat, merged);
      }
      return;
    }
    for (const mat of grouped.get(name) ?? []) applyOne(mat, ov);
  }

  type PlacementField = 'posX' | 'posY' | 'posZ' | 'rotX' | 'rotY' | 'rotZ' | 'scale' | 'scaleX' | 'scaleY' | 'scaleZ' | 'brightness' | 'glow';
  const placementInputs = new Map<PlacementField, HTMLInputElement>();
  let fireOnInput: HTMLInputElement | null = null;
  let firePoints: FirePoint[] = [];

  function updateFireMarkers() {
    const settings = overrides[currentKey]?.[MODEL_SETTINGS_KEY];
    const pts = model && FIRE_POINT_MODELS.has(currentKey) ? firePointsOf(settings) : undefined;
    const list = pts ?? [];
    ensureFireMarkers(list.length);
    for (let i = 0; i < fireMarkers.length; i++) {
      const marker = fireMarkers[i];
      const fp = list[i];
      if (!model || !fp) {
        marker.visible = false;
        continue;
      }
      model.updateMatrixWorld(true);
      marker.position.set(fp.x, fp.y, fp.z).applyMatrix4(model.matrixWorld);
      marker.scale.setScalar(fireMarkerScale);
      marker.visible = true;
    }
  }

  function syncFireSettings() {
    const s = (overridesFor(currentKey)[MODEL_SETTINGS_KEY] ??= {});
    s.firePoints = firePoints.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    s.firePoint = !!fireOnInput?.checked && firePoints.length > 0;
    const first = firePoints[0];
    if (first) {
      s.fireX = first.x;
      s.fireY = first.y;
      s.fireZ = first.z;
    }
  }

  function buildFirePointUi() {
    firePointList.replaceChildren();
    fireOnInput = null;
    firePoints = [];
    const key = currentKey;
    if (!FIRE_POINT_MODELS.has(key)) {
      firePointList.hidden = true;
      return;
    }
    firePointList.hidden = false;
    const settings = overrides[key]?.[MODEL_SETTINGS_KEY];
    let pts = firePointsOf(settings);
    // Keep disabled points visible in the editor so they can be turned back on.
    if (!pts && settings?.firePoint === false && Array.isArray(settings.firePoints)) {
      pts = settings.firePoints.filter((p) => p && typeof p === 'object').map((p) => ({ x: p.x, y: p.y, z: p.z }));
    }
    let auto = false;
    const unconfigured = !!settings && settings.firePoint === undefined && !Array.isArray(settings.firePoints);
    if (!pts && key === 'ionlance' && model && (!settings || unconfigured)) {
      const detected = detectFirePoints(model);
      if (detected.length) {
        pts = detected;
        auto = true;
      }
    }
    if (pts?.length) firePoints = pts.map((p) => ({ ...p }));
    if (auto) {
      const s = (overridesFor(key)[MODEL_SETTINGS_KEY] ??= {});
      s.firePoints = firePoints.map((p) => ({ ...p }));
      s.firePoint = true;
      const first = firePoints[0];
      if (first) {
        s.fireX = first.x;
        s.fireY = first.y;
        s.fireZ = first.z;
      }
    }
    const row = (...kids: Node[]) => el('div', { className: 'ae-mat-row' }, ...kids);
    fireOnInput = el('input', { type: 'checkbox' });
    fireOnInput.checked = firePointsOf(overridesFor(key)[MODEL_SETTINGS_KEY]) !== undefined;
    fireOnInput.addEventListener('change', () => {
      if (fireOnInput?.checked && firePoints.length === 0) firePoints.push({ x: 0, y: 0, z: 0 });
      syncFireSettings();
      updateFireMarkers();
      status.textContent = fireOnInput?.checked ? 'Fire points on (not saved yet).' : 'Fire points off (not saved yet).';
    });
    firePointList.append(
      el('h2', { textContent: 'Fire points' }),
      el('p', {
        className: 'ae-hint',
        textContent: "Where the weapon shoots from, in the model's own coordinates. Each red ball shows a point.",
      }),
      row(el('label', {}, fireOnInput, 'Use fire points')),
    );
    firePoints.forEach((point, index) => {
      const num = (axis: 'x' | 'y' | 'z', label: string) => {
        const input = el('input', { type: 'number', step: '1', value: String(point[axis]) });
        input.addEventListener('input', () => {
          const n = Number(input.value);
          if (!Number.isFinite(n)) return;
          firePoints[index][axis] = n;
          if (fireOnInput) fireOnInput.checked = true;
          syncFireSettings();
          updateFireMarkers();
          status.textContent = `Changed fire point ${index + 1} ${label} (not saved yet).`;
        });
        return el('label', {}, label, input);
      };
      const removeBtn = el('button', { textContent: 'Remove' });
      removeBtn.addEventListener('click', () => {
        firePoints.splice(index, 1);
        if (firePoints.length === 0 && fireOnInput) fireOnInput.checked = false;
        syncFireSettings();
        buildFirePointUi();
        updateFireMarkers();
        status.textContent = 'Removed fire point (not saved yet).';
      });
      firePointList.append(
        row(
          el('span', { className: 'ae-mat-name', textContent: `Point ${index + 1}` }),
          num('x', 'X'),
          num('y', 'Y'),
          num('z', 'Z'),
          removeBtn,
        ),
      );
    });
    const addBtn = el('button', { textContent: 'Add fire point' });
    addBtn.addEventListener('click', () => {
      firePoints.push({ x: 0, y: 0, z: 0 });
      if (fireOnInput) fireOnInput.checked = true;
      syncFireSettings();
      buildFirePointUi();
      updateFireMarkers();
      status.textContent = 'Added fire point (not saved yet).';
    });
    const detectBtn = el('button', { textContent: 'Detect barrel tips' });
    detectBtn.addEventListener('click', () => {
      if (!model) return;
      const detected = detectFirePoints(model);
      if (!detected.length) {
        status.textContent = 'No barrel tips found in this model.';
        return;
      }
      firePoints = detected;
      if (fireOnInput) fireOnInput.checked = true;
      syncFireSettings();
      buildFirePointUi();
      updateFireMarkers();
      status.textContent = `Detected ${detected.length} fire point${detected.length === 1 ? '' : 's'} (not saved yet).`;
    });
    firePointList.append(row(addBtn, detectBtn));
  }

  function applyPlacementAndLighting() {
    if (!model) return;
    const settings = overrides[currentKey]?.[MODEL_SETTINGS_KEY];
    applyModelPlacement(model, settings);
    updateFireMarkers();
    for (const name of grouped.keys()) {
      applyOverrideToMaterials(name, overrides[currentKey]?.[name]);
    }
  }

  function fillPlacementInputs() {
    const s = overrides[currentKey]?.[MODEL_SETTINGS_KEY] ?? {};
    const values: Record<PlacementField, number> = {
      posX: s.posX ?? 0,
      posY: s.posY ?? 0,
      posZ: s.posZ ?? 0,
      rotX: s.rotX ?? 0,
      rotY: s.rotY ?? 0,
      rotZ: s.rotZ ?? 0,
      scale: s.scale ?? 1,
      scaleX: s.scaleX ?? 1,
      scaleY: s.scaleY ?? 1,
      scaleZ: s.scaleZ ?? 1,
      brightness: s.brightness ?? 1,
      glow: s.glow ?? 1,
    };
    for (const [field, input] of placementInputs) input.value = String(values[field]);
  }

  function buildPlacementUi() {
    placementList.replaceChildren();
    placementInputs.clear();
    const num = (field: PlacementField, label: string, step: string, min?: string, max?: string) => {
      const input = el('input', { type: 'number', step, value: '0' });
      if (min !== undefined) input.min = min;
      if (max !== undefined) input.max = max;
      placementInputs.set(field, input);
      input.addEventListener('input', () => {
        const n = Number(input.value);
        if (!Number.isFinite(n)) return;
        const o = overridesFor(currentKey);
        const s = (o[MODEL_SETTINGS_KEY] ??= {});
        (s as Record<string, number | undefined>)[field] = n;
        applyPlacementAndLighting();
        status.textContent = `Changed ${label} (not saved yet).`;
      });
      return el('label', {}, label, input);
    };
    const row = (...kids: Node[]) => el('div', { className: 'ae-mat-row' }, ...kids);
    placementList.append(
      row(num('posX', 'Pos X', '1'), num('posY', 'Pos Y', '1'), num('posZ', 'Pos Z', '1')),
      row(num('rotX', 'Rot X', '5'), num('rotY', 'Rot Y', '5'), num('rotZ', 'Rot Z', '5')),
      row(num('scale', 'Scale', '0.05', '0.05', '20'), num('scaleX', 'Scale X', '0.05', '0.05', '20'), num('scaleY', 'Scale Y', '0.05', '0.05', '20')),
      row(num('scaleZ', 'Scale Z', '0.05', '0.05', '20'), num('brightness', 'Brightness', '0.05', '0.1', '5'), num('glow', 'Lighting', '0.05', '0', '5')),
    );
    const resetBtn = el('button', { textContent: 'Reset placement, lighting and fire points' });
    resetBtn.addEventListener('click', () => {
      const o = overridesFor(currentKey);
      delete o[MODEL_SETTINGS_KEY];
      fillPlacementInputs();
      buildFirePointUi();
      applyPlacementAndLighting();
      status.textContent = 'Reset placement, lighting and fire points (not saved yet).';
    });
    placementList.append(el('div', { className: 'ae-mat-row' }, resetBtn));
    fillPlacementInputs();
  }

  function buildMaterialRow(name: string) {
    const mats = grouped.get(name) ?? [];
    const first = mats[0];
    const ov = overrides[currentKey]?.[name];

    const swatch = el('span', { className: 'ae-swatch' });
    swatch.style.background = '#' + (first?.color.getHexString() ?? 'ffffff');
    const colorInput = el('input', { type: 'color' });
    colorInput.value = '#' + (first?.color.getHexString() ?? 'ffffff');
    colorInputs.set(name, colorInput);
    colorInput.addEventListener('input', () => {
      const value = colorInput.value;
      const o = (overridesFor(currentKey)[name] ??= {});
      o.color = value;
      for (const mat of mats) mat.color.set(value);
      swatch.style.background = value;
      status.textContent = `Changed ${name} colour (not saved yet).`;
    });

    const fileInput = el('input', { type: 'file', accept: 'image/*' });
    fileInput.style.display = 'none';
    const pickBtn = el('button', { textContent: 'Replace texture…' });
    pickBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!IMAGE_EXT.has(ext)) {
        status.textContent = 'Unsupported image type. Use png, jpg, webp, gif or bmp.';
        return;
      }
      status.textContent = 'Uploading texture…';
      try {
        const res = await fetch(`/asset-texture/upload.${ext}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Admin-Token': adminToken() ?? '' },
          body: file,
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        const url = typeof data?.url === 'string' ? data.url : '';
        if (!url) throw new Error('no url');
        const o = (overridesFor(currentKey)[name] ??= {});
        o.texture = url;
        // A texture replaces the flat colour: reset to white so the details show.
        o.color = '#ffffff';
        o.repeatX ??= 1;
        o.repeatY ??= 1;
        o.offsetX ??= 0;
        o.offsetY ??= 0;
        repeatXInput.value = String(o.repeatX);
        repeatYInput.value = String(o.repeatY);
        offsetXInput.value = String(o.offsetX);
        offsetYInput.value = String(o.offsetY);
        applyOverrideToMaterials(name, o);
        colorInput.value = o.color;
        swatch.style.background = o.color;
        status.textContent = `Replaced ${name} texture (not saved yet).`;
        void refreshThumb(texWrap, name);
      } catch {
        status.textContent = 'Could not upload the texture.';
      }
    });

    // Texture size: how many times the image repeats across and down the material.
    const repeatXInput = el('input', { type: 'number', min: '0.1', max: '64', step: '0.25' });
    repeatXInput.value = String(ov?.repeatX ?? 1);
    const repeatYInput = el('input', { type: 'number', min: '0.1', max: '64', step: '0.25' });
    repeatYInput.value = String(ov?.repeatY ?? 1);
    const offsetXInput = el('input', { type: 'number', min: '-1', max: '1', step: '0.05' });
    offsetXInput.value = String(ov?.offsetX ?? 0);
    const offsetYInput = el('input', { type: 'number', min: '-1', max: '1', step: '0.05' });
    offsetYInput.value = String(ov?.offsetY ?? 0);
    const rotationInput = el('input', { type: 'number', min: '-360', max: '360', step: '5' });
    rotationInput.value = String(ov?.rotation ?? 0);
    const sideRotInputs = new Map<SideKey, HTMLInputElement>();
    const sideRepeatXInputs = new Map<SideKey, HTMLInputElement>();
    const sideRepeatYInputs = new Map<SideKey, HTMLInputElement>();
    const sideOffsetXInputs = new Map<SideKey, HTMLInputElement>();
    const sideOffsetYInputs = new Map<SideKey, HTMLInputElement>();
    const updateTexture = () => {
      const o = overridesFor(currentKey)[name];
      const sideKeys = SIDE_KEYS.filter((k) => !!o?.sides?.[k]?.texture);
      if (!o?.texture && !sideKeys.length) {
        status.textContent = 'Replace the texture first, then set its tiles.';
        return;
      }
      const rx = Math.max(0.1, Math.min(64, Number(repeatXInput.value) || 1));
      const ry = Math.max(0.1, Math.min(64, Number(repeatYInput.value) || 1));
      const ox = Math.max(-1, Math.min(1, Number(offsetXInput.value) || 0));
      const oy = Math.max(-1, Math.min(1, Number(offsetYInput.value) || 0));
      const rot = Math.max(-360, Math.min(360, Number(rotationInput.value) || 0));
      o.repeatX = rx;
      o.repeatY = ry;
      o.offsetX = ox;
      o.offsetY = oy;
      o.rotation = rot;
      const sideMap = sideGrouped.get(name);
      if (sideMap) {
        for (const sideKey of SIDE_KEYS) {
          const so = o.sides?.[sideKey];
          const srx = Math.max(0.1, Math.min(64, so?.repeatX ?? rx));
          const sry = Math.max(0.1, Math.min(64, so?.repeatY ?? ry));
          const sox = Math.max(-1, Math.min(1, so?.offsetX ?? ox));
          const soy = Math.max(-1, Math.min(1, so?.offsetY ?? oy));
          const srot = Math.max(-360, Math.min(360, so?.rotation ?? rot));
          for (const mat of sideMap.get(sideKey) ?? []) {
            if (!mat.map) continue;
            mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
            mat.map.center.set(0.5, 0.5);
            mat.map.repeat.set(srx, sry);
            mat.map.offset.set(sox, soy);
            mat.map.rotation = (srot * Math.PI) / 180;
            mat.map.needsUpdate = true;
          }
        }
      } else {
        for (const mat of mats) {
          if (!mat.map) continue;
          mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
          mat.map.center.set(0.5, 0.5);
          mat.map.repeat.set(rx, ry);
          mat.map.offset.set(ox, oy);
          mat.map.rotation = (rot * Math.PI) / 180;
          mat.map.needsUpdate = true;
        }
      }
      status.textContent = `Set ${name} texture transform (not saved yet).`;
    };
    repeatXInput.addEventListener('input', updateTexture);
    repeatYInput.addEventListener('input', updateTexture);
    offsetXInput.addEventListener('input', updateTexture);
    offsetYInput.addEventListener('input', updateTexture);
    rotationInput.addEventListener('input', () => {
      updateTexture();
      const o = overridesFor(currentKey)[name];
      for (const [k, input] of sideRotInputs) {
        if (o?.sides?.[k]?.rotation === undefined) input.value = String(o?.rotation ?? 0);
      }
    });

    const sideTitle = {
      front: 'Front', back: 'Back', left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom',
    } as Record<SideKey, string>;
    const sidesBox = el('div', { className: 'ae-sides' }, el('div', { className: 'ae-side-title', textContent: 'Side images' }));
    for (const sideKey of SIDE_KEYS) {
      const so = ov?.sides?.[sideKey];
      const sideRot = el('input', { type: 'number', min: '-360', max: '360', step: '5' });
      sideRot.value = String(so?.rotation ?? ov?.rotation ?? 0);
      sideRotInputs.set(sideKey, sideRot);
      sideRot.addEventListener('input', () => {
        const o = overridesFor(currentKey)[name] ??= {};
        const sides = (o.sides ??= {});
        const sideOv = (sides[sideKey] ??= {});
        sideOv.rotation = Math.max(-360, Math.min(360, Number(sideRot.value) || 0));
        updateTexture();
        status.textContent = `Set ${name} ${sideKey} rotation (not saved yet).`;
      });
      const sideRepeatX = el('input', { type: 'number', min: '0.1', max: '64', step: '0.25' });
      sideRepeatX.value = String(so?.repeatX ?? ov?.repeatX ?? 1);
      sideRepeatXInputs.set(sideKey, sideRepeatX);
      sideRepeatX.addEventListener('input', () => {
        const o = overridesFor(currentKey)[name] ??= {};
        const sides = (o.sides ??= {});
        const sideOv = (sides[sideKey] ??= {});
        sideOv.repeatX = Math.max(0.1, Math.min(64, Number(sideRepeatX.value) || 1));
        updateTexture();
        status.textContent = `Set ${name} ${sideKey} size X (not saved yet).`;
      });
      const sideRepeatY = el('input', { type: 'number', min: '0.1', max: '64', step: '0.25' });
      sideRepeatY.value = String(so?.repeatY ?? ov?.repeatY ?? 1);
      sideRepeatYInputs.set(sideKey, sideRepeatY);
      sideRepeatY.addEventListener('input', () => {
        const o = overridesFor(currentKey)[name] ??= {};
        const sides = (o.sides ??= {});
        const sideOv = (sides[sideKey] ??= {});
        sideOv.repeatY = Math.max(0.1, Math.min(64, Number(sideRepeatY.value) || 1));
        updateTexture();
        status.textContent = `Set ${name} ${sideKey} size Y (not saved yet).`;
      });
      const sideOffsetX = el('input', { type: 'number', min: '-1', max: '1', step: '0.05' });
      sideOffsetX.value = String(so?.offsetX ?? ov?.offsetX ?? 0);
      sideOffsetXInputs.set(sideKey, sideOffsetX);
      sideOffsetX.addEventListener('input', () => {
        const o = overridesFor(currentKey)[name] ??= {};
        const sides = (o.sides ??= {});
        const sideOv = (sides[sideKey] ??= {});
        sideOv.offsetX = Math.max(-1, Math.min(1, Number(sideOffsetX.value) || 0));
        updateTexture();
        status.textContent = `Set ${name} ${sideKey} offset X (not saved yet).`;
      });
      const sideOffsetY = el('input', { type: 'number', min: '-1', max: '1', step: '0.05' });
      sideOffsetY.value = String(so?.offsetY ?? ov?.offsetY ?? 0);
      sideOffsetYInputs.set(sideKey, sideOffsetY);
      sideOffsetY.addEventListener('input', () => {
        const o = overridesFor(currentKey)[name] ??= {};
        const sides = (o.sides ??= {});
        const sideOv = (sides[sideKey] ??= {});
        sideOv.offsetY = Math.max(-1, Math.min(1, Number(sideOffsetY.value) || 0));
        updateTexture();
        status.textContent = `Set ${name} ${sideKey} offset Y (not saved yet).`;
      });
      const sideFile = el('input', { type: 'file', accept: 'image/*' });
      sideFile.style.display = 'none';
      const sidePick = el('button', { textContent: so?.texture ? 'Replace…' : 'Image…' });
      sidePick.addEventListener('click', () => sideFile.click());
      const sideClear = el('button', { textContent: 'Clear' });
      sideClear.disabled = !so || Object.keys(so).length === 0;
      sideFile.addEventListener('change', async () => {
        const file = sideFile.files?.[0];
        sideFile.value = '';
        if (!file) return;
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        if (!IMAGE_EXT.has(ext)) {
          status.textContent = 'Unsupported image type. Use png, jpg, webp, gif or bmp.';
          return;
        }
        status.textContent = `Uploading ${sideKey} texture…`;
        try {
          const res = await fetch(`/asset-texture/upload.${ext}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'X-Admin-Token': adminToken() ?? '' },
            body: file,
          });
          if (!res.ok) throw new Error(String(res.status));
          const data = await res.json();
          const url = typeof data?.url === 'string' ? data.url : '';
          if (!url) throw new Error('no url');
          const o = overridesFor(currentKey)[name] ??= {};
          const sides = (o.sides ??= {});
          const sideOv = (sides[sideKey] ??= {});
          sideOv.texture = url;
          sidePick.textContent = 'Replace…';
          sideClear.disabled = false;
          applyOverrideToMaterials(name, o);
          status.textContent = `Set ${name} ${sideKey} image (not saved yet).`;
          void refreshThumb(texWrap, name);
        } catch {
          status.textContent = `Could not upload the ${sideKey} image.`;
        }
      });
      sideClear.addEventListener('click', () => {
        const o = overridesFor(currentKey)[name];
        if (!o?.sides?.[sideKey]) return;
        delete o.sides[sideKey];
        if (Object.keys(o.sides).length === 0) delete o.sides;
        sidePick.textContent = 'Image…';
        sideClear.disabled = true;
        sideRot.value = String(o.rotation ?? 0);
        sideRepeatX.value = String(o.repeatX ?? 1);
        sideRepeatY.value = String(o.repeatY ?? 1);
        sideOffsetX.value = String(o.offsetX ?? 0);
        sideOffsetY.value = String(o.offsetY ?? 0);
        applyOverrideToMaterials(name, o);
        status.textContent = `Cleared ${name} ${sideKey} image (not saved yet).`;
        void refreshThumb(texWrap, name);
      });
      sidesBox.append(
        el(
          'div',
          { className: 'ae-side-row' },
          el('span', { className: 'ae-side-name', textContent: sideTitle[sideKey] }),
          sideRot,
          sidePick,
          sideClear,
          sideFile,
        ),
        el(
          'div',
          { className: 'ae-side-row' },
          el('span', { className: 'ae-side-name', textContent: 'Size/pos' }),
          sideRepeatX,
          sideRepeatY,
          sideOffsetX,
          sideOffsetY,
        ),
      );
    }

    const clearBtn = el('button', { textContent: 'Clear' });
    clearBtn.addEventListener('click', () => {
      const o = overridesFor(currentKey);
      delete o[name];
      applyOverrideToMaterials(name, undefined);
      buildMaterialsUi();
      status.textContent = `Cleared ${name} overrides (not saved yet).`;
    });

    const texWrap = el('div', { className: 'ae-mat-tex' });
    void refreshThumb(texWrap, name);

    async function refreshThumb(wrap: HTMLElement, matName: string) {
      const firstMat = grouped.get(matName)?.[0];
      const url = await textureThumbUrl(firstMat?.map);
      wrap.replaceChildren();
      if (url) {
        wrap.append(el('img', { src: url, alt: matName }), 'Current texture');
      } else {
        wrap.append('No texture');
      }
    }

    const row = el(
      'div',
      { className: 'ae-mat' },
      el('div', { className: 'ae-mat-head' }, swatch, el('span', { className: 'ae-mat-name', textContent: name })),
      el('div', { className: 'ae-mat-row' }, el('label', {}, 'Colour', colorInput), pickBtn),
      el('div', { className: 'ae-mat-row' }, el('label', {}, 'Tiles X', repeatXInput), el('label', {}, 'Tiles Y', repeatYInput)),
      el('div', { className: 'ae-mat-row' }, el('label', {}, 'Offset X', offsetXInput), el('label', {}, 'Offset Y', offsetYInput)),
      el('div', { className: 'ae-mat-row' }, el('label', {}, 'Rotation°', rotationInput)),
      sidesBox,
      el('div', { className: 'ae-mat-row' }, clearBtn),
      texWrap,
      fileInput,
    );
    return row;
  }

  function buildMaterialsUi() {
    materialsList.replaceChildren();
    colorInputs.clear();
    if (!grouped.size) {
      materialsList.append(el('p', { className: 'sub', textContent: 'No materials in this model.' }));
      return;
    }
    for (const name of [...grouped.keys()].sort()) {
      materialsList.append(buildMaterialRow(name));
    }
  }

  function buildPreviewsUi() {
    previewsList.replaceChildren();
    for (const [label, path] of PREVIEWS) {
      const img = el('img', { alt: `${label} preview` });
      img.src = previews[path] ?? `/assets/${path}`;
      const state = el('span', {
        className: 'ae-preview-state',
        textContent: previews[path] ? 'Custom image' : 'Original image',
      });
      const fileInput = el('input', { type: 'file', accept: 'image/*' });
      fileInput.style.display = 'none';
      const pickBtn = el('button', { textContent: 'Upload image…' });
      pickBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        if (!IMAGE_EXT.has(ext)) {
          status.textContent = 'Unsupported image type. Use png, jpg, webp, gif or bmp.';
          return;
        }
        status.textContent = `Building ${label} preview…`;
        try {
          const url = await uploadPreviewImage(path, file);
          previews[path] = url;
          img.src = url;
          state.textContent = 'Custom image (not saved yet).';
          status.textContent = `Changed ${label} preview (not saved yet).`;
        } catch {
          status.textContent = 'Could not make the preview image.';
        }
      });
      const resetBtn = el('button', { textContent: 'Reset to original' });
      resetBtn.addEventListener('click', () => {
        if (!previews[path]) return;
        delete previews[path];
        img.src = `/assets/${path}?t=${Date.now()}`;
        state.textContent = 'Original image (not saved yet).';
        status.textContent = `Reset ${label} preview (not saved yet).`;
      });
      previewsList.append(
        el(
          'div',
          { className: 'ae-preview' },
          img,
          el(
            'div',
            { className: 'ae-preview-info' },
            el('span', { className: 'ae-preview-name', textContent: label }),
            state,
            pickBtn,
            resetBtn,
          ),
          fileInput,
        ),
      );
    }
  }

  async function selectModel(key: string) {
    currentKey = key;
    for (const b of modelsList.querySelectorAll('button')) {
      b.classList.toggle('on', (b as HTMLButtonElement).dataset.key === key);
    }
    status.textContent = 'Loading model…';
    disposeModel();
    const glbUrl = `/weapon-models/${key}.glb?t=${Date.now()}`;
    loader.load(
      glbUrl,
      (gltf) => {
        if (currentKey !== key) return;
        // GLBs without their own material get three's default metalness-1.0 material,
        // which renders black; drop it to the level of the other weapon models.
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            const mat = m as THREE.MeshStandardMaterial | undefined;
            if (!mat || typeof mat.metalness !== 'number') continue;
            if (mat.metalness >= 0.99 && mat.roughness >= 0.99) {
              mat.metalness = 0.2;
              mat.roughness = 0.5;
              mat.needsUpdate = true;
            }
          }
        });
        model = gltf.scene;
        const rememberOriginal = (name: string, mat: THREE.MeshStandardMaterial) => {
          if (original.has(name)) return;
          original.set(name, {
            map: mat.map ?? null,
            color: '#' + mat.color.getHexString(),
            emissive: '#' + (mat.emissive?.getHexString() ?? '000000'),
          });
        };
        const addGrouped = (name: string, mat: THREE.MeshStandardMaterial) => {
          let list = grouped.get(name);
          if (!list) {
            list = [];
            grouped.set(name, list);
          }
          if (!list.includes(mat)) list.push(mat);
        };
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          if (!Array.isArray(mesh.material)) {
            const base = mesh.material as THREE.MeshStandardMaterial | undefined;
            if (base) {
              const name = base.name || 'material';
              rememberOriginal(name, base);
              if (splitGeometrySides(mesh.geometry as THREE.BufferGeometry)) {
                let sideMap = sideGrouped.get(name);
                if (!sideMap) {
                  sideMap = new Map();
                  sideGrouped.set(name, sideMap);
                }
                const clones = SIDE_KEYS.map((sideKey) => {
                  const clone = base.clone();
                  clone.name = name;
                  addGrouped(name, clone);
                  let arr = sideMap!.get(sideKey);
                  if (!arr) {
                    arr = [];
                    sideMap!.set(sideKey, arr);
                  }
                  arr.push(clone);
                  return clone;
                });
                mesh.material = clones;
                return;
              }
              addGrouped(name, base);
              return;
            }
          }
          const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
          for (const mat of mats) {
            if (!mat) continue;
            const name = mat.name || 'material';
            rememberOriginal(name, mat);
            addGrouped(name, mat);
          }
        });
        scene.add(model);
        // Apply the saved overrides on top of the model's own materials.
        for (const name of grouped.keys()) {
          applyOverrideToMaterials(name, overrides[key]?.[name]);
        }
        applyModelPlacement(model, overrides[key]?.[MODEL_SETTINGS_KEY]);
        frameModel(model);
        fillPlacementInputs();
        buildFirePointUi();
        updateFireMarkers();
        buildMaterialsUi();
        status.textContent = '';
      },
      undefined,
      () => {
        if (currentKey !== key) return;
        status.textContent = `Could not load ${key}.glb.`;
      },
    );
  }

  for (const [key, label] of MODELS) {
    const b = el('button', {}, el('span', { textContent: label }), el('span', { className: 'n', textContent: key }));
    b.dataset.key = key;
    b.addEventListener('click', () => void selectModel(key));
    modelsList.append(b);
  }

  buildPlacementUi();
  buildPreviewsUi();

  saveBtn.addEventListener('click', async () => {
    status.textContent = 'Saving…';
    try {
      const res = await fetch('/asset-textures/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken() ?? '' },
        body: JSON.stringify({ overrides: { ...overrides, [PREVIEWS_KEY]: previews } }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setWeaponOverridesCache(overrides);
      const hasPreviews = Object.keys(previews).length > 0;
      status.textContent = hasPreviews
        ? 'Saved. Reload the game page to see the new preview images in the workshop.'
        : 'Saved. Reload the game page (hard reload) to see it in play.';
    } catch {
      status.textContent = 'Could not save. Is the server running?';
    }
  });

  reloadBtn.addEventListener('click', () => {
    if (currentKey) void selectModel(currentKey);
  });

  // Simple robot preview: a box chassis + optional tower, with the currently
  // edited model attached, so wings and other parts can be seen on a robot.
  const previewTitle = el('h2', { textContent: 'Robot preview' });
  const previewCanvas = document.createElement('canvas');
  previewCanvas.style.cssText = 'width:100%;height:200px;display:block;background:#0b0d10;border:1px solid #262c34;border-radius:6px;margin:8px 0;';
  const chassisSel = document.createElement('select');
  const towerSel = document.createElement('select');
  for (const [v, t] of [['r1', 'Small chassis'], ['r2', 'Medium chassis'], ['r3', 'Large chassis']]) {
    const o = document.createElement('option'); o.value = v; o.textContent = t; chassisSel.append(o);
  }
  for (const [v, t] of [['none', 'No tower'], ['t1', 'Small tower'], ['t2', 'Medium tower'], ['t3', 'Large tower']]) {
    const o = document.createElement('option'); o.value = v; o.textContent = t; towerSel.append(o);
  }
  const previewRow = el('div', { className: 'ae-mat-row' }, chassisSel, towerSel);
  side.append(previewTitle, previewCanvas, previewRow);

  const previewRenderer = new THREE.WebGLRenderer({ canvas: previewCanvas, antialias: true });
  previewRenderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const previewScene = new THREE.Scene();
  previewScene.background = new THREE.Color(0x0b0d10);
  const previewCamera = new THREE.PerspectiveCamera(45, 1, 1, 100000);
  const previewControls = new OrbitControls(previewCamera, previewCanvas);
  previewControls.enableDamping = true;
  previewScene.add(new THREE.HemisphereLight(0xffffff, 0x263040, 1.4));
  const pd = new THREE.DirectionalLight(0xffffff, 2.2); pd.position.set(120, 240, 180); previewScene.add(pd);
  let previewRobot: THREE.Group | null = null;
  let previewPart: THREE.Object3D | null = null;
  let previewPartMirror: THREE.Object3D | null = null;
  let lastModelRef: THREE.Object3D | null = null;

  function chassisSize(v: string): [number, number, number] {
    return v === 'r2' ? [90, 24, 110] : v === 'r3' ? [110, 28, 130] : [70, 20, 90];
  }
  function towerSize(v: string): [number, number, number] {
    return v === 't2' ? [30, 40, 30] : v === 't3' ? [36, 48, 36] : [24, 32, 24];
  }

  async function rebuildPreviewRobot() {
    if (previewRobot) { previewScene.remove(previewRobot); previewRobot = null; }
    await membersReady;
    const g = new THREE.Group();
    try {
      const chassisName = chassisSel.value === 'r2' ? 'Ram mellan' : chassisSel.value === 'r3' ? 'Ram stor' : 'Ram liten';
      const towerName = towerSel.value === 't2' ? 'Torn mellan' : towerSel.value === 't3' ? 'Torn stort' : towerSel.value === 't1' ? 'Torn litet' : null;
      const memberName = chassisSel.value === 'r2' ? 'robot2' : chassisSel.value === 'r3' ? 'robot3' : 'robot1';
      const src = member3d(memberName) as any;
      if (!src || !src.file) throw new Error('no chassis member file');
      const file = src.file;
      const cm = file.build(chassisName);
      if (cm) { cm.rotation.y = Math.PI; g.add(cm); } else console.warn('chassis model not found', chassisName);
      if (towerName) {
        try {
          const tm = file.build(towerName);
          if (tm) { tm.rotation.y = Math.PI; g.add(tm); } else console.warn('tower model not found', towerName);
        } catch (e) { console.warn('tower model missing', e); }
      }
    } catch (err) {
      console.error('robot preview model load failed:', err);
      const [cx, cy, cz] = chassisSize(chassisSel.value);
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(cx, cy, cz), new THREE.MeshStandardMaterial({ color: 0x6f8aa6 }));
      chassis.position.y = cy / 2;
      g.add(chassis);
      const towerVal = towerSel.value;
      if (towerVal !== 'none') {
        const [tx, ty, tz] = towerSize(towerVal);
        const tower = new THREE.Mesh(new THREE.BoxGeometry(tx, ty, tz), new THREE.MeshStandardMaterial({ color: 0x93a1b0 }));
        tower.position.y = cy + ty / 2;
        g.add(tower);
      }
    }
    // attach current model clone
    if (model) {
      try {
        const clone = model.clone(true);
        clone.name = 'preview-part';
        g.add(clone);
        previewPart = clone;
      } catch { /* ignore */ }
      // Mirror bargeboards so the preview matches the in-game two-sided result.
      if (currentKey === 'bargeboards') {
        try {
          const clone2 = model.clone(true);
          clone2.name = 'preview-part-mirror';
          const mirror = new THREE.Group();
          mirror.scale.x = -1;
          mirror.add(clone2);
          g.add(mirror);
          previewPartMirror = clone2;
        } catch { /* ignore */ }
      } else {
        previewPartMirror = null;
      }
    } else {
      previewPart = null;
      previewPartMirror = null;
    }
    previewScene.add(g);
    previewRobot = g;
    // frame camera
    const box = new THREE.Box3().setFromObject(g);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    previewCamera.near = Math.max(0.05, maxDim / 1000);
    previewCamera.far = maxDim * 100;
    previewCamera.position.set(center.x + maxDim * 1.8, center.y + maxDim * 1.2, center.z + maxDim * 2.0);
    previewCamera.updateProjectionMatrix();
    previewControls.target.copy(center);
    previewControls.update();
  }

  chassisSel.addEventListener('change', rebuildPreviewRobot);
  towerSel.addEventListener('change', rebuildPreviewRobot);

  function previewFrame() {
    if (model !== lastModelRef) {
      lastModelRef = model;
      rebuildPreviewRobot();
    }
    // Keep the previewed part in sync with live placement edits.
    if (previewPart && model) {
      previewPart.position.copy(model.position);
      previewPart.rotation.copy(model.rotation);
      previewPart.scale.copy(model.scale);
    }
    if (previewPartMirror && model) {
      previewPartMirror.position.copy(model.position);
      previewPartMirror.rotation.copy(model.rotation);
      previewPartMirror.scale.copy(model.scale);
    }
    previewControls.update();
    // resize
    const w = previewCanvas.clientWidth || 1;
    const h = previewCanvas.clientHeight || 1;
    if (previewCanvas.width !== w || previewCanvas.height !== h) {
      previewRenderer.setSize(w, h, false);
      previewCamera.aspect = w / h;
      previewCamera.updateProjectionMatrix();
    }
    previewRenderer.render(previewScene, previewCamera);
    requestAnimationFrame(previewFrame);
  }
  // initial
  setTimeout(rebuildPreviewRobot, 0);
  previewFrame();

  function frame() {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  frame();

  await selectModel(MODELS[0][0]);
}
