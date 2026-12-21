// The map builder: a top-down editor over the arena's own map pixels (mapdata.ts).
//
//   index.html?editor            start a new map
//   index.html?editor&map=name   edit a saved one (?map=test or ?map=arena edits a copy of
//                                a built-in: the test arena, or the local arena's layout)
//
// Pieces are drawn where the game puts them: walls, the floor pit, the fire pit, spike
// traps, fences and floor paint. Save keeps the map in this browser; Play reloads the
// arena with it (?map=name). The 3D view previews the same data and adds image layers
// (editor3d.ts); the arena builds that world from the same map when it is played
// (custommap.ts, mapscene.ts).

import {
  ARENA_LAYOUT,
  BUILT_IN_TRACKS,
  FLOOR,
  KERB_HEIGHT,
  MAP,
  WALL_HEIGHT,
  blankMap,
  deleteMap,
  findMap,
  isBuiltInMap,
  isBuiltInTrack,
  mapsReady,
  saveMap,
  shareMap,
  getMyRobotNames,
  savedMaps,
  type GameMap,
  mapExtents,
  type ImageLayer,
  type Prop,
  type TextureSwap,
  type ImageLayerMode,
  type Rect,
  type MapBackground,
  MAP_BACKGROUNDS,
  type MapBelow,
  MAP_BELOW,
  type BelowTextures,
  BELOW_TEXTURE_KEYS,
  type Pit,
  type SpikeTrap,
  type FirePit,
  FENCE_OFFSET,
  FENCE_WIDTH,
  rectCorners,
  adminToken,
} from './mapdata';
import {
  FIRE_PIT_PRESETS,
  FIRE_PIT_RIMS,
  FIRE_PIT_SHAPES,
  FIRE_PIT_SURFACES,
  PIT_PRESETS,
  SPIKE_PRESETS,
  SPIKE_SHAPES,
  WARNING_PATTERNS,
  firePitPreset,
  firePitShapePoints,
  pitPreset,
  resolveFirePitStyle,
  resolvePitStyle,
  resolveSpikeTrapStyle,
  spikeTrapPreset,
  type PitWallStyles,
  type ResolvedSurfaceStyle,
  type ResolvedWarningStyle,
  type TrapSurfaceStyle,
  type TrapWarningPattern,
  type TrapWarningStyle,
} from './trapstyles';
import { createMapPreview, type MapPreview } from './editor3d';
import { ARENA_MODELS, ARENA_TEXTURES } from './arenaworld';
import { BACKGROUNDS, BELOW_OPTIONS, PROP_CATALOG, PROP_CATEGORIES, isGeneratedProp, isCustomProp, propDefaults, registerCustomProp, persistCustomProps, customProps, buildPointGeometry, buildModelGroup, type CustomPropDef } from './props3d';
import { saveProp, uploadModel, refreshProps as refreshPropsFromServer } from './propdata';
import { generatePropFromText } from './propgen';

/** The generated props (props3d.ts), grouped by category for the model menu. */
const GENERATED_PROPS = PROP_CATEGORIES.map((category) => ({
  category,
  props: PROP_CATALOG.filter((p) => p.category === category),
}));

/** The arena's models a map can place as props: its scenery, not its weapon effects. */
const PROP_MODELS = ARENA_MODELS.map((m) => m.name)
  .filter((n) => !/^(olja|lim|pang|granat|mina|spik|laserray|pitsmoke|pitfire|explosion|dummy)/.test(n))
  .sort();

type Tool =
  | 'select'
  | 'kerb'
  | 'wall'
  | 'spikes'
  | 'pit'
  | 'cut'
  | 'firepit'
  | 'fence'
  | 'paint'
  | 'prop'
  | 'extend'
  | 'erase';

const TOOLS: [Tool, string, string][] = [
  ['select', 'Select', 'Click a piece to select it, then drag to move it; select a pit, spike trap or fire pit to edit its style; Ctrl+Z undoes.'],
  ['kerb', 'Kerb', 'Low wall: stops a robot, low enough to see over. Drag a rectangle.'],
  ['wall', 'Wall', 'Full wall. Drag a rectangle.'],
  ['spikes', 'Spike trap', 'Raises spikes under a robot that stays on it a second. Drag a rectangle.'],
  ['pit', 'Floor pit', 'A hole a robot falls into. Drag a rectangle (one per map).'],
  ['cut', 'Floor hole', 'Cut a hole in the floor: floor textures are cut away and a robot falls in. Drag a rectangle.'],
  ['firepit', 'Fire pit', 'Burns robots that stop on it. Click to place (one per map).'],
  ['fence', 'Fence', 'Collision line only: robots bounce off it; drag along the line. Place a fence texture prop on it for the visible fence. It is a dashed marker, not 3D geometry.'],
  ['paint', 'Paint', 'Floor paint: looks only. Drag a rectangle.'],
  ['prop', 'Prop', 'Click to place the chosen arena model; drag a prop to move it.'],
  ['extend', 'Extend', 'Drag out a floor piece: robots can drive on it. Select it to set its exact width, height and rotation (or press Q/E to turn it 15\u00b0), so you can build track straights and turns. Works on a map with its own floor.'],
  ['erase', 'Erase', 'Click a piece to remove it.'],
];

/** Paint colours offered for decals. */
const PALETTE = ['#d8a72c', '#b0452f', '#4aa09a', '#7d8895', '#e6e6e6', '#2e6fd0'];

/** How an image layer can be used, in the order the menus offer them. */
const IMAGE_MODES: [ImageLayerMode, string][] = [
  ['floor', 'Floor texture'],
  ['wall', 'Upright panel'],
  ['walls', 'Wall texture (all walls)'],
  ['kerbs', 'Kerb texture (all kerbs)'],
];

const isSkin = (mode: ImageLayerMode) => mode === 'walls' || mode === 'kerbs';

/** The built-in maps offered in the list, with the note shown beside each. */
const BUILT_INS: [name: string, note: string][] = [
  ['test', 'test arena (Save writes over it)'],
  ['arena', 'the local arena (edits make a copy)'],
  ...BUILT_IN_TRACKS.map((n): [string, string] => [
    n,
    n === 'track'
      ? 'racing track loop: use Extend to add floor pieces with their own width and angle'
      : 'built-in race track (edits make a copy; admins edit in place)',
  ]),
];

/**
 * The name a loaded map is edited under. The test arena keeps its own name, so saving it
 * replaces the built-in test map (a saved map called "test" is found first); the local
 * arena keeps its own collisions, so it is only ever edited as a copy.
 */
function copyName(name: string): string {
  const lower = name.toLowerCase();
  if (lower === 'arena') return 'arena copy';
  // Admins edit built-in race tracks in place; other users get a copy.
  if (isBuiltInTrack(lower) && !adminToken()) return `${name} copy`;
  return name;
}

/** Whether saving under this name replaces the built-in test arena. */
const isTestMap = (name: string) => name.trim().toLowerCase() === 'test';

const CSS = `
#mapeditor { position: fixed; inset: 0; display: flex; background: #0b0d10; color: #ccc; font: 13px/1.35 system-ui, sans-serif; user-select: none; }
#mapeditor canvas { flex: 1; min-width: 0; height: 100%; display: block; cursor: crosshair; touch-action: none; }
#mapeditor aside { width: 300px; box-sizing: border-box; padding: 14px 16px; overflow-y: auto; background: #14171b; border-left: 1px solid #262c34; }
#mapeditor h1 { margin: 0 0 2px; font-size: 16px; color: #fff; }
#mapeditor .sub { margin: 0 0 12px; color: #7c8794; font-size: 12px; }
#mapeditor h2 { margin: 16px 0 6px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #7c8794; }
#mapeditor input[type=text], #mapeditor input[type=number], #mapeditor select { width: 100%; box-sizing: border-box; background: #1d222a; color: #eee; border: 1px solid #333c47; border-radius: 4px; padding: 5px 7px; font: inherit; }
#mapeditor input[type=range] { width: 100%; accent-color: #6f8aa6; }
#mapeditor .viewbar { display: flex; gap: 6px; margin-top: 8px; }
#mapeditor .viewbar button { flex: 1; text-align: center; }
#mapeditor .tools { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
#mapeditor button { font: inherit; color: #ddd; background: #1d222a; border: 1px solid #333c47; border-radius: 4px; padding: 6px 8px; cursor: pointer; text-align: left; }
#mapeditor button:hover { border-color: #4b5968; }
#mapeditor button.on { background: #26313d; border-color: #6f8aa6; color: #fff; }
#mapeditor .row { display: flex; gap: 6px; margin-top: 8px; }
#mapeditor .row button { flex: 1; text-align: center; }
#mapeditor .swatches { display: flex; gap: 6px; margin-top: 8px; }
#mapeditor .swatches button { width: 26px; height: 22px; padding: 0; border-radius: 3px; border: 2px solid transparent; }
#mapeditor .swatches button.on { border-color: #fff; }
#mapeditor .maps { display: flex; flex-direction: column; gap: 4px; }
#mapeditor .maps button { display: flex; justify-content: space-between; gap: 8px; }
#mapeditor .maps .n { color: #7c8794; font-size: 11px; }
#mapeditor .hint { margin: 8px 0 0; color: #7c8794; font-size: 12px; min-height: 34px; }
#mapeditor .status { margin: 10px 0 0; color: #8fb98f; font-size: 12px; min-height: 16px; white-space: pre-wrap; }
#mapeditor .field { display: flex; flex-direction: column; gap: 3px; color: #7c8794; font-size: 11px; }
#mapeditor .check { display: flex; align-items: center; gap: 6px; margin-top: 8px; color: #7c8794; font-size: 11px; }
#mapeditor .check input { width: auto; margin: 0; accent-color: #6f8aa6; }
#mapeditor .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 8px; }
#mapeditor input[type=color] { width: 100%; height: 28px; box-sizing: border-box; padding: 1px 2px; background: #1b2129; border: 1px solid var(--line-strong, #3a4553); border-radius: 4px; cursor: pointer; }
#mapeditor h3 { margin: 14px 0 2px; font-size: 11px; letter-spacing: 0.07em; text-transform: uppercase; color: #8fa0b1; }
#mapeditor .surface-block { margin-top: 8px; padding: 8px 9px; background: rgba(255, 255, 255, 0.025); border: 1px solid #262c34; border-radius: 6px; }
#mapeditor .surface-title { font-size: 12px; font-weight: 600; color: #d7dde4; }
#mapeditor .surface-block .grid2 { margin-top: 6px; }
#mapeditor .tex-details { margin-top: 6px; }
#mapeditor .tex-details summary { cursor: pointer; font-size: 11px; color: #8fa0b1; list-style: none; user-select: none; }
#mapeditor .tex-details summary::-webkit-details-marker { display: none; }
#mapeditor .tex-details summary::before { content: '\\25B8  '; color: #6f8aa6; }
#mapeditor .tex-details[open] summary::before { content: '\\25BE  '; }
#mapeditor .tex-details .field { margin-top: 6px; }
#mapeditor .style-note { margin: 6px 0 0; color: #7c8794; font-size: 11px; line-height: 1.4; }
#mapeditor .image-row { display: flex; gap: 6px; margin-top: 8px; }
#mapeditor .image-row input[type=text] { flex: 1; min-width: 0; }
#mapeditor .image-row button { flex: none; }
#mapeditor .layers { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
#mapeditor .layers .empty { margin: 0; color: #7c8794; font-size: 12px; }
#mapeditor .layer { display: flex; align-items: center; gap: 8px; width: 100%; padding: 4px; text-align: left; }
#mapeditor .layer img { width: 42px; height: 30px; flex: none; object-fit: cover; border-radius: 3px; background: #0b0d10; }
#mapeditor .layer-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
#mapeditor .layer-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#mapeditor .layer-controls { margin-top: 8px; padding-top: 8px; border-top: 1px solid #262c34; }
#mapeditor .bar { display: flex; gap: 6px; margin-top: 8px; }
#mapeditor .bar button { flex: 1; text-align: center; }
#mapeditor .viewnote { margin: 6px 0 0; color: #7c8794; font-size: 11px; overflow-wrap: anywhere; }
#mapeditor .mapnav { position: sticky; top: 0; z-index: 5; display: flex; gap: 6px; margin: -14px -16px 12px; padding: 10px 16px; background: #14171b; border-bottom: 1px solid #262c34; }
#mapeditor .mapnav a { color: #6f8aa6; text-decoration: none; font-size: 12px; padding: 4px 8px; border: 1px solid #333c47; border-radius: 4px; background: #1d222a; }
#mapeditor .mapnav a:hover { border-color: #4b5968; color: #fff; }
/* Polish: a calmer background, clearer fields and a little depth on the controls. */
#mapeditor { --line: #262c34; --line-strong: #3a4553; --text: #d7dde4; background: radial-gradient(1200px 800px at 28% 18%, #12161c 0%, #0b0d10 70%); color: var(--text); }
#mapeditor aside { width: 320px; padding: 0 16px 18px; background: linear-gradient(180deg, #161a20, #111419); box-shadow: -18px 0 40px rgba(0, 0, 0, 0.35); }
#mapeditor .mapnav { margin: 0 -16px 14px; padding: 10px 16px; background: rgba(12, 15, 19, 0.92); }
#mapeditor h1 { font-size: 17px; letter-spacing: 0.01em; }
#mapeditor h2 { color: #8fa0b1; }
#mapeditor button { background: #1b2129; border-color: var(--line-strong); transition: background 0.12s ease, border-color 0.12s ease, transform 0.06s ease; }
#mapeditor button:hover { background: #232a34; border-color: #50606f; color: #fff; }
#mapeditor button:active { transform: translateY(1px); }
#mapeditor button.on { background: linear-gradient(180deg, #2c3a48, #243040); border-color: #7fa6c9; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 0 0 1px rgba(127, 166, 201, 0.25); }
#mapeditor input[type=text], #mapeditor input[type=number], #mapeditor select { background: #1b2129; border-color: var(--line-strong); }
#mapeditor input:focus, #mapeditor select:focus { outline: 2px solid rgba(127, 166, 201, 0.45); outline-offset: 1px; border-color: #7fa6c9; }
#mapeditor aside::-webkit-scrollbar { width: 10px; }
#mapeditor aside::-webkit-scrollbar-thumb { background: #2a323c; border-radius: 6px; border: 2px solid transparent; background-clip: content-box; }
#mapeditor aside::-webkit-scrollbar-thumb:hover { background: #3a4552; background-clip: content-box; }
#mapeditor .field { color: #93a1b0; }
#mapeditor .hint { margin-top: 10px; padding: 8px 10px; background: rgba(255, 255, 255, 0.03); border: 1px solid var(--line); border-radius: 6px; }
#mapeditor .status { padding-left: 10px; border-left: 2px solid rgba(143, 185, 143, 0.5); }
/* The prop builder modal: the same look as the editor panel. */
#propbuilder { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: stretch; overflow: hidden; padding: 14px; box-sizing: border-box; background: rgba(6, 8, 11, 0.84); font: 13px/1.4 system-ui, sans-serif; color: #d7dde4; user-select: none; }
#propbuilder .pb-panel { flex: 1; min-width: 0; min-height: 0; overflow: hidden; display: flex; gap: 12px; }
#propbuilder .pb-canvas { flex: 1; min-width: 0; min-height: 0; height: 100%; background: radial-gradient(700px 500px at 50% 40%, #151a21, #0b0d10 75%); border: 1px solid #262c34; border-radius: 10px; box-shadow: inset 0 0 60px rgba(0, 0, 0, 0.45); touch-action: none; }
#propbuilder .pb-side { flex: 0 0 auto; width: 380px; max-width: 92vw; max-height: 100%; display: flex; flex-direction: column; gap: 10px; padding: 16px; background: #14171b; border: 1px solid #262c34; border-radius: 10px; overflow: auto; box-sizing: border-box; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); }
#propbuilder .pb-title { margin: 0; font-size: 16px; color: #fff; }
#propbuilder .pb-hint { margin: 0; font-size: 12px; color: #8492a0; }
#propbuilder h3 { margin: 4px 0 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8fa0b1; }
#propbuilder label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #93a1b0; }
#propbuilder input { width: 100%; box-sizing: border-box; background: #1b2129; color: #eee; border: 1px solid #3a4553; border-radius: 4px; padding: 5px 7px; font: inherit; }
#propbuilder input[type=color] { padding: 2px; height: 30px; }
#propbuilder input:focus { outline: 2px solid rgba(127, 166, 201, 0.45); outline-offset: 1px; border-color: #7fa6c9; }
#propbuilder button { font: inherit; color: #ddd; background: #1b2129; border: 1px solid #3a4553; border-radius: 4px; padding: 6px 8px; cursor: pointer; transition: background 0.12s ease, border-color 0.12s ease; }
#propbuilder button:hover { background: #232a34; border-color: #50606f; color: #fff; }
#propbuilder button:active { transform: translateY(1px); }
#propbuilder .pb-primary { background: linear-gradient(180deg, #2c3a48, #243040); border-color: #7fa6c9; }
#propbuilder .pb-points { font-size: 12px; max-height: 240px; overflow: auto; border: 1px solid #262c34; border-radius: 6px; background: #101418; padding: 4px; }
#propbuilder .pb-points > div { padding: 3px 6px; border-radius: 4px; cursor: pointer; }
#propbuilder .pb-points > div:hover { background: rgba(255, 255, 255, 0.05); }
#propbuilder .pb-parthead { margin-top: 4px; padding: 4px 6px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #8fa0b1; background: rgba(255, 255, 255, 0.04); border-radius: 4px; }
#propbuilder .pb-parthead.on { color: #cfe4f7; background: rgba(127, 166, 201, 0.18); }
#propbuilder .pb-status { font-size: 12px; color: #8fb98f; min-height: 16px; }
`;

interface Point {
  h: number;
  v: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const snap = (n: number) => Math.round(n / 10) * 10;

/** A rectangle from two drag corners, snapped but not clamped (the Extend tool uses it). */
function rawRect(a: Point, b: Point): Rect {
  return {
    left: snap(Math.min(a.h, b.h)),
    top: snap(Math.min(a.v, b.v)),
    right: snap(Math.max(a.h, b.h)),
    bottom: snap(Math.max(a.v, b.v)),
  };
}

/** A rectangle from two drag corners, snapped and kept inside the driveable floor. */
function rectOf(ext: Rect, a: Point, b: Point): Rect {
  return {
    left: clamp(snap(Math.min(a.h, b.h)), ext.left, ext.right),
    top: clamp(snap(Math.min(a.v, b.v)), ext.top, ext.bottom),
    right: clamp(snap(Math.max(a.h, b.h)), ext.left, ext.right),
    bottom: clamp(snap(Math.max(a.v, b.v)), ext.top, ext.bottom),
  };
}

const inside = (r: Rect, p: Point) => p.h >= r.left && p.h <= r.right && p.v >= r.top && p.v <= r.bottom;

/** Hit test for a (possibly rotated) wall/kerb rect. */
const insideRotated = (r: any, p: Point) => {
  const rot = r.rotation ?? 0;
  if (!rot) return inside(r, p);
  const cx = (r.left + r.right) / 2;
  const cy = (r.top + r.bottom) / 2;
  const rad = (-rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.h - cx;
  const dy = p.v - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const hw = (r.right - r.left) / 2;
  const hh = (r.bottom - r.top) / 2;
  return Math.abs(lx) <= hw && Math.abs(ly) <= hh;
};

/** Hit test for a (possibly rotated) fence. */
const fenceHit = (f: any, p: Point) => {
  const rot = f.rotation ?? 0;
  const width = f.width ?? FENCE_OFFSET * 2;
  const halfLen = (f.bottom - f.top) / 2;
  const cy = (f.top + f.bottom) / 2;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // transform point into fence-local coords
  const dx = p.h - f.h;
  const dy = p.v - cy;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  // two lines at +/- width/2 along x
  for (const side of [-1, 1]) {
    const cx = side * width / 2;
          if (Math.abs(lx - cx) <= FENCE_WIDTH / 2 + 4 && Math.abs(ly) <= halfLen + 4) return true;
  }
  return false;
};

/** Whether two map rects overlap (touching edges do not count). */
const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
}

export async function openMapEditor() {
  await mapsReady;
  await refreshPropsFromServer();
  const params = new URLSearchParams(location.search);
  const wanted = params.get('map');
  const start = (wanted && findMap(wanted)) ?? null;
  let map: GameMap = start
    ? { ...structuredClone(start), name: copyName(start.name) }
    : blankMap('my map');
  map.images ??= [];
  map.props ??= [];
  map.textures ??= [];
  map.floorHoles ??= [];
  map.floorPieces ??= [];
  let tool: Tool = 'kerb';
  let propModel = PROP_CATALOG[0]?.name ?? PROP_MODELS[0] ?? '';
  let selectedProp = -1;
  let draggingProp: Prop | null = null;
  // Selecting and moving arbitrary pieces (walls, kerbs, traps, ...).
  let selectedPiece: { kind: string; index: number } | null = null;
  // In select mode, props can be ignored so walls, kerbs, fences, traps and pits under
  // them stay reachable (props cover them in the 2D view).
  let selectPiecesOnly = false;
  let draggingPiece: { kind: string; index: number; startH: number; startV: number; orig: any } | null = null;
  let dragMoved = false;
  let dragPushed = false;
  let pan: { x: number; y: number; ox: number; oy: number } | null = null;
  let spaceDown = false;
  let paintColor = PALETTE[0];
  let dragFrom: Point | null = null;
  let dragTo: Point | null = null;
  let hover: Point | null = null;
  let view: '2d' | '3d' = '2d';
  let imageMode: ImageLayerMode = 'floor';
  let selectedImage = map.images.length ? 0 : -1;
  let selectedAsset = -1;
  let preview: MapPreview | null = null;
  const history: string[] = [];

  if (!document.getElementById('mapeditor-style')) {
    document.head.append(el('style', { id: 'mapeditor-style', textContent: CSS }));
  }

  const canvas = el('canvas');
  const canvas3d = el('canvas');
  canvas3d.style.display = 'none';
  canvas3d.style.cursor = 'grab';
  const nameInput = el('input', { type: 'text', value: map.name, spellcheck: false });
  const ownerNameSelect = el('select');
  const ownerNameField = el('label', { className: 'field' }, 'Attributed to', ownerNameSelect);
  void refreshOwnerNameOptions();
  const view2dButton = el('button', { textContent: '2D', title: 'Top-down map editing' });
  const view3dButton = el('button', { textContent: '3D', title: 'Preview the arena and place image layers' });
  const viewBar = el('div', { className: 'viewbar' }, view2dButton, view3dButton);
  const piecesHeading = el('h2', { textContent: 'Pieces' });
  const toolButtons = TOOLS.map(([id, label]) => {
    const b = el('button', { textContent: label, title: '' });
    b.dataset.tool = id;
    return b;
  });
  const toolsRow = el('div', { className: 'tools' }, ...toolButtons);
  const selectModeButton = el('button', {
    textContent: 'Select: props and pieces',
    title: 'Switch to select only walls, kerbs, fences, traps, pits, holes and paint (props are ignored, so a prop over them cannot block the click).',
  });
  selectModeButton.addEventListener('click', () => {
    selectPiecesOnly = !selectPiecesOnly;
    refresh();
  });
  const selectModeRow = el('div', { className: 'bar' }, selectModeButton);
  const raceCheck = el('input', { type: 'checkbox' });
  const lapsInput = el('input', { type: 'number', min: '1', step: '1', value: String(map.laps ?? 10) });
  lapsInput.style.width = '70px';
  raceCheck.addEventListener('change', () => {
    pushHistory();
    map.racetrack = raceCheck.checked || undefined;
    refresh();
  });
  lapsInput.addEventListener('change', () => {
    const n = Math.max(1, Math.round(Number(lapsInput.value) || 10));
    if (n === (map.laps ?? 10)) return;
    pushHistory();
    map.laps = n;
    lapsInput.value = String(n);
    refresh();
  });
  const raceSection = el(
    'div',
    {},
    el('h2', { textContent: 'Race' }),
    el('label', { className: 'field' }, 'Racetrack (not in PvP rotation)', raceCheck),
    el('label', { className: 'field' }, 'Laps', lapsInput),
    el('p', {
      className: 'viewnote',
      textContent: 'Racetracks are time attack maps. Each track has its own all-time top 10 lap times. Lap counting needs a finish line in the map (the built-in track shows how it is placed).',
    }),
  );
  const paintHeading = el('h2', { textContent: 'Paint colour' });
  const swatchButtons = PALETTE.map((c) => {
    const b = el('button', { title: c });
    b.style.background = c;
    b.dataset.color = c;
    return b;
  });
  const swatchesRow = el('div', { className: 'swatches' }, ...swatchButtons);
  const hint = el('p', { className: 'hint' });
  const status = el('p', { className: 'status' });
  const mapsList = el('div', { className: 'maps' });

  // The 3D view's image-layer controls: import or link an image, then position it.
  const modeSelect = (value: ImageLayerMode) => {
    const select = el(
      'select',
      {},
      ...IMAGE_MODES.map(([id, label]) => el('option', { value: id, textContent: label })),
    );
    select.value = value;
    return select;
  };
  const imageModeSelect = modeSelect(imageMode);
  const fileInput = el('input', { type: 'file', accept: 'image/*' });
  fileInput.style.display = 'none';
  const importButton = el('button', { textContent: 'Import image…' });
  const urlInput = el('input', { type: 'text', placeholder: 'https://… image URL', spellcheck: false });
  const addUrlButton = el('button', { textContent: 'Add' });
  const layersList = el('div', { className: 'layers' });
  const layerEditor = el('div', { className: 'layer-controls' });
  // Props: the arena's own models this map places (arena maps only).
  const propModelSelect = el('select');
  // Populated by rebuildPropModelSelect (defined later) so custom props are included.
  rebuildPropModelSelect();
  propModelSelect.value = propModel;
  propModelSelect.addEventListener('change', () => {
    propModel = propModelSelect.value;
    setTool('prop');
  });
  const propsList = el('div', { className: 'maps' });
  const propEditor = el('div', { className: 'layer-controls' });
  const pieceEditor = el('div', { className: 'layer-controls' });
  const pieceSection = el(
    'div',
    {},
    el('h2', { textContent: 'Selected piece' }),
    el('p', { className: 'viewnote', textContent: 'Type exact map-pixel coordinates to move or resize the selected piece. Numbers are map pixels; width and height are the piece\u2019s size.' }),
    pieceEditor,
  );
  pieceSection.style.display = 'none';
  // Placement is a mode of its own: it stays on while placing several props, and can be
  // switched off so a click on the map only selects, while a drag orbits.
  const placeButton = el('button', { textContent: 'Place on floor: on' });
  placeButton.addEventListener('click', () => setTool(tool === 'prop' ? 'select' : 'prop'));
  const propsSection = el(
    'div',
    {},
    el('h2', { textContent: 'Props' }),
    el('p', {
      className: 'viewnote',
      textContent:
                  'Generated props work on any arena; the arena models are the local arena\u2019s own scenery. Pick one, then click the floor (or press the Prop tool in 2D) to place it. Textures lie flat on the floor, pit pieces hang down the opening, and fences are panels you turn and line up; a new piece starts at its own scale, so floor textures are ready to cover ground. Drag a prop to move it, here or in the 3D view, or Shift-drag it to turn it about its own axis (Q/E turn the selected prop 15\u00b0 at a time); H and V are map pixels, elevation and scale are world units. A selected generated prop can also wear an image of its own: rust over a chain fence, soot up a chimney.',
    }),
    el('label', { className: 'field' }, 'Model to place', propModelSelect),
    el('div', { className: 'bar' }, placeButton),
    propsList,
    propEditor,
  );
  propsSection.style.display = 'none';

  // Prop builder: opens a separate 3D modal.
  const propBuilderButton = el('button', { textContent: 'Build a prop…' });
  const propBuilderSection = el(
    'div',
    {},
    el('h2', { textContent: 'Build a prop' }),
    el('p', { className: 'viewnote', textContent: 'Open a 3D editor to create a new prop from points, or describe one in words and adjust the result. Saved props are added to the model list and shared with everyone.' }),
    el('div', { className: 'bar' }, propBuilderButton),
  );
  propBuilderSection.style.display = 'none';

  propBuilderButton.addEventListener('click', () => {
    openPropBuilderModal();
  });

  const __OLD_PROP_BUILDER_REMOVED__ = true;
  // (old 2D prop builder removed; see openPropBuilderModal)
  const _unused = __OLD_PROP_BUILDER_REMOVED__;
  void _unused;
  // (old 2D builder code below was removed)
  // (removed old 2D builder inputs)

  function rebuildPropModelSelect() {
    propModelSelect.replaceChildren();
    for (const { category, props } of PROP_CATEGORIES.map((c) => ({ category: c, props: PROP_CATALOG.filter((p) => p.category === c) }))) {
      const groupEl = el('optgroup', { label: category });
      for (const d of props) groupEl.append(el('option', { value: d.name, textContent: d.label }));
      propModelSelect.append(groupEl);
    }
    const customGroup = el('optgroup', { label: 'Custom' });
    for (const d of customProps()) customGroup.append(el('option', { value: d.name, textContent: d.label }));
    if (customProps().length) propModelSelect.append(customGroup);
    const arenaModels = el('optgroup', { label: 'Arena models' });
    for (const n of PROP_MODELS) arenaModels.append(el('option', { value: n, textContent: n }));
    propModelSelect.append(arenaModels);
  }

  async function openPropBuilderModal() {
    // Build the modal DOM.
    const overlay = document.createElement('div');
    overlay.id = 'propbuilder';
    const panel = document.createElement('div');
    panel.className = 'pb-panel';
    const canvas = document.createElement('canvas');
    canvas.className = 'pb-canvas';
    const side = document.createElement('div');
    side.className = 'pb-side';
    panel.append(canvas, side);
    overlay.append(panel);
    document.body.append(overlay);

    // Side panel controls.
    const title = document.createElement('h2'); title.className = 'pb-title'; title.textContent = 'Build a prop (3D)';
    const hint = document.createElement('p'); hint.className = 'pb-hint'; hint.textContent = 'Describe the prop in words, or build it by hand: click the ground to add a point to the active part. Drag a point with the 3 axes, or edit its X/Y/Z. Use New part for another piece, like a leg, a post or a dish. Drag empty space to orbit, wheel to zoom.';
    const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.value = 'my prop'; nameInput.placeholder = 'name';
    const colorInput = document.createElement('input'); colorInput.type = 'color'; colorInput.value = '#8899aa';
    const textureInput = document.createElement('input'); textureInput.type = 'text'; textureInput.placeholder = 'texture URL (optional)';
    const textureFileInput = document.createElement('input'); textureFileInput.type = 'file'; textureFileInput.accept = 'image/*'; textureFileInput.style.display = 'none';
    const importTextureBtn = document.createElement('button'); importTextureBtn.textContent = 'Import image…';
    // How thick the prop is: 0 keeps the outline as a flat pane, more makes a solid.
    const depthInput = document.createElement('input'); depthInput.type = 'number'; depthInput.step = '10'; depthInput.min = '0'; depthInput.value = '0';
    const pointsEl = document.createElement('div'); pointsEl.className = 'pb-points';
    const selTitle = document.createElement('h3'); selTitle.textContent = 'Selected point';
    const selX = document.createElement('input'); selX.type = 'number'; selX.step = '1';
    const selY = document.createElement('input'); selY.type = 'number'; selY.step = '1';
    const selZ = document.createElement('input'); selZ.type = 'number'; selZ.step = '1';
    const partSelect = document.createElement('select');
    const undoBtn = document.createElement('button'); undoBtn.textContent = 'Undo point';
    const addPartBtn = document.createElement('button'); addPartBtn.textContent = 'New part';
    const clearBtn = document.createElement('button'); clearBtn.textContent = 'Clear';
    const saveBtn = document.createElement('button'); saveBtn.textContent = 'Save prop'; saveBtn.className = 'pb-primary';
    const cancelBtn = document.createElement('button'); cancelBtn.textContent = 'Cancel';
    const statusEl = document.createElement('div'); statusEl.className = 'pb-status';
    // Prop generator: a few words give a starting shape that the points can still edit.
    const genInput = document.createElement('input');
    genInput.type = 'text';
    genInput.placeholder = 'e.g. tv antenna, wooden table, traffic light, tree, red ball';
    const genBtn = document.createElement('button');
    genBtn.textContent = 'Make it';
    // Import a 3D model from Blender or another editor (.glb, .gltf, .obj).
    const modelInput = document.createElement('input');
    modelInput.type = 'file';
    modelInput.accept = '.glb,.gltf,.obj';
    modelInput.style.display = 'none';
    const importModelBtn = document.createElement('button');
    importModelBtn.textContent = 'Import 3D model…';
    side.append(title, hint,
      makeField('Describe a prop (words)', genInput), makeRow(genBtn), makeRow(importModelBtn),
      makeField('Name', nameInput), makeField('Part', partSelect),
      makeField('Part colour', colorInput), makeField('Part depth (0 = flat pane)', depthInput),
      makeField('Texture URL', textureInput),
      makeRow(importTextureBtn),
      selTitle, makeField('X', selX), makeField('Y', selY), makeField('Z', selZ),
      pointsEl,
      makeRow(undoBtn, addPartBtn), makeRow(clearBtn), makeRow(saveBtn, cancelBtn), statusEl, modelInput, textureFileInput);

    function makeField(label: string, input: HTMLElement) {
      // The label and input look come from the #propbuilder rules.
      const w = document.createElement('label');
      const l = document.createElement('span'); l.textContent = label;
      w.append(l, input);
      return w;
    }
    function makeRow(...btns: HTMLElement[]) {
      const w = document.createElement('div'); w.style.cssText = 'display:flex;gap:4px;';
      btns.forEach((b) => { b.style.flex = '1'; w.append(b); });
      return w;
    }

    // 3D setup.
    const THREE = await import('three');
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const { TransformControls } = await import('three/addons/controls/TransformControls.js');
    const renderer = new (THREE as any).WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    const scene = new (THREE as any).Scene();
    scene.background = new (THREE as any).Color(0x0b0d10);
    const camera = new (THREE as any).PerspectiveCamera(45, 1, 10, 100000);
    const controls = new (OrbitControls as any)(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    const ground = new (THREE as any).Plane(new (THREE as any).Vector3(0, 1, 0), 0);
    const grid = new (THREE as any).GridHelper(2000, 20, 0x333333, 0x222222);
    scene.add(grid);
    const axes = new (THREE as any).AxesHelper(600);
    scene.add(axes);
    const amb = new (THREE as any).AmbientLight(0xffffff, 0.6);
    scene.add(amb);
    const dir = new (THREE as any).DirectionalLight(0xffffff, 0.8);
    dir.position.set(500, 1000, 500);
    scene.add(dir);

    // A prop can be one outline or several pieces: a dish, its pole and its base.
    interface EditPart { points: { x: number; y: number; z: number }[]; depth: number; color: number; }
    const parts: EditPart[] = [{ points: [], depth: 0, color: 0x8899aa }];
    let activePart = 0;
    const pointMeshes: any[] = [];
    let shapeGroup: any = null;
    let selectedPart = -1;
    let selectedIndex = -1;
    let transformDragging = false;
    // An imported 3D model: when set, it is the prop instead of the points.
    let importedModel: { url: string; format: string; height: number; texture?: string } | null = null;
    const partName = (i: number) => `Part ${i + 1}`;
    const currentPart = () => parts[Math.max(0, Math.min(parts.length - 1, activePart))];
    const editPoint = () => (selectedPart >= 0 && parts[selectedPart] ? parts[selectedPart].points[selectedIndex] : null);

    const transform = new (TransformControls as any)(camera, canvas);
    transform.setMode('translate');
    transform.size = 1;
    scene.add(transform);
    transform.addEventListener('dragging-changed', (ev: any) => {
      transformDragging = !!ev.value;
      controls.enabled = !ev.value;
    });
    transform.addEventListener('objectChange', () => {
      const pt = editPoint();
      if (!pt || selectedIndex < 0 || selectedIndex >= pointMeshes.length) return;
      const m = pointMeshes[selectedIndex];
      pt.x = m.position.x;
      pt.y = m.position.y;
      pt.z = m.position.z;
      selX.value = String(Math.round(pt.x));
      selY.value = String(Math.round(pt.y));
      selZ.value = String(Math.round(pt.z));
      rebuildShape();
      refreshPointsList();
    });

    function resize() {
      const w = canvas.clientWidth || canvas.width;
      const h = canvas.clientHeight || canvas.height;
      if (w < 1 || h < 1) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    requestAnimationFrame(() => resize());
    setTimeout(resize, 100);
    window.addEventListener('resize', resize);

    camera.position.set(600, 600, 600);
    controls.target.set(0, 0, 0);
    controls.update();

    const hexColor = (n: number) => `#${(n >>> 0).toString(16).padStart(6, '0').slice(-6)}`;

    function refreshPartSelect() {
      partSelect.replaceChildren();
      parts.forEach((part, i) => {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = `${partName(i)} — ${part.points.length} points`;
        partSelect.append(o);
      });
      partSelect.value = String(Math.min(activePart, parts.length - 1));
    }

    function setActivePart(i: number) {
      activePart = Math.max(0, Math.min(parts.length - 1, i));
      const part = currentPart();
      depthInput.value = String(Math.round(part.depth));
      colorInput.value = hexColor(part.color);
      refreshPartSelect();
    }

    function selectPoint(part: number, i: number) {
      selectedPart = part;
      selectedIndex = i;
      const flat = pointMeshes.findIndex((m) => m.userData.part === part && m.userData.index === i);
      if (flat >= 0) transform.attach(pointMeshes[flat]);
      else transform.detach();
      updateSelectedInputs();
    }

    function updateSelectedInputs() {
      const pt = editPoint();
      if (!pt) {
        selX.value = ''; selY.value = ''; selZ.value = '';
        selX.disabled = true; selY.disabled = true; selZ.disabled = true;
        return;
      }
      selX.disabled = false; selY.disabled = false; selZ.disabled = false;
      selX.value = String(Math.round(pt.x));
      selY.value = String(Math.round(pt.y));
      selZ.value = String(Math.round(pt.z));
    }

    function rebuildPointsMeshes() {
      pointMeshes.forEach((m) => { scene.remove(m); m.geometry?.dispose(); m.material?.dispose(); });
      pointMeshes.length = 0;
      parts.forEach((part, pi) => {
        part.points.forEach((pt, i) => {
          const g = new (THREE as any).SphereGeometry(pi === activePart ? 9 : 7, 12, 12);
          const isSelected = pi === selectedPart && i === selectedIndex;
          const m = new (THREE as any).MeshBasicMaterial({ color: isSelected ? 0x7cff8a : 0xffd76a });
          const mesh = new (THREE as any).Mesh(g, m);
          mesh.position.set(pt.x, pt.y, pt.z);
          mesh.userData = { part: pi, index: i };
          scene.add(mesh);
          pointMeshes.push(mesh);
        });
      });
      // re-attach transform to the selected point if it still exists
      const flat = pointMeshes.findIndex((m) => m.userData.part === selectedPart && m.userData.index === selectedIndex);
      if (flat >= 0) transform.attach(pointMeshes[flat]);
      else { selectedPart = -1; selectedIndex = -1; transform.detach(); }
    }

    function rebuildShape() {
      if (shapeGroup) {
        shapeGroup.children.forEach((m: any) => { m.geometry?.dispose(); m.material?.dispose(); });
        scene.remove(shapeGroup);
        shapeGroup = null;
      }
      // An imported model is the whole prop.
      if (importedModel) {
        importedModel.texture = textureInput.value.trim() || undefined;
        const built = buildModelGroup(importedModel);
        shapeGroup = built;
        scene.add(built);
        return;
      }
      const texUrl = textureInput.value.trim();
      let tex: any = null;
      if (texUrl) {
        const loader = new (THREE as any).TextureLoader();
        loader.crossOrigin = 'anonymous';
        tex = loader.load(texUrl);
      }
      const built = new (THREE as any).Group();
      for (const part of parts) {
        if (part.points.length < 3) continue;
        const geo = buildPointGeometry(part.points.map((p) => [p.x, p.y, p.z]), part.depth);
        if (!geo) continue;
        // A texture is never tinted by the part colour.
        const mat = tex
          ? new (THREE as any).MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.7, side: (THREE as any).DoubleSide })
          : new (THREE as any).MeshStandardMaterial({ color: part.color ?? 0x8899aa, roughness: 0.7, side: (THREE as any).DoubleSide });
        built.add(new (THREE as any).Mesh(geo, mat));
      }
      if (built.children.length) {
        shapeGroup = built;
        scene.add(shapeGroup);
      }
    }

    function refreshPointsList() {
      pointsEl.replaceChildren();
      let any = false;
      parts.forEach((part, pi) => {
        const head = document.createElement('div');
        head.className = `pb-parthead${pi === activePart ? ' on' : ''}`;
        head.textContent = `${partName(pi)} — ${part.points.length} points`;
        head.addEventListener('click', () => {
          setActivePart(pi);
          rebuildPointsMeshes();
          refreshPointsList();
        });
        pointsEl.append(head);
        part.points.forEach((pt, i) => {
          any = true;
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;cursor:pointer;padding:2px 4px;border-radius:3px;';
          if (pi === selectedPart && i === selectedIndex) row.style.background = 'rgba(124,255,138,0.15)';
          const label = document.createElement('span');
          label.textContent = `${i + 1}: ${Math.round(pt.x)}, ${Math.round(pt.y)}, ${Math.round(pt.z)}`;
          row.append(label);
          row.addEventListener('click', () => { selectPoint(pi, i); rebuildPointsMeshes(); refreshPointsList(); });
          pointsEl.append(row);
        });
      });
      if (!any) {
        const empty = document.createElement('p');
        empty.textContent = 'No points yet. Click the ground to add one to the active part.';
        pointsEl.append(empty);
      }
    }

    refreshPartSelect();

    let running = true;
    function animate() {
      if (!running) return;
      controls.update();
      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    }
    animate();

    // Click to add point or select existing.
    const raycaster = new (THREE as any).Raycaster();
    const ndc = new (THREE as any).Vector2();
    let downX = 0, downY = 0;
    canvas.addEventListener('pointerdown', (ev: PointerEvent) => { downX = ev.clientX; downY = ev.clientY; });
    canvas.addEventListener('pointerup', (ev: PointerEvent) => {
      if (transformDragging) return;
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) >= 4) return; // was a drag (orbit)
      const rect = canvas.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1, -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      // Try selecting an existing point first.
      const hits = raycaster.intersectObjects(pointMeshes);
      if (hits.length) {
        const mesh = hits[0].object;
        if (mesh?.userData && mesh.userData.part !== undefined) {
          selectPoint(mesh.userData.part, mesh.userData.index);
          rebuildPointsMeshes();
          refreshPointsList();
          return;
        }
      }
      const pt = new (THREE as any).Vector3();
      if (raycaster.ray.intersectPlane(ground, pt)) {
        const part = currentPart();
        part.points.push({ x: pt.x, y: 0, z: pt.z });
        selectPoint(activePart, part.points.length - 1);
        rebuildPointsMeshes();
        rebuildShape();
        refreshPointsList();
        refreshPartSelect();
      }
    });

    function applySelectedInputs() {
      const pt = editPoint();
      if (!pt) return;
      const x = Number(selX.value); const y = Number(selY.value); const z = Number(selZ.value);
      if (!Number.isNaN(x)) pt.x = x;
      if (!Number.isNaN(y)) pt.y = y;
      if (!Number.isNaN(z)) pt.z = z;
      const flat = pointMeshes.findIndex((m) => m.userData.part === selectedPart && m.userData.index === selectedIndex);
      if (flat >= 0) pointMeshes[flat].position.set(pt.x, pt.y, pt.z);
      rebuildShape();
      refreshPointsList();
    }
    selX.addEventListener('change', applySelectedInputs);
    selY.addEventListener('change', applySelectedInputs);
    selZ.addEventListener('change', applySelectedInputs);

    undoBtn.addEventListener('click', () => {
      const part = currentPart();
      part.points.pop();
      if (!part.points.length && parts.length > 1) {
        parts.splice(activePart, 1);
        activePart = Math.max(0, activePart - 1);
      }
      selectedPart = -1; selectedIndex = -1;
      transform.detach();
      rebuildPointsMeshes(); rebuildShape(); refreshPointsList(); refreshPartSelect(); updateSelectedInputs();
    });
    addPartBtn.addEventListener('click', () => {
      parts.push({ points: [], depth: 0, color: parseInt(colorInput.value.replace('#', ''), 16) || 0x8899aa });
      selectedPart = -1; selectedIndex = -1;
      transform.detach();
      setActivePart(parts.length - 1);
      rebuildPointsMeshes(); rebuildShape(); refreshPointsList(); updateSelectedInputs();
    });
    clearBtn.addEventListener('click', () => {
      importedModel = null;
      parts.length = 0;
      parts.push({ points: [], depth: 0, color: 0x8899aa });
      activePart = 0; selectedPart = -1; selectedIndex = -1;
      transform.detach();
      rebuildPointsMeshes(); rebuildShape(); refreshPointsList(); refreshPartSelect(); updateSelectedInputs();
    });
    partSelect.addEventListener('change', () => {
      setActivePart(Number(partSelect.value) || 0);
      rebuildPointsMeshes();
      refreshPointsList();
    });
    colorInput.addEventListener('change', () => {
      currentPart().color = parseInt(colorInput.value.replace('#', ''), 16) || 0x8899aa;
      rebuildShape();
    });
    depthInput.addEventListener('change', () => {
      currentPart().depth = Math.max(0, Number(depthInput.value) || 0);
      rebuildShape();
    });
    textureInput.addEventListener('change', () => {
      if (importedModel) importedModel.texture = textureInput.value.trim() || undefined;
      rebuildShape();
    });
    importTextureBtn.addEventListener('click', () => textureFileInput.click());
    textureFileInput.addEventListener('change', () => {
      const chosen = textureFileInput.files?.[0];
      textureFileInput.value = '';
      if (!chosen) return;
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const src = String(reader.result ?? '');
        if (!src) return;
        textureInput.value = src;
        if (importedModel) importedModel.texture = src;
        rebuildShape();
      });
      reader.readAsDataURL(chosen);
    });

    let nameTouched = false;
    nameInput.addEventListener('input', () => { nameTouched = true; });

    /** Put the camera where the whole prop is in view. */
    function frameProp(width: number, height: number, depth: number) {
      const size = Math.max(width, height, depth, 200);
      const halfFov = (camera.fov * Math.PI) / 360;
      const dist = (size / 2 / Math.tan(halfFov)) / Math.max(0.2, Math.min(1, camera.aspect)) * 1.25;
      const centreY = height * 0.45;
      camera.position.set(0, centreY + dist * 0.4, dist * 0.92);
      controls.target.set(0, centreY, 0);
      controls.update();
    }

    // Generate a starting shape from the description and load it into the editor.
    function generateFromWords() {
      const text = genInput.value.trim();
      if (!text) {
        statusEl.textContent = 'type a few words, for example "tv antenna" or "red ball"';
        return;
      }
      const gen = generatePropFromText(text);
      importedModel = null;
      parts.length = 0;
      if (gen.parts && gen.parts.length) {
        for (const p of gen.parts) {
          parts.push({ points: p.points.map(([x, y, z]) => ({ x, y, z })), depth: p.depth ?? 0, color: p.color });
        }
      } else {
        parts.push({ points: gen.points.map(([x, y, z]) => ({ x, y, z })), depth: gen.depth, color: gen.color });
      }
      activePart = 0;
      selectedPart = -1; selectedIndex = -1;
      transform.detach();
      if (!nameTouched) nameInput.value = gen.name;
      setActivePart(0);
      rebuildPointsMeshes();
      rebuildShape();
      refreshPointsList();
      updateSelectedInputs();
      refreshPartSelect();
      // Frame the new prop, so a big one is not off the screen or too close to see.
      frameProp(gen.width, gen.height, gen.depth);
      const pointCount = parts.reduce((n, p) => n + p.points.length, 0);
      statusEl.textContent = `${gen.shape}, ${Math.round(gen.width)} x ${Math.round(gen.height)} world units, ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}, ${pointCount} points. Edit it, then save.`;
    }
    genBtn.addEventListener('click', generateFromWords);
    genInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); generateFromWords(); } });

    // Import a 3D model file and use it as the prop.
    importModelBtn.addEventListener('click', () => modelInput.click());
    modelInput.addEventListener('change', async () => {
      const file = modelInput.files?.[0];
      modelInput.value = '';
      if (!file) return;
      statusEl.textContent = `uploading ${file.name}…`;
      const up = await uploadModel(file);
      if (!up) {
        statusEl.textContent = 'could not upload it: use a .glb, .gltf or .obj file up to 12 MB';
        return;
      }
      importedModel = { url: up.url, format: up.format, height: 900, texture: textureInput.value.trim() || undefined };
      parts.length = 0;
      parts.push({ points: [], depth: 0, color: 0x8899aa });
      activePart = 0; selectedPart = -1; selectedIndex = -1;
      transform.detach();
      if (!nameTouched) {
        nameInput.value = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'imported model';
      }
      rebuildPointsMeshes();
      rebuildShape();
      refreshPointsList();
      refreshPartSelect();
      updateSelectedInputs();
      frameProp(900, 900, 900);
      statusEl.textContent = `imported ${file.name} (${Math.round(file.size / 1024)} KB), 900 units tall. Save it, then place it and set its scale on the map.`;
    });

    saveBtn.addEventListener('click', () => {
      const name = nameInput.value.trim() || 'my prop';
      let def: any;
      if (importedModel) {
        // An imported model is saved by its URL; the server keeps the file.
        def = {
          name,
          label: name,
          category: 'Custom',
          points: [],
          height: 0,
          color: 0x8899aa,
          model: { ...importedModel, texture: importedModel.texture ?? (textureInput.value.trim() || undefined) },
        };
      } else {
        const filled = parts.filter((p) => p.points.length >= 3);
        if (!filled.length) { statusEl.textContent = 'need at least 3 points'; return; }
        def = {
          name,
          label: name,
          category: 'Custom',
          height: 0,
          color: filled[0].color,
          texture: textureInput.value.trim() || undefined,
        };
        // One piece keeps the old shape of a saved prop; more pieces are saved as parts.
        if (filled.length === 1) {
          def.points = filled[0].points.map((p) => [p.x, p.y, p.z]);
          def.depth = filled[0].depth;
        } else {
          def.points = [];
          def.depth = 0;
          def.parts = filled.map((p) => ({ points: p.points.map((q) => [q.x, q.y, q.z]), depth: p.depth, color: p.color }));
        }
      }
      saveProp(def);
      rebuildPropModelSelect();
      propModel = def.name;
      propModelSelect.value = def.name;
      refresh();
      say(`saved prop "${def.name}"`);
      cleanup();
    });

    cancelBtn.addEventListener('click', cleanup);
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) cleanup(); });

    function cleanup() {
      running = false;
      window.removeEventListener('resize', resize);
      transform.dispose();
      controls.dispose();
      renderer.dispose();
      overlay.remove();
    }
  }

  // The arena's assets: every texture, the models that use it, and a replacement per asset.
  // The 3D view's backdrop: the sky and distant scenery around the arena.
  const backgroundSelect = el(
    'select',
    {},
    ...BACKGROUNDS.map(({ id, label }) => el('option', { value: id, textContent: label })),
  );
  backgroundSelect.value = map.background ?? 'none';
  backgroundSelect.addEventListener('change', () => {
    pushHistory();
    const next = backgroundSelect.value as MapBackground;
    if (!MAP_BACKGROUNDS.includes(next) || next === (map.background ?? 'none')) return;
    if (next === 'none') delete map.background;
    else map.background = next;
    previewImage();
    say(`backdrop: ${BACKGROUNDS.find((b) => b.id === next)?.label ?? next}`);
  });
  const backdropSection = el(
    'div',
    {},
    el('h2', { textContent: 'Sky & backdrop' }),
    el('p', {
      className: 'viewnote',
      textContent: 'A sky and distant skyline drawn around the arena. It is saved with the map and shown in the game too.',
    }),
    el('label', { className: 'field' }, 'Backdrop', backgroundSelect),
  );
  backdropSection.style.display = 'none';

  // What the rooftop stands on: the building's walls and the city below the floor's edge.
  const belowSelect = el(
    'select',
    {},
    ...BELOW_OPTIONS.map(({ id, label }) => el('option', { value: id, textContent: label })),
  );
  const belowDefault = (): MapBelow => map.below ?? (map.base === 'arena' ? 'none' : 'city');
  belowSelect.value = belowDefault();
  belowSelect.addEventListener('change', () => {
    pushHistory();
    const next = belowSelect.value as MapBelow;
    if (!MAP_BELOW.includes(next) || next === belowDefault()) return;
    map.below = next;
    previewImage();
    say(`below the arena: ${BELOW_OPTIONS.find((b) => b.id === next)?.label ?? next}`);
  });
  // Custom images under the arena: each of the building's four walls, the city blocks
  // around it and the ground far below can take an image of its own.
  const BELOW_TEXTURE_LABELS: Record<keyof BelowTextures, string> = {
    top: 'Top wall (north)',
    bottom: 'Bottom wall (south)',
    left: 'Left wall (west)',
    right: 'Right wall (east)',
    blocks: 'City blocks',
    ground: 'Ground / street',
  };
  const belowTexInputs = {} as Record<keyof BelowTextures, HTMLInputElement>;
  const belowTexNotes = {} as Record<keyof BelowTextures, HTMLElement>;
  let belowUploadKey: keyof BelowTextures | null = null;
  const belowUpload = el('input', { type: 'file', accept: 'image/*' });
  belowUpload.style.display = 'none';
  function setBelowTexture(key: keyof BelowTextures, src: string | null) {
    pushHistory();
    const next: BelowTextures = { ...(map.belowTextures ?? {}) };
    if (src) next[key] = src;
    else delete next[key];
    if (BELOW_TEXTURE_KEYS.some((k) => next[k])) map.belowTextures = next;
    else delete map.belowTextures;
    refresh();
    say(`${BELOW_TEXTURE_LABELS[key]}: ${src ? 'custom image' : 'preset'}`);
  }
  belowUpload.addEventListener('change', () => {
    const file = belowUpload.files?.[0];
    belowUpload.value = '';
    const key = belowUploadKey;
    belowUploadKey = null;
    if (!file || !key) return;
    const target = map;
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const src = String(reader.result ?? '');
      if (!src) return say('could not read that image');
      void prepareImage(src).then((prepared) => {
        if (!prepared) return say('could not read that image');
        if (map !== target) return;
        setBelowTexture(key, prepared);
      });
    });
    reader.addEventListener('error', () => say('could not read that image'));
    reader.readAsDataURL(file);
  });
  const belowTextureRows = BELOW_TEXTURE_KEYS.map((key) => {
    const url = el('input', { type: 'text', placeholder: 'https://\u2026 image URL', spellcheck: false });
    belowTexInputs[key] = url;
    const use = el('button', { textContent: 'Use' });
    use.addEventListener('click', () => setBelowTexture(key, url.value.trim() || null));
    const pick = el('button', { textContent: 'Upload\u2026' });
    pick.addEventListener('click', () => {
      belowUploadKey = key;
      belowUpload.click();
    });
    const clear = el('button', { textContent: 'Preset' });
    clear.addEventListener('click', () => setBelowTexture(key, null));
    const note = el('p', { className: 'viewnote' });
    belowTexNotes[key] = note;
    return el(
      'div',
      { className: 'below-tex' },
      el('label', { className: 'field' }, BELOW_TEXTURE_LABELS[key], url),
      el('div', { className: 'bar' }, use, pick, clear),
      note,
    );
  });
  const belowSection = el(
    'div',
    {},
    el('h2', { textContent: 'Under the arena' }),
    el('p', {
      className: 'viewnote',
      textContent:
        'The roof is the top of a building: this draws its walls and the city below, so a robot driving off the edge falls past windows and rooftops instead of into black. It is saved with the map and shown in the game too.',
    }),
    el('label', { className: 'field' }, 'Below', belowSelect),
    el('p', {
      className: 'viewnote',
      textContent:
        'Custom textures: give any wall, the city blocks or the ground its own image. Each image repeats over the surface. Pick a preset for anything left on preset. The floating platform has no walls, so walls and ground do not show on it.',
    }),
    ...belowTextureRows,
    belowUpload,
  );
  belowSection.style.display = 'none';

  const assetsList = el('div', { className: 'layers' });
  const assetEditor = el('div', { className: 'layer-controls' });
  const assetsSection = el(
    'div',
    {},
    el('h2', { textContent: 'Arena assets' }),
    el('p', {
      className: 'viewnote',
      textContent: 'Every texture the arena draws with and the models that use it. Pick one to change that asset on its own; it is saved with the map.',
    }),
    assetsList,
    assetEditor,
  );
  assetsSection.style.display = 'none';

  const imageSection = el(
    'div',
    { className: 'image-section' },
    el('h2', { textContent: 'Image layers' }),
    el('p', { className: 'viewnote', textContent: 'Floor textures lie flat; upright panels stand at their map position; wall and kerb textures skin every wall or kerb. Remote images must allow cross-origin loading.' }),
    el('label', { className: 'field' }, 'New layer', imageModeSelect),
    el('div', { className: 'row' }, importButton),
    el('div', { className: 'image-row' }, urlInput, addUrlButton),
    layersList,
    layerEditor,
    fileInput,
  );
  imageSection.style.display = 'none';

  const root = el(
    'div',
    { id: 'mapeditor' },
    canvas,
    canvas3d,
          el(
      'aside',
      {},
      el(
        'div',
        { className: 'mapnav' },
        (() => {
          const a = el('a', { href: '/platform', textContent: '← Platform' });
          return a;
        })(),
        (() => {
          const a = el('a', { href: '/index', textContent: 'Home' });
          return a;
        })(),
        (() => {
          const a = el('a', { href: '/index?assets', textContent: 'Assets' });
          return a;
        })(),
      ),
      el('h1', { textContent: 'Map builder' }),
      el('p', { className: 'sub', textContent: 'Pieces are placed in the arena\u2019s own map pixels. Save keeps the map in this browser.' }),
      nameInput,
      ownerNameField,
      viewBar,
      pieceSection,
      piecesHeading,
      toolsRow,
      selectModeRow,
      raceSection,
      paintHeading,
      swatchesRow,
      el(
        'div',
        { className: 'row' },
        (() => {
          const b = el('button', { textContent: 'Undo', title: 'Ctrl+Z' });
          b.addEventListener('click', () => undo());
          return b;
        })(),
        (() => {
          const b = el('button', { textContent: 'New', title: 'Start an empty arena' });
          b.addEventListener('click', () => {
            if (!confirm('Start a new map? Unsaved changes to this one are lost.')) return;
            pushHistory();
            map = blankMap('my map');
            nameInput.value = map.name;
            selectedImage = -1;
            selectedProp = -1;
            refresh();
          });
          return b;
        })(),
        (() => {
          const b = el('button', { textContent: 'Fit', title: 'Frame the whole arena' });
          b.addEventListener('click', () => {
            fitView();
            draw();
          });
          return b;
        })(),
      ),
      propsSection,
      propBuilderSection,
      imageSection,
      backdropSection,
      belowSection,
      assetsSection,
      el('h2', { textContent: 'Saved maps' }),
      mapsList,
      el(
        'div',
        { className: 'row' },
        (() => {
          const b = el('button', { textContent: 'Save' });
          b.addEventListener('click', () => save());
          return b;
        })(),
        (() => {
          const b = el('button', { textContent: 'Share' });
          b.title = 'Make this map public and editable by others';
          b.addEventListener('click', async () => {
            if (!save()) return;
            const ok = await shareMap(map.name, true, true);
            say(ok ? `shared "${map.name}"` : 'could not share (login?)');
            refresh();
          });
          return b;
        })(),
        (() => {
          const b = el('button', { textContent: 'Delete' });
          b.addEventListener('click', () => {
            if (!confirm(`Delete the saved map "${map.name}"?`)) return;
            deleteMap(map.name);
            say(isTestMap(map.name) ? `deleted ${map.name}: the built-in test arena is back` : `deleted ${map.name}`);
            refresh();
          });
          return b;
        })(),
        (() => {
          const b = el('button', { textContent: 'Play' });
          b.title = 'Save and play this map in the arena';
          b.addEventListener('click', () => {
            if (!save()) return;
            const p = new URLSearchParams(location.search);
            p.delete('editor');
            p.set('map', map.name);
            // The builder has no account behind it: unless the address says which robot to
            // play (user= or parts=), play with the test robot, as ?parts= does, rather than
            // running into the login screen's default account.
            if (!p.has('parts') && !p.has('user')) {
              p.set('parts', 'r1,h2,ma1,b1,v6');
              p.set('pos', 'f');
            }
            location.href = `index?${p.toString()}`;
          });
          return b;
        })(),
      ),
      hint,
      status,
    ),
  );
  document.body.append(root);
  const aside = root.querySelector<HTMLElement>('aside')!;
  document.title = 'Robot Rage: map builder';

  /** Scroll the sidebar to the selected piece's controls (presets and styles). */
  function revealPiece() {
    if (pieceSection.style.display === 'none') return;
    const top = pieceSection.getBoundingClientRect().top - aside.getBoundingClientRect().top + aside.scrollTop;
    if (top < aside.scrollTop || top > aside.scrollTop + aside.clientHeight - 80) {
      aside.scrollTop = Math.max(0, top - 12);
    }
  }

  function say(text: string) {
    status.textContent = text;
  }

  function pushHistory() {
    history.push(JSON.stringify(map));
    if (history.length > 60) history.shift();
  }

  function undo() {
    const prev = history.pop();
    if (!prev) return say('nothing to undo');
    map = JSON.parse(prev) as GameMap;
    map.images ??= [];
    map.props ??= [];
    map.textures ??= [];
    map.floorHoles ??= [];
    selectedImage = map.images.length ? 0 : -1;
    selectedProp = -1;
    selectedPiece = null;
    map.floorPieces ??= [];
    nameInput.value = map.name;
    refresh();
    say('undone');
  }

  async function refreshOwnerNameOptions() {
    ownerNameSelect.replaceChildren();
    const defaultOpt = el('option', { value: '', textContent: 'Account name (email)' });
    ownerNameSelect.append(defaultOpt);
    const names = await getMyRobotNames();
    for (const n of names) ownerNameSelect.append(el('option', { value: n, textContent: n }));
  }

  function save(): boolean {
    const name = (nameInput.value || '').trim();
    if (!name) {
      say('give the map a name first');
      return false;
    }
    // The test arena can be saved over; the local arena cannot (its own world is not a map).
    if (isBuiltInMap(name) && !isTestMap(name) && !(isBuiltInTrack(name) && adminToken())) {
      say(`"${name}" is a built-in map: pick another name`);
      return false;
    }
    map.name = name;
    try {
      saveMap(map, ownerNameSelect.value || undefined);
    } catch (e) {
      say(`could not save "${name}": ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    refresh();
    say(isTestMap(name) ? `saved "${name}": the game now plays this test arena` : `saved "${name}"`);
    return true;
  }

  function load(name: string) {
    const found = findMap(name);
    if (!found) return;
    pushHistory();
    map = { ...structuredClone(found), name: copyName(found.name) };
    map.images ??= [];
    map.props ??= [];
    map.textures ??= [];
    map.floorHoles ??= [];
    map.floorPieces ??= [];
    selectedImage = map.images.length ? 0 : -1;
    selectedProp = -1;
    selectedPiece = null;
    nameInput.value = map.name;
    refresh();
    say(`editing ${found.name}`);
  }

  function setTool(t: Tool) {
    tool = t;
    dragFrom = dragTo = null;
    if (t !== 'select') { selectedPiece = null; draggingPiece = null; }
    refresh();
  }

  // ------------------------------------------------------------- the 3D view

  function previewImage() {
    if (view !== '3d' || !preview) return;
    preview.setMap(map);
    preview.setSelected(selectedProp);
  }

  function ensurePreview(): MapPreview {
    if (!preview) {
      const p = createMapPreview(canvas3d);
      p.onPick = (index) => {
        selectedProp = index;
        refresh();
      };
      p.onPlace = (h, v) => {
        pushHistory();
        const defaults = propDefaults(propModel);
        map.props!.push({
          model: propModel,
          h,
          v,
          elevation: defaults.elevation,
          rotation: 0,
          scale: defaults.scale,
          visible: true,
        });
        selectedProp = map.props!.length - 1;
        refresh();
        say(`added ${propModel}`);
      };
      p.onMove = (index, h, v) => {
        const prop = map.props?.[index];
        if (!prop || (prop.h === h && prop.v === v)) return;
        pushHistory();
        prop.h = h;
        prop.v = v;
        refresh();
      };
      p.onRotate = (index, degrees) => {
        const prop = map.props?.[index];
        if (!prop) return;
        const next = ((Math.round(degrees) % 360) + 360) % 360;
        if (prop.rotation === next) return;
        pushHistory();
        prop.rotation = next;
        refresh();
        say(`rotated ${prop.model} to ${next}\u00b0`);
      };
      preview = p;
    }
    return preview;
  }

  function setView(next: '2d' | '3d') {
    if (view === next) return;
    view = next;
    canvas.style.display = view === '2d' ? 'block' : 'none';
    canvas3d.style.display = view === '3d' ? 'block' : 'none';
    if (view === '3d') {
      try {
        const p = ensurePreview();
        p.resize();
        p.setMap(map);
        p.frame();
        p.start();
      } catch (e) {
        // No WebGL (or a lost context): keep the builder usable in 2D.
        view = '2d';
        canvas.style.display = 'block';
        canvas3d.style.display = 'none';
        say(`3D view is not available: ${e instanceof Error ? e.message : String(e)}`);
        refresh();
        return;
      }
    } else {
      preview?.stop();
    }
    refresh();
  }

  function defaultImageLayer(src: string, name: string, mode: ImageLayerMode): ImageLayer {
    if (isSkin(mode)) {
      // A tile-sized square: walls (600 high) get a 640-unit tile, kerbs (150) a 160-unit one.
      const tile = mode === 'walls' ? 32 : 8;
      return {
        src,
        name,
        mode,
        h: (FLOOR.left + FLOOR.right) / 2,
        v: (FLOOR.top + FLOOR.bottom) / 2,
        width: tile,
        height: tile,
        elevation: 0,
        rotation: 0,
        opacity: 1,
      };
    }
    if (mode === 'wall') {
      return {
        src,
        name,
        mode,
        h: (mapExtents(map).left + mapExtents(map).right) / 2,
        v: mapExtents(map).top + 45,
        width: 420,
        height: 230,
        elevation: 0,
        rotation: 0,
        opacity: 1,
      };
    }
    return {
      src,
      name,
      mode,
      h: (FLOOR.left + FLOOR.right) / 2,
      v: (FLOOR.top + FLOOR.bottom) / 2,
      width: FLOOR.right - FLOOR.left,
      height: FLOOR.bottom - FLOOR.top,
      elevation: 0,
      rotation: 0,
      opacity: 1,
    };
  }

  /** A short label for an image source: the URL's file name, or "image" for a data URL. */
  function imageName(src: string): string {
    if (src.startsWith('data:')) return 'image';
    try {
      const file = new URL(src, location.href).pathname.split('/').pop() ?? '';
      return decodeURIComponent(file).replace(/\.[^.]+$/, '') || 'image';
    } catch {
      return 'image';
    }
  }

  /**
   * Imported pictures live in localStorage with the map, so a big photo can fill it. Scale
   * raster images down to a texture-friendly size and re-encode them; SVG stays as it is
   * (small, and it stays sharp at any size). Null means the browser could not decode it.
   */
  function prepareImage(src: string): Promise<string | null> {
    return new Promise((resolve) => {
      const img = new Image();
      img.addEventListener('load', () => {
        if (src.startsWith('data:image/svg+xml')) return resolve(src);
        const max = 1600;
        const longest = Math.max(1, img.naturalWidth, img.naturalHeight);
        const scale = Math.min(1, max / longest);
        if (scale === 1 && src.length < 800_000) return resolve(src);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(src);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const small = canvas.toDataURL('image/webp', 0.9);
        resolve(small.startsWith('data:image/webp') && small.length < src.length ? small : src);
      });
      img.addEventListener('error', () => resolve(null));
      img.src = src;
    });
  }

  function addImage(src: string, name: string, mode: ImageLayerMode) {
    if (!src) return say('choose an image first');
    pushHistory();
    map.images.push(defaultImageLayer(src, name || 'image', mode));
    selectedImage = map.images.length - 1;
    refresh();
    const label = IMAGE_MODES.find(([id]) => id === mode)?.[1].toLowerCase() ?? mode;
    say(`added "${name || 'image'}" as ${label}`);
  }

  function rememberInput(input: HTMLElement) {
    let before: string | null = null;
    input.addEventListener('focus', () => {
      before = JSON.stringify(map);
    });
    input.addEventListener('change', () => {
      if (before !== null && before !== JSON.stringify(map)) {
        history.push(before);
        if (history.length > 60) history.shift();
      }
      before = null;
    });
  }

  function numberField(label: string, value: number, step: number, set: (n: number) => void) {
    const input = el('input', { type: 'number', value: String(Math.round(value * 10) / 10), step: String(step) });
    input.addEventListener('input', () => {
      const n = Number(input.value);
      if (!Number.isFinite(n)) return;
      set(n);
      updateLayerSummary();
      previewImage();
      if (view === '2d') draw();
    });
    // Only remember the change for undo: rebuilding the controls on blur would steal focus
    // from the next field and make the numbers impossible to type through.
    rememberInput(input);
    return el('label', { className: 'field' }, label, input);
  }

  /** The arena floor's own size in map pixels: a tiled floor layer covers all of it. */
  const FLOOR_W = FLOOR.right - FLOOR.left;
  const FLOOR_D = FLOOR.bottom - FLOOR.top;

  /** How many tiles a tiled floor layer repeats across and down the floor. */
  const tilesAcross = (layer: ImageLayer) =>
    Math.max(1, Math.round(layer.tileCols ?? FLOOR_W / Math.max(1, layer.width)));
  const tilesDown = (layer: ImageLayer) =>
    Math.max(1, Math.round(layer.tileRows ?? FLOOR_D / Math.max(1, layer.height)));
  /** A grid count: a whole number, small enough to stay a texture. */
  const clampTiles = (n: number) => Math.max(1, Math.min(200, Math.round(n)));
  /** Keep the layer's tile size in step with its grid, so the map reads the same elsewhere. */
  function tileGrid(layer: ImageLayer) {
    layer.tileCols = clampTiles(tilesAcross(layer));
    layer.tileRows = clampTiles(tilesDown(layer));
    layer.width = Math.max(1, FLOOR_W / layer.tileCols);
    layer.height = Math.max(1, FLOOR_D / layer.tileRows);
  }

  function layerSummary(layer: ImageLayer): string {
    const kind =
      layer.mode === 'floor'
        ? layer.tile
          ? 'tiled floor'
          : 'floor'
        : layer.mode === 'wall'
          ? 'upright'
          : layer.mode === 'walls'
            ? 'all walls'
            : 'all kerbs';
    return layer.mode === 'floor' && layer.tile
      ? `${kind} · ${tilesAcross(layer)}×${tilesDown(layer)} tiles`
      : `${kind} · ${Math.round(layer.width)}×${Math.round(layer.height)} px`;
  }

  function updateLayerSummary() {
    const layer = map.images[selectedImage];
    const note = layersList.querySelector<HTMLElement>('.layer.on .n');
    if (!layer || !note) return;
    note.textContent = layerSummary(layer);
  }

  function refreshImages() {
    layersList.replaceChildren();
    if (!map.images.length) {
      selectedImage = -1;
      layersList.append(el('p', { className: 'empty', textContent: 'No image layers yet.' }));
    } else {
      if (selectedImage < 0 || selectedImage >= map.images.length) selectedImage = 0;
      map.images.forEach((layer, index) => {
        const b = el('button', { className: 'layer', title: layer.name || 'image layer' });
        b.classList.toggle('on', index === selectedImage);
        const thumb = el('img', { src: layer.src, alt: '' });
        thumb.loading = 'lazy';
        const info = el(
          'span',
          { className: 'layer-info' },
          el('span', { className: 'layer-name', textContent: layer.name || `layer ${index + 1}` }),
          el('span', {
            className: 'n',
            textContent: layerSummary(layer),
          }),
        );
        b.append(thumb, info);
        b.addEventListener('click', () => {
          selectedImage = index;
          refreshImages();
        });
        layersList.append(b);
      });
    }

    layerEditor.replaceChildren();
    const layer = map.images[selectedImage];
    if (!layer) return;

    const mode = modeSelect(layer.mode);
    mode.addEventListener('change', () => {
      const next = mode.value as ImageLayerMode;
      if (!IMAGE_MODES.some(([id]) => id === next) || next === layer.mode) return;
      pushHistory();
      // Each mode uses the layer's size very differently, so start the new mode from its
      // sensible default instead of turning a floor texture into a huge upright panel.
      Object.assign(layer, defaultImageLayer(layer.src, layer.name, next), { opacity: layer.opacity });
      refresh();
    });

    const skin = isSkin(layer.mode);
    // A tiled floor layer repeats one tile size over the whole floor, so it takes tile
    // sizes where a placed floor layer takes a position and a size.
    const tiled = layer.mode === 'floor' && layer.tile === true;
    const tileToggle =
      layer.mode === 'floor'
        ? (() => {
            const box = el('input', { type: 'checkbox', checked: tiled });
            box.addEventListener('change', () => {
              pushHistory();
              layer.tile = box.checked;
              // Turning tiling on starts a grid: at least 2 x 2, so it is a pattern rather
              // than one stretched copy.
              if (box.checked) {
                layer.tileCols = Math.max(2, tilesAcross(layer));
                layer.tileRows = Math.max(2, tilesDown(layer));
                tileGrid(layer);
              }
              refresh();
            });
            return el('label', { className: 'check' }, box, 'Tile over the whole floor');
          })()
        : null;
    const fields = el(
      'div',
      { className: 'grid2' },
      ...(skin
        ? [
            numberField('Tile width (map px)', layer.width, 2, (n) => (layer.width = Math.max(1, n))),
            numberField('Tile height (map px)', layer.height, 2, (n) => (layer.height = Math.max(1, n))),
          ]
        : tiled
          ? [
              numberField('Tiles across', tilesAcross(layer), 1, (n) => {
                layer.tileCols = clampTiles(n);
                tileGrid(layer);
              }),
              numberField('Tiles down', tilesDown(layer), 1, (n) => {
                layer.tileRows = clampTiles(n);
                tileGrid(layer);
              }),
            ]
          : [
            numberField('H (map px)', layer.h, 10, (n) => (layer.h = n)),
            numberField('V (map px)', layer.v, 10, (n) => (layer.v = n)),
            numberField('Width (map px)', layer.width, 10, (n) => (layer.width = Math.max(1, n))),
            numberField('Height (map px)', layer.height, 10, (n) => (layer.height = Math.max(1, n))),
            numberField('Elevation', layer.elevation, 10, (n) => (layer.elevation = n)),
            numberField('Rotation°', layer.rotation, 5, (n) => (layer.rotation = n)),
          ]),
    );

    const opacity = el('input', {
      type: 'range',
      min: '0',
      max: '100',
      step: '1',
      value: String(Math.round(layer.opacity * 100)),
    });
    opacity.addEventListener('input', () => {
      layer.opacity = Number(opacity.value) / 100;
      previewImage();
    });
    rememberInput(opacity);
    const opacityField = el('label', { className: 'field' }, 'Opacity', opacity);

    const orderBar = el(
      'div',
      { className: 'bar' },
      (() => {
        const b = el('button', { textContent: 'Send back', title: 'Draw this layer under the others' });
        b.disabled = selectedImage <= 0;
        b.addEventListener('click', () => {
          if (selectedImage <= 0) return;
          pushHistory();
          const [layerToMove] = map.images.splice(selectedImage, 1);
          map.images.unshift(layerToMove);
          selectedImage = 0;
          refresh();
        });
        return b;
      })(),
      (() => {
        const b = el('button', { textContent: 'Bring front', title: 'Draw this layer over the others' });
        b.disabled = selectedImage >= map.images.length - 1;
        b.addEventListener('click', () => {
          if (selectedImage >= map.images.length - 1) return;
          pushHistory();
          const [layerToMove] = map.images.splice(selectedImage, 1);
          map.images.push(layerToMove);
          selectedImage = map.images.length - 1;
          refresh();
        });
        return b;
      })(),
    );

    const editBar = el(
      'div',
      { className: 'bar' },
      (() => {
        const b = el('button', { textContent: 'Reset placement' });
        b.addEventListener('click', () => {
          pushHistory();
          Object.assign(layer, defaultImageLayer(layer.src, layer.name, layer.mode), { opacity: layer.opacity });
          refresh();
        });
        return b;
      })(),
      (() => {
        const b = el('button', { textContent: 'Delete layer' });
        b.addEventListener('click', () => {
          pushHistory();
          map.images.splice(selectedImage, 1);
          selectedImage = Math.min(selectedImage, map.images.length - 1);
          refresh();
          say('deleted image layer');
        });
        return b;
      })(),
    );

    layerEditor.append(
      el('label', { className: 'field' }, 'Placement', mode),
      ...(tileToggle ? [tileToggle] : []),
      fields,
      opacityField,
      orderBar,
      editBar,
    );
    if (tiled) {
      layerEditor.append(
        el('p', {
          className: 'viewnote',
          textContent: 'The image repeats in a grid over the whole floor, so a small image covers a big arena; the pit is cut out of it.',
        }),
      );
    }
    if (skin) {
      const target = layer.mode === 'walls' ? 'wall' : 'kerb';
      layerEditor.append(
        el('p', {
          className: 'viewnote',
          textContent: `Applied to every ${target} automatically. If several ${target}-texture layers exist, the topmost one is used.`,
        }),
      );
    }
    layerEditor.append(
      el('p', { className: 'viewnote', textContent: layer.src.startsWith('data:') ? 'Imported image (stored with the map).' : layer.src }),
    );
  }

  // ------------------------------------------------------------- the drawing

  let scale = 1;
  let ox = 0;
  let oy = 0;
  let fitted = false;

  /** Frame the whole arena: the starting view, and what the Fit button returns to. */
  function fitView() {
    const pad = 22;
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const ext = mapExtents(map);
    const viewW = ext.right - ext.left + 60;
    const viewH = ext.bottom - ext.top + 60;
    scale = Math.max(0.1, Math.min((w - pad * 2) / viewW, (h - pad * 2) / viewH));
    ox = (w - viewW * scale) / 2 - (ext.left - 30) * scale;
    oy = (h - viewH * scale) / 2 - (ext.top - 30) * scale;
    fitted = true;
  }

  /** Zoom about a point on the canvas (wheel). */
  function zoomAt(mx: number, my: number, factor: number) {
    const h = (mx - ox) / scale;
    const v = (my - oy) / scale;
    scale = Math.max(0.15, Math.min(10, scale * factor));
    ox = mx - h * scale;
    oy = my - v * scale;
    draw();
  }

  const px = (h: number) => ox + h * scale;
  const py = (v: number) => oy + v * scale;

  function draw() {
    const dpr = devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, 0, w, h);
    // A faint dot grid behind the map, so the empty space reads as a work area.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    for (let gx = ox % 32; gx < w; gx += 32) {
      for (let gy = oy % 32; gy < h; gy += 32) ctx.fillRect(gx, gy, 1, 1);
    }

    if (!fitted) fitView();

    // The floor and its grid: the arena's own rectangle, unless the map is a track
    // (then only its floor pieces are solid floor).
    const ext = mapExtents(map);
    if (!map.trackFloor) {
      ctx.fillStyle = '#151b22';
      ctx.fillRect(px(ext.left), py(ext.top), (ext.right - ext.left) * scale, (ext.bottom - ext.top) * scale);
      const bands: Rect[] = [];
      if (ext.top < FLOOR.top) bands.push({ left: ext.left, top: ext.top, right: ext.right, bottom: FLOOR.top });
      if (ext.bottom > FLOOR.bottom) bands.push({ left: ext.left, top: FLOOR.bottom, right: ext.right, bottom: ext.bottom });
      if (ext.left < FLOOR.left) bands.push({ left: ext.left, top: FLOOR.top, right: FLOOR.left, bottom: FLOOR.bottom });
      if (ext.right > FLOOR.right) bands.push({ left: FLOOR.right, top: FLOOR.top, right: ext.right, bottom: FLOOR.bottom });
      for (const band of bands) {
        ctx.fillStyle = 'rgba(120, 132, 144, 0.18)';
        ctx.fillRect(px(band.left), py(band.top), (band.right - band.left) * scale, (band.bottom - band.top) * scale);
      }
      ctx.strokeStyle = '#2b333d';
      ctx.lineWidth = 1;
      ctx.strokeRect(px(ext.left) + 0.5, py(ext.top) + 0.5, (ext.right - ext.left) * scale, (ext.bottom - ext.top) * scale);
      for (let hh = ext.left; hh <= ext.right; hh += 25) {
        ctx.strokeStyle = hh % 100 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
        ctx.beginPath();
        ctx.moveTo(Math.round(px(hh)) + 0.5, py(ext.top));
        ctx.lineTo(Math.round(px(hh)) + 0.5, py(ext.bottom));
        ctx.stroke();
      }
      for (let vv = ext.top; vv <= ext.bottom; vv += 25) {
        ctx.strokeStyle = vv % 100 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
        ctx.beginPath();
        ctx.moveTo(px(ext.left), Math.round(py(vv)) + 0.5);
        ctx.lineTo(px(ext.right), Math.round(py(vv)) + 0.5);
        ctx.stroke();
      }
    }
    // Floor pieces (track straights and turns): rotated rectangles, drawn over the
    // base floor. The selected one is outlined in yellow.
    (map.floorPieces ?? []).forEach((piece, pi) => {
      const selected = selectedPiece?.kind === 'floor' && selectedPiece.index === pi;
      const corners = rectCorners(piece);
      ctx.beginPath();
      corners.forEach(([hh, vv], i) => (i === 0 ? ctx.moveTo(px(hh), py(vv)) : ctx.lineTo(px(hh), py(vv))));
      ctx.closePath();
      ctx.fillStyle = '#151b22';
      ctx.fill();
      ctx.strokeStyle = selected ? '#ffd76a' : '#2b333d';
      ctx.lineWidth = selected ? 2 : 1;
      ctx.stroke();
    });

    const rect = (r: Rect) => [px(r.left), py(r.top), (r.right - r.left) * scale, (r.bottom - r.top) * scale] as const;
    const fillRect = (r: Rect, color: string, stroke?: string) => {
      const [x, y, rw, rh] = rect(r);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, rw, rh);
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, rw, rh);
      }
    };
    const drawWarningFrame = (r: Rect, style: ResolvedWarningStyle, extra: number) => {
      if (style.pattern === 'none' || style.opacity <= 0) return;
      const inner = expand(r, extra);
      const bw = Math.max(0.8, style.width / 20);
      ctx.save();
      ctx.globalAlpha = style.opacity;
      fillRect({ left: inner.left - bw, top: inner.top - bw, right: inner.right + bw, bottom: inner.top }, style.colorA);
      fillRect({ left: inner.left - bw, top: inner.bottom, right: inner.right + bw, bottom: inner.bottom + bw }, style.colorA);
      fillRect({ left: inner.left - bw, top: inner.top, right: inner.left, bottom: inner.bottom }, style.colorA);
      fillRect({ left: inner.right, top: inner.top, right: inner.right + bw, bottom: inner.bottom }, style.colorA);
      if (style.pattern !== 'solid') {
        const step = Math.max(2, style.spacing / 20);
        const half = step / 2;
        for (let x = inner.left - bw; x < inner.right + bw; x += step) {
          const x2 = Math.min(x + half, inner.right + bw);
          fillRect({ left: x, top: inner.top - bw, right: x2, bottom: inner.top }, style.colorB);
          fillRect({ left: x, top: inner.bottom, right: x2, bottom: inner.bottom + bw }, style.colorB);
        }
        for (let y = inner.top; y < inner.bottom; y += step) {
          const y2 = Math.min(y + half, inner.bottom);
          fillRect({ left: inner.left - bw, top: y, right: inner.left, bottom: y2 }, style.colorB);
          fillRect({ left: inner.right, top: y, right: inner.right + bw, bottom: y2 }, style.colorB);
        }
      }
      ctx.restore();
    };

    // A map built on the local arena plays on the arena's own world and collisions, so
    // the arena's walls, hole, fire pit and fence are drawn here as a guide: they cannot
    // be selected or erased, they belong to the arena.
    if (map.base === 'arena') {
      ctx.save();
      ctx.globalAlpha = 0.55;
      for (const wl of ARENA_LAYOUT.walls) fillRect(wl, '#5b6673');
      const arenaPit = ARENA_LAYOUT.pit;
      fillRect({ left: arenaPit.left - 6, top: arenaPit.top - 6, right: arenaPit.right + 6, bottom: arenaPit.bottom + 6 }, '#5f6875');
      fillRect(arenaPit, '#000');
      const arenaFire = ARENA_LAYOUT.firePit;
      ctx.beginPath();
      ctx.arc(px(arenaFire.h), py(arenaFire.v), arenaFire.radius * scale, 0, Math.PI * 2);
      ctx.strokeStyle = '#8b95a3';
      ctx.lineWidth = 2;
      ctx.stroke();
      const arenaFence = ARENA_LAYOUT.fence;
      ctx.strokeStyle = '#8b95a3';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px(arenaFence.h), py(arenaFence.top));
      ctx.lineTo(px(arenaFence.h), py(arenaFence.bottom));
      ctx.stroke();
      ctx.restore();
    }

    // Decals, under everything else. Decals can be rotated (track edge lines).
    map.decals.forEach((d, di) => {
      const corners = rectCorners(d);
      ctx.beginPath();
      corners.forEach(([hh, vv], i) => (i === 0 ? ctx.moveTo(px(hh), py(vv)) : ctx.lineTo(px(hh), py(vv))));
      ctx.closePath();
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = d.color;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (selectedPiece?.kind === 'decal' && selectedPiece.index === di) {
        ctx.strokeStyle = '#ffd76a';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    // Floor holes: cut clean through the floor, so show the dark below.
    for (const hole of map.floorHoles ?? []) {
      fillRect(hole, '#0b0d10', '#6f8aa6');
      ctx.save();
      ctx.beginPath();
      ctx.rect(px(hole.left), py(hole.top), (hole.right - hole.left) * scale, (hole.bottom - hole.top) * scale);
      ctx.clip();
      ctx.strokeStyle = 'rgba(111, 138, 166, 0.35)';
      ctx.lineWidth = 1;
      const step = 16;
      for (let k = -h; k < w + h; k += step) {
        ctx.beginPath();
        ctx.moveTo(k, 0);
        ctx.lineTo(k + h, h);
        ctx.stroke();
      }
      ctx.restore();
    }

    // The floor pit: opening, independently styled shaft walls/floor, coping and warning border.
    if (map.pit) {
      const p = map.pit;
      const ps = resolvePitStyle(p.style);
      const hole = expand(p, 6);
      const cw = ps.coping.width > 0 && ps.coping.height > 0 ? ps.coping.width / 20 : 0;
      drawWarningFrame(hole, ps.warning, cw + 10 / 20);
      if (cw > 0) fillRect(expand(hole, cw), ps.coping.color);
      fillRect(hole, ps.floor.color);
      const wallPx = Math.min(8, (hole.right - hole.left) / 4, (hole.bottom - hole.top) / 4);
      fillRect({ left: hole.left, top: hole.top, right: hole.right, bottom: hole.top + wallPx }, ps.walls.top.color);
      fillRect({ left: hole.left, top: hole.bottom - wallPx, right: hole.right, bottom: hole.bottom }, ps.walls.bottom.color);
      fillRect({ left: hole.left, top: hole.top, right: hole.left + wallPx, bottom: hole.bottom }, ps.walls.left.color);
      fillRect({ left: hole.right - wallPx, top: hole.top, right: hole.right, bottom: hole.bottom }, ps.walls.right.color);
      if (hole.right - hole.left > wallPx * 2 && hole.bottom - hole.top > wallPx * 2) {
        fillRect(
          { left: hole.left + wallPx, top: hole.top + wallPx, right: hole.right - wallPx, bottom: hole.bottom - wallPx },
          ps.floor.color,
        );
      }
      if (selectedPiece?.kind === 'pit') {
        ctx.strokeStyle = '#ffd76a';
        ctx.lineWidth = 2;
        const s = expand(hole, cw + 0.5);
        ctx.strokeRect(px(s.left), py(s.top), (s.right - s.left) * scale, (s.bottom - s.top) * scale);
      }
    }

    // The fire pit: its modular shape, surface and rim.
    if (map.firePit) {
      const fp = map.firePit;
      const fs = resolveFirePitStyle(fp.style);
      const cx = px(fp.h);
      const cy = py(fp.v);
      const tracePoly = (pts: [number, number][], reverse = false) => {
        const list = reverse ? [...pts].reverse() : pts;
        list.forEach(([x, y], i) => {
          const sx = cx + x * scale;
          const sy = cy + y * scale;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
      };
      const hasRim = fs.rim.type !== 'none' && fs.rim.width > 0 && fs.rim.height > 0;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-fs.rotation * Math.PI) / 180);
      ctx.translate(-cx, -cy);
      if (hasRim) {
        const outer = firePitShapePoints(fs.shape, fp.radius + fs.rim.width / 20);
        const inner = firePitShapePoints(fs.shape, fp.radius);
        ctx.beginPath();
        tracePoly(outer);
        tracePoly(inner, true);
        ctx.fillStyle = fs.rim.color;
        ctx.fill('evenodd');
      }
      ctx.beginPath();
      tracePoly(firePitShapePoints(fs.shape, fp.radius));
      ctx.fillStyle = fs.surface.color;
      ctx.fill();
      if (hasRim) {
        ctx.strokeStyle = fs.rim.color;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (fs.surface.type === 'neon' || fs.surface.type === 'lava' || fs.surface.type === 'grate') {
        ctx.beginPath();
        tracePoly(firePitShapePoints(fs.shape, fp.radius * 0.55));
        ctx.strokeStyle = fs.surface.glow;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (selectedPiece?.kind === 'firepit') {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = '#ffd76a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        tracePoly(firePitShapePoints(fs.shape, fp.radius + (hasRim ? fs.rim.width / 20 : 0) + 2));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // Spike traps: styled plate, rim, fixed-size spike grid and warning border.
    for (let ti = 0; ti < map.traps.length; ti++) {
      const t = map.traps[ti];
      const ts = resolveSpikeTrapStyle(t.style);
      const rimPx = ts.rim.width > 0 && ts.rim.height > 0 ? ts.rim.width / 20 : 0;
      drawWarningFrame(t, ts.warning, rimPx + 10 / 20);
      if (rimPx > 0) fillRect(expand(t, rimPx), ts.rim.color);
      fillRect(t, ts.plate.color);
      const sp = ts.spikes;
      const spikeRPx = sp.radius / 20;
      const pitchPx = (2 * sp.radius + sp.gap) / 20;
      const countAlong = (span: number) => Math.max(1, Math.floor(Math.max(0, span - spikeRPx * 2) / pitchPx) + 1);
      const nx = countAlong(t.right - t.left);
      const ny = countAlong(t.bottom - t.top);
      const mark = Math.max(1, Math.min(3, spikeRPx * 0.35));
      ctx.fillStyle = sp.color;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const hh = (t.left + t.right) / 2 + (i - (nx - 1) / 2) * pitchPx;
          const vv = (t.top + t.bottom) / 2 + (j - (ny - 1) / 2) * pitchPx;
          ctx.beginPath();
          ctx.arc(px(hh), py(vv), mark, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (selectedPiece?.kind === 'trap' && selectedPiece.index === ti) {
        ctx.strokeStyle = '#ffd76a';
        ctx.lineWidth = 2;
        const s = expand(t, rimPx + 0.5);
        ctx.strokeRect(px(s.left), py(s.top), (s.right - s.left) * scale, (s.bottom - s.top) * scale);
      }
    }

    // Fences: the collision hitbox (two lines, one either side of the marker) is drawn so
    // its width can be seen and narrowed; the marker line itself stays dashed.
    for (let fi = 0; fi < (map.fences ?? []).length; fi++) {
      const f = map.fences[fi];
      const selected = selectedPiece?.kind === 'fence' && selectedPiece.index === fi;
      const width = f.width ?? FENCE_OFFSET * 2;
      const halfLen = (f.bottom - f.top) / 2;
      const cy = (f.top + f.bottom) / 2;
      const rot = (f.rotation ?? 0) * Math.PI / 180;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      ctx.save();
      ctx.translate(px(f.h), py(cy));
      ctx.rotate(rot);
      for (const side of [-1, 1]) {
        const off = side * width / 2;
        const halfW = (FENCE_WIDTH * scale) / 2;
        ctx.fillStyle = selected ? 'rgba(255, 215, 106, 0.22)' : 'rgba(139, 149, 163, 0.18)';
        ctx.fillRect(off * scale - halfW, -halfLen * scale, FENCE_WIDTH * scale, (f.bottom - f.top) * scale);
        ctx.strokeStyle = selected ? 'rgba(255, 215, 106, 0.7)' : 'rgba(139, 149, 163, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(off * scale - halfW + 0.5, -halfLen * scale + 0.5, FENCE_WIDTH * scale - 1, (f.bottom - f.top) * scale - 1);
      }
      ctx.strokeStyle = selected ? '#ffd76a' : '#8b95a3';
      ctx.lineWidth = 3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, -halfLen * scale);
      ctx.lineTo(0, halfLen * scale);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Walls.
    for (let wi = 0; wi < map.walls.length; wi++) {
      const wl = map.walls[wi];
      const selected = selectedPiece?.kind === 'wall' && selectedPiece.index === wi;
      const rot = (wl.rotation ?? 0) * Math.PI / 180;
      const color = wl.color ?? (wl.height <= KERB_HEIGHT ? '#8e97a6' : '#4aa09a');
      ctx.save();
      ctx.translate(px((wl.left + wl.right) / 2), py((wl.top + wl.bottom) / 2));
      ctx.rotate(rot);
      const rw = (wl.right - wl.left) * scale;
      const rh = (wl.bottom - wl.top) * scale;
      ctx.fillStyle = color;
      ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
      if (selected) {
        ctx.strokeStyle = '#ffd76a';
        ctx.lineWidth = 1;
        ctx.strokeRect(-rw / 2 - 0.5, -rh / 2 - 0.5, rw + 1, rh + 1);
      } else {
        ctx.strokeStyle = '#101418';
        ctx.lineWidth = 1;
        ctx.strokeRect(-rw / 2 + 0.5, -rh / 2 + 0.5, rw - 1, rh - 1);
      }
      ctx.restore();
    }

    // Props: the arena's models this map places or hides, with their facing.
    (map.props ?? []).forEach((prop, index) => {
      const x = px(prop.h);
      const y = py(prop.v);
      const selected = index === selectedProp;
      // Flat pieces (floor textures, pit linings, fence panels) cover real ground, so the
      // marker grows with their footprint instead of staying a small cross.
      const footprint = (propDefaults(prop.model).footprint * prop.scale) / 20;
      const half = footprint > 14 ? footprint / 2 : 7;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((prop.rotation * Math.PI) / 180);
      if (footprint > 14) {
        ctx.fillStyle = prop.visible ? 'rgba(159, 208, 196, 0.1)' : 'rgba(138, 90, 90, 0.08)';
        ctx.fillRect(-half, -half, half * 2, half * 2);
      }
      ctx.strokeStyle = prop.visible ? (selected ? '#ffd76a' : '#9fd0c4') : '#8a5a5a';
      ctx.lineWidth = selected ? 2 : 1;
      ctx.strokeRect(-half, -half, half * 2, half * 2);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(half + 7, 0);
      ctx.stroke();
      ctx.restore();
      if (selected) {
        ctx.fillStyle = '#ffd76a';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText(prop.model, x + 11, y - 10);
      }
    });

    // The map's driveable area (the collision bitmaps cover this, not just the original MAP).
    const drive = mapExtents(map);
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(140, 170, 200, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px(drive.left) + 0.5, py(drive.top) + 0.5, (drive.right - drive.left) * scale, (drive.bottom - drive.top) * scale);
    ctx.setLineDash([]);

    // The shape being dragged.
    if (dragFrom && dragTo) {
      ctx.strokeStyle = '#e8d178';
      ctx.lineWidth = 1.5;
      // Fence preview: the line being drawn now, before it is added to the map.
      if (tool === 'fence') {
        const hh = snap(dragFrom.h);
        ctx.beginPath();
        ctx.moveTo(px(hh), py(Math.min(dragFrom.v, dragTo.v)));
        ctx.lineTo(px(hh), py(Math.max(dragFrom.v, dragTo.v)));
        ctx.stroke();
      } else {
        // Extend previews the raw drag, so dragging past the current edge still shows it.
        const r = tool === 'extend' ? rawRect(dragFrom, dragTo) : rectOf(mapExtents(map), dragFrom, dragTo);
        ctx.strokeRect(px(r.left), py(r.top), (r.right - r.left) * scale, (r.bottom - r.top) * scale);
        if (tool === 'paint' || tool === 'cut') {
          ctx.globalAlpha = tool === 'paint' ? 0.35 : 0.6;
          ctx.fillStyle = tool === 'paint' ? paintColor : '#0b0d10';
          ctx.fillRect(px(r.left), py(r.top), (r.right - r.left) * scale, (r.bottom - r.top) * scale);
          ctx.globalAlpha = 1;
        }
      }
    }

    // Where the pointer is, in map pixels.
    if (hover) {
      ctx.fillStyle = 'rgba(230, 235, 245, 0.8)';
      ctx.font = '12px ui-monospace, monospace';
      ctx.fillText(`${Math.round(hover.h)}, ${Math.round(hover.v)}`, w - 110, h - 12);
    }

  }

  // ------------------------------------------------------------- the editing

  /** The map pixel under a pointer event. */
  function pointAt(ev: PointerEvent): Point {
    const box = canvas.getBoundingClientRect();
    return {
      h: (ev.clientX - box.left - ox) / scale,
      v: (ev.clientY - box.top - oy) / scale,
    };
  }

  /** Put the dragged shape into the map; true when something changed. */
  function place(from: Point, to: Point): boolean {
    const r = rectOf(mapExtents(map), from, to);
    if (tool === 'fence') {
      const ext = mapExtents(map);
      const hh = clamp(snap(from.h), ext.left, ext.right);
      const top = clamp(snap(Math.min(from.v, to.v)), ext.top, ext.bottom);
      const bottom = clamp(snap(Math.max(from.v, to.v)), ext.top, ext.bottom);
      if (bottom - top < 20) return false;
      pushHistory();
      map.fences.push({ h: hh, top, bottom, width: FENCE_OFFSET * 2, rotation: 0 });
      say(`fence at h ${hh}`);
      return true;
    }
    if (tool === 'extend') {
      if (map.base === 'arena') {
        say('the local arena keeps its own floor: extend needs a map with its own floor');
        return false;
      }
      const raw = rawRect(from, to);
      const w = raw.right - raw.left;
      const hgt = raw.bottom - raw.top;
      if (w < 10 || hgt < 10) return false;
      // Keep each piece (and the whole floor) sane for the 3D preview and collisions.
      if (w > 4000 || hgt > 4000) {
        say('that floor piece is too big: keep it under 4000 x 4000 map pixels');
        return false;
      }
      pushHistory();
      map.floorPieces ??= [];
      map.floorPieces.push({ ...raw, rotation: 0 });
      selectedPiece = { kind: 'floor', index: map.floorPieces.length - 1 };
      fitView();
      say(`floor piece added: ${w} x ${hgt}. Set its Rotation or press Q/E to turn it.`);
      return true;
    }
    if (r.right - r.left < 10 || r.bottom - r.top < 10) return false;
    if (tool === 'cut') {
      // The local arena's floor is part of its own world: a hole here would only cut the
      // map's textures, not the floor the robot drives on, so use a map with its own floor.
      if (map.base === 'arena') {
        say('the local arena keeps its own floor: a floor hole needs a map with its own floor');
        return false;
      }
      const blocked =
        (map.pit && overlaps(r, expand(map.pit, 14))) ||
        (map.floorHoles ?? []).some((hole) => overlaps(r, hole));
      if (blocked) {
        say('that overlaps the pit or another floor hole: leave a gap or erase the old hole first');
        return false;
      }
      pushHistory();
      map.floorHoles ??= [];
      map.floorHoles.push(r);
      say(`floor hole ${r.left},${r.top} → ${r.right},${r.bottom}`);
      return true;
    }
    pushHistory();
    if (tool === 'kerb' || tool === 'wall') {
      map.walls.push({ ...r, height: tool === 'kerb' ? KERB_HEIGHT : WALL_HEIGHT, rotation: 0 });
      say(`${tool} ${r.left},${r.top} → ${r.right},${r.bottom}`);
    } else if (tool === 'spikes') {
      map.traps.push(r);
      selectedPiece = { kind: 'trap', index: map.traps.length - 1 };
      say(`spike trap ${r.left},${r.top} → ${r.right},${r.bottom}`);
    } else if (tool === 'pit') {
      map.pit = r;
      selectedPiece = { kind: 'pit', index: 0 };
      say(`floor pit ${r.left},${r.top} → ${r.right},${r.bottom}`);
    } else if (tool === 'paint') {
      map.decals.push({ ...r, color: paintColor });
      say(`paint ${r.left},${r.top} → ${r.right},${r.bottom}`);
    } else {
      return false;
    }
    return true;
  }

  /** Take out whatever piece is under p; true when something went. */
  function eraseAt(p: Point): boolean {
    for (let i = map.decals.length - 1; i >= 0; i--) {
      if (insideRotated(map.decals[i], p)) {
        pushHistory();
        map.decals.splice(i, 1);
        return true;
      }
    }
    const holes = map.floorHoles ?? [];
    for (let i = holes.length - 1; i >= 0; i--) {
      if (inside(holes[i], p)) {
        pushHistory();
        holes.splice(i, 1);
        return true;
      }
    }
    if (map.pit && inside(expand(map.pit, 6), p)) {
      pushHistory();
      map.pit = null;
      return true;
    }
    if (map.firePit && Math.hypot(map.firePit.h - p.h, map.firePit.v - p.v) <= map.firePit.radius) {
      pushHistory();
      map.firePit = null;
      return true;
    }
    for (let i = map.traps.length - 1; i >= 0; i--) {
      if (inside(map.traps[i], p)) {
        pushHistory();
        map.traps.splice(i, 1);
        return true;
      }
    }
    for (let i = map.fences.length - 1; i >= 0; i--) {
      const f = map.fences[i];
      if (Math.abs(p.h - f.h) <= FENCE_OFFSET + FENCE_WIDTH / 2 + 4 && p.v >= f.top && p.v <= f.bottom) {
        pushHistory();
        map.fences.splice(i, 1);
        return true;
      }
    }
    for (let i = map.walls.length - 1; i >= 0; i--) {
      if (inside(map.walls[i], p)) {
        pushHistory();
        map.walls.splice(i, 1);
        return true;
      }
    }
    const pieces = map.floorPieces ?? [];
    for (let i = pieces.length - 1; i >= 0; i--) {
      if (insideRotated(pieces[i], p)) {
        pushHistory();
        pieces.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  const expand = (r: Rect, n: number): Rect => ({ left: r.left - n, top: r.top - n, right: r.right + n, bottom: r.bottom + n });

  canvas.addEventListener('pointerdown', (ev) => {
    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch {
      // A pointer the browser no longer tracks: the drag still works without capture.
    }
    // Middle or right button, or the space bar held: move the view instead of editing.
    if (ev.button === 1 || ev.button === 2 || spaceDown) {
      pan = { x: ev.clientX, y: ev.clientY, ox, oy };
      return;
    }
    const p = pointAt(ev);
    if (tool === 'prop') {
      const hit = propAt(p);
      if (hit >= 0) {
        selectedProp = hit;
        draggingProp = map.props![hit];
      } else {
        pushHistory();
        const defaults = propDefaults(propModel);
        const prop: Prop = {
          model: propModel,
          h: snap(p.h),
          v: snap(p.v),
          elevation: defaults.elevation,
          rotation: 0,
          scale: defaults.scale,
          visible: true,
        };
        map.props!.push(prop);
        selectedProp = map.props!.length - 1;
        draggingProp = prop;
        say(`added ${prop.model}`);
      }
      refresh();
      return;
    }
    if (tool === 'erase') {
      if (eraseAt(p)) {
        refresh();
        say('erased');
      }
      return;
    }
    if (tool === 'select') {
      const hit = hitPiece(p);
      if (hit) {
        selectedPiece = hit;
        if (hit.kind === 'prop') {
          selectedProp = hit.index;
          draggingProp = map.props![hit.index];
        } else {
          selectedProp = -1;
          draggingPiece = { kind: hit.kind, index: hit.index, startH: p.h, startV: p.v, orig: clonePiece(hit.kind, hit.index) };
          dragMoved = false;
        }
        refresh();
        revealPiece();
      } else {
        selectedPiece = null;
        selectedProp = -1;
        refresh();
      }
      return;
    }
    if (tool === 'firepit') {
      const ext = mapExtents(map);
      if (p.h < ext.left || p.h > ext.right || p.v < ext.top || p.v > ext.bottom) return;
      pushHistory();
      map.firePit = { h: snap(p.h), v: snap(p.v), radius: 35 };
      selectedPiece = { kind: 'firepit', index: 0 };
      refresh();
      revealPiece();
      say(`fire pit at ${snap(p.h)}, ${snap(p.v)}`);
      return;
    }
    dragFrom = p;
    dragTo = p;
    draw();
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (pan) {
      ox = pan.ox + (ev.clientX - pan.x);
      oy = pan.oy + (ev.clientY - pan.y);
      draw();
      return;
    }
    const p = pointAt(ev);
    hover = p;
    if (draggingProp) {
      if (!dragPushed) { pushHistory(); dragPushed = true; }
      // No clamp: a prop may sit outside the floor (scenery, a building beside the track).
      // Clamping to the original arena rect was what dragged an outside prop back in.
      draggingProp.h = snap(p.h);
      draggingProp.v = snap(p.v);
      draw();
      return;
    }
    if (draggingPiece) {
      const dp = snap(p.h - draggingPiece.startH);
      const dv = snap(p.v - draggingPiece.startV);
      if (dp !== 0 || dv !== 0) {
        dragMoved = true;
        if (!dragPushed) { pushHistory(); dragPushed = true; }
      }
      movePiece(draggingPiece.kind, draggingPiece.index, dp, dv, draggingPiece.startH, draggingPiece.startV);
      draw();
      return;
    }
    if (dragFrom) dragTo = p;
    draw();
  });

  canvas.addEventListener('pointerup', (ev) => {
    if (pan) {
      pan = null;
      return;
    }
    if (draggingProp) {
      draggingProp = null;
      dragPushed = false;
      refresh();
      return;
    }
    if (draggingPiece) {
      const wasMoved = dragMoved;
      draggingPiece = null;
      dragPushed = false;
      dragMoved = false;
      if (wasMoved) refresh();
      else draw();
      return;
    }
    if (!dragFrom) return;
    const p = pointAt(ev);
    const from = dragFrom;
    dragFrom = dragTo = null;
    if (place(from, p)) {
      refresh();
      revealPiece();
    } else draw();
  });

  canvas.addEventListener('pointercancel', () => {
    dragFrom = dragTo = null;
    draggingProp = null;
    draggingPiece = null;
    dragPushed = false;
    dragMoved = false;
    pan = null;
    draw();
  });

  // Wheel zoom about the pointer, and right-click drag pans (no browser menu).
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const box = canvas.getBoundingClientRect();
      zoomAt(ev.clientX - box.left, ev.clientY - box.top, Math.exp(-ev.deltaY * 0.0015));
    },
    { passive: false },
  );
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  /** The prop under a map point (its marker), or -1. */
  function propAt(p: Point): number {
    const props = map.props ?? [];
    const radius = 14 / Math.max(0.15, scale);
    let best = -1;
    let bestD = Infinity;
    props.forEach((prop, index) => {
      const d = Math.hypot(prop.h - p.h, prop.v - p.v);
      const footprint = (propDefaults(prop.model).footprint * prop.scale) / 20;
      if (d <= Math.max(18, radius, footprint / 2) && d < bestD) {
        best = index;
        bestD = d;
      }
    });
    return best;
  }

  /** Hit-test a movable piece (wall/kerb, trap, decal, floor hole, fence, pit, fire pit, prop). */
  function hitPiece(p: Point): { kind: string; index: number } | null {
    // Props first (their markers sit on top), unless the props are ignored for selecting.
    if (!selectPiecesOnly) {
      const propIdx = propAt(p);
      if (propIdx >= 0) return { kind: 'prop', index: propIdx };
    }
    // Walls / kerbs (possibly rotated rects).
    for (let i = (map.walls ?? []).length - 1; i >= 0; i--) {
      if (insideRotated(map.walls[i], p)) return { kind: 'wall', index: i };
    }
    // Spike traps.
    for (let i = (map.traps ?? []).length - 1; i >= 0; i--) {
      if (inside(map.traps[i], p)) return { kind: 'trap', index: i };
    }
    // Floor holes.
    const holes = map.floorHoles ?? [];
    for (let i = holes.length - 1; i >= 0; i--) {
      if (inside(holes[i], p)) return { kind: 'hole', index: i };
    }
    // Decals (paint).
    for (let i = (map.decals ?? []).length - 1; i >= 0; i--) {
      if (insideRotated(map.decals[i], p)) return { kind: 'decal', index: i };
    }
    // Fences (possibly rotated lines).
    for (let i = (map.fences ?? []).length - 1; i >= 0; i--) {
      if (fenceHit(map.fences[i], p)) return { kind: 'fence', index: i };
    }
    // Floor pit.
    if (map.pit && inside(expand(map.pit, 6), p)) return { kind: 'pit', index: 0 };
    // Fire pit.
    if (map.firePit && Math.hypot(map.firePit.h - p.h, map.firePit.v - p.v) <= map.firePit.radius) return { kind: 'firepit', index: 0 };
    // Floor pieces last: they lie under everything else.
    for (let i = (map.floorPieces ?? []).length - 1; i >= 0; i--) {
      if (insideRotated(map.floorPieces![i], p)) return { kind: 'floor', index: i };
    }
    return null;
  }

  function clonePiece(kind: string, index: number): any {
    if (kind === 'prop') return { ...map.props![index] };
    if (kind === 'wall') return { ...map.walls[index] };
    if (kind === 'trap') return { ...map.traps[index] };
    if (kind === 'hole') return { ...(map.floorHoles ?? [])[index] };
    if (kind === 'decal') return { ...map.decals[index] };
    if (kind === 'fence') return { ...map.fences[index] };
    if (kind === 'pit') return map.pit ? { ...map.pit } : null;
    if (kind === 'firepit') return map.firePit ? { ...map.firePit } : null;
    if (kind === 'floor') return { ...(map.floorPieces ?? [])[index] };
    return null;
  }

  function movePiece(kind: string, index: number, dh: number, dv: number, _sh: number, _sv: number) {
    const orig = draggingPiece?.orig;
    if (!orig) return;
    if (kind === 'prop') {
      const prop = map.props![index];
      prop.h = snap(orig.h + dh);
      prop.v = snap(orig.v + dv);
    } else if (kind === 'wall' || kind === 'trap' || kind === 'hole' || kind === 'decal' || kind === 'floor') {
      const arr = kind === 'wall' ? map.walls : kind === 'trap' ? map.traps : kind === 'hole' ? (map.floorHoles ?? []) : kind === 'floor' ? (map.floorPieces ?? []) : map.decals;
      const r = arr[index];
      r.left = snap(orig.left + dh);
      r.top = snap(orig.top + dv);
      r.right = snap(orig.right + dh);
      r.bottom = snap(orig.bottom + dv);
    } else if (kind === 'fence') {
      const f = map.fences[index];
      f.h = snap(orig.h + dh);
      f.top = snap(orig.top + dv);
      f.bottom = snap(orig.bottom + dv);
    } else if (kind === 'pit') {
      const r = map.pit!;
      r.left = snap(orig.left + dh);
      r.top = snap(orig.top + dv);
      r.right = snap(orig.right + dh);
      r.bottom = snap(orig.bottom + dv);
    } else if (kind === 'firepit') {
      map.firePit!.h = snap(orig.h + dh);
      map.firePit!.v = snap(orig.v + dv);
    }
  }

  /** Turn the selected piece or prop about its vertical axis (Q/E, in either view). */
  function rotateSelected(delta: number) {
    const sp = selectedPiece;
    if (sp && (sp.kind === 'wall' || sp.kind === 'fence' || sp.kind === 'floor')) {
      const obj = currentPieceObj();
      if (!obj) return;
      pushHistory();
      obj.rotation = ((Math.round((obj.rotation ?? 0) + delta) % 360) + 360) % 360;
      refresh();
      say(`rotation ${obj.rotation}\u00b0`);
      return;
    }
    const prop = map.props?.[selectedProp];
    if (!prop) return;
    pushHistory();
    prop.rotation = ((Math.round(prop.rotation + delta) % 360) + 360) % 360;
    refresh();
    say(`rotation ${prop.rotation}\u00b0`);
  }

  nameInput.addEventListener('input', () => {
    map.name = nameInput.value;
  });

  document.addEventListener('keydown', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      undo();
    } else if (ev.key === 'Escape') {
      dragFrom = dragTo = null;
      draw();
    } else if (ev.code === 'Space') {
      ev.preventDefault();
      spaceDown = true;
    } else if ((ev.key === 'q' || ev.key === 'e' || ev.key === 'Q' || ev.key === 'E') && (selectedProp >= 0 || (selectedPiece && (selectedPiece.kind === 'wall' || selectedPiece.kind === 'fence' || selectedPiece.kind === 'floor')))) {
      ev.preventDefault();
      rotateSelected(ev.key.toLowerCase() === 'q' ? -15 : 15);
    } else if (view === '2d') {
      if (ev.key === '1') setTool('kerb');
      else if (ev.key === '2') setTool('wall');
      else if (ev.key === '3') setTool('spikes');
      else if (ev.key === '4') setTool('pit');
      else if (ev.key.toLowerCase() === 'c') setTool('cut');
      else if (ev.key === '5') setTool('firepit');
      else if (ev.key === '6') setTool('fence');
      else if (ev.key === '7') setTool('paint');
      else if (ev.key === '8') setTool('erase');
      else if (ev.key === '9') setTool('prop');
      else if (ev.key === '0') setTool('select');
    }
  });

  document.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') spaceDown = false;
  });

  window.addEventListener('resize', () => {
    if (view === '2d') draw();
    else preview?.resize();
  });

  // ------------------------------------------------------------- props and assets

  /** The props list, and the fields of the selected one. */
  function refreshProps() {
    propsList.replaceChildren();
    const props = map.props ?? [];
    if (!props.length) {
      propsList.append(el('p', { className: 'empty', textContent: 'No props yet: pick a model and click the floor.' }));
    } else {
      if (selectedProp >= props.length) selectedProp = props.length - 1;
      props.forEach((prop, index) => {
        const b = el(
          'button',
          {},
          el('span', { textContent: prop.model }),
          el('span', { className: 'n', textContent: `${Math.round(prop.h)}, ${Math.round(prop.v)}${prop.visible ? '' : ' · hidden'}` }),
        );
        b.classList.toggle('on', index === selectedProp);
        b.addEventListener('click', () => {
          selectedProp = index;
          refresh();
        });
        propsList.append(b);
      });
    }

    propEditor.replaceChildren();
    const prop = props[selectedProp];
    if (!prop) return;

    const visibleBox = el('input', { type: 'checkbox', checked: prop.visible });
    visibleBox.addEventListener('change', () => {
      pushHistory();
      prop.visible = visibleBox.checked;
      refresh();
    });
    const remove = el('button', { textContent: 'Remove prop' });
    remove.addEventListener('click', () => {
      pushHistory();
      props.splice(selectedProp, 1);
      selectedProp = Math.min(selectedProp, props.length - 1);
      refresh();
      say('removed prop');
    });

    propEditor.append(
      el('label', { className: 'check' }, visibleBox, ' Show it (unticked hides the arena\u2019s own copy)'),
      el(
        'div',
        { className: 'grid2' },
        numberField('H (map px)', prop.h, 10, (n) => (prop.h = n)),
        numberField('V (map px)', prop.v, 10, (n) => (prop.v = n)),
        numberField('Elevation', prop.elevation, 10, (n) => (prop.elevation = n)),
        numberField('Rotation\u00b0', prop.rotation, 15, (n) => (prop.rotation = n)),
        numberField('Scale', prop.scale, 0.1, (n) => (prop.scale = Math.max(0.1, n))),
      ),
      el('div', { className: 'bar' }, remove),
      ...propSkinFields(prop),
    );
  }

  /**
   * A texture layer for one generated prop: the image repeats over it, so rust, soot or
   * moss covers it. Arena models keep their own textures, so they get no controls.
   */
  function propSkinFields(prop: Prop): HTMLElement[] {
    if (!isGeneratedProp(prop.model) && !isCustomProp(prop.model)) return [];
    const set = (src: string) => {
      pushHistory();
      if (src) prop.skin = src;
      else delete prop.skin;
      refresh();
      previewImage();
      say(src ? 'prop texture applied' : 'prop texture removed');
    };
    const url = el('input', { type: 'text', placeholder: 'https://\u2026 texture image', spellcheck: false });
    url.value = prop.skin ?? '';
    const use = el('button', { textContent: 'Use' });
    use.addEventListener('click', () => {
      const src = url.value.trim();
      if (!src) return say('paste an image URL first');
      set(src);
    });
    const removeSkin = el('button', { textContent: 'Remove texture' });
    removeSkin.disabled = !prop.skin;
    removeSkin.addEventListener('click', () => set(''));
    const file = el('input', { type: 'file', accept: 'image/*' });
    file.style.display = 'none';
    const pick = el('button', { textContent: 'Import image\u2026' });
    pick.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      const target = map;
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const src = String(reader.result ?? '');
        if (!src) return say('could not read that image');
        void prepareImage(src).then((prepared) => {
          if (!prepared) return say('could not read that image');
          if (map !== target) return; // the map was changed while the picture loaded
          set(prepared);
        });
      });
      reader.addEventListener('error', () => say('could not read that image'));
      reader.readAsDataURL(chosen);
    });
    return [
      el('h3', { textContent: 'Texture layer' }),
      el('label', { className: 'field' }, 'Image', url),
      el('div', { className: 'bar' }, use, pick, removeSkin, file),
      ...(prop.skin
        ? [numberField('Texture size (world units)', prop.skinTile ?? 400, 50, (n) => (prop.skinTile = Math.max(60, n)))]
        : []),
      el('p', {
        className: 'viewnote',
        textContent: prop.skin
          ? 'The image repeats over the prop. A part with its own drawn texture, like chain links, keeps its shape and takes the image\u2019s colour.'
          : 'Give this prop an image to wear: rust over a fence, soot up a chimney, moss on a roof. Leave it empty for flat colours.',
      }),
    ];
  }

  /** Change one of the arena's textures, or put the original back. */
  function setTexture(name: string, src: string | null) {
    map.textures ??= [];
    const lower = name.toLowerCase();
    map.textures = map.textures.filter((t) => t.name.toLowerCase() !== lower);
    if (src) map.textures.push({ name, src });
    refresh();
    previewImage();
  }

  /** The arena's textures, with their thumbnails and the models that use them. */
  // ------------------------------------------------------------- trap style controls

  const toHexColor = (value: string): string => {
    if (/^#[0-9a-f]{6}$/i.test(value)) return value;
    if (/^#[0-9a-f]{3}$/i.test(value)) return `#${value.slice(1).split('').map((c) => c + c).join('')}`;
    return '#808080';
  };

  const ensurePitStyle = (pit: Pit) => (pit.style ??= {});
  const ensureSpikeStyle = (trap: SpikeTrap) => (trap.style ??= {});
  const ensureFireStyle = (pit: FirePit) => (pit.style ??= {});

  function choiceField<T extends string>(
    label: string,
    value: T,
    options: readonly [T, string][],
    set: (v: T) => void,
  ): HTMLElement {
    const select = el('select', {}, ...options.map(([id, text]) => el('option', { value: id, textContent: text })));
    select.value = value;
    select.addEventListener('change', () => {
      pushHistory();
      set(select.value as T);
      refresh();
    });
    return el('label', { className: 'field' }, label, select);
  }

  function styleColorField(label: string, value: string, set: (v: string) => void): HTMLElement {
    const input = el('input', { type: 'color', value: toHexColor(value) });
    input.addEventListener('change', () => {
      pushHistory();
      set(input.value);
      refresh();
    });
    return el('label', { className: 'field' }, label, input);
  }

  function styleCheckField(label: string, checked: boolean, set: (v: boolean) => void): HTMLElement {
    const box = el('input', { type: 'checkbox', checked });
    box.addEventListener('change', () => {
      pushHistory();
      set(box.checked);
      refresh();
    });
    return el('label', { className: 'check' }, box, ` ${label}`);
  }

  function styleRangeField(
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    set: (n: number) => void,
  ): HTMLElement {
    const input = el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(value),
    });
    const readout = el('span', { textContent: `${label} (${Math.round(value * 100) / 100})` });
    input.addEventListener('input', () => {
      const n = Number(input.value);
      set(n);
      readout.textContent = `${label} (${Math.round(n * 100) / 100})`;
      previewImage();
      if (view === '2d') draw();
    });
    rememberInput(input);
    return el('label', { className: 'field' }, readout, input);
  }

  /** One modular surface component: colour, opacity and an optional tiled texture image. */
  function surfaceControls(
    label: string,
    style: ResolvedSurfaceStyle,
    set: (patch: TrapSurfaceStyle) => void,
  ): HTMLElement {
    const block = el('div', { className: 'surface-block' });
    block.append(el('div', { className: 'surface-title', textContent: label }));
    const colorInput = el('input', { type: 'color', value: toHexColor(style.color) });
    colorInput.addEventListener('change', () => {
      pushHistory();
      set({ color: colorInput.value });
      refresh();
    });
    const opacityInput = el('input', {
      type: 'number',
      min: '0',
      max: '1',
      step: '0.05',
      value: String(Math.round(style.opacity * 100) / 100),
    });
    opacityInput.addEventListener('input', () => {
      const n = Number(opacityInput.value);
      if (!Number.isFinite(n)) return;
      set({ opacity: Math.max(0, Math.min(1, n)) });
      previewImage();
      if (view === '2d') draw();
    });
    rememberInput(opacityInput);
    block.append(
      el(
        'div',
        { className: 'grid2' },
        el('label', { className: 'field' }, 'Colour', colorInput),
        el('label', { className: 'field' }, 'Opacity', opacityInput),
      ),
    );

    const details = el('details', { className: 'tex-details' });
    if (style.texture) details.open = true;
    details.append(el('summary', { textContent: style.texture ? 'Texture: image in use' : 'Texture' }));
    const url = el('input', { type: 'text', placeholder: 'https://… image URL', spellcheck: false });
    url.value = style.texture ?? '';
    const applyTexture = (src: string) => {
      pushHistory();
      set({ texture: src });
      refresh();
      say(src ? `${label} texture applied` : `${label} texture removed`);
    };
    const use = el('button', { textContent: 'Use' });
    use.addEventListener('click', () => {
      const src = url.value.trim();
      if (!src) return say('paste an image URL first');
      applyTexture(src);
    });
    const file = el('input', { type: 'file', accept: 'image/*' });
    file.style.display = 'none';
    const pick = el('button', { textContent: 'Import…' });
    pick.addEventListener('click', () => file.click());
    const target = map;
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const src = String(reader.result ?? '');
        if (!src) return say('could not read that image');
        void prepareImage(src).then((prepared) => {
          if (!prepared) return say('could not read that image');
          if (map !== target) return;
          pushHistory();
          set({ texture: prepared });
          refresh();
          say(`${label} texture applied`);
        });
      });
      reader.addEventListener('error', () => say('could not read that image'));
      reader.readAsDataURL(chosen);
    });
    const clear = el('button', { textContent: 'Clear' });
    clear.disabled = !style.texture;
    clear.addEventListener('click', () => applyTexture(''));
    details.append(
      el('label', { className: 'field' }, 'Image', url),
      el('div', { className: 'bar' }, use, pick, clear, file),
      el('p', { className: 'style-note', textContent: 'The image repeats at the texture size and takes the place of the colour.' }),
    );
    if (style.texture) {
      const tileInput = el('input', {
        type: 'number',
        min: '40',
        step: '10',
        value: String(Math.round(style.tile)),
      });
      tileInput.addEventListener('input', () => {
        const n = Number(tileInput.value);
        if (!Number.isFinite(n)) return;
        set({ tile: Math.max(40, n) });
        previewImage();
        if (view === '2d') draw();
      });
      rememberInput(tileInput);
      details.append(el('label', { className: 'field' }, 'Texture size (world units)', tileInput));
    }
    block.append(details);
    return block;
  }

  /** The warning border around a pit or spike plate. */
  function warningControls(
    style: ResolvedWarningStyle,
    set: (patch: TrapWarningStyle) => void,
  ): HTMLElement[] {
    const block = el('div', { className: 'surface-block' });
    block.append(el('div', { className: 'surface-title', textContent: 'Warning border' }));
    const pattern = el(
      'select',
      {},
      ...WARNING_PATTERNS.map(([id, label]) => el('option', { value: id, textContent: label })),
    );
    pattern.value = style.pattern;
    pattern.addEventListener('change', () => {
      pushHistory();
      set({ pattern: pattern.value as TrapWarningPattern });
      refresh();
    });
    block.append(el('label', { className: 'field' }, 'Pattern', pattern));
    const colorA = el('input', { type: 'color', value: toHexColor(style.colorA) });
    colorA.addEventListener('change', () => {
      pushHistory();
      set({ colorA: colorA.value });
      refresh();
    });
    const colorB = el('input', { type: 'color', value: toHexColor(style.colorB) });
    colorB.addEventListener('change', () => {
      pushHistory();
      set({ colorB: colorB.value });
      refresh();
    });
    block.append(
      el(
        'div',
        { className: 'grid2' },
        el('label', { className: 'field' }, 'Stripe / ink', colorA),
        el('label', { className: 'field' }, 'Base', colorB),
      ),
      el(
        'div',
        { className: 'grid2' },
        numberField('Band width', style.width, 4, (n) => set({ width: Math.max(4, n) })),
        numberField('Spacing', style.spacing, 10, (n) => set({ spacing: Math.max(20, n) })),
        numberField('Angle°', style.angle, 5, (n) => set({ angle: n })),
        el('div'),
      ),
      styleRangeField('Stripe thickness', style.stripeWidth, 0.05, 1, 0.05, (n) => set({ stripeWidth: n })),
      styleRangeField('Opacity', style.opacity, 0, 1, 0.05, (n) => set({ opacity: n })),
    );
    return [block];
  }

  function pitStyleControls(pit: Pit): HTMLElement[] {
    const resolved = resolvePitStyle(pit.style);
    const out: HTMLElement[] = [];
    const preset = el(
      'select',
      {},
      ...PIT_PRESETS.map((p) => el('option', { value: p.id, textContent: p.label })),
    );
    preset.value =
      pit.style?.preset && PIT_PRESETS.some((p) => p.id === pit.style?.preset)
        ? pit.style.preset
        : PIT_PRESETS[0].id;
    preset.addEventListener('change', () => {
      pushHistory();
      pit.style = pitPreset(preset.value);
      refresh();
      say(`pit preset: ${PIT_PRESETS.find((p) => p.id === preset.value)?.label ?? preset.value}`);
    });
    out.push(
      el('p', {
        className: 'style-note',
        textContent:
          'Pick a preset as a starting point, then override any part. Each shaft wall, the floor, the coping and the warning border take their own colour, texture and settings.',
      }),
      el('label', { className: 'field' }, 'Preset', preset),
      el('h3', { textContent: 'Shaft walls' }),
    );
    const setWall = (side: keyof PitWallStyles) => (patch: TrapSurfaceStyle) => {
      const s = ensurePitStyle(pit);
      s.walls = { ...(s.walls ?? {}) };
      s.walls[side] = { ...(s.walls[side] ?? {}), ...patch };
    };
    out.push(surfaceControls('Top wall', resolved.walls.top, setWall('top')));
    out.push(surfaceControls('Bottom wall', resolved.walls.bottom, setWall('bottom')));
    out.push(surfaceControls('Left wall', resolved.walls.left, setWall('left')));
    out.push(surfaceControls('Right wall', resolved.walls.right, setWall('right')));
    out.push(el('h3', { textContent: 'Pit floor' }));
    out.push(
      surfaceControls('Floor', resolved.floor, (patch) => {
        const s = ensurePitStyle(pit);
        s.floor = { ...(s.floor ?? {}), ...patch };
      }),
    );
    out.push(el('h3', { textContent: 'Coping and trim' }));
    out.push(
      surfaceControls('Coping', resolved.coping, (patch) => {
        const s = ensurePitStyle(pit);
        s.coping = { ...(s.coping ?? {}), ...patch };
      }),
    );
    out.push(
      el(
        'div',
        { className: 'grid2' },
        numberField('Coping width', resolved.coping.width, 2, (n) => {
          const s = ensurePitStyle(pit);
          s.coping = { ...(s.coping ?? {}), width: Math.max(0, n) };
        }),
        numberField('Coping height', resolved.coping.height, 2, (n) => {
          const s = ensurePitStyle(pit);
          s.coping = { ...(s.coping ?? {}), height: Math.max(0, n) };
        }),
      ),
    );
    out.push(
      styleColorField('Trim / corner colour', resolved.trim, (v) => {
        ensurePitStyle(pit).trim = v;
      }),
    );
    out.push(
      ...warningControls(resolved.warning, (patch) => {
        const s = ensurePitStyle(pit);
        s.warning = { ...(s.warning ?? {}), ...patch };
      }),
    );
    return out;
  }

  function spikeStyleControls(trap: SpikeTrap): HTMLElement[] {
    const resolved = resolveSpikeTrapStyle(trap.style);
    const out: HTMLElement[] = [];
    const preset = el(
      'select',
      {},
      ...SPIKE_PRESETS.map((p) => el('option', { value: p.id, textContent: p.label })),
    );
    preset.value =
      trap.style?.preset && SPIKE_PRESETS.some((p) => p.id === trap.style?.preset)
        ? trap.style.preset
        : SPIKE_PRESETS[0].id;
    preset.addEventListener('change', () => {
      pushHistory();
      trap.style = spikeTrapPreset(preset.value);
      refresh();
      say(`spike trap preset: ${SPIKE_PRESETS.find((p) => p.id === preset.value)?.label ?? preset.value}`);
    });
    out.push(
      el('p', {
        className: 'style-note',
        textContent:
          'Pick a preset, then customise the plate, rim, spikes and the warning border around the outside. Spikes keep their own size: enlarging the trap adds more spikes at the same spacing.',
      }),
      el('label', { className: 'field' }, 'Preset', preset),
      el('h3', { textContent: 'Hatch and rim' }),
      surfaceControls('Hatch plate', resolved.plate, (patch) => {
        const s = ensureSpikeStyle(trap);
        s.plate = { ...(s.plate ?? {}), ...patch };
      }),
      surfaceControls('Rim', resolved.rim, (patch) => {
        const s = ensureSpikeStyle(trap);
        s.rim = { ...(s.rim ?? {}), ...patch };
      }),
      el(
        'div',
        { className: 'grid2' },
        numberField('Rim width', resolved.rim.width, 2, (n) => {
          const s = ensureSpikeStyle(trap);
          s.rim = { ...(s.rim ?? {}), width: Math.max(0, n) };
        }),
        numberField('Rim height', resolved.rim.height, 2, (n) => {
          const s = ensureSpikeStyle(trap);
          s.rim = { ...(s.rim ?? {}), height: Math.max(0, n) };
        }),
      ),
      el('h3', { textContent: 'Spikes' }),
      choiceField('Spike shape', resolved.spikes.shape, SPIKE_SHAPES, (v) => {
        const s = ensureSpikeStyle(trap);
        s.spikes = { ...(s.spikes ?? {}), shape: v };
      }),
      surfaceControls('Spike appearance', resolved.spikes, (patch) => {
        const s = ensureSpikeStyle(trap);
        s.spikes = { ...(s.spikes ?? {}), ...patch };
      }),
      el(
        'div',
        { className: 'grid2' },
        numberField('Spike radius', resolved.spikes.radius, 5, (n) => {
          const s = ensureSpikeStyle(trap);
          s.spikes = { ...(s.spikes ?? {}), radius: Math.max(8, n) };
        }),
        numberField('Spike height', resolved.spikes.height, 5, (n) => {
          const s = ensureSpikeStyle(trap);
          s.spikes = { ...(s.spikes ?? {}), height: Math.max(20, n) };
        }),
        numberField('Spike spacing gap', resolved.spikes.gap, 5, (n) => {
          const s = ensureSpikeStyle(trap);
          s.spikes = { ...(s.spikes ?? {}), gap: Math.max(8, n) };
        }),
      ),
      ...warningControls(resolved.warning, (patch) => {
        const s = ensureSpikeStyle(trap);
        s.warning = { ...(s.warning ?? {}), ...patch };
      }),
    );
    return out;
  }

  function firePitStyleControls(pit: FirePit): HTMLElement[] {
    const resolved = resolveFirePitStyle(pit.style);
    const out: HTMLElement[] = [];
    const preset = el(
      'select',
      {},
      ...FIRE_PIT_PRESETS.map((p) => el('option', { value: p.id, textContent: p.label })),
    );
    preset.value =
      pit.style?.preset && FIRE_PIT_PRESETS.some((p) => p.id === pit.style?.preset)
        ? pit.style.preset
        : FIRE_PIT_PRESETS[0].id;
    preset.addEventListener('change', () => {
      pushHistory();
      pit.style = firePitPreset(preset.value);
      refresh();
      say(`fire pit preset: ${FIRE_PIT_PRESETS.find((p) => p.id === preset.value)?.label ?? preset.value}`);
    });
    out.push(
      el('p', {
        className: 'style-note',
        textContent:
          'A modular fire pit: pick a preset, then change its shape, surface material, rim, bars, vents and embers independently. Resizing adds fixed-size details at the same scale instead of stretching them.',
      }),
      el('label', { className: 'field' }, 'Preset', preset),
      el(
        'div',
        { className: 'grid2' },
        choiceField('Shape', resolved.shape, FIRE_PIT_SHAPES, (v) => {
          ensureFireStyle(pit).shape = v;
        }),
        numberField('Rotation°', resolved.rotation, 15, (n) => {
          ensureFireStyle(pit).rotation = n;
        }),
      ),
      el('h3', { textContent: 'Surface' }),
      choiceField('Surface type', resolved.surface.type, FIRE_PIT_SURFACES, (v) => {
        const s = ensureFireStyle(pit);
        s.surface = { ...(s.surface ?? {}), type: v };
      }),
      surfaceControls('Surface material', resolved.surface, (patch) => {
        const s = ensureFireStyle(pit);
        s.surface = { ...(s.surface ?? {}), ...patch };
      }),
      styleColorField('Glow colour', resolved.surface.glow, (v) => {
        const s = ensureFireStyle(pit);
        s.surface = { ...(s.surface ?? {}), glow: v };
      }),
      el('h3', { textContent: 'Rim' }),
      choiceField('Rim type', resolved.rim.type, FIRE_PIT_RIMS, (v) => {
        const s = ensureFireStyle(pit);
        s.rim = { ...(s.rim ?? {}), type: v };
      }),
    );
    if (resolved.rim.type !== 'none') {
      out.push(
        surfaceControls('Rim material', resolved.rim, (patch) => {
          const s = ensureFireStyle(pit);
          s.rim = { ...(s.rim ?? {}), ...patch };
        }),
        el(
          'div',
          { className: 'grid2' },
          numberField('Rim width', resolved.rim.width, 2, (n) => {
            const s = ensureFireStyle(pit);
            s.rim = { ...(s.rim ?? {}), width: Math.max(0, n) };
          }),
          numberField('Rim height', resolved.rim.height, 2, (n) => {
            const s = ensureFireStyle(pit);
            s.rim = { ...(s.rim ?? {}), height: Math.max(0, n) };
          }),
        ),
      );
    }
    out.push(
      el('h3', { textContent: 'Details' }),
      styleCheckField('Grate bars', resolved.detail.bars, (v) => {
        const s = ensureFireStyle(pit);
        s.detail = { ...(s.detail ?? {}), bars: v };
      }),
      styleColorField('Bar colour', resolved.detail.barColor, (v) => {
        const s = ensureFireStyle(pit);
        s.detail = { ...(s.detail ?? {}), barColor: v };
      }),
      el(
        'div',
        { className: 'grid2' },
        numberField('Vents', resolved.detail.vents, 1, (n) => {
          const s = ensureFireStyle(pit);
          s.detail = { ...(s.detail ?? {}), vents: Math.max(0, Math.min(48, Math.round(n))) };
        }),
        styleColorField('Vent colour', resolved.detail.ventColor, (v) => {
          const s = ensureFireStyle(pit);
          s.detail = { ...(s.detail ?? {}), ventColor: v };
        }),
      ),
      styleCheckField('Embers', resolved.detail.embers, (v) => {
        const s = ensureFireStyle(pit);
        s.detail = { ...(s.detail ?? {}), embers: v };
      }),
      styleColorField('Ember colour', resolved.detail.emberColor, (v) => {
        const s = ensureFireStyle(pit);
        s.detail = { ...(s.detail ?? {}), emberColor: v };
      }),
    );
    return out;
  }

  function refreshPiece() {
    pieceEditor.replaceChildren();
    const sp = selectedPiece;
    if (!sp || sp.kind === 'prop' || view !== '2d') {
      pieceSection.style.display = 'none';
      return;
    }
    const obj = currentPieceObj();
    if (!obj) { pieceSection.style.display = 'none'; return; }
    pieceSection.style.display = '';

    const remove = el('button', { textContent: 'Remove piece' });
    remove.addEventListener('click', () => {
      pushHistory();
      removePiece(sp.kind, sp.index);
      selectedPiece = null;
      refresh();
      say('removed piece');
    });

    if (sp.kind === 'fence') {
      pieceEditor.append(
        el('div', { className: 'grid2' },
          numberField('H (map px)', obj.h, 1, (n) => (obj.h = Math.round(n))),
          numberField('Top (map px)', obj.top, 1, (n) => (obj.top = Math.round(n))),
          numberField('Bottom (map px)', obj.bottom, 1, (n) => (obj.bottom = Math.round(n))),
          numberField('Width (map px)', obj.width ?? FENCE_OFFSET * 2, 1, (n) => (obj.width = Math.max(1, Math.round(n)))),
          numberField('Rotation (deg)', obj.rotation ?? 0, 1, (n) => (obj.rotation = n)),
        ),
        el('div', { className: 'bar' }, remove),
      );
      return;
    }
    if (sp.kind === 'firepit') {
      pieceEditor.append(
        el('div', { className: 'grid2' },
          numberField('H (map px)', obj.h, 1, (n) => (obj.h = Math.round(n))),
          numberField('V (map px)', obj.v, 1, (n) => (obj.v = Math.round(n))),
          numberField('Radius', obj.radius, 1, (n) => (obj.radius = Math.max(1, Math.round(n)))),
        ),
        ...firePitStyleControls(obj as FirePit),
        el('div', { className: 'bar' }, remove),
      );
      return;
    }
    // Rect pieces: wall/kerb, trap, hole, decal, pit.
    const r: any = obj;
    const w = r.right - r.left;
    const hgt = r.bottom - r.top;
    pieceEditor.append(
      el('div', { className: 'grid2' },
        numberField('Left (map px)', r.left, 1, (n) => {
          const width = r.right - r.left;
          r.left = Math.round(n);
          r.right = r.left + width;
        }),
        numberField('Top (map px)', r.top, 1, (n) => {
          const height = r.bottom - r.top;
          r.top = Math.round(n);
          r.bottom = r.top + height;
        }),
        numberField('Width (map px)', w, 1, (n) => {
          r.right = r.left + Math.max(1, Math.round(n));
        }),
        numberField('Height (map px)', hgt, 1, (n) => {
          r.bottom = r.top + Math.max(1, Math.round(n));
        }),
      ),
      ...(sp.kind === 'wall'
        ? [numberField('Wall height', r.height ?? WALL_HEIGHT, 1, (n) => (r.height = n)),
           numberField('Rotation (deg)', r.rotation ?? 0, 1, (n) => (r.rotation = n))]
        : []),
      ...(sp.kind === 'floor' || sp.kind === 'decal' ? [numberField('Rotation (deg)', r.rotation ?? 0, 1, (n) => (r.rotation = n))] : []),
      ...(sp.kind === 'pit' ? pitStyleControls(obj as Pit) : []),
      ...(sp.kind === 'trap' ? spikeStyleControls(obj as SpikeTrap) : []),
      el('div', { className: 'bar' }, remove),
    );
  }

  function currentPieceObj(): any {
    const sp = selectedPiece;
    if (!sp) return null;
    switch (sp.kind) {
      case 'wall': return map.walls[sp.index];
      case 'trap': return map.traps[sp.index];
      case 'hole': return (map.floorHoles ?? [])[sp.index];
      case 'decal': return map.decals[sp.index];
      case 'pit': return map.pit;
      case 'fence': return map.fences[sp.index];
      case 'firepit': return map.firePit;
      case 'floor': return (map.floorPieces ?? [])[sp.index];
      default: return null;
    }
  }

  function removePiece(kind: string, index: number) {
    if (kind === 'wall') map.walls.splice(index, 1);
    else if (kind === 'trap') map.traps.splice(index, 1);
    else if (kind === 'hole') (map.floorHoles ?? []).splice(index, 1);
    else if (kind === 'decal') map.decals.splice(index, 1);
    else if (kind === 'fence') map.fences.splice(index, 1);
    else if (kind === 'pit') map.pit = null;
    else if (kind === 'firepit') map.firePit = null;
    else if (kind === 'floor') (map.floorPieces ?? []).splice(index, 1);
  }

  function refreshAssets() {
    const swaps = new Map((map.textures ?? []).map((t) => [t.name.toLowerCase(), t.src]));
    assetsList.replaceChildren();
    ARENA_TEXTURES.forEach((tex, index) => {
      const override = swaps.get(tex.name.toLowerCase());
      const thumb = el('img', { src: override ?? tex.src, alt: '' });
      thumb.loading = 'lazy';
      const b = el(
        'button',
        { className: 'layer', title: override ? `changed: ${override}` : tex.src },
        thumb,
        el(
          'span',
          { className: 'layer-info' },
          el('span', { className: 'layer-name', textContent: tex.name + (override ? ' (changed)' : '') }),
          el('span', { className: 'n', textContent: tex.models.length ? tex.models.join(', ') : 'unused' }),
        ),
      );
      b.classList.toggle('on', index === selectedAsset);
      b.addEventListener('click', () => {
        selectedAsset = index;
        refresh();
      });
      assetsList.append(b);
    });

    assetEditor.replaceChildren();
    const tex = ARENA_TEXTURES[selectedAsset];
    if (!tex) {
      assetEditor.append(el('p', { className: 'viewnote', textContent: 'Pick a texture above to change it.' }));
      return;
    }
    const override = swaps.get(tex.name.toLowerCase());
    const url = el('input', { type: 'text', placeholder: 'https://\u2026 image URL', spellcheck: false });
    url.value = override ?? '';
    const set = el('button', { textContent: 'Use' });
    set.addEventListener('click', () => setTexture(tex.name, url.value.trim() || null));
    const reset = el('button', { textContent: 'Original' });
    reset.disabled = !override;
    reset.addEventListener('click', () => setTexture(tex.name, null));
    assetEditor.append(
      el('label', { className: 'field' }, `${tex.name} (${tex.models.length} models)`, url),
      el('div', { className: 'bar' }, set, reset),
      el('p', { className: 'viewnote', textContent: override ? `Replaced with ${override}` : tex.src }),
    );
  }

  /** Redraw, and refresh the selected tool, the palette and the list of saved maps. */
  function refresh() {
    const is2d = view === '2d';
    // An arena map keeps the arena's own floor, so it has no floor hole to cut.
    if (tool === 'cut' && map.base === 'arena') tool = 'kerb';
    view2dButton.classList.toggle('on', is2d);
    view3dButton.classList.toggle('on', !is2d);
    for (const b of toolButtons) {
      const holeTool = b.dataset.tool === 'cut';
      b.style.display = holeTool && map.base === 'arena' ? 'none' : '';
      b.classList.toggle('on', b.dataset.tool === tool);
      b.disabled = !is2d;
    }
    for (const b of swatchButtons) {
      b.classList.toggle('on', b.dataset.color === paintColor);
      b.disabled = !is2d;
    }
    piecesHeading.style.display = is2d ? '' : 'none';
    toolsRow.style.display = is2d ? '' : 'none';
    selectModeRow.style.display = is2d ? '' : 'none';
    selectModeButton.classList.toggle('on', selectPiecesOnly);
    selectModeButton.textContent = selectPiecesOnly ? 'Select: pieces only (no props)' : 'Select: props and pieces';
    raceCheck.checked = !!map.racetrack;
    lapsInput.value = String(map.laps ?? 10);
    paintHeading.style.display = is2d ? '' : 'none';
    swatchesRow.style.display = is2d ? '' : 'none';
    imageSection.style.display = is2d ? 'none' : '';
    backdropSection.style.display = is2d ? 'none' : '';
    assetsSection.style.display = !is2d && map.base === 'arena' ? '' : 'none';
    // Props work on every map: generated props are built from the map, arena models are
    // moved where the arena provides them.
    propsSection.style.display = '';
    propBuilderSection.style.display = '';
    propModelSelect.value = propModel;
    placeButton.classList.toggle('on', tool === 'prop');
    placeButton.textContent = tool === 'prop' ? 'Place on floor: on' : 'Place on floor: off';
    backgroundSelect.value = map.background ?? 'none';
    belowSelect.value = belowDefault();
    belowSection.style.display = is2d ? 'none' : '';
    for (const key of BELOW_TEXTURE_KEYS) {
      const src = map.belowTextures?.[key] ?? '';
      belowTexInputs[key].value = src;
      belowTexNotes[key].textContent = src ? 'Custom image in use.' : 'Using the preset.';
    }
    imageModeSelect.value = imageMode;
    if (!is2d && preview) {
      preview.setTool(tool === 'prop' ? 'prop' : null);
      preview.setSelected(selectedProp);
    }
    hint.textContent = is2d
      ? `${TOOLS.find(([id]) => id === tool)?.[2] ?? ''} ${
          map.base === 'arena' ? 'The grey pieces are the local arena\u2019s own; only what you add is saved with the map. ' : ''
        }Middle or right drag (or space) moves the view; the wheel zooms.`
      : map.base === 'arena'
        ? 'The local arena\u2019s own world is shown; your pieces are drawn on top. Drag to orbit, right-drag to pan, wheel to zoom. With Place on floor switched on, click (not drag) to place a prop; drag a prop to move it, Shift-drag to rotate it, Q/E turn it 15\u00b0. Switch it off to only select and orbit.'
        : 'Drag to orbit, right-drag to pan, wheel to zoom. With Place on floor switched on, click (not drag) to place a prop; drag a prop to move it, Shift-drag to rotate it, Q/E turn it 15\u00b0. Switch it off to only select and orbit. Image layers and the backdrop are saved with the map.';
    mapsList.replaceChildren();
    const params = new URLSearchParams(location.search);
    const clean = params.has('clean') || params.has('user');
    const wanted = params.get('map');
    const selectedRaw = params.get('maps') || params.get('selected');
    const selectedSet = selectedRaw ? new Set(selectedRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
    const saved = savedMaps();
    const savedByName = new Map(saved.map((m) => [m.name.toLowerCase(), m]));
    if (!clean) {
      // Admin builder: show the built-in base maps and every saved map.
      // A built-in name is listed once: when a saved map overrides it (the test arena), its own
      // pieces are shown on the same line, not as a second copy of the same name.
      for (const [name, note] of BUILT_INS) {
        const mine = savedByName.get(name);
        const b = el(
          'button',
          {},
          el('span', { textContent: name }),
          el('span', {
            className: 'n',
            textContent: mine ? `your arena: ${mine.walls.length} walls · ${mine.images?.length ?? 0} images` : note,
          }),
        );
        b.addEventListener('click', () => load(name));
        mapsList.append(b);
      }
      for (const m of saved) {
        if (isBuiltInMap(m.name)) continue;
        const b = el(
          'button',
          {},
          el('span', { textContent: m.name }),
          el('span', {
            className: 'n',
            textContent: `${m.walls.length} walls · ${m.images?.length ?? 0} images`,
          }),
        );
        b.addEventListener('click', () => load(m.name));
        mapsList.append(b);
      }
    } else {
      // Clean builder for platform users: no base maps, only the selected shared maps.
      let toShow = saved;
      if (selectedSet) {
        toShow = saved.filter((m) => selectedSet.has(m.name.toLowerCase()));
      } else if (wanted) {
        toShow = saved.filter((m) => m.name.toLowerCase() === wanted.toLowerCase());
      } else {
        toShow = [];
      }
      for (const m of toShow) {
        if (isBuiltInMap(m.name)) continue;
        const b = el(
          'button',
          {},
          el('span', { textContent: m.name }),
          el('span', {
            className: 'n',
            textContent: `${m.walls.length} walls · ${m.images?.length ?? 0} images`,
          }),
        );
        b.addEventListener('click', () => load(m.name));
        mapsList.append(b);
      }
      if (!toShow.length) {
        mapsList.append(el('p', { className: 'empty', textContent: 'No maps selected.' }));
      }
    }
    refreshImages();
    refreshProps();
    refreshPiece();
    refreshAssets();
    if (is2d) draw();
    else previewImage();
  }

  view2dButton.addEventListener('click', () => setView('2d'));
  view3dButton.addEventListener('click', () => setView('3d'));
  imageModeSelect.addEventListener('change', () => {
    const next = imageModeSelect.value as ImageLayerMode;
    if (IMAGE_MODES.some(([id]) => id === next)) imageMode = next;
  });
  importButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const name = file.name.replace(/\.[^.]+$/, '');
    const target = map;
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const src = String(reader.result ?? '');
      if (!src) return say('could not read that image');
      void prepareImage(src).then((prepared) => {
        if (!prepared) return say('could not read that image');
        if (map !== target) return; // the map was changed while the picture loaded
        addImage(prepared, name, imageMode);
      });
    });
    reader.addEventListener('error', () => say('could not read that image'));
    reader.readAsDataURL(file);
  });
  const addUrl = () => {
    const src = urlInput.value.trim();
    if (!src) return say('paste an image URL first');
    urlInput.value = '';
    addImage(src, imageName(src), imageMode);
  };
  addUrlButton.addEventListener('click', addUrl);
  urlInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') addUrl();
  });

  for (const b of toolButtons) b.addEventListener('click', () => setTool(b.dataset.tool as Tool));
  for (const b of swatchButtons) {
    b.addEventListener('click', () => {
      paintColor = b.dataset.color!;
      setTool('paint');
    });
  }

  refresh();
  say(
    `editing "${map.name}" — ${map.walls.length} walls, ${map.floorHoles?.length ?? 0} floor holes, ${map.decals.length} paint patches, ${map.images.length} image layers`,
  );
}
