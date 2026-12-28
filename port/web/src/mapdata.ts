// The custom arenas: their pieces, the built-in maps, and where saved maps live.
//
// The map builder (editor.ts) edits this data and saves it in the browser; the arena
// builds the 3D world and the hidden collision bitmaps from it (custommap.ts). A map is
// played with ?map=<name>; ?map=test is the port's test arena and ?map=arena the local
// arena's own layout, both built in below.
//
import { LPropList, LList, sym, num, lingoString } from './lingo';
import { isCustomProp, customProps, registerCustomProp, type CustomPropDef } from './props3d';
import type { PitStyle, SpikeTrapStyle, FirePitStyle } from './trapstyles';
import { environmentDrivableRect } from './raceenv';

// Coordinates are the hidden collision maps' own pixels (locH/locV), the same units the
// arena's sprites use: MONDO's left/top/right/bottom are map pixels, and the 3D world is
// (locH - 1200) * 20 on x, (locV - 200) * 20 on z. A wall's height is in world units.

/** The hidden maps' stage rectangle: the pixel area a robot can be in. */
export const MAP = { left: 822, top: -180, right: 1582, bottom: 578, width: 488, height: 487 };
/** The arena floor's edge: the behavior's own fall bounds (robots fall off past these). */
export const FLOOR = { left: 820, top: -200, right: 1580, bottom: 600 };

/** The bounding box of a map's drivable floor (used for cameras, collision maps and previews). */
export function mapExtents(map: GameMap): Rect {
  const base = map.trackFloor ? null : map.extents ?? FLOOR;
  const pieces = map.floorPieces ?? [];
  if (!pieces.length) return base ?? map.extents ?? FLOOR;
  let left = base ? base.left : Infinity;
  let top = base ? base.top : Infinity;
  let right = base ? base.right : -Infinity;
  let bottom = base ? base.bottom : -Infinity;
  for (const p of pieces) {
    for (const [h, v] of rectCorners(p)) {
      left = Math.min(left, h);
      top = Math.min(top, v);
      right = Math.max(right, h);
      bottom = Math.max(bottom, v);
    }
  }
  return { left, top, right, bottom };
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A piece of drivable floor: a rectangle that can be rotated about its centre. */
export interface FloorPiece extends Rect {
  /** Rotation about the vertical axis, in degrees. */
  rotation?: number;
}

/** The four corners of a (possibly rotated) rect in map pixels. */
export function rectCorners(r: Rect & { rotation?: number }): [number, number][] {
  const rot = r.rotation ?? 0;
  const cx = (r.left + r.right) / 2;
  const cy = (r.top + r.bottom) / 2;
  const hw = (r.right - r.left) / 2;
  const hh = (r.bottom - r.top) / 2;
  if (!rot) return [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]];
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    [-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh],
  ].map(([x, y]) => [cx + x * cos - y * sin, cy + x * sin + y * cos] as [number, number]);
}

/** Whether a map point is inside a rect that may be rotated about its centre. */
export function insideRotatedRect(r: Rect & { rotation?: number }, h: number, v: number): boolean {
  const rot = r.rotation ?? 0;
  if (!rot) return h >= r.left && h <= r.right && v >= r.top && v <= r.bottom;
  const cx = (r.left + r.right) / 2;
  const cy = (r.top + r.bottom) / 2;
  const rad = (-rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = h - cx;
  const dy = v - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= (r.right - r.left) / 2 && Math.abs(ly) <= (r.bottom - r.top) / 2;
}

/** Every drivable floor rect of a map: the arena/base floor plus added floor pieces. */
export function mapFloorRects(map: GameMap): (Rect & { rotation?: number })[] {
  const rects: (Rect & { rotation?: number })[] = [];
  if (!map.trackFloor) rects.push(map.extents ?? FLOOR);
  for (const p of map.floorPieces ?? []) rects.push(p);
  // Built-in race tracks add their surrounding outside floor: a continuous drivable
  // area around the racing surface, so a robot that leaves the road can keep driving
  // on the ground instead of falling at the road edge.
  if (map.trackFloor && map.racetrack && (map.floorPieces ?? []).length) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const p of map.floorPieces ?? []) {
      for (const [h, v] of rectCorners(p)) {
        if (h < left) left = h;
        if (h > right) right = h;
        if (v < top) top = v;
        if (v > bottom) bottom = v;
      }
    }
    const outside = environmentDrivableRect(map.name, { left, top, right, bottom });
    if (outside) rects.push(outside);
  }
  return rects;
}

/** Whether a map point is on the drivable floor of the map. */
export function pointOnFloor(map: GameMap, h: number, v: number): boolean {
  return mapFloorRects(map).some((r) => insideRotatedRect(r, h, v));
}

/** The extra floor-image openings for floor pieces: none, pieces are built as solid slabs. */

/** An obstacle. A kerb is low enough to see over; a wall stops the robot as well. */
export interface Wall extends Rect {
  height: number;
  /** Rotation about the vertical axis, in degrees. */
  rotation?: number;
  /** Optional colour (CSS hex), e.g. red/white race kerbs. */
  color?: string;
}

/** The floor pit's rect; its look is separately customisable (trapstyles.ts). */
export interface Pit extends Rect {
  style?: PitStyle;
}

/** A spike trap's plate rect; its look is separately customisable (trapstyles.ts). */
export interface SpikeTrap extends Rect {
  style?: SpikeTrapStyle;
}

/** The fire pit (one per map: the arena has a single fire particle system). */
export interface FirePit {
  h: number;
  v: number;
  /** Grate radius in map pixels. */
  radius: number;
  /** Its modular look (trapstyles.ts). */
  style?: FirePitStyle;
}

/** A fence: a collision line at map h, from v top to v bottom. */
export interface Fence {
  h: number;
  top: number;
  bottom: number;
  /** Distance between the two collision lines, in map pixels. */
  width?: number;
  /** Rotation about the vertical axis, in degrees. */
  rotation?: number;
}

/** Paint on the floor: drawn, never collided with. */
export interface Decal extends Rect {
  color: string;
  /** Rotation about the centre, in degrees. */
  rotation?: number;
}

/** The start/finish line of a lap race, in map pixels. */
export interface LapLine {
  h: number;
  v: number;
  /** Direction of the line across the track, in degrees. */
  rotation: number;
  /** Length of the line across the track, in map pixels. */
  length: number;
}

/** How an image layer is used: a floor texture, an upright panel, or a skin for every wall/kerb. */
export type ImageLayerMode = 'floor' | 'wall' | 'walls' | 'kerbs';

/**
 * An image over the arena: a floor texture or an upright background/decoration. The image
 * itself is a data URL (an imported file) or a remote URL, so a saved map travels with it.
 */
export interface ImageLayer {
  src: string;
  name: string;
  mode: ImageLayerMode;
  /** The layer's centre, in map pixels. Ignored by the all-walls/kerbs texture modes. */
  h: number;
  v: number;
  /** Width and height in map pixels (20 world units each); for texture modes, one tile. */
  width: number;
  height: number;
  /** Bottom edge above the floor, in world units. Ignored by the all-walls/kerbs modes. */
  elevation: number;
  /** Rotation about the vertical axis, in degrees. Ignored by the all-walls/kerbs modes. */
  rotation: number;
  /** 0 is invisible, 1 is solid. */
  opacity: number;
  /**
   * Floor layers only: cover the whole floor and repeat the image once per width x height
   * map pixels, instead of drawing one stretched copy at h/v.
   */
  tile?: boolean;
  /**
   * Tiled floor layers only: how many tiles the image repeats across and down the floor.
   * A grid a map can set, so a small image covers the whole floor at the size wanted.
   * Absent falls back to width/height, one tile of that many map pixels.
   */
  tileCols?: number;
  tileRows?: number;
}

/**
 * One of the local arena's models, as the map places it (only on a map with
 * `base: 'arena'`): its position in map pixels, how high it stands above the floor in
 * world units, its turn about the vertical axis in degrees, and its size.
 */
export interface Prop {
  /** The arena model's name, e.g. 'barrel' or 'stolpe.4'. */
  model: string;
  h: number;
  v: number;
  elevation: number;
  rotation: number;
  scale: number;
  /** false hides the arena's own copy of the model. */
  visible: boolean;
  /** An image this prop wears (rust, soot, moss), drawn by props3d.ts. */
  skin?: string;
  /** World units one repeat of the skin covers (default 400). */
  skinTile?: number;
}

/** The sky and distant scenery drawn behind a map (props3d.ts). */
export type MapBackground = 'none' | 'city-night' | 'sunset' | 'industrial' | 'desert' | 'space' | 'grid' | 'canyon' | 'harbor' | 'alpine' | 'volcano' | 'arctic' | 'metro' | 'zenith';

/** Every background a map may choose, for validation and the editor's menu. */
export const MAP_BACKGROUNDS: readonly MapBackground[] = [
  'none',
  'city-night',
  'sunset',
  'industrial',
  'desert',
  'space',
  'grid',
  'canyon',
  'harbor',
  'alpine',
  'volcano',
  'arctic',
  'metro',
  'zenith',
];

/**
 * What stands under the arena's floor. The arena is a rooftop: these are the building it
 * tops and the city below it, so a robot that drives off the edge falls past walls and
 * roofs instead of into empty black (props3d.ts).
 */
export type MapBelow = 'none' | 'plain' | 'city' | 'neon' | 'industrial' | 'space' | 'dusk' | 'arctic' | 'lava' | 'harbor' | 'bazaar';

/** Every under-the-arena option a map may choose, for validation and the editor's menu. */
export const MAP_BELOW: readonly MapBelow[] = ['none', 'plain', 'city', 'neon', 'industrial', 'space', 'dusk', 'arctic', 'lava', 'harbor', 'bazaar'];

/**
 * Custom images for the building under the arena: the four walls around the floor, the
 * surrounding city blocks and the ground far below. Each side is one of the building's
 * walls, named by where it stands on the map (top, bottom, left, right).
 */
export interface BelowTextures {
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
  blocks?: string;
  ground?: string;
}

/** The under-the-arena texture slots, for validation and the editor's controls. */
export const BELOW_TEXTURE_KEYS: readonly (keyof BelowTextures)[] = ['top', 'bottom', 'left', 'right', 'blocks', 'ground'];

/** A replacement image for one of the arena's textures, by the texture's own name. */
export interface TextureSwap {
  name: string;
  src: string;
}

export interface GameMap {
  version: 1;
  name: string;
  walls: Wall[];
  /** The floor pit (one per map: the arena tips a robot through sprite 6). */
  pit: Pit | null;
  /**
   * Extra holes cut out of the floor: they remove the floor slab and its textures, and a
   * robot that drives over one tips into it. The map's own floor only (an arena map keeps
   * the arena's floor); floor textures are always cut around them.
   */
  floorHoles?: Rect[];
  firePit: FirePit | null;
  /** Spike traps: a plate that raises spikes under a robot that stays on it. */
  traps: SpikeTrap[];
  fences: Fence[];
  decals: Decal[];
  /** Textures, backdrops and decoration drawn over the arena. */
  images: ImageLayer[];
  /**
   * A world the map is built on: 'arena' keeps the local arena's own 3D world, its floor
   * and its collisions, and the map adds pieces on top of it. Without it the map builds
   * its own floor and walls from scratch.
   */
  base?: 'arena';
  /** The arena's models this map moves, raises, turns, resizes or hides. */
  props?: Prop[];
  /** Images that replace the arena's textures, one asset at a time. */
  textures?: TextureSwap[];
  /** Sky and distant scenery around the arena. Absent means the arena's own. */
  background?: MapBackground;
  /** The building and city under the rooftop. Absent means the map's default. */
  below?: MapBelow;
  /** Custom images for the building's walls, the city blocks and the ground below. */
  belowTextures?: BelowTextures;
  /** The drivable area, when the arena has been extended: default FLOOR. */
  extents?: Rect;
  /** Extra drivable floor rectangles (rotatable), e.g. track segments built with Extend. */
  floorPieces?: FloorPiece[];
  /** When true, only the floor pieces are drivable (the base FLOOR rectangle is not). */
  trackFloor?: boolean;
  /** Lap race: how many laps complete the race (absent means no lap race). */
  laps?: number;
  /** Lap race: the line a robot must cross forward to complete a lap. */
  lapLine?: LapLine;
  /** Lap race: a mid-track line that must be crossed before a lap counts. */
  checkpoint?: LapLine;
  /** Start grid positions in map pixels, robot 1 first (absent means the arena start points). */
  starts?: { h: number; v: number; angle?: number }[];
  /** Whether an admin has promoted this shared map into the game's map rotation. */
  inGame?: boolean;
  /** A race track (time attack): never used in the PvP map rotation. */
  racetrack?: boolean;
}

/** A low kerb: knee height, reads as an edge and still stops the robot. */
export const KERB_HEIGHT = 150;
/** How far each of the fence's two collision lines sits from the fence centre (map pixels). */
export const FENCE_OFFSET = 8;
/** How wide each fence collision line is (map pixels). The original arena's fence lines are 1 pixel wide. */
export const FENCE_WIDTH = 1;
/** A full wall. */
export const WALL_HEIGHT = 600;

const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });

/** The built-in test map: the arena this port has been testing on. */
export function defaultMap(): GameMap {
  const gap = { left: 1050, right: 1200 };
  return {
    version: 1,
    name: 'test',
    walls: [
      // The boundary: low kerbs, with a gap in the top wall to drive off the edge.
      { left: MAP.left, top: MAP.top, right: gap.left, bottom: MAP.top + 32, height: KERB_HEIGHT },
      { left: gap.right, top: MAP.top, right: MAP.right, bottom: MAP.top + 32, height: KERB_HEIGHT },
      { left: MAP.left, top: MAP.bottom - 32, right: MAP.right, bottom: MAP.bottom, height: KERB_HEIGHT },
      { left: MAP.left, top: MAP.top, right: MAP.left + 32, bottom: MAP.bottom, height: KERB_HEIGHT },
      { left: MAP.right - 32, top: MAP.top, right: MAP.right, bottom: MAP.bottom, height: KERB_HEIGHT },
      // A central block and two barriers.
      { left: 1150, top: 150, right: 1250, bottom: 250, height: WALL_HEIGHT },
      { left: 1000, top: 270, right: 1030, bottom: 400, height: WALL_HEIGHT },
      { left: 1370, top: 0, right: 1400, bottom: 130, height: WALL_HEIGHT },
    ],
    pit: rect(1179, 47, 1223, 139),
    firePit: { h: 960, v: 439, radius: 35 },
    traps: [rect(865, 245, 975, 355)],
    fences: [{ h: 1386, top: 299, bottom: 468 }],
    decals: [],
    images: [],
  };
}

/**
 * The local arena's own layout, traced from its assets: the four hidden collision bitmaps
 * (sprites 15-18 of arena104, members KROCKM~2/~3/~4 and KR9B90~1) give the walls, the pit
 * is its sprite 6 (44 x 92 centred at 1200, 91), the fire pit its sprite 5 (centred at
 * 960, 439) and the fence its sprites 25/26 (at h 1386, v 296 to 466). The collision maps
 * are face bands, so their holes are filled: what is wall in the arena is solid here.
 *
 * The arena keeps its own collisions and props when it is played, so this is not part of
 * a map: the builder draws it as a guide under an arena map's own pieces (editor.ts).
 */
export const ARENA_LAYOUT: { walls: Wall[]; pit: Rect; firePit: FirePit; fence: Fence } = {
  walls: [
    // The arena's boundary: thick on every side, with the gaps its own maps leave open.
    { left: 822, top: -180, right: 1582, bottom: -160, height: WALL_HEIGHT },
    { left: 822, top: -160, right: 842, bottom: -90, height: WALL_HEIGHT },
    { left: 1562, top: -160, right: 1582, bottom: 200, height: WALL_HEIGHT },
    { left: 822, top: 90, right: 842, bottom: 210, height: WALL_HEIGHT },
    { left: 822, top: 380, right: 842, bottom: 580, height: WALL_HEIGHT },
    { left: 1562, top: 380, right: 1582, bottom: 580, height: WALL_HEIGHT },
    { left: 842, top: 560, right: 1562, bottom: 580, height: WALL_HEIGHT },
    // The crates across the top: two blocks and the open-topped one between them.
    { left: 1002, top: 0, right: 1112, bottom: 200, height: WALL_HEIGHT },
    { left: 1292, top: 0, right: 1392, bottom: 200, height: WALL_HEIGHT },
    { left: 1142, top: 30, right: 1252, bottom: 50, height: WALL_HEIGHT },
    { left: 1142, top: 50, right: 1162, bottom: 110, height: WALL_HEIGHT },
    { left: 1232, top: 50, right: 1252, bottom: 110, height: WALL_HEIGHT },
  ],
  pit: rect(1178, 50, 1222, 142),
  firePit: { h: 960, v: 439, radius: 35 },
  fence: { h: 1386, top: 296, bottom: 466 },
};

/**
 * The local arena as a map: its own world and its own collisions (see GameMap.base), with
 * an empty map on top, so the builder starts from the arena itself and a saved version
 * adds pieces to it without replacing anything.
 */
export function arenaMap(): GameMap {
  return {
    version: 1,
    name: 'arena',
    base: 'arena',
    walls: [],
    pit: null,
    firePit: null,
    traps: [],
    fences: [],
    decals: [],
    images: [],
  };
}

/** A race track's sky and what stands under it. The ground, kerbs and scenery are built
 *  from its environment (raceenv.ts), which also adds the drivable outside floor. */
interface TrackScenery {
  background: MapBackground;
  below: MapBelow;
}

const TRACK_SCENERY: Record<string, TrackScenery> = {
  track: { background: 'city-night', below: 'city' },
  speedway: { background: 'sunset', below: 'industrial' },
  neon: { background: 'city-night', below: 'neon' },
  canyon: { background: 'canyon', below: 'dusk' },
  harbor: { background: 'harbor', below: 'harbor' },
  alpine: { background: 'alpine', below: 'arctic' },
  desert: { background: 'desert', below: 'bazaar' },
  volcano: { background: 'volcano', below: 'lava' },
  arctic: { background: 'arctic', below: 'arctic' },
  metro: { background: 'metro', below: 'city' },
  industrial: { background: 'industrial', below: 'industrial' },
  zenith: { background: 'zenith', below: 'space' },
  'temple of speed': { background: 'alpine', below: 'plain' },
};

/** Add themed sky to a built-in track. Its surface, kerbs, outside floor and scenery are
 *  built by raceenv.ts from the track's environment configuration. */
function decorateTrack(map: GameMap, key: string): GameMap {
  const theme = TRACK_SCENERY[key] ?? TRACK_SCENERY.track;
  map.background = theme.background;
  map.below = theme.below;
  map.props = [];
  return map;
}

/**
 * Build the racing circuit from a centreline with corners of many angles (not just
 * 90 degrees). Every segment becomes a floor piece, and the kerbs and white edge lines
 * follow the mitered outline of the track, so they sit on the edge and never cross the
 * driving lane. Floating arrows above the road (raceenv.ts) show the direction of travel. The circuit runs in a
 * frame turned 45 degrees, so its start straight lies on the diagonal through both
 * start points: robot 1 at (1500, 500) and robot 2 at (900, -100).
 */
export function trackMap(): GameMap {
  const W = 150; // track width in map pixels
  const KERB = 12; // race kerb width, inside the track edge
  const LINE = 5; // white edge line width, just inside the kerb
  const A = { h: 700, v: -300 };
  const r2 = Math.SQRT1_2;
  // Centreline points (u along the start straight, w to the left of it): 27 turns,
  // with angled corners, chicanes and hairpin-like bends.
  const uv: [number, number][] = [
    [0, 0], [1600, 0],
    [1650, 380], [1400, 520], [1420, 820], [1700, 900], [1680, 1250],
    [1950, 1480], [1900, 2050], [1500, 2200], [1500, 2450], [1200, 2520],
    [1100, 2280], [800, 2350], [650, 2600], [350, 2500], [350, 2150],
    [50, 2050], [-250, 2150], [-320, 1700], [-50, 1500], [-100, 1150],
    [-350, 1000], [-350, 650], [-120, 520], [-40, 280], [0, 80],
  ];
  const pts = uv.map(([u, w]) => ({ h: A.h + (u - w) * r2, v: A.v + (u + w) * r2 }));
  const n = pts.length;
  const seg = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const dh = b.h - a.h;
    const dv = b.v - a.v;
    const len = Math.hypot(dh, dv);
    const dx = dh / len;
    const dy = dv / len;
    return { a, b, len, dx, dy, ang: (Math.atan2(dy, dx) * 180) / Math.PI, nx: -dy, ny: dx };
  });
  // Signed turn at each vertex and the miter extension each segment needs there.
  const turn = pts.map((_, i) => {
    const p = seg[(i - 1 + n) % n];
    const q = seg[i];
    return Math.atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy);
  });
  const extAt = turn.map((t) => Math.min(180, (W / 2) * Math.tan(Math.abs(t) / 2)));
  // Mitered point on the offset line of segment i at vertex i, side +1 left / -1 right.
  const miter = (i: number, side: number, off: number) => {
    const prev = seg[(i - 1 + n) % n];
    const cur = seg[i];
    const a1 = { h: pts[i].h + side * off * prev.nx, v: pts[i].v + side * off * prev.ny };
    const a2 = { h: pts[i].h + side * off * cur.nx, v: pts[i].v + side * off * cur.ny };
    const cross = prev.dx * cur.dy - prev.dy * cur.dx;
    if (Math.abs(cross) < 1e-6) return a2;
    const t = ((a2.h - a1.h) * cur.dy - (a2.v - a1.v) * cur.dx) / cross;
    return { h: a1.h + prev.dx * t, v: a1.v + prev.dy * t };
  };
  const bar = (p: { h: number; v: number }, q: { h: number; v: number }, width: number, color: string): Decal => {
    const dh = q.h - p.h;
    const dv = q.v - p.v;
    const len = Math.hypot(dh, dv);
    const cx = (p.h + q.h) / 2;
    const cy = (p.v + q.v) / 2;
    return {
      left: cx - len / 2,
      right: cx + len / 2,
      top: cy - width / 2,
      bottom: cy + width / 2,
      rotation: (Math.atan2(dv, dh) * 180) / Math.PI,
      color,
    };
  };
  const floorPieces: FloorPiece[] = [];
  const walls: Wall[] = [];
  const decals: Decal[] = [];
  for (let i = 0; i < n; i++) {
    const s = seg[i];
    const e0 = extAt[i];
    const e1 = extAt[(i + 1) % n];
    const L = s.len + e0 + e1;
    const shift = (e1 - e0) / 2;
    const cx = (s.a.h + s.b.h) / 2 + s.dx * shift;
    const cy = (s.a.v + s.b.v) / 2 + s.dy * shift;
    floorPieces.push({ left: cx - L / 2, right: cx + L / 2, top: cy - W / 2, bottom: cy + W / 2, rotation: s.ang });
    for (const side of [-1, 1]) {
      const k0 = miter(i, side, W / 2 + KERB + 40);
      const k1 = miter((i + 1) % n, side, W / 2 + KERB + 40);
      const kerb = bar(k0, k1, KERB, (i + (side > 0 ? 1 : 0)) % 2 === 0 ? '#e8e8e8' : '#c0392b');
      walls.push({ ...kerb, height: KERB_HEIGHT, color: kerb.color });
      const l0 = miter(i, side, W / 2 - KERB - 3 - LINE / 2);
      const l1 = miter((i + 1) % n, side, W / 2 - KERB - 3 - LINE / 2);
      decals.push(bar(l0, l1, LINE, '#f5f5f5'));
    }
  }
  // The finish line: a thick white line across the start straight at (1200, 200).
  const finish = { h: 1200, v: 200 };
  // A mid-track checkpoint: a lap only counts after it has been crossed.
  const checkpoint = { h: -72.7, v: 2430.3, rotation: -58.1 };
  decals.push({
    left: finish.h - 14,
    right: finish.h + 14,
    top: finish.v - W / 2,
    bottom: finish.v + W / 2,
    color: '#ffffff',
    rotation: 45,
  });
  // Mid-track checkpoint is kept for lap counting (anti-cheat) but not drawn.
  return decorateTrack({
    version: 1,
    name: 'track',
    trackFloor: true,
    walls,
    pit: null,
    floorHoles: [],
    firePit: null,
    traps: [],
    fences: [],
    decals,
    images: [],
    floorPieces,
    laps: 4,
    racetrack: true,
    lapLine: { h: finish.h, v: finish.v, rotation: 135, length: W },
    checkpoint: { h: checkpoint.h, v: checkpoint.v, rotation: checkpoint.rotation, length: W },
    // Two grid slots just behind the start/finish line, facing along the track.
    starts: [
      { h: finish.h - r2 * 55 - r2 * 30, v: finish.v - r2 * 55 + r2 * 30, angle: 45 },
      { h: finish.h - r2 * 115 + r2 * 30, v: finish.v - r2 * 115 - r2 * 30, angle: 45 },
    ],
  }, 'track');
}

/** Road width per built-in track, in map pixels; the rest use the default 150. */
const TRACK_WIDTHS: Record<string, number> = {
  // Monza is narrower so its tight chicanes are real corners and not wide lanes.
  'temple of speed': 120,
};

/** Build a race circuit from a centreline, in the same 45-degree frame as trackMap. */
function buildTrack(name: string, uv: [number, number][], finishDOverride?: number, width?: number): GameMap {
  const W = TRACK_WIDTHS[name] ?? width ?? 150;
  const KERB = 12; // race kerb width, inside the track edge
  const LINE = 5; // white edge line width, just inside the kerb
  const A = { h: 700, v: -300 };
  const r2 = Math.SQRT1_2;
  const pts = uv.map(([u, w]) => ({ h: A.h + (u - w) * r2, v: A.v + (u + w) * r2 }));
  const n = pts.length;
  const seg = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const dh = b.h - a.h;
    const dv = b.v - a.v;
    const len = Math.hypot(dh, dv);
    const dx = dh / len;
    const dy = dv / len;
    return { a, b, len, dx, dy, ang: (Math.atan2(dy, dx) * 180) / Math.PI, nx: -dy, ny: dx };
  });
  const turn = pts.map((_, i) => {
    const p = seg[(i - 1 + n) % n];
    const q = seg[i];
    return Math.atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy);
  });
  const extAt = turn.map((t) => Math.min(180, (W / 2) * Math.tan(Math.abs(t) / 2)));
  const miter = (i: number, side: number, off: number) => {
    const prev = seg[(i - 1 + n) % n];
    const cur = seg[i];
    const a1 = { h: pts[i].h + side * off * prev.nx, v: pts[i].v + side * off * prev.ny };
    const a2 = { h: pts[i].h + side * off * cur.nx, v: pts[i].v + side * off * cur.ny };
    const cross = prev.dx * cur.dy - prev.dy * cur.dx;
    if (Math.abs(cross) < 1e-6) return a2;
    const t = ((a2.h - a1.h) * cur.dy - (a2.v - a1.v) * cur.dx) / cross;
    return { h: a1.h + prev.dx * t, v: a1.v + prev.dy * t };
  };
  const bar = (p: { h: number; v: number }, q: { h: number; v: number }, width: number, color: string): Decal => {
    const dh = q.h - p.h;
    const dv = q.v - p.v;
    const len = Math.hypot(dh, dv);
    const cx = (p.h + q.h) / 2;
    const cy = (p.v + q.v) / 2;
    return {
      left: cx - len / 2,
      right: cx + len / 2,
      top: cy - width / 2,
      bottom: cy + width / 2,
      rotation: (Math.atan2(dv, dh) * 180) / Math.PI,
      color,
    };
  };
  const floorPieces: FloorPiece[] = [];
  const walls: Wall[] = [];
  const decals: Decal[] = [];
  for (let i = 0; i < n; i++) {
    const s = seg[i];
    const e0 = extAt[i];
    const e1 = extAt[(i + 1) % n];
    const L = s.len + e0 + e1;
    const shift = (e1 - e0) / 2;
    const cx = (s.a.h + s.b.h) / 2 + s.dx * shift;
    const cy = (s.a.v + s.b.v) / 2 + s.dy * shift;
    floorPieces.push({ left: cx - L / 2, right: cx + L / 2, top: cy - W / 2, bottom: cy + W / 2, rotation: s.ang });
    for (const side of [-1, 1]) {
      const k0 = miter(i, side, W / 2 + KERB + 40);
      const k1 = miter((i + 1) % n, side, W / 2 + KERB + 40);
      const kerb = bar(k0, k1, KERB, (i + (side > 0 ? 1 : 0)) % 2 === 0 ? '#e8e8e8' : '#c0392b');
      walls.push({ ...kerb, height: KERB_HEIGHT, color: kerb.color });
      const l0 = miter(i, side, W / 2 - KERB - 3 - LINE / 2);
      const l1 = miter((i + 1) % n, side, W / 2 - KERB - 3 - LINE / 2);
      decals.push(bar(l0, l1, LINE, '#f5f5f5'));
    }
  }
  // Finish line: 500*sqrt(2) along the start straight (same spot as trackMap's (1200, 200)),
  // unless a layout overrides it with a distance measured along the straight.
  const finishD = Math.min(finishDOverride ?? 500 * Math.SQRT2, seg[0].len - 180);
  const finish = { h: seg[0].a.h + seg[0].dx * finishD, v: seg[0].a.v + seg[0].dy * finishD };
  const lane = Math.min(30, W / 2 - 43);
  // Mid-track checkpoint: half way around the lap.
  const total = seg.reduce((sum, s) => sum + s.len, 0);
  let acc = 0;
  let cp = { h: finish.h, v: finish.v, ang: seg[0].ang };
  for (const s of seg) {
    if (acc + s.len >= total / 2) {
      const d = total / 2 - acc;
      cp = { h: s.a.h + s.dx * d, v: s.a.v + s.dy * d, ang: s.ang };
      break;
    }
    acc += s.len;
  }
  decals.push({ left: finish.h - 14, right: finish.h + 14, top: finish.v - W / 2, bottom: finish.v + W / 2, color: '#ffffff', rotation: seg[0].ang });
  // Mid-track checkpoint is kept for lap counting (anti-cheat) but not drawn.
  return decorateTrack({
    version: 1,
    name,
    trackFloor: true,
    walls,
    pit: null,
    floorHoles: [],
    firePit: null,
    traps: [],
    fences: [],
    decals,
    images: [],
    floorPieces,
    laps: 4,
    racetrack: true,
    lapLine: { h: finish.h, v: finish.v, rotation: seg[0].ang + 90, length: W },
    checkpoint: { h: cp.h, v: cp.v, rotation: cp.ang + 90, length: W },
    // Keep the two grid slots clear of the kerbs on narrower tracks.
    starts: [
      { h: finish.h - seg[0].dx * 55 + seg[0].nx * lane, v: finish.v - seg[0].dy * 55 + seg[0].ny * lane, angle: seg[0].ang },
      { h: finish.h - seg[0].dx * 115 - seg[0].nx * lane, v: finish.v - seg[0].dy * 115 - seg[0].ny * lane, angle: seg[0].ang },
    ],
  }, name);
}

/** Centreline layouts of the extra built-in race tracks (u along the start straight, w left). */
const TRACK_LAYOUTS: Record<string, [number, number][]> = {
  speedway: [
    [0, 0], [1200, 0], [1450, 150], [1600, 400], [1600, 650], [1450, 900],
    [1180, 1050], [1000, 880], [820, 1060], [560, 1050], [300, 900],
    [150, 650], [150, 450], [350, 250],
  ],
  neon: [
    [0, 0], [900, 0], [1100, 120], [1150, 380], [980, 560], [1150, 760],
    [1120, 1050], [850, 1180], [560, 1100], [430, 850], [620, 660],
    [450, 500], [280, 660], [120, 500], [0, 300],
  ],
  canyon: [
    [0, 0], [1400, 0], [1700, 200], [1950, 550], [2250, 600], [2400, 900],
    [2300, 1300], [2000, 1500], [1750, 1350], [1550, 1600], [1200, 1800],
    [750, 1750], [400, 1550], [200, 1250], [300, 950], [500, 750],
    [350, 500], [200, 350], [120, 180],
  ],
  harbor: [
    [0, 0], [1800, 0], [2000, 200], [2000, 700], [2200, 900], [2200, 1500],
    [1900, 1800], [1500, 1800], [1500, 1400], [1200, 1300], [1000, 1500],
    [700, 1600], [500, 1350], [700, 1050], [500, 800], [550, 500],
    [330, 380], [200, 300], [0, 200],
  ],
  alpine: [
    [0, 0], [1100, 0], [1350, 200], [1350, 550], [1100, 700], [1350, 900],
    [1300, 1250], [1550, 1450], [1500, 1850], [1150, 2050], [850, 1900],
    [650, 2150], [400, 2050], [250, 1750], [450, 1500], [300, 1250],
    [200, 1000], [250, 750], [450, 600], [300, 400], [200, 240],
  ],
  desert: [
    [0, 0], [1500, 0], [1750, -200], [2000, -200], [2250, -500], [2200, -900],
    [1900, -1200], [1500, -1300], [1100, -1200], [800, -1000], [500, -1000],
    [250, -750], [120, -480], [220, -300], [0, -240],
  ],
  volcano: [
    [0, 0], [1000, 0], [1200, 180], [1200, 500], [900, 650], [650, 900],
    [850, 1150], [1150, 1100], [1300, 1350], [1050, 1600], [700, 1500],
    [500, 1250], [250, 1400], [100, 1150], [250, 900], [100, 650],
    [150, 350], [0, 200],
  ],
  arctic: [
    [0, 0], [1800, 0], [2100, 250], [2500, 250], [2800, 550], [2800, 1100],
    [2500, 1400], [2500, 1900], [2100, 2200], [1500, 2200], [1200, 1900],
    [1400, 1500], [1100, 1300], [700, 1400], [400, 1100], [600, 700],
    [400, 400], [200, 250],
  ],
  metro: [
    [0, 0], [1000, 0], [1200, 150], [1200, 500], [950, 600], [950, 850],
    [1200, 950], [1200, 1300], [900, 1450], [600, 1300], [600, 950],
    [400, 800], [200, 950], [0, 800], [0, 400], [200, 250],
  ],
  industrial: [
    [0, 0], [1600, 0], [1850, 200], [2400, 200], [2600, 400], [2600, 900],
    [2300, 1100], [1900, 1000], [1600, 1200], [1200, 1200], [1000, 950],
    [1200, 700], [950, 550], [600, 700], [300, 600], [200, 350],
  ],
  zenith: [
    [0, 0], [1700, 0], [2000, 220], [2300, 220], [2500, 500], [2450, 900],
    [2700, 1200], [2700, 1700], [2400, 2000], [1900, 2000], [1600, 2300],
    [1100, 2350], [750, 2150], [700, 1800], [950, 1600], [800, 1300],
    [450, 1250], [200, 1000], [150, 650], [300, 450], [200, 250],
  ],
  // Real Autodromo Nazionale di Monza centreline (OpenStreetMap relation 284565),
  // simplified with a 2 m tolerance and scaled to 3.75 map pixels per metre. The origin
  // is the Parabolica exit on the main straight; the pit straight, Rettifilo, Curva
  // Grande, Roggia, Lesmo 1/2, Ascari and Parabolica follow the real corner order and
  // proportions. The ~21,700 px lap is driven at 2.5 times the normal robot speed
  // (TRACK_SPEED_SCALES), so the bigger circuit keeps the pace of the other tracks.
  'temple of speed': [
    [-0.0, 0.0], [1416.81, 4.91], [3468.43, -22.49], [3493.92, -15.07], [3509.63, 12.83],
    [3502.87, 108.17], [3521.66, 128.1], [3553.33, 136.54], [3959.23, -3.25], [4094.32, -32.87],
    [4186.04, -43.86], [4719.51, -54.73], [4883.63, -36.68], [5059.94, 12.46], [5236.54, 94.93],
    [5356.12, 177.14], [5458.86, 268.54], [5597.74, 430.05], [5713.11, 615.87], [5787.89, 791.97],
    [5871.44, 1096.98], [6031.85, 1982.45], [6108.3, 2473.33], [6133.28, 2504.94], [6255.34, 2534.27],
    [6282.23, 2557.89], [6363.02, 2811.59], [6709.41, 3589.31], [6732.7, 3678.49], [6726.18, 3759.27],
    [6692.02, 3844.07], [6636.76, 3908.09], [6547.67, 3959.65], [5650.76, 4139.08], [5575.32, 4139.14],
    [5526.18, 4112.22], [4796.47, 3076.33], [4612.27, 2853.48], [2897.11, 1248.05], [2848.37, 1213.52],
    [2798.65, 1208.53], [2588.67, 1245.67], [2473.22, 1232.69], [2363.82, 1185.32], [2221.18, 1053.16],
    [2148.09, 1026.57], [1358.32, 1008.53], [-1462.17, 1003.04], [-1537.02, 989.91], [-1617.66, 946.79],
    [-1688.06, 872.41], [-1735.12, 769.68], [-1743.51, 683.21], [-1725.12, 584.36], [-1687.65, 486.41],
    [-1627.43, 391.72], [-1549.45, 308.79], [-1418.39, 214.53], [-1244.71, 138.73], [-1062.65, 95.42],
    [-392.9, 16.84],
  ],
};

/** Start/finish offset along the first straight, in map pixels, where it is not the default. */
const TRACK_FINISH_D: Record<string, number> = {
  // 309.488 m from the Parabolica exit, at 3.75 map pixels per metre.
  'temple of speed': 309.488 * 3.75,
};

/** Robot driving speed multiplier per built-in track (the map scale of a bigger circuit). */
const TRACK_SPEED_SCALES: Record<string, number> = {
  'temple of speed': 2.5,
};

/** How much faster robots drive on this track than on the default-scale tracks. */
export function trackSpeedScale(name: string | undefined | null): number {
  return TRACK_SPEED_SCALES[String(name || '').trim().toLowerCase()] ?? 1;
}

/** Every built-in race track name, in rotation order. */
export const BUILT_IN_TRACKS: readonly string[] = ['track', ...Object.keys(TRACK_LAYOUTS)];

/** Whether a name is a built-in race track. */
export function isBuiltInTrack(name: string): boolean {
  return BUILT_IN_TRACKS.includes(name.trim().toLowerCase());
}

/** The maps that ship with the port: the test arena, the local arena's layout and the tracks. */
export const BUILT_IN_MAPS: readonly string[] = ['test', 'arena', ...BUILT_IN_TRACKS];

/** Whether a name is one of the built-in maps (a saved map cannot take it). */
export function isBuiltInMap(name: string): boolean {
  return BUILT_IN_MAPS.includes(name.trim().toLowerCase());
}

// ---------------------------------------------------------------- saved maps

const STORAGE_KEY = 'robotrage.maps';

let mapsCache: Record<string, GameMap> = readLocalMaps();

const ADMIN_TOKEN_KEY = 'robotrage.adminToken';

/** The admin token stored for this tab, if any. */
export function adminToken(): string | null {
  try { return sessionStorage.getItem(ADMIN_TOKEN_KEY); } catch { return null; }
}

/** Ask the server whether this token may save maps. */
async function verifyAdminToken(token: string): Promise<boolean> {
  try {
    const res = await fetch('/admin/check', { headers: { 'X-Admin-Token': token } });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Make sure this tab has a working admin token: reuse a stored one, or ask for it and
 * check it against the server. Returns the token, or null if the user cancelled or it
 * was rejected.
 */
export async function ensureAdminToken(): Promise<string | null> {
  let token = adminToken();
  if (token && (await verifyAdminToken(token))) return token;
  if (token) {
    try { sessionStorage.removeItem(ADMIN_TOKEN_KEY); } catch { /* ignore */ }
  }
  token = window.prompt('Admin token required:');
  if (!token) return null;
  token = token.trim();
  if (!token) return null;
  if (!(await verifyAdminToken(token))) {
    window.alert('Invalid admin token.');
    return null;
  }
  try { sessionStorage.setItem(ADMIN_TOKEN_KEY, token); } catch { /* ignore */ }
  return token;
}

const MAP_SESSION_KEY = 'robotrage.mapSession';

/** The map platform session for this tab, if any. */
export function mapSession(): string | null {
  try { return sessionStorage.getItem(MAP_SESSION_KEY); } catch { return null; }
}

export function setMapSession(sid: string | null) {
  try {
    if (sid) sessionStorage.setItem(MAP_SESSION_KEY, sid);
    else sessionStorage.removeItem(MAP_SESSION_KEY);
  } catch { /* ignore */ }
}

/** Call main.asp with a form body. */
async function mainAsp(fields: Record<string, string>): Promise<string> {
  const body = new URLSearchParams(fields);
  const r = await fetch('/api/main.asp', { method: 'POST', body });
  return r.text();
}

function lingoErr(text: string): number {
  const m = text.match(/err:\s*(-?\d+)/);
  return m ? Number(m[1]) : -1;
}

function lingoSid(text: string): string | null {
  const m = text.match(/sid:\s*"([^"]+)"/);
  return m ? m[1] : null;
}

/** Make sure this tab has a map platform session: reuse or log in/create an account. */
export async function ensureMapSession(): Promise<string | null> {
  let sid = mapSession();
  if (sid) return sid;

  return new Promise<string | null>((resolve) => {
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:1000;';
    const box = document.createElement('div');
    box.style.cssText = 'background:#14171b;border:1px solid #262c34;border-radius:8px;padding:16px;min-width:300px;max-width:90vw;';
    const title = document.createElement('h3');
    title.textContent = 'Log in or create an account';
    title.style.margin = '0 0 12px';
    box.append(title);

    const status = document.createElement('p');
    status.style.cssText = 'color:#ff6b6b;font-size:12px;min-height:16px;margin:0 0 8px;';
    box.append(status);

    const emailInput = document.createElement('input');
    emailInput.type = 'email';
    emailInput.placeholder = 'Email';
    emailInput.style.cssText = 'width:100%;margin-bottom:8px;padding:6px;box-sizing:border-box;';
    box.append(emailInput);

    const pwWrap = document.createElement('div');
    pwWrap.style.cssText = 'position:relative;margin-bottom:12px;';
    const pwInput = document.createElement('input');
    pwInput.type = 'password';
    pwInput.placeholder = 'Password';
    pwInput.style.cssText = 'width:100%;padding:6px 32px 6px 6px;box-sizing:border-box;';
    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.textContent = '\u{1F441}';
    eyeBtn.title = 'Show password';
    eyeBtn.style.cssText = 'position:absolute;right:4px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:14px;padding:0 4px;';
    eyeBtn.addEventListener('click', () => {
      if (pwInput.type === 'password') { pwInput.type = 'text'; eyeBtn.textContent = '\u{1F648}'; }
      else { pwInput.type = 'password'; eyeBtn.textContent = '\u{1F441}'; }
    });
    pwWrap.append(pwInput, eyeBtn);
    box.append(pwWrap);

    const btnRow = document.createElement('div');
    btnRow.className = 'row';
    const submitBtn = document.createElement('button');
    submitBtn.textContent = 'Continue';
    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    btnRow.append(submitBtn, cancelBtn);
    box.append(btnRow);

    modal.append(box);
    document.body.append(modal);

    function close(result: string | null) {
      modal.remove();
      resolve(result);
    }

    cancelBtn.addEventListener('click', () => close(null));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(null); });

    const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter') submitBtn.click(); };
    emailInput.addEventListener('keydown', onKey);
    pwInput.addEventListener('keydown', onKey);

    submitBtn.addEventListener('click', async () => {
      const username = emailInput.value.trim();
      const password = pwInput.value;
      if (!username || !password) { status.style.color = '#ff6b6b'; status.textContent = 'Enter email and password.'; return; }
      submitBtn.disabled = true;
      status.style.color = '#7c8794';
      status.textContent = 'Signing in...';
      try {
        let text = await mainAsp({ action: 'loginmember', membername: username, password });
        let err = lingoErr(text);
        if (err !== 0) {
          text = await mainAsp({ action: 'createmember', membername: username, password });
          err = lingoErr(text);
        }
        if (err !== 0) {
          status.style.color = '#ff6b6b';
          status.textContent = 'Could not log in or create the account.';
          submitBtn.disabled = false;
          return;
        }
        const newSid = lingoSid(text);
        if (!newSid) {
          status.style.color = '#ff6b6b';
          status.textContent = 'No session returned.';
          submitBtn.disabled = false;
          return;
        }
        setMapSession(newSid);
        close(newSid);
      } catch {
        status.style.color = '#ff6b6b';
        status.textContent = 'Network error.';
        submitBtn.disabled = false;
      }
    });

    emailInput.focus();
  });
}

/** Load maps from the server into the cache. */
export async function refreshMaps(sessionId?: string | null): Promise<void> {
  const sid = sessionId ?? mapSession();
  const token = adminToken();
  try {
    const url = sid ? `/maps?sessionid=${encodeURIComponent(sid)}` : '/maps';
    const res = await fetch(url, { headers: token ? { 'X-Admin-Token': token } : undefined });
    if (!res.ok) return;
    const server = await res.json();
    if (!server || typeof server !== 'object') return;
    const merged = { ...mapsCache };
    // Drop any stale saved override of a built-in race track so the code definition wins.
    for (const key of Object.keys(merged)) {
      if (BUILT_IN_TRACKS.includes(key.toLowerCase())) delete merged[key];
    }
    const fromServer = new Set<string>();
    for (const [k, v] of Object.entries(server as Record<string, unknown>)) {
      if (isMap(v) && !BUILT_IN_TRACKS.includes(k.toLowerCase())) {
        merged[k] = v as GameMap;
        fromServer.add(k.toLowerCase());
      }
    }
    mapsCache = merged;
    writeLocalMaps(merged);
  } catch { /* offline: keep local */ }
}

function readLocalMaps(): Record<string, GameMap> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const all: unknown = JSON.parse(raw);
    if (!all || typeof all !== 'object') return {};
    const out: Record<string, GameMap> = {};
    for (const m of Object.values(all as Record<string, unknown>)) {
      if (!isMap(m)) continue;
      const nm = (m as GameMap).name.toLowerCase();
      // Built-in race tracks are never overridden from local storage: their definition
      // comes from code, so a stale saved copy cannot shadow a rebuilt track.
      if (BUILT_IN_TRACKS.includes(nm)) continue;
      out[nm] = m as GameMap;
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalMaps(all: Record<string, GameMap>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

export const mapsReady: Promise<void> = refreshMaps();

/** What an image layer must have; old maps have none at all. */
function isImageLayer(v: unknown): v is ImageLayer {
  if (!v || typeof v !== 'object') return false;
  const i = v as ImageLayer;
  return (
    typeof i.src === 'string' &&
    typeof i.name === 'string' &&
    (i.mode === 'floor' || i.mode === 'wall' || i.mode === 'walls' || i.mode === 'kerbs') &&
    [i.h, i.v, i.width, i.height, i.elevation, i.rotation, i.opacity].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (i.tile === undefined || typeof i.tile === 'boolean') &&
    [i.tileCols, i.tileRows].every(
      (n) => n === undefined || (typeof n === 'number' && Number.isFinite(n) && n > 0),
    ) &&
    i.width > 0 &&
    i.height > 0
  );
}

/** A trap style is optional; when present it is a plain object (trapstyles.ts resolves it). */
function isStyleObject(v: unknown): boolean {
  return v === undefined || (v !== null && typeof v === 'object' && !Array.isArray(v));
}

/** What a saved map must have; a corrupt entry is dropped rather than drawn. */
function isMap(v: unknown): v is GameMap {
  if (!v || typeof v !== 'object') return false;
  const m = v as GameMap;
  const images = (v as { images?: unknown }).images;
  return (
    m.version === 1 &&
    typeof m.name === 'string' &&
    (m.base === undefined || m.base === 'arena') &&
    Array.isArray(m.walls) &&
    m.walls.every((w) => w && [w.left, w.top, w.right, w.bottom, w.height].every((n) => typeof n === 'number') && (w.color === undefined || typeof w.color === 'string')) &&
    (m.pit === null || (typeof m.pit === 'object' && [m.pit.left, m.pit.top, m.pit.right, m.pit.bottom].every((n) => typeof n === 'number') && isStyleObject(m.pit.style))) &&
    (m.floorHoles === undefined ||
      (Array.isArray(m.floorHoles) &&
        m.floorHoles.every((h) => h && [h.left, h.top, h.right, h.bottom].every((n) => typeof n === 'number')))) &&
    (m.firePit === null || (typeof m.firePit === 'object' && [m.firePit.h, m.firePit.v, m.firePit.radius].every((n) => typeof n === 'number') && isStyleObject(m.firePit.style))) &&
    Array.isArray(m.traps) &&
    m.traps.every((t) => t && [t.left, t.top, t.right, t.bottom].every((n) => typeof n === 'number') && isStyleObject(t.style)) &&
    Array.isArray(m.fences) &&
    m.fences.every((f) => f && [f.h, f.top, f.bottom].every((n) => typeof n === 'number')) &&
    Array.isArray(m.decals) &&
    m.decals.every((d) => d && typeof d.color === 'string' && [d.left, d.top, d.right, d.bottom].every((n) => typeof n === 'number') && (d.rotation === undefined || typeof d.rotation === 'number')) &&
    (images === undefined || (Array.isArray(images) && images.every(isImageLayer))) &&
    (m.props === undefined ||
      (Array.isArray(m.props) &&
        m.props.every(
          (p) =>
            p &&
            typeof p.model === 'string' &&
            typeof p.visible === 'boolean' &&
            [p.h, p.v, p.elevation, p.rotation, p.scale].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
            (p.skin === undefined || typeof p.skin === 'string') &&
            (p.skinTile === undefined || (typeof p.skinTile === 'number' && Number.isFinite(p.skinTile))),
        ))) &&
    (m.textures === undefined ||
      (Array.isArray(m.textures) && m.textures.every((t) => t && typeof t.name === 'string' && typeof t.src === 'string'))) &&
    (m.background === undefined || MAP_BACKGROUNDS.includes(m.background)) &&
    (m.below === undefined || MAP_BELOW.includes(m.below)) &&
    (m.belowTextures === undefined ||
      (m.belowTextures !== null &&
        typeof m.belowTextures === 'object' &&
        BELOW_TEXTURE_KEYS.every((k) => {
          const v = (m.belowTextures as Record<string, unknown>)[k];
          return v === undefined || typeof v === 'string';
        }))) &&
    (m.extents === undefined ||
      (typeof m.extents === 'object' &&
        [m.extents.left, m.extents.top, m.extents.right, m.extents.bottom].every((n) => typeof n === 'number'))) &&
    (m.floorPieces === undefined ||
      (Array.isArray(m.floorPieces) &&
        m.floorPieces.every((p) =>
          p && [p.left, p.top, p.right, p.bottom].every((n) => typeof n === 'number') &&
          (p.rotation === undefined || typeof p.rotation === 'number')))) &&
    (m.trackFloor === undefined || typeof m.trackFloor === 'boolean') &&
    (m.laps === undefined || (typeof m.laps === 'number' && Number.isFinite(m.laps) && m.laps > 0)) &&
    (m.lapLine === undefined ||
      (typeof m.lapLine === 'object' &&
        [m.lapLine.h, m.lapLine.v, m.lapLine.rotation, m.lapLine.length].every((n) => typeof n === 'number' && Number.isFinite(n)))) &&
    (m.checkpoint === undefined ||
      (typeof m.checkpoint === 'object' &&
        [m.checkpoint.h, m.checkpoint.v, m.checkpoint.rotation, m.checkpoint.length].every((n) => typeof n === 'number' && Number.isFinite(n)))) &&
    (m.starts === undefined ||
      (Array.isArray(m.starts) &&
        m.starts.every(
          (s) =>
            s &&
            [s.h, s.v].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
            (s.angle === undefined || typeof s.angle === 'number'),
        ))) &&
    (m.inGame === undefined || typeof m.inGame === 'boolean') &&
    (m.racetrack === undefined || typeof m.racetrack === 'boolean')
  );
}

/** Every saved map, by name (lower case), newest name order as saved. */
export function savedMaps(): GameMap[] {
  const all = mapsCache ?? {};
  return Object.values(all)
    .filter(isMap)
    .map((m) => ({ ...m, images: m.images ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The map called name: one of the built-in maps, or a saved one. The local arena always
 * wins its own name; the test arena can be edited, and a saved map called "test" is what
 * the game then plays in its place.
 */
export function findMap(name: string): GameMap | undefined {
  const lower = name.toLowerCase();
  if (lower === 'arena') return arenaMap();
  // Built-in race tracks always use their freshly built definition so code changes
  // (kerb positions, layout) take effect; a stale saved override must not shadow them.
  if (BUILT_IN_TRACKS.includes(lower)) {
    if (lower === 'track') return trackMap();
    return buildTrack(lower, TRACK_LAYOUTS[lower], TRACK_FINISH_D[lower]);
  }
  const saved = savedMaps().find((m) => m.name.toLowerCase() === lower);
  if (saved) return saved;
  if (lower === 'test') return defaultMap();
  if (lower === 'track') return trackMap();
  if (Object.prototype.hasOwnProperty.call(TRACK_LAYOUTS, lower)) {
    return buildTrack(lower, TRACK_LAYOUTS[lower], TRACK_FINISH_D[lower]);
  }
  return undefined;
}

/** Fetch the logged-in member's robot names (for choosing a map's display name). */
export async function getMyRobotNames(sessionId?: string | null): Promise<string[]> {
  const robots = await getMyRobots(sessionId);
  return robots.map((r) => r.robotname);
}

/** Fetch the logged-in member's robots (id and name) for choosing one to race with. */
export async function getMyRobots(sessionId?: string | null): Promise<{ robotid: number; robotname: string }[]> {
  const sid = sessionId ?? mapSession();
  if (!sid) return [];
  try {
    const text = await mainAsp({ action: 'getmyrobots', sessionid: sid, uniquecode: '' });
    const out: { robotid: number; robotname: string }[] = [];
    const re = /#robotid:\s*(\d+)[^\]]*#robotname:\s*"([^"]*)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const id = Number(m[1]);
      if (Number.isFinite(id) && id > 0) out.push({ robotid: id, robotname: m[2] });
    }
    return out;
  } catch { return []; }
}

/** Save a map under its name; the name is the key, so saving again replaces it. */
export function saveMap(map: GameMap, displayName?: string) {
  if (!mapsCache) mapsCache = readLocalMaps();
  mapsCache[map.name.toLowerCase()] = map;
  try { writeLocalMaps(mapsCache); } catch { /* storage quota: keep in memory */ }
  const sid = mapSession();
  const token = adminToken();
  fetch('/maps/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
    body: JSON.stringify({ sessionid: sid, map, displayName, ...(token ? { adminToken: token } : {}) }),
  }).then((res) => { if (!res.ok) console.warn('saveMap: server rejected the save', res.status); })
    .catch(() => {});
}

export function deleteMap(name: string) {
  if (!mapsCache) mapsCache = readLocalMaps();
  delete mapsCache[name.toLowerCase()];
  writeLocalMaps(mapsCache);
  const sid = mapSession();
  const token = adminToken();
  fetch('/maps/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
    body: JSON.stringify({ sessionid: sid, name, ...(token ? { adminToken: token } : {}) }),
  }).then((res) => { if (!res.ok) console.warn('deleteMap: server rejected the delete', res.status); })
    .catch(() => {});
}

export async function setMapInGame(name: string, inGame: boolean, adminTokenValue: string): Promise<boolean> {
  try {
    const res = await fetch('/maps/ingame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminTokenValue },
      body: JSON.stringify({ name, inGame, adminToken: adminTokenValue }),
    });
    return res.ok;
  } catch { return false; }
}

export async function starMap(name: string): Promise<{ stars: number; starred: boolean } | null> {
  const sid = mapSession();
  if (!sid) return null;
  try {
    const res = await fetch('/maps/star', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionid: sid, name }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

export async function shareMap(name: string, publicFlag: boolean, publicEdit: boolean): Promise<boolean> {
  const sid = mapSession();
  const token = adminToken();
  if (!sid && !token) return false;
  try {
    const res = await fetch('/maps/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
      body: JSON.stringify({ sessionid: sid, name, public: publicFlag, publicEdit, ...(token ? { adminToken: token } : {}) }),
    });
    return res.ok;
  } catch { return false; }
}

export async function listMaps(q?: string): Promise<any[]> {
  const sid = mapSession();
  const url = sid ? `/maps/list?sessionid=${encodeURIComponent(sid)}${q ? `&q=${encodeURIComponent(q)}` : ''}` : `/maps/list${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    return await res.json();
  } catch { return []; }
}

export async function getMap(name: string): Promise<GameMap | null> {
  const sid = mapSession();
  const url = sid ? `/maps/get?name=${encodeURIComponent(name)}&sessionid=${encodeURIComponent(sid)}` : `/maps/get?name=${encodeURIComponent(name)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    return isMap(data) ? data as GameMap : null;
  } catch { return null; }
}

/** An empty arena: only the boundary, so a new map starts from a clean floor. */
export function blankMap(name: string): GameMap {
  return {
    version: 1,
    name,
    walls: defaultMap().walls.slice(0, 5),
    pit: null,
    floorHoles: [],
    firePit: null,
    traps: [],
    fences: [],
    decals: [],
    images: [],
  };
}

/** Return a random map name for PvP: built-ins and saved maps that are not race tracks. */
export function getRandomMapName(): string {
  const maps: string[] = ['test', 'arena'];
  // A saved map that overrides the test arena is that same choice, so it is not added twice.
  const builtIn = (name: string) => maps.some((s) => s.toLowerCase() === name.toLowerCase());
  for (const m of savedMaps()) if (!builtIn(m.name) && m.inGame !== false && !m.racetrack) maps.push(m.name);
  return maps[Math.floor(Math.random() * maps.length)];
}

/** Every map marked as a race track: the built-in tracks plus saved racetracks. */
export function racetrackNames(): string[] {
  const out: string[] = [...BUILT_IN_TRACKS];
  for (const m of savedMaps()) {
    if (!m.racetrack) continue;
    if (out.some((n) => n.toLowerCase() === m.name.toLowerCase())) continue;
    out.push(m.name);
  }
  return out;
}

/** One all-time lap entry of a track's top 10. */
export type RaceLeague = 'Beginner' | 'Intermediate' | 'Advanced';
export const RACE_LEAGUES: RaceLeague[] = ['Beginner', 'Intermediate', 'Advanced'];

/** Map an engine part id to one of the three race leagues. */
export function engineLeague(motor: string): RaceLeague {
  if (motor === 'mb3') return 'Advanced';
  if (motor === 'mb2') return 'Intermediate';
  return 'Beginner';
}

export const RACE_LEAGUE_RANK: Record<RaceLeague, number> = { Beginner: 0, Intermediate: 1, Advanced: 2 };
export function engineAllowedInLeague(motor: string, league: RaceLeague): boolean {
  return RACE_LEAGUE_RANK[engineLeague(motor)] <= RACE_LEAGUE_RANK[league];
}

export interface LapEntry {
  time: number;
  at?: number;
  name?: string;
  league?: RaceLeague;
  robotid?: number;
}

/** The all-time top 10 lap times of a track, fastest first (from the server). */
export async function getLapTimes(name: string, league?: RaceLeague): Promise<LapEntry[]> {
  try {
    const url = `/laps?map=${encodeURIComponent(name)}${league ? `&league=${encodeURIComponent(league)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as LapEntry[]).filter((e) => e && typeof e.time === 'number') : [];
  } catch {
    return [];
  }
}

/** Send a completed lap time to the server; returns the new all-time top 10. */
export async function submitLapTime(name: string, time: number, racer?: string, league?: RaceLeague, session?: string, robotid?: number): Promise<LapEntry[]> {
  try {
    const res = await fetch('/laps/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ map: name, time, racer, league, session, robotid }),
    });
    if (!res.ok) return getLapTimes(name, league);
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as LapEntry[]).filter((e) => e && typeof e.time === 'number') : [];
  } catch {
    return getLapTimes(name, league);
  }
}

/** The all-time top 10 race times of a track, fastest first. */
export async function getRaceTimes(name: string, league?: RaceLeague): Promise<LapEntry[]> {
  try {
    const url = `/races?map=${encodeURIComponent(name)}${league ? `&league=${encodeURIComponent(league)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as LapEntry[]).filter((e) => e && typeof e.time === 'number') : [];
  } catch {
    return [];
  }
}

/** Send a finished race time to the server; returns the new top 10. */
export async function submitRaceTime(name: string, time: number, racer?: string, league?: RaceLeague, session?: string, robotid?: number): Promise<LapEntry[]> {
  try {
    const res = await fetch('/races/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ map: name, time, racer, league, session, robotid }),
      keepalive: true,
    });
    if (!res.ok) return getRaceTimes(name, league);
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as LapEntry[]).filter((e) => e && typeof e.time === 'number') : [];
  } catch {
    return getRaceTimes(name, league);
  }
}

/** Pending race credits for the logged-in member's robots. */
export interface PendingCredits {
  robotid: number;
  robotname: string;
  pending: number;
}

export async function getPendingRaceCredits(sessionId?: string | null): Promise<PendingCredits[]> {
  const sid = sessionId ?? mapSession();
  if (!sid) return [];
  try {
    const res = await fetch(`/credits/pending?sessionid=${encodeURIComponent(sid)}`);
    if (!res.ok) return [];
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return [];
    return (data as any[]).filter((r) => r && typeof r.robotid === 'number') as PendingCredits[];
  } catch { return []; }
}

export async function claimPendingRaceCredits(robotid: number, sessionId?: string | null): Promise<{ amount: number; money: number; pending: number } | null> {
  const sid = sessionId ?? mapSession();
  if (!sid) return null;
  try {
    const res = await fetch('/credits/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionid: sid, robotid }),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') return null;
    const d = data as { amount?: unknown; money?: unknown; pending?: unknown };
    return {
      amount: Number(d.amount) || 0,
      money: Number(d.money) || 0,
      pending: Number(d.pending) || 0,
    };
  } catch { return null; }
}

/** One racing setup's editable values (Custom Garage / Racing Garage). */
export interface RaceSetupValues {
  name: string;
  ram: string;
  torn: string;
  hjul: string;
  motor: string;
  batteri: string;
  batteri2?: string;
  pansar: number;
  frontWing?: string;
  rearWing?: string;
  bargeboard?: string;
  racingChassis?: string;
  wear?: { frontWing?: number; rearWing?: number; bargeboard?: number; racingChassis?: number };
}

export interface SavedRaceSetup extends RaceSetupValues {
  id: number;
  memberId?: number;
  robotid: number;
  league: RaceLeague;
  slot: number;
  updatedAt: number;
}

export interface RegularGarageConfig {
  ram: string;
  torn: string;
  hjul: string;
  motor: string;
  batteri: string;
  batteri2?: string;
  pansar: number;
  owned: string[];
  money: number;
  updatedAt: number;
}

export interface RacingGarageRobot {
  robotid: number;
  robotname: string;
  regular: RegularGarageConfig;
  owned: string[];
  setups: Record<RaceLeague, (SavedRaceSetup | null)[]>;
  raceCount?: number;
  freeRacesRemaining?: number;
}

export interface RacingShopItem {
  id: string;
  name: string;
  price: number;
  description: string;
  slot?: string;
  tier?: RaceLeague;
  grip?: number;
  turn?: number;
  speed?: number;
}

export interface RacePartBonuses {
  grip: number;
  turn: number;
  speed: number;
}

export interface RacingGarageData {
  credits: number;
  robots: RacingGarageRobot[];
  inventory: Record<string, number>;
  inventories?: Record<string, Record<string, number>>;
  shop: RacingShopItem[];
  leagues: RaceLeague[];
  slots: number[];
}

export type GarageResult<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

async function postJson<T>(url: string, body: unknown): Promise<GarageResult<T>> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let data: any = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) return { ok: false, error: String(data?.error || `Server error (${res.status})`), status: res.status };
    if (!data || typeof data !== 'object') return { ok: false, error: 'Bad server reply' };
    return { ok: true, ...data } as GarageResult<T>;
  } catch {
    return { ok: false, error: 'Network error. Check your connection and try again.' };
  }
}

/** Everything the Custom Garage (Racing Garage) needs for the logged-in player. */
export async function getRacingGarage(sessionId?: string | null): Promise<GarageResult<{ data: RacingGarageData }>> {
  const sid = sessionId ?? mapSession();
  if (!sid) return { ok: false, error: 'Log in to use the Racing Garage.', status: 401 };
  try {
    const res = await fetch(`/garage/racing?sessionid=${encodeURIComponent(sid)}`);
    let data: any = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) return { ok: false, error: String(data?.error || `Server error (${res.status})`), status: res.status };
    if (!data || !Array.isArray(data.robots)) return { ok: false, error: 'Bad server reply' };
    return {
      ok: true,
      data: {
        credits: Number(data.credits) || 0,
        robots: data.robots,
        inventory: data.inventory && typeof data.inventory === 'object' ? data.inventory : {},
        inventories: data.inventories && typeof data.inventories === 'object' ? data.inventories : {},
        shop: Array.isArray(data.shop) ? data.shop : [],
        leagues: Array.isArray(data.leagues) ? data.leagues : RACE_LEAGUES,
        slots: Array.isArray(data.slots) ? data.slots : [1, 2, 3],
      },
    };
  } catch {
    return { ok: false, error: 'Network error. Check your connection and try again.' };
  }
}

/** Save one racing setup slot on the server (never changes the Regular Garage robot). */
export async function saveRacingSetup(
  sessionId: string | null | undefined,
  robotid: number,
  league: RaceLeague,
  slot: number,
  setup: RaceSetupValues,
): Promise<GarageResult<{ setup: SavedRaceSetup }>> {
  const sid = sessionId ?? mapSession();
  if (!sid) return { ok: false, error: 'Log in to save a setup.', status: 401 };
  return postJson<{ setup: SavedRaceSetup }>('/garage/racing/save', { sessionid: sid, robotid, league, slot, setup });
}

/** One saved racing setup for starting a race, from the server. */
export async function getRacingSetupForRace(sessionId: string | null | undefined, robotid: number, league: string, slot: number): Promise<(RaceSetupValues & { bonuses: RacePartBonuses }) | null> {
  if (!sessionId || !robotid) return null;
  try {
    const res = await fetch(`/garage/racing/setup?sessionid=${encodeURIComponent(sessionId)}&robotid=${robotid}&league=${encodeURIComponent(league)}&slot=${slot}`);
    if (!res.ok) return null;
    const data: any = await res.json();
    const s = data?.setup;
    if (!s || typeof s !== 'object') return null;
    const b = data?.bonuses;
    return {
      name: String(s.name || ''),
      ram: String(s.ram || ''),
      torn: String(s.torn || ''),
      hjul: String(s.hjul || ''),
      motor: String(s.motor || ''),
      batteri: String(s.batteri || ''),
      batteri2: String(s.batteri2 || ''),
      pansar: Number(s.pansar) || 0,
      frontWing: String(s.frontWing || ''),
      rearWing: String(s.rearWing || ''),
      bargeboard: String(s.bargeboard || ''),
      racingChassis: String(s.racingChassis || ''),
      bonuses: {
        grip: Number(b?.grip) || 0,
        turn: Number(b?.turn) || 0,
        speed: Number(b?.speed) || 0,
      },
    };
  } catch {
    return null;
  }
}

/** Wear one race off a saved Racing setup's wings/bargeboards. */
export async function wearRacingSetup(sessionId: string | null | undefined, robotid: number, league: string, slot: number): Promise<GarageResult<{ setup: SavedRaceSetup | null }>> {
  const sid = sessionId ?? mapSession();
  if (!sid || !robotid) return { ok: false, error: 'Not logged in.', status: 401 };
  return postJson<{ setup: SavedRaceSetup | null }>('/garage/racing/wear', { sessionid: sid, robotid, league, slot });
}

/** Buy a Racing shop item; deducts from the same shared credit balance. */
export async function buyRacingShopItem(sessionId: string | null | undefined, item: string, robotid: number): Promise<GarageResult<{ money: number; owned: number }>> {
  const sid = sessionId ?? mapSession();
  if (!sid) return { ok: false, error: 'Log in to buy items.', status: 401 };
  return postJson<{ money: number; owned: number }>('/shop/race/buy', { sessionid: sid, item, robotid });
}

/** The session and robot chosen for racing (kept out of the URL). */
export function raceIdentity(): { session: string; robotid: number } {
  try {
    const w = (window as any).__rrRaceIdentity;
    if (w && typeof w.session === 'string' && Number.isFinite(w.robotid) && w.robotid > 0) {
      return { session: w.session, robotid: Number(w.robotid) };
    }
    return {
      session: sessionStorage.getItem('rr_race_session') || '',
      robotid: Number(sessionStorage.getItem('rr_race_robotid') || 0) || 0,
    };
  } catch {
    return { session: '', robotid: 0 };
  }
}

/** The hourly race: current track in rotation and the selected league's top 10. */
export interface HourlyRace {
  track: string;
  currentTrack: string;
  tracks: string[];
  league: RaceLeague;
  hourStart: number;
  endsAt: number;
  prize: number;
  entries: LapEntry[];
}

export async function getHourlyRace(league: RaceLeague, track?: string): Promise<HourlyRace | null> {
  try {
    const url = `/race/hourly?league=${encodeURIComponent(league)}${track ? `&map=${encodeURIComponent(track)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') return null;
    const d = data as Partial<HourlyRace>;
    return {
      track: typeof d.track === 'string' ? d.track : '',
      currentTrack: typeof d.currentTrack === 'string' ? d.currentTrack : (typeof d.track === 'string' ? d.track : ''),
      tracks: Array.isArray(d.tracks) ? d.tracks.filter((n): n is string => typeof n === 'string') : [],
      league: (d.league === 'Beginner' || d.league === 'Intermediate' || d.league === 'Advanced' ? d.league : league),
      hourStart: Number(d.hourStart) || 0,
      endsAt: Number(d.endsAt) || 0,
      prize: Number(d.prize) || 100,
      entries: Array.isArray(d.entries) ? (d.entries as LapEntry[]).filter((e) => e && typeof e.time === 'number') : [],
    };
  } catch {
    return null;
  }
}

/** Public race lobby: an open room waiting for players, or its results. */
export interface RaceLobbyPlayer {
  robotid: number;
  name: string;
  time: number | null;
  prize?: number;
  loaded?: boolean;
  bot?: boolean;
  /** A bot's total race time in ms, or 0 while it is not known yet. */
  botTime?: number;
  /** A bot's pace factor relative to the first human finisher. */
  pace?: number;
}

export interface RaceLobbyResult {
  rank: number;
  robotid: number;
  name: string;
  time: number | null;
  prize: number;
}

export interface RaceLobbyRoom {
  id: string;
  track: string;
  league: RaceLeague;
  public: boolean;
  startAt: number;
  waitUntil?: number;
  loadDeadline?: number;
  now: number;
  status: 'waiting' | 'loading' | 'countdown' | 'racing' | 'done';
  playerCount: number;
  players: RaceLobbyPlayer[];
  results: RaceLobbyResult[];
}

function parseRaceLobbyRoom(raw: any): RaceLobbyRoom | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
  const status: RaceLobbyRoom['status'] = raw.status === 'done' ? 'done' : raw.status === 'racing' ? 'racing' : raw.status === 'countdown' ? 'countdown' : raw.status === 'loading' ? 'loading' : 'waiting';
  const league: RaceLeague = raw.league === 'Beginner' || raw.league === 'Intermediate' || raw.league === 'Advanced' ? raw.league : 'Beginner';
  const players: RaceLobbyPlayer[] = Array.isArray(raw.players)
    ? raw.players.filter((p: any) => p && typeof p.robotid === 'number').map((p: any) => ({
        robotid: Number(p.robotid),
        name: String(p.name || `Robot ${p.robotid}`),
        time: Number.isFinite(Number(p.time)) && Number(p.time) > 0 ? Number(p.time) : null,
        prize: Number(p.prize) || 0,
        loaded: !!p.loaded,
        ...(p.bot ? { bot: true, botTime: Number(p.botTime) || 0, pace: Number(p.pace) || 0 } : {}),
      }))
    : [];
  const results: RaceLobbyResult[] = Array.isArray(raw.results)
    ? raw.results.filter((r: any) => r && typeof r.robotid === 'number').map((r: any) => ({
        rank: Number(r.rank) || 0,
        robotid: Number(r.robotid),
        name: String(r.name || `Robot ${r.robotid}`),
        time: Number.isFinite(Number(r.time)) && Number(r.time) > 0 ? Number(r.time) : null,
        prize: Number(r.prize) || 0,
      }))
    : [];
  return {
    id: raw.id,
    track: String(raw.track || ''),
    league,
    public: raw.public !== false,
    startAt: Number(raw.startAt) || 0,
    waitUntil: Number(raw.waitUntil) || 0,
    loadDeadline: Number(raw.loadDeadline) || 0,
    now: Number(raw.now) || 0,
    status,
    playerCount: Number(raw.playerCount) || players.length,
    players,
    results,
  };
}

/** Open public race rooms. */
export async function getRaceLobby(): Promise<RaceLobbyRoom[]> {
  try {
    const res = await fetch('/race/lobby/list', { cache: 'no-store' });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return [];
    return data.map(parseRaceLobbyRoom).filter((r): r is RaceLobbyRoom => !!r);
  } catch {
    return [];
  }
}

/** Create a public room or enter an open one for the same track and league. */
export async function enterRaceLobby(
  sessionId: string,
  robotid: number,
  track: string,
  league: RaceLeague,
  slot: number = 0,
): Promise<{ ok: true; room: RaceLobbyRoom } | { ok: false; error: string }> {
  if (!sessionId || !robotid) return { ok: false, error: 'Log in and choose one of your robots.' };
  const res = await postJson<{ room: unknown }>('/race/lobby/enter', { sessionid: sessionId, robotid, track, league, slot });
  if (!res.ok) return { ok: false, error: res.error };
  const room = parseRaceLobbyRoom(res.room);
  return room ? { ok: true, room } : { ok: false, error: 'Bad server reply' };
}

/** Join one specific open room. */
export async function joinRaceLobby(
  sessionId: string,
  robotid: number,
  roomId: string,
  slot: number = 0,
): Promise<{ ok: true; room: RaceLobbyRoom } | { ok: false; error: string }> {
  if (!sessionId || !robotid) return { ok: false, error: 'Log in and choose one of your robots.' };
  const res = await postJson<{ room: unknown }>('/race/lobby/join', { sessionid: sessionId, robotid, room: roomId, slot });
  if (!res.ok) return { ok: false, error: res.error };
  const room = parseRaceLobbyRoom(res.room);
  return room ? { ok: true, room } : { ok: false, error: 'Bad server reply' };
}

export async function leaveRaceLobby(sessionId: string, robotid: number, roomId: string): Promise<void> {
  try {
    await postJson('/race/lobby/leave', { sessionid: sessionId, robotid, room: roomId });
  } catch { /* ignore */ }
}

export async function getRaceLobbyRoom(roomId: string): Promise<RaceLobbyRoom | null> {
  if (!roomId) return null;
  try {
    const res = await fetch(`/race/lobby/state?room=${encodeURIComponent(roomId)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return parseRaceLobbyRoom(await res.json());
  } catch {
    return null;
  }
}

/** Report that this client's map is loaded; the server starts the countdown when all are loaded. */
export async function markRaceReady(sessionId: string, robotid: number, roomId: string): Promise<RaceLobbyRoom | null> {
  if (!sessionId || !robotid || !roomId) return null;
  try {
    const res = await postJson<{ room: unknown }>('/race/lobby/ready', { sessionid: sessionId, robotid, room: roomId });
    return res.ok ? parseRaceLobbyRoom(res.room) : null;
  } catch {
    return null;
  }
}

/** While a racer's map is still loading, keep the room's load timeout open. */
export async function pingRaceLoading(sessionId: string, robotid: number, roomId: string): Promise<void> {
  if (!sessionId || !robotid || !roomId) return;
  try {
    await postJson('/race/lobby/loading', { sessionid: sessionId, robotid, room: roomId });
  } catch { /* ignore */ }
}

/** One racer's robot parts and paint map, for opponents' ghost cars. */
export async function getRaceRobot(
  roomId: string,
  robotid: number,
): Promise<{ robotid: number; name: string; parts: string[]; pos: string[]; map: string } | null> {
  if (!roomId || !robotid) return null;
  try {
    const res = await fetch(`/race/lobby/robot?room=${encodeURIComponent(roomId)}&robotid=${robotid}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const raw: any = await res.json();
    if (!raw || typeof raw !== 'object') return null;
    return {
      robotid: Number(raw.robotid) || robotid,
      name: String(raw.name || `Robot ${robotid}`),
      parts: Array.isArray(raw.parts) ? raw.parts.map(String) : [],
      pos: Array.isArray(raw.pos) ? raw.pos.map(String) : [],
      map: typeof raw.map === 'string' ? raw.map : '',
    };
  } catch {
    return null;
  }
}

/** Send this client's robot position to its race room. */
export async function submitRacePosition(
  sessionId: string,
  robotid: number,
  roomId: string,
  h: number,
  v: number,
  r: number,
): Promise<void> {
  if (!sessionId || !robotid || !roomId) return;
  try {
    await postJson('/race/lobby/pos', { sessionid: sessionId, robotid, room: roomId, h, v, r });
  } catch { /* ignore */ }
}

/** Get other racers' positions in a room. */
export async function getRacePositions(roomId: string): Promise<{ robotid: number; name: string; h: number; v: number; r: number; at: number }[] | null> {
  if (!roomId) return [];
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 150);
  try {
    const res = await fetch(`/race/lobby/pos?room=${encodeURIComponent(roomId)}`, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

/** Send a finished public-race time to its room; returns the room with results when settled. */
export async function submitRaceLobbyResult(
  roomId: string,
  sessionId: string,
  robotid: number,
  time: number,
): Promise<RaceLobbyRoom | null> {
  if (!roomId || !sessionId || !robotid) return null;
  try {
    const res = await postJson<{ room: unknown }>('/race/lobby/submit', { sessionid: sessionId, robotid, room: roomId, time });
    return res.ok ? parseRaceLobbyRoom(res.room) : null;
  } catch {
    return null;
  }
}

/** A style travels as a JSON string on the piece, so old transfer formats stay readable. */
function readStyleProp(pl: LPropList): Record<string, unknown> | undefined {
  const raw = pl.getaProp(sym('style'));
  if (raw === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(lingoString(raw));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Serialize a GameMap into a prop-list suitable for P2P transfer. */
export function serializeMap(map: GameMap): LPropList {
  const pl = new LPropList();
  pl.addProp(sym('version'), map.version);
  pl.addProp(sym('name'), map.name);
  pl.addProp(sym('base'), map.base ?? '');
  // walls
  const wallList = new LList();
  for (const w of map.walls) {
    const wl = new LPropList();
    wl.addProp(sym('left'), w.left);
    wl.addProp(sym('top'), w.top);
    wl.addProp(sym('right'), w.right);
    wl.addProp(sym('bottom'), w.bottom);
    wl.addProp(sym('height'), w.height);
    if (w.rotation) wl.addProp(sym('rotation'), w.rotation);
    if (w.color) wl.addProp(sym('color'), w.color);
    wallList.append(wl);
  }
  pl.addProp(sym('walls'), wallList);
  // pit
  if (map.pit) {
    const pitL = new LPropList();
    pitL.addProp(sym('left'), map.pit.left);
    pitL.addProp(sym('top'), map.pit.top);
    pitL.addProp(sym('right'), map.pit.right);
    pitL.addProp(sym('bottom'), map.pit.bottom);
    if (map.pit.style) pitL.addProp(sym('style'), JSON.stringify(map.pit.style));
    pl.addProp(sym('pit'), pitL);
  }
  // floor holes
  const holeList = new LList();
  for (const hole of map.floorHoles ?? []) {
    const hl = new LPropList();
    hl.addProp(sym('left'), hole.left);
    hl.addProp(sym('top'), hole.top);
    hl.addProp(sym('right'), hole.right);
    hl.addProp(sym('bottom'), hole.bottom);
    holeList.append(hl);
  }
  pl.addProp(sym('floorHoles'), holeList);
  // firePit
  if (map.firePit) {
    const fpL = new LPropList();
    fpL.addProp(sym('h'), map.firePit.h);
    fpL.addProp(sym('v'), map.firePit.v);
    fpL.addProp(sym('radius'), map.firePit.radius);
    if (map.firePit.style) fpL.addProp(sym('style'), JSON.stringify(map.firePit.style));
    pl.addProp(sym('firePit'), fpL);
  }
  // traps
  const trapList = new LList();
  for (const t of map.traps) {
    const tl = new LPropList();
    tl.addProp(sym('left'), t.left);
    tl.addProp(sym('top'), t.top);
    tl.addProp(sym('right'), t.right);
    tl.addProp(sym('bottom'), t.bottom);
    if (t.style) tl.addProp(sym('style'), JSON.stringify(t.style));
    trapList.append(tl);
  }
  pl.addProp(sym('traps'), trapList);
  // fences
  const fenceList = new LList();
  for (const f of map.fences) {
    const fl = new LPropList();
    fl.addProp(sym('h'), f.h);
    fl.addProp(sym('top'), f.top);
    fl.addProp(sym('bottom'), f.bottom);
    fenceList.append(fl);
  }
  pl.addProp(sym('fences'), fenceList);
  // decals
  const decalList = new LList();
  for (const d of map.decals) {
    const dl = new LPropList();
    dl.addProp(sym('left'), d.left);
    dl.addProp(sym('top'), d.top);
    dl.addProp(sym('right'), d.right);
    dl.addProp(sym('bottom'), d.bottom);
    dl.addProp(sym('color'), d.color);
    if (d.rotation) dl.addProp(sym('rotation'), d.rotation);
    decalList.append(dl);
  }
  pl.addProp(sym('decals'), decalList);
  // images
  const imgList = new LList();
  for (const img of map.images) {
    const il = new LPropList();
    il.addProp(sym('tile'), img.tile ? 1 : 0);
    if (img.tileCols) il.addProp(sym('tileCols'), img.tileCols);
    if (img.tileRows) il.addProp(sym('tileRows'), img.tileRows);
    il.addProp(sym('src'), img.src);
    il.addProp(sym('name'), img.name);
    il.addProp(sym('mode'), img.mode);
    il.addProp(sym('h'), img.h);
    il.addProp(sym('v'), img.v);
    il.addProp(sym('width'), img.width);
    il.addProp(sym('height'), img.height);
    il.addProp(sym('elevation'), img.elevation);
    il.addProp(sym('rotation'), img.rotation);
    il.addProp(sym('opacity'), img.opacity);
    imgList.append(il);
  }
  pl.addProp(sym('images'), imgList);
  // props
  const propList = new LList();
  for (const p of map.props ?? []) {
    const pl2 = new LPropList();
    pl2.addProp(sym('model'), p.model);
    pl2.addProp(sym('h'), p.h);
    pl2.addProp(sym('v'), p.v);
    pl2.addProp(sym('elevation'), p.elevation);
    pl2.addProp(sym('rotation'), p.rotation);
    pl2.addProp(sym('scale'), p.scale);
    pl2.addProp(sym('visible'), p.visible ? 1 : 0);
    propList.append(pl2);
  }
  pl.addProp(sym('props'), propList);
  // custom prop definitions referenced by this map, so the receiving side can build them
  const customPropDefs: CustomPropDef[] = [];
  const seenCustom = new Set<string>();
  for (const p of map.props ?? []) {
    const lower = String(p.model).toLowerCase();
    if (!isCustomProp(p.model) || seenCustom.has(lower)) continue;
    seenCustom.add(lower);
    const def = customProps().find((d) => d.name.toLowerCase() === lower);
    if (def) customPropDefs.push(def);
  }
  if (customPropDefs.length) pl.addProp(sym('customProps'), JSON.stringify(customPropDefs));
  // textures
  const swapList = new LList();
  for (const t of map.textures ?? []) {
    const tl = new LPropList();
    tl.addProp(sym('name'), t.name);
    tl.addProp(sym('src'), t.src);
    swapList.append(tl);
  }
  pl.addProp(sym('textures'), swapList);
  if (map.background) pl.addProp(sym('background'), map.background);
  if (map.below) pl.addProp(sym('below'), map.below);
  if (map.belowTextures) {
    const bt = new LPropList();
    for (const k of BELOW_TEXTURE_KEYS) {
      const src = map.belowTextures[k];
      if (src) bt.addProp(sym(k), src);
    }
    pl.addProp(sym('belowTextures'), bt);
  }
  if (map.extents) {
    const el2 = new LPropList();
    el2.addProp(sym('left'), map.extents.left);
    el2.addProp(sym('top'), map.extents.top);
    el2.addProp(sym('right'), map.extents.right);
    el2.addProp(sym('bottom'), map.extents.bottom);
    pl.addProp(sym('extents'), el2);
  }
  if (map.floorPieces?.length) {
    const pieceList = new LList();
    for (const p of map.floorPieces) {
      const pp = new LPropList();
      pp.addProp(sym('left'), p.left);
      pp.addProp(sym('top'), p.top);
      pp.addProp(sym('right'), p.right);
      pp.addProp(sym('bottom'), p.bottom);
      pp.addProp(sym('rotation'), p.rotation ?? 0);
      pieceList.append(pp);
    }
    pl.addProp(sym('floorPieces'), pieceList);
  }
  if (map.trackFloor) pl.addProp(sym('trackFloor'), 1);
  if (map.racetrack) pl.addProp(sym('racetrack'), 1);
  if (map.laps) pl.addProp(sym('laps'), map.laps);
  if (map.lapLine) {
    const ll = new LPropList();
    ll.addProp(sym('h'), map.lapLine.h);
    ll.addProp(sym('v'), map.lapLine.v);
    ll.addProp(sym('rotation'), map.lapLine.rotation);
    ll.addProp(sym('length'), map.lapLine.length);
    pl.addProp(sym('lapLine'), ll);
  }
  if (map.checkpoint) {
    const cl = new LPropList();
    cl.addProp(sym('h'), map.checkpoint.h);
    cl.addProp(sym('v'), map.checkpoint.v);
    cl.addProp(sym('rotation'), map.checkpoint.rotation);
    cl.addProp(sym('length'), map.checkpoint.length);
    pl.addProp(sym('checkpoint'), cl);
  }
  if (map.starts?.length) {
    const startList = new LList();
    for (const s of map.starts) {
      const sl = new LPropList();
      sl.addProp(sym('h'), s.h);
      sl.addProp(sym('v'), s.v);
      sl.addProp(sym('angle'), s.angle ?? 0);
      startList.append(sl);
    }
    pl.addProp(sym('starts'), startList);
  }
  return pl;
}

/** Deserialize a GameMap from a prop-list received via P2P. */
export function deserializeMap(pl: LPropList): GameMap | undefined {
  try {
    const version = pl.getaProp(sym('version'));
    if (version !== 1) return undefined;
    const name = lingoString(pl.getaProp(sym('name')));
    const base = lingoString(pl.getaProp(sym('base')));
    const map: GameMap = { version: 1, name, walls: [], pit: null, firePit: null, traps: [], fences: [], decals: [], images: [] };
    if (base === 'arena') map.base = 'arena';

    // walls
    const wallList = pl.getaProp(sym('walls')) as LList | undefined;
    if (wallList && wallList.count > 0) {
      for (let i = 1; i <= wallList.count; i++) {
        const wl = wallList.getAt(i) as LPropList;
        const wRot = num(wl.getaProp(sym('rotation')));
        const wColor = lingoString(wl.getaProp(sym('color')));
        map.walls.push({
          left: num(wl.getaProp(sym('left'))),
          top: num(wl.getaProp(sym('top'))),
          right: num(wl.getaProp(sym('right'))),
          bottom: num(wl.getaProp(sym('bottom'))),
          height: num(wl.getaProp(sym('height'))),
          ...(wRot ? { rotation: wRot } : {}),
          ...(wColor ? { color: wColor } : {}),
        });
      }
    }

    // pit
    const pitL = pl.getaProp(sym('pit')) as LPropList | undefined;
    if (pitL) {
      const style = readStyleProp(pitL);
      map.pit = {
        left: num(pitL.getaProp(sym('left'))),
        top: num(pitL.getaProp(sym('top'))),
        right: num(pitL.getaProp(sym('right'))),
        bottom: num(pitL.getaProp(sym('bottom'))),
        ...(style ? { style: style as PitStyle } : {}),
      };
    }

    // floor holes
    const holeList = pl.getaProp(sym('floorHoles')) as LList | undefined;
    if (holeList && holeList.count > 0) {
      map.floorHoles = [];
      for (let i = 1; i <= holeList.count; i++) {
        const hl = holeList.getAt(i) as LPropList;
        map.floorHoles.push({ left: num(hl.getaProp(sym('left'))), top: num(hl.getaProp(sym('top'))), right: num(hl.getaProp(sym('right'))), bottom: num(hl.getaProp(sym('bottom'))) });
      }
    }

    // firePit
    const fpL = pl.getaProp(sym('firePit')) as LPropList | undefined;
    if (fpL) {
      const style = readStyleProp(fpL);
      map.firePit = {
        h: num(fpL.getaProp(sym('h'))),
        v: num(fpL.getaProp(sym('v'))),
        radius: num(fpL.getaProp(sym('radius'))),
        ...(style ? { style: style as FirePitStyle } : {}),
      };
    }

    // traps
    const trapList = pl.getaProp(sym('traps')) as LList | undefined;
    if (trapList && trapList.count > 0) {
      for (let i = 1; i <= trapList.count; i++) {
        const tl = trapList.getAt(i) as LPropList;
        const style = readStyleProp(tl);
        map.traps.push({
          left: num(tl.getaProp(sym('left'))),
          top: num(tl.getaProp(sym('top'))),
          right: num(tl.getaProp(sym('right'))),
          bottom: num(tl.getaProp(sym('bottom'))),
          ...(style ? { style: style as SpikeTrapStyle } : {}),
        });
      }
    }

    // fences
    const fenceList = pl.getaProp(sym('fences')) as LList | undefined;
    if (fenceList && fenceList.count > 0) {
      for (let i = 1; i <= fenceList.count; i++) {
        const fl = fenceList.getAt(i) as LPropList;
        map.fences.push({ h: num(fl.getaProp(sym('h'))), top: num(fl.getaProp(sym('top'))), bottom: num(fl.getaProp(sym('bottom'))) });
      }
    }

    // decals
    const decalList = pl.getaProp(sym('decals')) as LList | undefined;
    if (decalList && decalList.count > 0) {
      for (let i = 1; i <= decalList.count; i++) {
        const dl = decalList.getAt(i) as LPropList;
        const dRot = num(dl.getaProp(sym('rotation')));
        map.decals.push({
          left: num(dl.getaProp(sym('left'))),
          top: num(dl.getaProp(sym('top'))),
          right: num(dl.getaProp(sym('right'))),
          bottom: num(dl.getaProp(sym('bottom'))),
          color: lingoString(dl.getaProp(sym('color'))),
          ...(dRot ? { rotation: dRot } : {}),
        });
      }
    }

    // images
    const imgList = pl.getaProp(sym('images')) as LList | undefined;
    if (imgList && imgList.count > 0) {
      for (let i = 1; i <= imgList.count; i++) {
        const il = imgList.getAt(i) as LPropList;
        const cols = num(il.getaProp(sym('tileCols')));
        const rows = num(il.getaProp(sym('tileRows')));
        map.images.push({
          tile: num(il.getaProp(sym('tile'))) !== 0 ? true : undefined,
          ...(cols > 0 ? { tileCols: cols } : {}),
          ...(rows > 0 ? { tileRows: rows } : {}),
          src: lingoString(il.getaProp(sym('src'))),
          name: lingoString(il.getaProp(sym('name'))),
          mode: lingoString(il.getaProp(sym('mode'))) as ImageLayerMode,
          h: num(il.getaProp(sym('h'))),
          v: num(il.getaProp(sym('v'))),
          width: num(il.getaProp(sym('width'))),
          height: num(il.getaProp(sym('height'))),
          elevation: num(il.getaProp(sym('elevation'))),
          rotation: num(il.getaProp(sym('rotation'))),
          opacity: num(il.getaProp(sym('opacity'))),
        });
      }
    }

    const props = pl.getaProp(sym('props')) as LList | undefined;
    if (props && props.count > 0) {
      map.props = [];
      for (let i = 1; i <= props.count; i++) {
        const p = props.getAt(i) as LPropList;
        map.props.push({
          model: lingoString(p.getaProp(sym('model'))),
          h: num(p.getaProp(sym('h'))),
          v: num(p.getaProp(sym('v'))),
          elevation: num(p.getaProp(sym('elevation'))),
          rotation: num(p.getaProp(sym('rotation'))),
          scale: num(p.getaProp(sym('scale'))),
          visible: num(p.getaProp(sym('visible'))) !== 0,
        });
      }
    }

    const customPropsRaw = pl.getaProp(sym('customProps'));
    if (customPropsRaw) {
      try {
        const arr = JSON.parse(lingoString(customPropsRaw));
        if (Array.isArray(arr)) for (const d of arr) if (d && d.name) registerCustomProp(d as CustomPropDef);
      } catch { /* ignore */ }
    }

    const swaps = pl.getaProp(sym('textures')) as LList | undefined;
    if (swaps && swaps.count > 0) {
      map.textures = [];
      for (let i = 1; i <= swaps.count; i++) {
        const t = swaps.getAt(i) as LPropList;
        map.textures.push({ name: lingoString(t.getaProp(sym('name'))), src: lingoString(t.getaProp(sym('src'))) });
      }
    }

    const background = lingoString(pl.getaProp(sym('background')));
    if ((MAP_BACKGROUNDS as readonly string[]).includes(background)) map.background = background as MapBackground;

    const below = lingoString(pl.getaProp(sym('below')));
    if ((MAP_BELOW as readonly string[]).includes(below)) map.below = below as MapBelow;

    const bt = pl.getaProp(sym('belowTextures')) as LPropList | undefined;
    if (bt) {
      const out: BelowTextures = {};
      for (const k of BELOW_TEXTURE_KEYS) {
        const src = lingoString(bt.getaProp(sym(k)));
        if (src) out[k] = src;
      }
      if (Object.keys(out).length) map.belowTextures = out;
    }

    const ex = pl.getaProp(sym('extents')) as LPropList | undefined;
    if (ex) {
      map.extents = {
        left: num(ex.getaProp(sym('left'))),
        top: num(ex.getaProp(sym('top'))),
        right: num(ex.getaProp(sym('right'))),
        bottom: num(ex.getaProp(sym('bottom'))),
      };
    }

    const pieceList = pl.getaProp(sym('floorPieces')) as LList | undefined;
    if (pieceList && pieceList.count > 0) {
      map.floorPieces = [];
      for (let i = 1; i <= pieceList.count; i++) {
        const pp = pieceList.getAt(i) as LPropList;
        map.floorPieces.push({
          left: num(pp.getaProp(sym('left'))),
          top: num(pp.getaProp(sym('top'))),
          right: num(pp.getaProp(sym('right'))),
          bottom: num(pp.getaProp(sym('bottom'))),
          rotation: num(pp.getaProp(sym('rotation'))),
        });
      }
    }
    if (num(pl.getaProp(sym('trackFloor'))) !== 0) map.trackFloor = true;
    if (num(pl.getaProp(sym('racetrack'))) !== 0) map.racetrack = true;
    const laps = num(pl.getaProp(sym('laps')));
    if (laps > 0) map.laps = laps;
    const ll = pl.getaProp(sym('lapLine')) as LPropList | undefined;
    if (ll) {
      map.lapLine = {
        h: num(ll.getaProp(sym('h'))),
        v: num(ll.getaProp(sym('v'))),
        rotation: num(ll.getaProp(sym('rotation'))),
        length: num(ll.getaProp(sym('length'))),
      };
    }
    const cl = pl.getaProp(sym('checkpoint')) as LPropList | undefined;
    if (cl) {
      map.checkpoint = {
        h: num(cl.getaProp(sym('h'))),
        v: num(cl.getaProp(sym('v'))),
        rotation: num(cl.getaProp(sym('rotation'))),
        length: num(cl.getaProp(sym('length'))),
      };
    }
    const startList = pl.getaProp(sym('starts')) as LList | undefined;
    if (startList && startList.count > 0) {
      map.starts = [];
      for (let i = 1; i <= startList.count; i++) {
        const sl = startList.getAt(i) as LPropList;
        map.starts.push({
          h: num(sl.getaProp(sym('h'))),
          v: num(sl.getaProp(sym('v'))),
          angle: num(sl.getaProp(sym('angle'))),
        });
      }
    }

    return map;
  } catch {
    return undefined;
  }
}
