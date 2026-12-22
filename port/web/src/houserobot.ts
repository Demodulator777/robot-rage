// The house robots of the custom map (custommap.ts, ?map=test): two robots that hunt the
// player. The first patrols the open lane below the map's barriers and chases the player
// when they come close; the second starts in the corner opposite the first and searches
// the whole map for the player. Both are armed and both ram.
//
// They are ordinary arena robots, not a new kind of thing: the arena's own robot behavior
// (s003) drives them on sprite 20 and sprite 30 (the channel a match's opponent robot
// uses), both get the arena's initWeapons/initWheels, and each collision marker is the
// same rob2 matte sprite a match gives sprite 20. This module only builds them, feeds
// their behaviors the key map an AI would press, and handles their armour: shot apart, a
// robot smokes for a few seconds and then starts again from its first waypoint.
//
// They drive on the map's hidden collision pixels (custommap.ts), so the AI plans around
// the map's own walls, fences and holes with a grid A* rather than steering straight at
// the player and grinding into whatever is between them.
//
// BuildRobots (s004, Training's frame script) calls buildHouseRobot, and Training's idle
// frames call updateHouseRobot.

import { G, intersects, member, player, sendAllSprites, sendSprite, sprite, the } from './director';
import { DColor } from './director/color';
import { rectOf } from './director/image';
import { BitmapMember } from './director/members';
import { type Group3D, type Shockwave3dMember } from './director/s3d';
import { LList, LPropList, TAB, item, itemCount, num, setItemDelimiter, sym, type LValue } from './lingo';
import { text2image } from './movies/robotwars/s007-jump-movie';
import { currentMap } from './custommap';
import { isOnMapFloor } from './robot';
import { lobbyBotFromOpponent } from './lobbybots';
import { ARENA_LAYOUT, mapExtents, pointOnFloor, type GameMap } from './mapdata';
import { RobotBehavior } from './movies/arena104/s003-robot-behavior';
import { BATTLE_SPRITES, battleEliminate, battleRobotOut } from './battle4';
import { initWeapons, initWheels } from './movies/arena104/s006-arena-3d';
import { BuildRobot, monteringsplats } from './movies/robotwars/s006-3d-scripts';
import { eq } from './movies/arena104/weapon-util';
import { rocket_decrypt } from './movies/robotwars/s072-rocket-encrypt';
import { MineBehavior } from './movies/arena104/s028-mine-behavior';
import { NailBehavior } from './movies/arena104/s040-nail-behavior';
import { ChargeBehavior } from './movies/arena104/s253-charge-behavior';
import { DiscBehavior } from './movies/arena104/s238-disc-behavior';
import { SpearBehavior } from './movies/arena104/s250-spear-behavior';

const pget = (l: LValue, name: string): LValue => (l instanceof LPropList ? l.getaProp(sym(name)) : undefined);
const pset = (l: LValue, name: string, v: LValue) => {
  if (l instanceof LPropList) l.setaProp(sym(name), v);
};

interface Waypoint {
  h: number;
  v: number;
}

/**
 * The first robot's patrol waypoints in map pixels (the hidden collision map's locH/locV):
 * back and forth along the open lane under the map's barriers and central block. It starts
 * at the first one, and comes back to it after being wrecked.
 */
const PATROL: Waypoint[] = [
  { h: 930, v: 470 },
  { h: 1300, v: 470 },
];
/** The lane's height: back to it before patrolling after a chase. */
const LANE_V = 470;
/**
 * The second robot starts in the corner opposite the first (map pixels), and sweeps these
 * waypoints when there is no player to hunt. They cover the map's four quadrants, clear of
 * the test map's barriers.
 */
const HUNTER_START: Waypoint = { h: 1470, v: -110 };
const SEARCH: Waypoint[] = [
  { h: 1470, v: -110 },
  { h: 1120, v: 80 },
  { h: 880, v: -80 },
  { h: 880, v: 330 },
  { h: 1260, v: 520 },
  { h: 1480, v: 380 },
];
/**
 * How close the player is noticed and lost, in map pixels. The right end of the first
 * robot's patrol is 200 px from Training's spawn (1500, 500): outside DETECT, so a
 * respawned player is not attacked before they can move. The second robot hunts the player
 * anywhere on the map, so it has no such radius.
 */
const DETECT = 180;
const LOSE = 330;
/** Within this range, aimed at the player, the armed robot shoots. */
const FIRE = 160;
/** A wrecked house robot lies still this long. */
const RESPAWN_MS = 6000;
/** How often the same shot is pressed again (the behavior fires on a key's change). */
const BURST_MS = 350;
/** Rank +++ and up: how close the EMP is used, in map pixels. The sphere itself reaches
 * much further, but an EMP spent across the arena is wasted: it must land while the
 * target is close enough that the follow-up discs can punish the disable. */
const EMP_RANGE = 220;
/** The spear is a slow projectile (200 px/s). High ranks only spend it at close range,
 * where the lead is small enough to land reliably instead of guessing at long range. */
const SPEAR_RANGE = 130;
/** The glue puddle drops under the robot. Only lay one while actually moving, or the
 * bot drives through its own glue. Map pixels per millisecond. */
const GLUE_MIN_SPEED = 0.04;

/** Map pixels to the behavior's x/y (VectorToPoint is (1200 + x/4, 200 + y/4)). */
const robotUnits = (h: number, v: number) => ({ locH: (h - 1200) * 4, locV: (v - 200) * 4 });

// ---------------------------------------------------------------- navigation

/** Grid resolution and how far from a solid a robot's centre must stay (map pixels). */
const NAV_CELL = 12;
const NAV_CLEARANCE = 26;
/** Keep the planned route inside the floor: the map's boundary walls are solids too. */
const NAV_EDGE = 12;
/** A fence's two collision lines lie 8 px to either side; add their 8 px width. */
const FENCE_HALF = 12;
/** How often the route is replanned, and how far the target must move to replan sooner. */
const PATH_MS = 650;
const PATH_MOVE = 60;
/** The next route point is close enough to aim at when this near it (map pixels). */
const PATH_STEP = 22;

interface NavCell {
  i: number;
  j: number;
}

interface NavGrid {
  data: GameMap;
  /** The floor the grid may use, extended along with the map. */
  boundsLeft: number;
  boundsTop: number;
  boundsRight: number;
  boundsBottom: number;
  /** The grid's first cell's origin (the floor's edge plus its clearance). */
  left: number;
  top: number;
  cols: number;
  rows: number;
  blocked: Uint8Array;
}

let nav: NavGrid | null = null;

/** A floor hazard dropped by a weapon (nail, mine, remote charge), in map pixels. */
interface FloorHazard {
  h: number;
  v: number;
  r: number;
}

/** A moving projectile that can be dodged (razor disc, spear), in map pixels and px/ms. */
interface Projectile {
  h: number;
  v: number;
  vx: number;
  vy: number;
}

let hazards: FloorHazard[] = [];
let projectiles: Projectile[] = [];
const projTrack = new Map<number, { h: number; v: number; t: number }>();

/**
 * Refresh the floor hazards and moving projectiles from the arena's effect sprites
 * (the channels createSprite lends out). Nails, mines and remote charges on the floor
 * become obstacles for the navigator and the steering; discs and spears in flight are
 * tracked so the bots can step out of their path.
 */
function collectArenaHazards(now: number) {
  hazards = [];
  projectiles = [];
  const next = new Map<number, { h: number; v: number; t: number }>();
  for (let ch = 100; ch <= 240; ch++) {
    if (ch >= 209 && ch <= 220) continue;
    const s = sprite(ch);
    const inst = s.scriptInstanceList[0] as { state?: { name?: string } } | undefined;
    if (!inst) continue;
    const st = inst.state?.name ?? '';
    const h = Number(s.locH);
    const v = Number(s.locV);
    if (!Number.isFinite(h) || !Number.isFinite(v)) continue;
    if (inst instanceof NailBehavior) {
      if (st === 'place' || st === 'idle' || st === 'slide' || st === 'hit') hazards.push({ h, v, r: 14 });
    } else if (inst instanceof MineBehavior) {
      if (st === 'place' || st === 'tick' || st === 'slide') hazards.push({ h, v, r: 20 });
    } else if (inst instanceof ChargeBehavior) {
      if (st === 'tick' || st === 'slide') hazards.push({ h, v, r: 18 });
    } else if (inst instanceof DiscBehavior || inst instanceof SpearBehavior) {
      if (st !== 'move') continue;
      const prev = projTrack.get(ch);
      if (prev) {
        const dt = now - prev.t;
        if (dt > 0 && dt < 150) projectiles.push({ h, v, vx: (h - prev.h) / dt, vy: (v - prev.v) / dt });
      }
      next.set(ch, { h, v, t: now });
    }
  }
  projTrack.clear();
  for (const [k, val] of next) projTrack.set(k, val);
}

/** Where to step to get off a projectile's current line, or null when none is coming. */
function dodgePoint(rh: number, rv: number, botSp: number): Waypoint | null {
  let best: Waypoint | null = null;
  let bestT = Infinity;
  for (const p of projectiles) {
    const vv = p.vx * p.vx + p.vy * p.vy;
    if (vv < 0.0025) continue;
    const relH = rh - p.h;
    const relV = rv - p.v;
    const t = -(relH * p.vx + relV * p.vy) / vv;
    if (t < 0 || t > 650) continue;
    const cx = relH + p.vx * t;
    const cy = relV + p.vy * t;
    const miss = Math.hypot(cx, cy);
    if (miss > 80 || t >= bestT) continue;
    bestT = t;
    let sideH: number;
    let sideV: number;
    if (miss > 1) {
      sideH = cx / miss;
      sideV = cy / miss;
    } else {
      const cross = relH * p.vy - relV * p.vx;
      const sign = cross === 0 ? (botSp % 2 === 0 ? 1 : -1) : Math.sign(cross);
      const len = Math.sqrt(vv);
      sideH = (-p.vy / len) * sign;
      sideV = (p.vx / len) * sign;
    }
    best = { h: rh + sideH * 150, v: rv + sideV * 150 };
  }
  return best;
}

/**
 * Is a point solid for a robot centre? The clearance is the robot's own half-size, so a
 * route never runs along a wall or a fence. pad 0 is the bare geometry, used to escape a
 * start cell that touches a solid's clearance ring.
 */
function solidAt(g: NavGrid, h: number, v: number, pad = NAV_CLEARANCE): boolean {
  if (h < g.boundsLeft + 6 || h > g.boundsRight - 6 || v < g.boundsTop + 6 || v > g.boundsBottom - 6) return true;
  // Off the map's drivable floor (a track's pieces and the base floor) is not driveable.
  if (!pointOnFloor(g.data, h, v)) return true;
  // The arena base map has no walls in its map data (its collisions come from the
  // arena's own bitmaps), so the house robots' navigator would otherwise see an empty
  // floor and drive straight through the crates and boundary walls. Use the arena's
  // traced layout as obstacles on that base.
  const walls = g.data.base === 'arena' ? ARENA_LAYOUT.walls : g.data.walls;
  for (const w of walls) {
    if (h > w.left - pad && h < w.right + pad && v > w.top - pad && v < w.bottom + pad) return true;
  }
  const fences = g.data.base === 'arena'
    ? [{ h: ARENA_LAYOUT.fence.h, top: ARENA_LAYOUT.fence.top, bottom: ARENA_LAYOUT.fence.bottom }]
    : g.data.fences;
  for (const f of fences) {
    if (Math.abs(h - f.h) < FENCE_HALF + pad && v > f.top - pad && v < f.bottom + pad) return true;
  }
  let pit = g.data.pit;
  if (!pit && g.data.base === 'arena') pit = ARENA_LAYOUT.pit;
  if (pit && h > pit.left - (pad + 8) && h < pit.right + (pad + 8) && v > pit.top - (pad + 8) && v < pit.bottom + (pad + 8)) return true;
  for (const hole of g.data.floorHoles ?? []) {
    if (h > hole.left - (pad + 8) && h < hole.right + (pad + 8) && v > hole.top - (pad + 8) && v < hole.bottom + (pad + 8)) return true;
  }
  const fire = g.data.firePit;
  if (fire && Math.hypot(h - fire.h, v - fire.v) < fire.radius + pad) return true;
  // Floor hazards (nails, mines, charges) block the robot's centre, but not a line-of-sight
  // test (pad 0) or the bare geometry checks.
  if (pad > 0) {
    for (const hz of hazards) {
      if (Math.hypot(h - hz.h, v - hz.v) < hz.r + pad) return true;
    }
  }
  for (const t of g.data.traps) {
    if (h > t.left - 4 && h < t.right + 4 && v > t.top - 4 && v < t.bottom + 4) return true;
  }
  return false;
}

function buildNavGrid(data: GameMap): NavGrid {
  // The whole floor the map drives on: an extended track needs the house robots to follow.
  const ext = mapExtents(data);
  const left = ext.left + NAV_EDGE;
  const top = ext.top + NAV_EDGE;
  const cols = Math.max(1, Math.ceil((ext.right - NAV_EDGE - left) / NAV_CELL));
  const rows = Math.max(1, Math.ceil((ext.bottom - NAV_EDGE - top) / NAV_CELL));
  const g: NavGrid = {
    data,
    boundsLeft: ext.left,
    boundsTop: ext.top,
    boundsRight: ext.right,
    boundsBottom: ext.bottom,
    left,
    top,
    cols,
    rows,
    blocked: new Uint8Array(cols * rows),
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const h = left + (i + 0.5) * NAV_CELL;
      const v = top + (j + 0.5) * NAV_CELL;
      g.blocked[j * cols + i] = solidAt(g, h, v) ? 1 : 0;
    }
  }
  return g;
}

const cellCenter = (g: NavGrid, c: NavCell): Waypoint => ({
  h: g.left + (c.i + 0.5) * NAV_CELL,
  v: g.top + (c.j + 0.5) * NAV_CELL,
});

/** The free cell nearest a map point (the robot may be in a solid's clearance ring). */
function nearestFreeCell(g: NavGrid, h: number, v: number, blocked: Uint8Array = g.blocked): NavCell | null {
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  const i0 = clamp(Math.floor((h - g.left) / NAV_CELL), 0, g.cols - 1);
  const j0 = clamp(Math.floor((v - g.top) / NAV_CELL), 0, g.rows - 1);
  const from = { h, v };
  let fallback: NavCell | null = null;
  const max = Math.max(g.cols, g.rows);
  for (let r = 0; r <= max; r++) {
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (r > 0 && Math.abs(di) !== r && Math.abs(dj) !== r) continue;
        const i = i0 + di;
        const j = j0 + dj;
        if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) continue;
        if (blocked[j * g.cols + i]) continue;
        const at = cellCenter(g, { i, j });
        if (!fallback) fallback = { i, j };
        // Prefer a cell the robot can reach without crossing bare geometry (not a wall
        // on the other side of the clearance ring).
        if (segmentFree(g, from, at, 0)) return { i, j };
      }
    }
  }
  return fallback;
}

/** A straight line between two map points, clear of solids at the given clearance. */
function segmentFree(g: NavGrid, a: Waypoint, b: Waypoint, pad = NAV_CLEARANCE): boolean {
  const d = Math.hypot(b.h - a.h, b.v - a.v);
  const steps = Math.max(1, Math.ceil(d / 6));
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    if (solidAt(g, a.h + (b.h - a.h) * t, a.v + (b.v - a.v) * t, pad)) return false;
  }
  return true;
}

/** Drop route points that a straight line can skip (with the robot's clearance). */
function smoothPath(g: NavGrid, points: Waypoint[]): Waypoint[] {
  if (points.length <= 2) return points;
  const out: Waypoint[] = [points[0]];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    for (; j > i + 1; j--) if (segmentFree(g, points[i], points[j])) break;
    out.push(points[j]);
    i = j;
  }
  return out;
}

interface HeapNode {
  n: number;
  f: number;
}

function heapPush(heap: HeapNode[], n: number, f: number) {
  heap.push({ n, f });
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p].f <= heap[i].f) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
}

function heapPop(heap: HeapNode[]): HeapNode {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && heap[l].f < heap[m].f) m = l;
      if (r < heap.length && heap[r].f < heap[m].f) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]];
      i = m;
    }
  }
  return top;
}

/** The grid's blocked cells plus a ring around every current floor hazard. */
function hazardBlockedGrid(g: NavGrid): Uint8Array {
  if (!hazards.length) return g.blocked;
  const bl = g.blocked.slice();
  for (const hz of hazards) {
    const r = hz.r + 16;
    const i0 = Math.max(0, Math.floor((hz.h - r - g.left) / NAV_CELL));
    const i1 = Math.min(g.cols - 1, Math.floor((hz.h + r - g.left) / NAV_CELL));
    const j0 = Math.max(0, Math.floor((hz.v - r - g.top) / NAV_CELL));
    const j1 = Math.min(g.rows - 1, Math.floor((hz.v + r - g.top) / NAV_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const h = g.left + (i + 0.5) * NAV_CELL;
        const v = g.top + (j + 0.5) * NAV_CELL;
        if (Math.hypot(h - hz.h, v - hz.v) <= r) bl[j * g.cols + i] = 1;
      }
    }
  }
  return bl;
}

/** A* over the map's collision pixels; returns a smoothed route, or null if none. */
function findPath(g: NavGrid, from: Waypoint, to: Waypoint): Waypoint[] | null {
  const bl = hazardBlockedGrid(g);
  const start = nearestFreeCell(g, from.h, from.v, bl);
  const goal = nearestFreeCell(g, to.h, to.v, bl);
  if (!start || !goal) return null;
  const total = g.cols * g.rows;
  const startN = start.j * g.cols + start.i;
  const goalN = goal.j * g.cols + goal.i;
  const centre = cellCenter(g, goal);
  if (startN === goalN) return [centre];

  const gScore = new Float64Array(total).fill(Infinity);
  const fScore = new Float64Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap: HeapNode[] = [];
  const hcost = (n: number) => {
    const i = n % g.cols;
    const j = (n / g.cols) | 0;
    return Math.hypot(goal.i - i, goal.j - j);
  };
  gScore[startN] = 0;
  fScore[startN] = hcost(startN);
  heapPush(heap, startN, fScore[startN]);

  while (heap.length > 0) {
    const cur = heapPop(heap).n;
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goalN) {
      const route: Waypoint[] = [];
      for (let n = cur; n !== -1; n = came[n]) {
        route.push(cellCenter(g, { i: n % g.cols, j: (n / g.cols) | 0 }));
      }
      route.reverse();
      return smoothPath(g, route);
    }
    const ci = cur % g.cols;
    const cj = (cur / g.cols) | 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) continue;
        if (bl[j * g.cols + i]) continue;
        // Don't cut a diagonal between two solids.
        if (di !== 0 && dj !== 0 && (bl[cj * g.cols + i] || bl[j * g.cols + ci])) continue;
        const n = j * g.cols + i;
        if (closed[n]) continue;
        const step = di !== 0 && dj !== 0 ? Math.SQRT2 : 1;
        const tentative = gScore[cur] + step;
        if (tentative >= gScore[n]) continue;
        came[n] = cur;
        gScore[n] = tentative;
        fScore[n] = tentative + hcost(n);
        heapPush(heap, n, fScore[n]);
      }
    }
  }
  return null;
}

/** The next point to drive to: the planned route if there is one, else the goal itself. */
function routePoint(bot: HouseBot, rh: number, rv: number, goal: Waypoint, now: number): Waypoint {
  const g = nav;
  if (!g) return goal;
  const goalMoved = Math.hypot(goal.h - bot.pathGoal.h, goal.v - bot.pathGoal.v);
  if (!bot.path || bot.pathIndex >= bot.path.length || now - bot.pathAt > PATH_MS || goalMoved > PATH_MOVE) {
    bot.path = findPath(g, { h: rh, v: rv }, goal);
    bot.pathIndex = 0;
    bot.pathGoal = { h: goal.h, v: goal.v };
    bot.pathAt = now;
  }
  if (!bot.path || bot.path.length === 0) {
    if (bot.rank < 3) return goal;
    // No route: do not fall back to driving straight at a goal that may be across a
    // pit. Hold on the nearest safe cell until the next replan.
    const here = nearestFreeCell(g, rh, rv);
    return here ? cellCenter(g, here) : { h: rh, v: rv };
  }
  // Advance around corners; look a little further ahead so the steering is smooth. The
  // lookahead point must still be visible, or the robot would cut through a wall.
  while (bot.pathIndex < bot.path.length - 1 && Math.hypot(rh - bot.path[bot.pathIndex].h, rv - bot.path[bot.pathIndex].v) < PATH_STEP) {
    bot.pathIndex++;
  }
  let point = bot.path[bot.pathIndex];
  for (let k = bot.pathIndex + 1; k < bot.path.length; k++) {
    if (Math.hypot(rh - bot.path[k].h, rv - bot.path[k].v) > 80) break;
    if (!segmentFree(g, { h: rh, v: rv }, bot.path[k])) break;
    point = bot.path[k];
    bot.pathIndex = k;
  }
  return point;
}

/** Compute the 0-based weapon slots that hold the claw (v9), mirroring initWeapons' place logic. */
function clawSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v9'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) mounted at the back. */
function backSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    try {
      const mp = monteringsplats(rd, q);
      if (mp === sym('b') || String(mp) === 'b') slots.push(place - 1);
    } catch {
      // ignore
    }
  }
  return slots;
}

/** Weapon slots (0-based) that hold the spear gun (v24). */
function spearSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v24'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the flame thrower (v2). */
function flameSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v2'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold razor discs (v26). */
function razorSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v26'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the EMP bombs (v36). The EMP is not directional:
 * it expands from the robot, so it must fire even when the launcher is mounted at the
 * back and the target is in front. */
function empSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v36'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the laser cannon (v3). Its beam is instant and
 * only a few degrees wide, so it must aim at the robot itself, not at a lead point. */
function laserSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v3'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the glue spreader (v14). */
function glueSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v14'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) whose weapon is held to stay active (drill v10, saw v11,
 * rolling pin v12): these spin while the button is held and stop when released, so the
 * button must stay down instead of being toggled. */
function holdSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v10')) || eq(q, sym('v11')) || eq(q, sym('v12'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold a melee weapon the bot must drive into the
target to use: hammer v8, drill v10, saw v11, rolling pin v12. */
function meleeSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v8')) || eq(q, sym('v10')) || eq(q, sym('v11')) || eq(q, sym('v12'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the cloaking device (v34). It is a toggle: one
 * press turns it on, the next turns it off, so the bot presses it only once. */
function cloakSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v34'))) slots.push(place - 1);
  }
  return slots;
}

/** Weapon slots (0-based) that hold the mini-gun (v35): it spins up while held. */
function miniGunSlotsOf(rd: LValue): number[] {
  const slots: number[] = [];
  if (!(rd instanceof LPropList)) return slots;
  const vapen = rd.getaProp(sym('vapen'));
  if (!(vapen instanceof LList)) return slots;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const q = vapen.getAt(i);
    if (eq(q, sym('v37')) || eq(q, sym('v23'))) continue;
    place = place + 1;
    if (eq(q, sym('v35'))) slots.push(place - 1);
  }
  return slots;
}

/** One house robot: where it lives, and its AI's own state. */
interface HouseBot {
  /** The sprite channel its marker, behavior and (when armed) weapons live on. */
  sp: number;
  /** Its 3D group in the world, and the global that holds it. */
  group: string;
  global: 'gRobot2' | 'gRobot3' | 'gRobot4';
  start: Waypoint;
  maxArmour: number;
  /** Its waypoints, or null for the robot that searches the whole map. */
  patrol: Waypoint[] | null;
  /** Whether it has the arena's weapons (only the first robot does). */
  armed: boolean;
    /** Weapon slots (0-based) that hold the claw (v9), kept pressed continuously. */
  clawSlots: number[];
  /** Human-like player: adaptive playstyle and battery tricks. */
  human: boolean;
  /** Combat tactic rolled at the start of the battle: 'attack' (full on), 'current' (current config), 'adaptive'. */
  tactic: 'attack' | 'current' | 'adaptive';
  hasNails: boolean;
  /** Weapon slots (0-based) that are mounted at the back. */
  backSlots: number[];
  /** Weapon slots (0-based) that hold the spear gun (v24). */
  spearSlots: number[];
  /** Weapon slots (0-based) that hold razor discs (v26), fired as fast as possible. */
  razorSlots: number[];
  /** Weapon slots (0-based) that hold the flame thrower (v2). */
  flameSlots: number[];
  /** Weapon slots (0-based) whose weapon stays active while the button is held (drill/saw/rolling pin). */
  holdSlots: number[];
  /** Weapon slots (0-based) that hold the cloaking device (v34). */
  cloakSlots: number[];
  /** Whether the cloak was switched on this battle (so the toggle is pressed only once). */
  cloakActivated: boolean;
  /** Weapon slots (0-based) that hold the mini-gun (v35), held while it has a line to shoot. */
  miniGunSlots: number[];
  /** Weapon slots (0-based) that hold the EMP bombs (v36). */
  empSlots: number[];
  /** Weapon slots (0-based) that hold the instant-hit laser (v3). */
  laserSlots: number[];
  /** Weapon slots (0-based) that hold the glue spreader (v14). */
  glueSlots: number[];
  /** Weapon slots (0-based) that hold a melee weapon (hammer, drill, saw, rolling pin). */
  meleeSlots: number[];
  /** Sprite channel of the robot it currently hunts. */
  targetSp: number;
  /** Lobby rank of this bot (+ = 1 .. +++++ = 5); 0 for training robots. */
  rank: number;
  /** Until this time (ms) the bot backs away and turns the other way to break a circling dance. */
  escapeUntil: number;
  /** Time (ms) at which a scheduled escape should start (random 5-10s after detection). */
  escapePendingAt: number;
  /** Turn direction used while escaping: +1 left, -1 right. */
  escapeSide: number;
  /** Last time the circling check ran (ms). */
  circleCheckAt: number;
  /** Per-bot interval (ms) between circling checks, to desync bots. */
  circleCheckInterval: number;
  /** Bot angle when the circling check window started. */
  circleAngleStart: number;
  /** Distance to target when the circling check window started. */
  circleDistStart: number;
  /** How long (ms) an escape backs up and turns. */
  escapeDuration: number;
  /** When to retreat to start (ms). */
  retreatUntil: number;
  /** Random side bias for movement. */
  moveBias: number;
  droppingNails: boolean;
  dropUntil: number;

  /** Training's house robots come back after a wreck; a match-ending lobby bot does not. */
  respawnAfterDeath: boolean;
  deadUntil: number;
  waypoint: number;
  chasing: boolean;
  firing: boolean;
  razorFiring: boolean;
  lastMap: string;
  lastBurst: number;
  lastRazorBurst: number;
  /** When it last backed off another robot, so a bump cannot repeat every frame. */
  lastBump: number;
  detourUntil: number;
  detourSide: number;
  lastProbeAt: number;
  probeH: number;
  probeV: number;
  probeDriving: boolean;
  /** The route planned by the A* navigator, the point being driven to, and when it was planned. */
  path: Waypoint[] | null;
  pathIndex: number;
  pathGoal: Waypoint;
  pathAt: number;
  /** Last target position/time for velocity prediction (high-rank bots). */
  lastTargetH: number;
  lastTargetV: number;
  lastTargetAt: number;
  lastTargetSp: number;
  /** Previous own position, for the "am I actually moving?" glue check. */
  prevH: number;
  prevV: number;
  prevAt: number;
  /** Own speed in map pixels per millisecond, sampled each step. */
  selfSpeed: number;
  /** Where/when the last glue puddle was laid, so a camp spot is not spammed. */
  glueDropH: number;
  glueDropV: number;
  glueDropAt: number;
  /** EMP charges are used first: no discs are spent until the EMP has gone off. */
  empNextAt: number;
  /** Until this time the target may be under the EMP's disable/scramble effect. */
  empActiveUntil: number;
  flameFiring: boolean;
  lastFlameBurst: number;
  /** Glue has its own retrigger timer because it can drop without line of sight. */
  glueFiring: boolean;
  lastGlueBurst: number;
  /** A bounded corner-camp window and the cooldown before it may be used again. */
  campUntil: number;
  campNextAt: number;
}

let bots: HouseBot[] = [];

/** Give the house robots a paint map (the arena's map2A/2B are the opponent's). */
function paintMaps() {
  const colour = new DColor(74, 96, 112);
  for (const name of ['map2A', 'map2B']) {
    const m = member(name);
    if (m instanceof BitmapMember && m.image.width && m.image.height) m.image.fill(rectOf(0, 0, m.image.width, m.image.height), colour);
  }
}

function makeBot(sp: number, group: string, global: 'gRobot2' | 'gRobot3' | 'gRobot4', start: Waypoint, patrol: Waypoint[] | null, maxArmour: number, armed: boolean, clawSlots: number[] = [], respawnAfterDeath = true, human = false, hasNails = false, backSlots: number[] = [], spearSlots: number[] = [], razorSlots: number[] = [], holdSlots: number[] = [], cloakSlots: number[] = [], miniGunSlots: number[] = [], empSlots: number[] = [], laserSlots: number[] = [], glueSlots: number[] = [], meleeSlots: number[] = [], tactic?: 'attack' | 'current' | 'adaptive'): HouseBot {
  return {
    sp,
    group,
    global,
    start,
    maxArmour,
    patrol,
    armed,
        clawSlots,
    backSlots,
    spearSlots,
    razorSlots,
    flameSlots: [],
    holdSlots,
    cloakSlots,
    cloakActivated: false,
    miniGunSlots,
    empSlots,
    laserSlots,
    glueSlots,
    meleeSlots,
    targetSp: 10,
    rank: 0,
    respawnAfterDeath,
    human,
    tactic: tactic ?? (['attack', 'current', 'adaptive'][Math.floor(Math.random() * 3)] as 'attack' | 'current' | 'adaptive'),
    hasNails,
    droppingNails: false,
    dropUntil: 0,
    retreatUntil: 0,
    escapeUntil: 0,
    escapePendingAt: 0,
    escapeSide: Math.random() < 0.5 ? 1 : -1,
    circleCheckAt: 0,
    circleCheckInterval: 1600 + Math.floor(Math.random() * 1000),
    circleAngleStart: 0,
    circleDistStart: 0,
    escapeDuration: 900 + Math.floor(Math.random() * 700),
    moveBias: Math.random() * 2 - 1,
    deadUntil: 0,
    waypoint: 0,
    chasing: false,
    firing: false,
    razorFiring: false,
    flameFiring: false,
    lastFlameBurst: 0,
    glueFiring: false,
    lastGlueBurst: 0,
    campUntil: 0,
    campNextAt: 0,
    lastMap: '',
    lastBurst: 0,
    lastRazorBurst: 0,
    lastBump: 0,
    detourUntil: 0,
    detourSide: 1,
    lastProbeAt: 0,
    probeH: start.h,
    probeV: start.v,
    probeDriving: false,
    path: null,
    pathIndex: 0,
    pathGoal: { h: start.h, v: start.v },
    pathAt: 0,
    lastTargetH: start.h,
    lastTargetV: start.v,
    lastTargetAt: 0,
    lastTargetSp: 0,
    prevH: start.h,
    prevV: start.v,
    prevAt: 0,
    selfSpeed: 0,
    glueDropH: start.h,
    glueDropV: start.v,
    glueDropAt: 0,
    empNextAt: 0,
    empActiveUntil: 0,
  };
}

/** Shared knowledge store: per-approach win/loss across all bots. */
interface SharedKnowledge {
  approaches: Record<string, { w: number; l: number }>;
}
function loadSharedKnowledge(): SharedKnowledge {
  try {
    const raw = localStorage.getItem('botSharedKnowledge');
    if (!raw) return { approaches: {} };
    const obj = JSON.parse(raw) as SharedKnowledge;
    if (!obj.approaches) obj.approaches = {};
    return obj;
  } catch {
    return { approaches: {} };
  }
}
function saveSharedKnowledge(k: SharedKnowledge) {
  try { localStorage.setItem('botSharedKnowledge', JSON.stringify(k)); } catch { /* ignore */ }
}
/** Record one approach outcome in the shared knowledge. */
export function recordSharedOutcome(approach: string, won: boolean) {
  const k = loadSharedKnowledge();
  if (!k.approaches[approach]) k.approaches[approach] = { w: 0, l: 0 };
  if (won) k.approaches[approach].w += 1;
  else k.approaches[approach].l += 1;
  saveSharedKnowledge(k);
}
/** Pick the best approach from shared knowledge, if enough samples. */
export function bestSharedApproach(): string | undefined {
  const k = loadSharedKnowledge();
  let best: string | undefined;
  let bestRate = 0.5;
  let bestN = 0;
  for (const [ap, v] of Object.entries(k.approaches)) {
    const n = v.w + v.l;
    if (n < 3) continue;
    const rate = v.w / n;
    if (rate > bestRate + 0.05 || (Math.abs(rate - bestRate) <= 0.05 && n > bestN)) {
      bestRate = rate;
      best = ap;
      bestN = n;
    }
  }
  return best;
}
/** Record a 4-way battle outcome into the shared knowledge. */
export function recordBattleOutcome() {
  let winnerSp = -1;
  let bestArmour = 0;
  for (const bot of bots) {
    if (battleRobotOut(bot.sp)) continue;
    let armour = 0;
    try {
      const ds = sprite(bot.sp).getProp('damageStatus') as LPropList | undefined;
      armour = ds instanceof LPropList ? Math.max(0, Number(ds.getaProp(sym('pansar')) ?? 0)) : 0;
    } catch { /* ignore */ }
    if (armour > bestArmour) {
      bestArmour = armour;
      winnerSp = bot.sp;
    }
  }
  for (const bot of bots) {
    if (bot.rank < 3) continue;
    recordSharedOutcome(bot.tactic, bot.sp === winnerSp && winnerSp !== -1);
  }
}

/** Build the house robots for Training on the custom map (called from BuildRobots). */
export function buildHouseRobot() {
  if (!G.gCustomMap) return;
  // Race tracks are time attack only: no house robots spawn on them.
  if (currentMap().racetrack) return;
  const w = G.world as Shockwave3dMember | undefined;
  const opponent = G.gopponentdata;
  const pl = pget(opponent, 'propertyList');
  const rd = pget(pl, 'robotDescription');
  if (!w || !(rd instanceof LPropList)) return;

  G.gHouseRobot = 1;
  const armour = Math.max(1, num(pget(pl, 'pansar')) || 80);
  const clawSlots = clawSlotsOf(rd);
  paintMaps();
  nav = buildNavGrid(currentMap());
  bots = [
    makeBot(20, 'robot2', 'gRobot2', PATROL[0], PATROL, armour, true, clawSlots, true, false, false, backSlotsOf(rd), spearSlotsOf(rd), razorSlotsOf(rd), holdSlotsOf(rd), cloakSlotsOf(rd), miniGunSlotsOf(rd), empSlotsOf(rd), laserSlotsOf(rd), glueSlotsOf(rd), meleeSlotsOf(rd)),
    makeBot(30, 'robot3', 'gRobot3', HUNTER_START, null, armour, true, clawSlots, true, false, false, backSlotsOf(rd), spearSlotsOf(rd), razorSlotsOf(rd), holdSlotsOf(rd), cloakSlotsOf(rd), miniGunSlotsOf(rd), empSlotsOf(rd), laserSlotsOf(rd), glueSlotsOf(rd), meleeSlotsOf(rd)),
  ];

  for (const bot of bots) {
    bot.flameSlots = flameSlotsOf(rd);
    // The 3D model: a robot built from the opponent's (sample) parts, under the names a
    // match gives robot 2 (robot3 gets its own copy, suffixed 3). A world that still holds
    // one (Training restarts in the same world) is reused.
    let group = w.group(bot.group);
    if (!group) {
      group = BuildRobot(bot.group, rd, w);
      group.scale(2.0);
    }
    G[bot.global] = group;
    // Weapons and wheels live on sprite channels, which a restart clears even when the 3D
    // group is reused. Put them back, but only where they are missing (initWeapons would
    // otherwise add a second behavior to every weapon sprite).
    if (!sprite(bot.sp + 2).scriptInstanceList.length) initWeapons(group, rd, 2, bot.sp);
    if (!sprite(bot.sp + 1).scriptInstanceList.length) initWheels(group, rd, 2, bot.sp);
    deploy(bot);
  }
}

/**
 * Put a robot at its start: its collision marker (the rob2 bitmap, puppeted so the score
 * leaves it alone, matte ink so `sprite 10 intersects N` works as it does in a match), its
 * behavior, and a fresh, fully charged robot.
 */
function deploy(bot: HouseBot) {
  const marker = sprite(bot.sp);
  marker.puppet = true;
  marker.member = member('rob2') ?? member('rob1') ?? null;
  marker.ink = 8;
  marker.visible = true;
  marker.locZ = bot.sp;
  // The score places sprite 20 in a match; here the behavior's first frame checks it
  // against the map, so put it at its first waypoint first (the robot spawns there).
  marker.locH = bot.start.h;
  marker.locV = bot.start.v;
  marker.rotation = 0;

  let behavior = marker.behavior(RobotBehavior);
  if (!behavior) {
    behavior = new RobotBehavior();
    behavior.spriteNum = bot.sp;
    marker.scriptInstanceList = [behavior];
    // beginSprite reads the.milliSeconds/currentSpriteNum like Director's start: send
    // it as the sprite's event so the behavior picks up its channel.
    player.sendToInstances(bot.sp, marker.scriptInstanceList, 'beginSprite', []);
  }
  // The event may not carry the channel (the director's beginSprite) and a late
  // beginSprite must not undo this start: pin the channel here, not from the event.
  behavior.sp = bot.sp;

  // Fresh start: the first waypoint, facing along its route, full armour.
  behavior.InitRobot();
  sendSprite(bot.sp, sym('setrob'), robotUnits(bot.start.h, bot.start.v), 0);
  // InitRobot may have reset the marker; put it back on the start point.
  marker.locH = bot.start.h;
  marker.locV = bot.start.v;
  pset(behavior.damageStatus, 'pansar', bot.maxArmour);
  pset(behavior.damageStatus, 'energy', 100);
  bot.deadUntil = 0;
  bot.retreatUntil = 0;
  bot.escapeUntil = 0;
  bot.escapePendingAt = 0;
  bot.circleCheckAt = 0;
  bot.circleCheckInterval = 1600 + Math.floor(Math.random() * 1000);
  bot.circleAngleStart = 0;
  bot.circleDistStart = 0;
  bot.escapeDuration = 900 + Math.floor(Math.random() * 700);
  bot.waypoint = 0;
  bot.chasing = false;
  bot.firing = false;
  bot.razorFiring = false;
  bot.flameFiring = false;
  bot.empNextAt = 0;
  bot.empActiveUntil = 0;
  bot.lastMap = '';
  bot.detourUntil = 0;
  bot.lastProbeAt = the.milliSeconds;
  bot.probeH = bot.start.h;
  bot.probeV = bot.start.v;
  bot.probeDriving = false;
  bot.path = null;
  bot.pathIndex = 0;
  bot.pathGoal = { h: bot.start.h, v: bot.start.v };
  bot.pathAt = 0;
}

/** One AI step per house robot: called from Training's idle frames. */
export function updateHouseRobot() {
  if (G.gHouseRobot !== 1 || !G.gCustomMap) return;
  collectArenaHazards(the.milliSeconds);
  for (const bot of bots) step(bot);
  separateBots();
}

/**
 * Build the one local opponent of a lobby bot match on sprite 20. BuildRobots has
 * already made the 3D model and its weapon/wheel scripts; this gives that robot the
 * house robots' navigation and AI, starting opposite the player, and keeps it charged.
 */
export function buildLobbyBot() {
  if (!G.gCustomMap) return;
  const w = G.world as Shockwave3dMember | undefined;
  const opponent = G.gopponentdata;
  const pl = pget(opponent, 'propertyList');
  const rd = pget(pl, 'robotDescription');
  if (!w || !(rd instanceof LPropList)) return;

  G.gHouseRobot = 0;
  G.gLobbyBot = 1;
  const armour = Math.max(1, num(pget(pl, 'pansar')) || 80);
  // Paint the opponent's (bot's) map into map2A/map2B, so its chassis shows in the match.
  // (loadMaps is not reachable here; replicate its text2image step.)
  let oppMap = String(pget(G.gopponentdata as LPropList, 'map') ?? '');
  if (!oppMap) {
    const bot = lobbyBotFromOpponent(G.gopponentdata);
    if (bot) oppMap = String(bot.map ?? '');
  }
  setItemDelimiter(TAB);
  text2image(member('map2A').image, oppMap ? item(oppMap, 1) : undefined);
  if (oppMap && itemCount(oppMap) > 1) text2image(member('map2B').image, item(oppMap, 2));
  else text2image(member('map2B').image, undefined);
  // Refresh the 3D chassis textures now that map2A/map2B hold the bot's paint.
  try { sendAllSprites('updateTexture', 'map2A', 1); } catch (e) { /* ignore */ }
  try { sendAllSprites('updateTexture', 'map2B', 2); } catch (e) { /* ignore */ }
    nav = buildNavGrid(currentMap());
  const cell = nearestFreeCell(nav, 900, -100);
  const start = cell ? cellCenter(nav, cell) : { h: 900, v: -100 };
  const human = (G as any).gHumanBot === 1;
  const vapen = rd.getaProp(sym('vapen'));
  let hasNails = false;
  if (vapen instanceof LList) for (let i = 1; i <= vapen.count; i++) if (eq(vapen.getAt(i), sym('v13'))) hasNails = true;
  const _lb = lobbyBotFromOpponent(G.gopponentdata);
  const _rank = _lb?.rank ?? 0;
  const _tactic = _rank >= 4 ? 'attack' as const : _rank >= 3 ? ((bestSharedApproach() as 'attack' | 'current' | 'adaptive' | undefined) ?? 'adaptive') : undefined;
  const _bot = makeBot(20, 'robot2', 'gRobot2', start, null, armour, true, clawSlotsOf(rd), false, human, hasNails, backSlotsOf(rd), spearSlotsOf(rd), razorSlotsOf(rd), holdSlotsOf(rd), cloakSlotsOf(rd), miniGunSlotsOf(rd), empSlotsOf(rd), laserSlotsOf(rd), glueSlotsOf(rd), meleeSlotsOf(rd), _tactic);
  _bot.flameSlots = flameSlotsOf(rd);
  _bot.rank = _rank;
  bots = [_bot];

  let group = w.group('robot2');
  if (!group) {
    group = BuildRobot('robot2', rd, w);
    group.scale(2.0);
  }
  G.gRobot2 = group;
  if (!sprite(22).scriptInstanceList.length) initWeapons(group, rd, 2, 20);
  if (!sprite(21).scriptInstanceList.length) initWheels(group, rd, 2, 20);
  deploy(bots[0]);
}

export function updateLobbyBot() {
  if (G.gLobbyBot !== 1 || !G.gCustomMap || !bots.length) return;
  const bot = bots[0];
  collectArenaHazards(the.milliSeconds);
  step(bot);
  // Record shared outcome once when a 1v1 bot match ends.
  if (bot.rank >= 3 && !(G as any).gSharedOutcomeRecorded) {
    let playerDead = false;
    let botDead = false;
    try {
      const ps = sprite(10).getProp('state') as { name?: string } | undefined;
      const pds = sprite(10).getProp('damageStatus') as LPropList | undefined;
      const parm = pds instanceof LPropList ? Number(pds.getaProp(sym('pansar')) ?? 0) : 0;
      playerDead = !!ps && ['stop', 'broken', 'fall', 'over'].includes(ps.name ?? '') || parm <= 0;
    } catch { /* ignore */ }
    try {
      const bstate = sprite(bot.sp).getProp('state') as { name?: string } | undefined;
      const bds = sprite(bot.sp).getProp('damageStatus') as LPropList | undefined;
      const barm = bds instanceof LPropList ? Number(bds.getaProp(sym('pansar')) ?? 0) : 0;
      botDead = !!bstate && ['stop', 'broken', 'fall', 'over'].includes(bstate.name ?? '') || barm <= 0;
    } catch { /* ignore */ }
    if (playerDead || botDead) {
      (G as any).gSharedOutcomeRecorded = 1;
      recordSharedOutcome(bot.tactic, !botDead && playerDead);
    }
  }
}

export function clearLobbyBot() {
  (G as any).gSharedOutcomeRecorded = 0;
  G.gLobbyBot = 0;
  G.gBattleBotsReady = 0;
  // The next match must not inherit the battle's state.
  G.gBattle4 = 0;
  G.gBattleOut = undefined;
  G.gBattleStarted = 0;
  G.gBattleOver = 0;
  G.gBattleSpectate = 0;
  G.gSpectateTarget = undefined;
  bots = [];
  nav = null;
}

/** How far inside the floor edge a battle robot's corner start is (map pixels). */
const BATTLE_MARGIN = 90;

/**
 * The three spare corners of the floor. The player starts in the bottom-right
 * corner (InitRobot: h 1500, v 500), so the bots get top-left, top-right and
 * bottom-left. Each corner is a different place, not one point clamped twice.
 */
function battleStartCorners(nav: NavGrid): Waypoint[] {
  const l = nav.boundsLeft + BATTLE_MARGIN;
  const r = nav.boundsRight - BATTLE_MARGIN;
  const t = nav.boundsTop + BATTLE_MARGIN;
  const b = nav.boundsBottom - BATTLE_MARGIN;
  return [
    { h: l, v: t },
    { h: r, v: t },
    { h: l, v: b },
  ];
}

/** A free start cell at a corner, moved off a cell another bot already has. */
function cornerStart(nav: NavGrid, wanted: Waypoint, used: Set<string>): Waypoint {
  const key = (c: NavCell) => c.i + ',' + c.j;
  let cell = nearestFreeCell(nav, wanted.h, wanted.v);
  if (cell && used.has(key(cell))) {
    // Another corner snapped to the same free cell: look a little further out.
    for (let r = 60; r <= 300 && used.has(key(cell)); r += 60) {
      for (const [dh, dv] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
        const other = nearestFreeCell(nav, wanted.h + dh, wanted.v + dv);
        if (other && !used.has(key(other))) {
          cell = other;
          break;
        }
      }
    }
  }
  if (!cell) return wanted;
  used.add(key(cell));
  return cellCenter(nav, cell);
}

/**
 * Build the three bots of a 4-way battle on sprites 20, 30 and 90. They reuse the
 * arena's own robot behavior and the AI above; each gets its own 3D group and paint.
 * The main framescript calls updateBattleBots() each frame.
 */
/** Put a bot's paint text into map2A/map2B, before its InitRobot snapshots them. */
function paintBattleMap(data: LValue) {
  let text = String(pget(data as LPropList, 'map') ?? '');
  if (!text) {
    const bot = lobbyBotFromOpponent(data);
    if (bot) text = String(bot.map ?? '');
  }
  setItemDelimiter(TAB);
  text2image(member('map2A').image, text ? item(text, 1) : undefined);
  if (text && itemCount(text) > 1) text2image(member('map2B').image, item(text, 2));
  else text2image(member('map2B').image, undefined);
}

export function buildBattleBots() {
  const w = G.world as Shockwave3dMember | undefined;
  if (!w) return;
  // The lobby puts the three chosen bots' cards here. The dev shortcut (?battle4)
  // has none, so every slot uses the opponent data (the sample robot).
  const cards = Array.isArray(G.gBattleBots) ? (G.gBattleBots as LPropList[]) : [];
  G.gHouseRobot = 0;
  G.gLobbyBot = 1;
  nav = buildNavGrid(currentMap());
  const human = (G as { gHumanBot?: number }).gHumanBot === 1;
  bots = [];
  const slots: { sp: number; group: string; global: 'gRobot2' | 'gRobot3' | 'gRobot4' }[] = [
    { sp: 20, group: 'robot2', global: 'gRobot2' },
    { sp: 30, group: 'robot3', global: 'gRobot3' },
    // Sprite 40 is the arena's own frame art ("arena1"): the match panel's background.
    // A battle robot on it would leave the bottom panel black.
    { sp: 90, group: 'robot4', global: 'gRobot4' },
  ];
  const corners = battleStartCorners(nav!);
  const usedStarts = new Set<string>();
  slots.forEach((slot, i) => {
    // One bot that cannot be built must not stop the others.
    try {
    // Each lobby bot brings its own robot description and paint map.
    const data = cards[i] ?? G.gopponentdata;
    const pl = pget(data, 'propertyList');
    const rd = pget(pl, 'robotDescription');
    if (!(rd instanceof LPropList)) return;
    // Slot 20 was already painted by the lobby (P2PConnectFramescript).
    if (i > 0 && cards[i]) paintBattleMap(data);
    const armour = Math.max(1, num(pget(pl, 'pansar')) || 80);
    const vapen = rd.getaProp(sym('vapen'));
    let hasNails = false;
    if (vapen instanceof LList) for (let k = 1; k <= vapen.count; k++) if (eq(vapen.getAt(k), sym('v13'))) hasNails = true;
    const start = cornerStart(nav!, corners[i] ?? corners[0], usedStarts);
    const _b = lobbyBotFromOpponent(data);
    const _rank = _b?.rank ?? 0;
    const _tactic = _rank >= 4 ? 'attack' as const : _rank >= 3 ? ((bestSharedApproach() as 'attack' | 'current' | 'adaptive' | undefined) ?? 'adaptive') : undefined;
    const bot = makeBot(slot.sp, slot.group, slot.global, start, null, armour, true, clawSlotsOf(rd), false, human, hasNails, backSlotsOf(rd), spearSlotsOf(rd), razorSlotsOf(rd), holdSlotsOf(rd), cloakSlotsOf(rd), miniGunSlotsOf(rd), empSlotsOf(rd), laserSlotsOf(rd), glueSlotsOf(rd), meleeSlotsOf(rd), _tactic);
    bot.flameSlots = flameSlotsOf(rd);
    bot.rank = _rank;
    bots.push(bot);
    let group = w.group(slot.group);
    if (!group) {
      group = BuildRobot(slot.group, rd, w);
      group.scale(2.0);
    }
    G[slot.global] = group;
    if (!sprite(slot.sp + 2).scriptInstanceList.length) initWeapons(group, rd, 2, slot.sp);
    if (!sprite(slot.sp + 1).scriptInstanceList.length) initWheels(group, rd, 2, slot.sp);
    // InitRobot reads robot 2's data from gopponentdata: point it at this slot's bot
    // while that robot starts, then put the real opponent back for the frame script.
    const savedOpponent = G.gopponentdata;
    if (i > 0) G.gopponentdata = data;
    deploy(bot);
    if (i > 0) G.gopponentdata = savedOpponent;
    } catch (e) {
      console.error('4-way battle: bot ' + slot.sp + ' not built', e);
    }
  });
  // The match HUD is for one opponent. In a 4-way battle there are three, so name
  // the opponent side after the battle instead of one bot.
  member('opponent name').text = 'AI robots: 3';
  updateBattleHud();
  G.gBattleBotsReady = 1;
}

/** The robots each robot must fight in a 4-way battle. */
const BATTLE_ENEMIES: Record<number, number[]> = {
  10: [20, 30, 90],
  20: [10, 30, 90],
  30: [10, 20, 90],
  90: [10, 20, 30],
};

/**
 * A weapon's scripts aim at one robot (`robot2Sp`), because a match has one opponent.
 * In a 4-way battle the player's weapons must reach all three bots, and a bot's weapons
 * must reach the player and the other bots. Point every weapon at the robot it touches,
 * or else at the nearest robot still fighting.
 */
function retargetWeapons() {
  for (const sp of BATTLE_SPRITES) {
    if (battleRobotOut(sp)) continue;
    const enemies = BATTLE_ENEMIES[sp].filter((e) => !battleRobotOut(e));
    if (!enemies.length) continue;
    // Weapons live on channels sp+2..sp+4; sp+1 is the wheels.
    for (let slot = 2; slot <= 4; slot++) {
      const weaponSp = sp + slot;
      const me = sprite(sp);
      let target = 0;
      for (const e of enemies) {
        if (intersects(weaponSp, e)) {
          target = e;
          break;
        }
      }
      if (!target) {
        let bestD = Infinity;
        for (const e of enemies) {
          const d = Math.hypot(sprite(e).locH - me.locH, sprite(e).locV - me.locV);
          if (d < bestD) {
            bestD = d;
            target = e;
          }
        }
      }
      for (const inst of sprite(weaponSp).scriptInstanceList) {
        if (inst && 'robot2Sp' in (inst as object)) (inst as { robot2Sp: number }).robot2Sp = target;
      }
    }
  }
}

/**
 * The three opponent weapon rows: the sprite channels that draw their text and number.
 * They are found by member name, because the score gives the members to the channels
 * only when the match frame starts, after the robots are built.
 */
function battleRowChannels(): { text: number; num: number }[] {
  const find = (name: string) => {
    for (let sp = 41; sp <= 80; sp++) {
      const m = sprite(sp).member as unknown as { name?: string } | null;
      if (m && m.name === name) return sp;
    }
    return 0;
  };
  return [1, 2, 3].map((i) => ({ text: find('oweapon' + i + ' text'), num: find('oweapon' + i + ' num') }));
}

/**
 * Show each bot's armour and battery on the three opponent weapon rows. Called every
 * frame, because each bot's weapon scripts write their own text into those rows.
 */
function updateBattleHud() {
  const rows = battleRowChannels();
  for (let i = 0; i < 3; i++) {
    // initWeapons hides a row whose weapon has no key icon. In a battle the three rows
    // show the three bots, so a row must never stay hidden (one bot less would vanish).
    const row = rows[i];
    if (row && row.text) sprite(row.text).visible = true;
    if (row && row.num) sprite(row.num).visible = false;
    const text = member('oweapon' + (i + 1) + ' text');
    if (!text) continue;
    // Keep each stat on one line inside its weapon slot.
    text.wordWrap = false;
    const sp = [20, 30, 90][i];
    const label = ['R2', 'R3', 'R4'][i];
    const out = battleRobotOut(sp);
    const beh = sprite(sp).behavior(RobotBehavior);
    const ds = beh?.damageStatus;
    const armour = ds ? Math.max(0, Math.round(Number(pget(ds, 'pansar')))) : 0;
    const battery = ds ? Math.max(0, Math.round(Number(pget(ds, 'energy')))) : 0;
    text.text = out ? (label + ' OUT') : (label + ' ' + armour + '/' + battery);
    const num = member('oweapon' + (i + 1) + ' num');
    if (num) num.text = '';
  }
}

/** One frame of every battle bot, then the battle's elimination bookkeeping. */
export function updateBattleBots() {
  if (G.gBattleBotsReady !== 1 || !bots.length) return;
  collectArenaHazards(the.milliSeconds);
  // Every weapon must be able to reach every other robot, not just one opponent.
  retargetWeapons();
  // Robot-robot collisions are handled by the frame script's checkCollision for every
  // pair (10/20/30/90), using the game's marker overlap and hit bounce. No direct position
  // separation here: the old 66 px zone felt like an invisible force and pushed bots
  // through walls when squeezed.
  for (const bot of bots) {
    if (battleRobotOut(bot.sp)) continue;
    step(bot);
  }
  if (G.gBattleStarted === 1) {
    for (const bot of bots) if (battleRobotOut(bot.sp)) battleEliminate(bot.sp);
    if (battleRobotOut(10)) battleEliminate(10);
  }
  // Last, so no bot's weapon text overwrites the battle's own values.
  updateBattleHud();
}

/** How close two robots may get (map pixels): their visible bodies must not overlap. */
const BOT_SIZE = 66;
/** Within this range (map pixels) a robot steers around the other one. */
const AVOID = 110;
/** States in which a robot is not driving and must not be shoved around. */
const OUT_OF_PLAY = ['init', 'stop', 'fall', 'broken', 'over'];

/** Where the other house robot is, in map pixels, or null when it is not in the game. */
/** The nearest robot still fighting, and its place. In a 4-way battle, any of the
 * other three can be in the way, so pick the closest one rather than the first. */
function otherRobot(bot: HouseBot, rh: number, rv: number): (Waypoint & { d: number; sp: number }) | null {
  let best: (Waypoint & { d: number; sp: number }) | null = null;
  for (const other of bots) {
    if (other === bot) continue;
    const o = sprite(other.sp).behavior(RobotBehavior);
    // Dead bots are still on the map: steer around them instead of driving through.
    if (!o || !o.state || o.state.name === 'init') continue;
    const h = 1200 + o.x / 4;
    const v = 200 + o.y / 4;
    const d = Math.hypot(h - rh, v - rv);
    if (!best || d < best.d) best = { h, v, d, sp: other.sp };
  }
  return best;
}

/** Whether a robot cannot drive or fight: flat battery or zero energy. */
function robotImmobile(sp: number): boolean {
  const st = sprite(sp).getProp('state') as { name?: string } | undefined;
  if (st?.name === 'battery') return true;
  try {
    const ds = sprite(sp).getProp('damageStatus');
    if (ds instanceof LPropList) return Number(ds.getaProp(sym('energy')) ?? 100) <= 0;
  } catch { /* ignore */ }
  return false;
}

/**
 * The two house robots are a match's two robots as far as their own behavior goes, but a
 * match's frame script is what keeps the two apart (`sprite a intersects b` plus the hit
 * impulses), and that only tests the player against an opponent. Nothing else checks them
 * against each other, so they would drive through: separate them here, each frame they
 * touch, and take the closing speed out of their velocities.
 */
function houseBotBySp(sp: number): HouseBot | undefined {
  return bots.find((b) => b.sp === sp);
}

function separateBots() {
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) separatePair(bots[i], bots[j]);
  }
}

/** Whether a robot marker at its current place hits a wall, fence or leaves the floor. */
function markerBlocked(sp: number): boolean {
  if (intersects(sp, 15) || intersects(sp, 16) || intersects(sp, 17) || intersects(sp, 18)) return true;
  if (intersects(sp, 25) || intersects(sp, 26)) return true;
  const s = sprite(sp);
  return !isOnMapFloor(s.locH, s.locV);
}

/** Move a bot's marker and behavior by (dh, dv) screen pixels, unless that hits a wall. */
function shiftBot(sp: number, beh: RobotBehavior, dh: number, dv: number): boolean {
  const s = sprite(sp);
  const oldH = s.locH;
  const oldV = s.locV;
  s.locH = oldH + dh;
  s.locV = oldV + dv;
  if (markerBlocked(sp)) {
    s.locH = oldH;
    s.locV = oldV;
    return false;
  }
  beh.x = beh.x + dh * 4;
  beh.y = beh.y + dv * 4;
  return true;
}

function separatePair(a: HouseBot, b: HouseBot) {
  const sa = sprite(a.sp);
  const sb = sprite(b.sp);
  const ba = sa.behavior(RobotBehavior);
  const bb = sb.behavior(RobotBehavior);
  if (!ba || !bb || !ba.state || !bb.state) return;
  const aDead = OUT_OF_PLAY.includes(ba.state.name ?? '');
  const bDead = OUT_OF_PLAY.includes(bb.state.name ?? '');
  if (aDead && bDead) return;

  // Act only when the real collision markers overlap, not in a wide invisible zone.
  if (!intersects(a.sp, b.sp)) return;
  let nx = sb.locH - sa.locH;
  let ny = sb.locV - sa.locV;
  let d = Math.hypot(nx, ny);
  if (d < 1) {
    // Exactly on top of each other: split them along the way they face.
    const mid = (((num(ba.angle) + num(bb.angle)) / 2) * Math.PI) / 180;
    nx = Math.cos(mid);
    ny = Math.sin(mid);
    d = 1;
  }
  nx /= d;
  ny /= d;

  // A small push apart each frame they overlap. A wreck stays where it is; the robot
  // that drove into it takes the whole correction. A bot that would move into a wall
  // stays put, so squeezing cannot shove it through the wall.
  const push = 4;
  const moveA = aDead ? 0 : bDead ? push : push / 2;
  const moveB = bDead ? 0 : aDead ? push : push / 2;
  const movedA = moveA > 0 ? shiftBot(a.sp, ba, -nx * moveA, -ny * moveA) : false;
  const movedB = moveB > 0 ? shiftBot(b.sp, bb, nx * moveB, ny * moveB) : false;
  if (!movedA && moveB > 0) shiftBot(b.sp, bb, nx * moveA, ny * moveA);
  if (!movedB && moveA > 0) shiftBot(a.sp, ba, -nx * moveB, -ny * moveB);

  // A living bot that has bumped another (or a wreck) backs off for a moment, or
  // the two keep pushing into each other and neither can turn away. A melee bot that
  // has reached its target stays in contact and keeps bashing, and a bot finishing
  // an immobilized opponent never backs off it.
  const now = the.milliSeconds;
  const aBash = a.targetSp === b.sp && (a.meleeSlots.length > 0 || robotImmobile(b.sp));
  const bBash = b.targetSp === a.sp && (b.meleeSlots.length > 0 || robotImmobile(a.sp));
  if (!aDead && !aBash) { a.lastBump = now; a.detourUntil = now + 700 + Math.floor(Math.random() * 600); a.detourSide = Math.random() < 0.5 ? 1 : -1; }
  if (!bDead && !bBash) { b.lastBump = now; b.detourUntil = now + 700 + Math.floor(Math.random() * 600); b.detourSide = Math.random() < 0.5 ? 1 : -1; }
}

/** Rounds left in a weapon slot (the behavior keeps its ammo counter encrypted). */
function weaponCharges(bot: HouseBot, slot: number): number {
  try {
    const wbeh = sprite(bot.sp + 2 + slot).scriptInstanceList[0] as { amLeft?: string };
    if (wbeh?.amLeft) return Number(rocket_decrypt(wbeh.amLeft));
  } catch {
    // The weapon has not been built yet.
  }
  return 0;
}

/** The weapon behavior's current state symbol (undefined before the weapon is built). */
function weaponState(bot: HouseBot, slot: number): LValue {
  try {
    const wbeh = sprite(bot.sp + 2 + slot).scriptInstanceList[0] as { state?: LValue };
    return wbeh?.state;
  } catch {
    // The weapon has not been built yet.
  }
  return undefined;
}

/**
 * The first heading within reach of `want` that does not drive the robot's centre into a
 * wall, a pit, a trap or off the floor. The route itself is safe, but the random
 * steering, avoidance turn and reverse detours used to be able to swing a bot straight
 * over the edge. Returns safe=false when every attempt is blocked; the caller then only
 * turns and does not drive.
 */
function safeHeading(rh: number, rv: number, want: number): { angle: number; safe: boolean } {
  if (!nav) return { angle: want, safe: true };
  const offsets = [0, 22, -22, 45, -45, 70, -70, 100, -100, 135, -135, 180];
  const dists = [40, 78, 116];
  for (const off of offsets) {
    const angle = (want + off + 360) % 360;
    const ca = Math.cos((angle * Math.PI) / 180);
    const sa = Math.sin((angle * Math.PI) / 180);
    let clear = true;
    for (const d of dists) {
      if (solidAt(nav, rh + ca * d, rv + sa * d, NAV_CLEARANCE)) {
        clear = false;
        break;
      }
    }
    if (clear) return { angle, safe: true };
  }
  return { angle: want, safe: false };
}

/** Is a robot centre close to a wall or the arena's edge? A camped glue drop is only
 * useful with a wall at its back, where the opponent must come through a narrow arc. */
function nearWall(rh: number, rv: number): boolean {
  if (!nav) return rh < 160 || rh > 2240 || rv < 160 || rv > 940;
  if (rh < nav.boundsLeft + 150 || rh > nav.boundsRight - 150 ||
      rv < nav.boundsTop + 150 || rv > nav.boundsBottom - 150) return true;
  const walls = nav.data.base === 'arena' ? ARENA_LAYOUT.walls : nav.data.walls;
  for (const w of walls) {
    const dx = Math.max(w.left - rh, 0, rh - w.right);
    const dv = Math.max(w.top - rv, 0, rv - w.bottom);
    if (Math.hypot(dx, dv) < 120) return true;
  }
  return false;
}

function step(bot: HouseBot) {
  const marker = sprite(bot.sp);
  const b = marker.behavior(RobotBehavior);
  const ds = b?.damageStatus;
  if (!b || !ds || !b.state) return;
  const now = the.milliSeconds;

  if (bot.deadUntil > 0) {
    if (now < bot.deadUntil) return;
    if (!bot.respawnAfterDeath) return;
    respawn(bot, b);
    return;
  }
  if (b.state.name === 'init') return;
  // Shot apart, tipped into the pit or shoved off the map: the wreck waits, then the
  // robot is rebuilt at its first waypoint.
  const wrecked = num(pget(ds, 'pansar')) <= 0 || ['stop', 'fall', 'broken'].includes(b.state.name);
  if (wrecked) {
    if (!bot.respawnAfterDeath) return;
    bot.deadUntil = now + RESPAWN_MS;
    if (num(pget(ds, 'pansar')) <= 0) sendSprite(bot.sp, sym('breakdown'));
    marker.setProp('state', sym('stop'));
    return;
  }
  const rh = 1200 + b.x / 4;
  const rv = 200 + b.y / 4;
  // The sprite marker is what `intersects` uses (collisions, weapons, separation).
  // A match's frame script moves the opponent's marker from the network; a bot has no
  // network, so keep it on the behavior's own place every frame.
  marker.locH = rh;
  marker.locV = rv;
  // Own velocity over the last frame. The glue puddle drops under the robot itself, so
  // the glue gate below needs to know whether the bot is actually moving away.
  const selfDt = Math.max(1, now - bot.prevAt);
  const selfVH = bot.prevAt > 0 ? (rh - bot.prevH) / selfDt : 0;
  const selfVV = bot.prevAt > 0 ? (rv - bot.prevV) / selfDt : 0;
  bot.selfSpeed = Math.hypot(selfVH, selfVV);
  bot.prevH = rh;
  bot.prevV = rv;
  bot.prevAt = now;
  // In a 4-way battle a bot hunts the nearest robot still fighting, not just the
  // player. Otherwise (Training, a lobby bot match) it hunts sprite 10.
  let targetSp = 10;
  if (G.gBattle4 === 1) {
    // Hunt the nearest robot still fighting. This can be the player or another
    // bot, so the bots fight each other and stop when the player is out.
    let bestD = Infinity;
    for (const sp of BATTLE_SPRITES) {
      if (sp === bot.sp || battleRobotOut(sp)) continue;
      // Jitter the distance so low-rank bots do not all lock onto the same nearest
      // target. High ranks stay on the genuinely nearest robot and finish it.
      const d = Math.hypot(sprite(sp).locH - rh, sprite(sp).locV - rv) * (bot.rank < 3 ? 0.75 + Math.random() * 0.5 : 1);
      if (d < bestD) {
        bestD = d;
        targetSp = sp;
      }
    }
    // Its weapons aim at the same robot the AI drives at.
    b.sp2 = targetSp;
  }
  bot.targetSp = targetSp;
  const ph = sprite(targetSp).locH;
  const pv = sprite(targetSp).locV;
  // Track target velocity for predictive aiming (high-rank bots only).
  if (bot.lastTargetSp === targetSp && bot.lastTargetAt > 0) {
    // keep stored
  } else {
    bot.lastTargetH = ph;
    bot.lastTargetV = pv;
    bot.lastTargetAt = now;
    bot.lastTargetSp = targetSp;
  }
  const dt = Math.max(1, now - bot.lastTargetAt);
  const tvx = (ph - bot.lastTargetH) / dt;
  const tvy = (pv - bot.lastTargetV) / dt;
  // Update stored target pos for next frame (use current, not predicted).
  if (now - bot.lastTargetAt >= 16) {
    bot.lastTargetH = ph;
    bot.lastTargetV = pv;
    bot.lastTargetAt = now;
    bot.lastTargetSp = targetSp;
  }
  const pdist = Math.hypot(ph - rh, pv - rv);
  // Target speed (map units per ms) and whether it is cornered/stationary.
  const targetSpeed = Math.hypot(tvx, tvy);
  const stationary = targetSpeed < 0.04;
  const smart = bot.rank >= 3;
  const melee = bot.meleeSlots.length > 0;
  // Line of sight: do not shoot through walls or barriers.
  const lineOfSight = !nav || segmentFree(nav, { h: rh, v: rv }, { h: ph, v: pv }, 0);
  // The laser beam stays on for 1.2 s and follows the chassis rotation. While it is
  // active, keep steering the body onto the target so a near miss can be corrected
  // instead of being locked in at the instant the trigger was pulled.
  const laserActive = bot.rank >= 3 && bot.laserSlots.some((slot) => {
    const ws = weaponState(bot, slot);
    return eq(ws, sym('initshoot')) || eq(ws, sym('shoot'));
  });

  // A disc crosses 10 map pixels per 20 fps tick (200 px/s), so at range it spends a
  // long time in the air. Lead by the actual flight time instead of a fixed 400 ms;
  // the old lead aimed behind a moving opponent, so discs went where it had been.
  let discCharges = 0;
  for (const slot of bot.razorSlots) if (weaponCharges(bot, slot) > 0) discCharges++;
  let spearCharges = 0;
  for (const slot of bot.spearSlots) if (weaponCharges(bot, slot) > 0) spearCharges++;
  // Discs are fast enough to lead at any range. A spear is slow and only spent at close
  // range, so leading it from across the arena just throws the shot away: aim straight
  // until it is close enough to fire.
  const leadAim = smart && !stationary &&
    (discCharges > 0 || (spearCharges > 0 && pdist <= SPEAR_RANGE + 40));
  let aimPh = ph;
  let aimPv = pv;
  if (leadAim) {
    const flightMs = Math.min(bot.rank >= 4 ? 1800 : 1400, pdist * 5);
    const leadScale = bot.rank >= 4 ? 0.95 : 0.8;
    aimPh = ph + tvx * flightMs * leadScale;
    aimPv = pv + tvy * flightMs * leadScale;
    const leadLen = Math.hypot(aimPh - ph, aimPv - pv);
    if (leadLen > 200) {
      const k = 200 / leadLen;
      aimPh = ph + (aimPh - ph) * k;
      aimPv = pv + (aimPv - pv) * k;
    }
  }
  const angleTo = (h: number, v: number) => {
    let d = (Math.atan2(v - rv, h - rh) * 180) / Math.PI - b.angle;
    return (((d + 540) % 360) + 360) % 360 - 180;
  };
  const aimCurrentDiff = angleTo(ph, pv);
  const aimLeadDiff = angleTo(aimPh, aimPv);
  // aimDiff: the angle the body is trying to put on the target. High ranks track the
  // projectile lead when they carry one; instant-hit weapons (laser) aim at the robot.
  const aimDiff = leadAim ? aimLeadDiff : aimCurrentDiff;
  const targetBehind = Math.abs(aimDiff) > 140;
  let cornered = false;
  if (nav) {
    cornered = ph < nav.boundsLeft + 150 || ph > nav.boundsRight - 150 || pv < nav.boundsTop + 150 || pv > nav.boundsBottom - 150;
  } else {
    cornered = ph < 150 || ph > 2250 || pv < 150 || pv > 950;
  }
  const flameOk = bot.rank >= 3 ? (stationary || cornered) : true;

  // The target has crashed: there is nothing to hunt.
  const playerState = sprite(targetSp).getProp('state') as { name?: string } | undefined;
  const playerOut = !!playerState && ['stop', 'broken', 'fall', 'over'].includes(playerState.name ?? '');
  // An immobilized opponent (flat battery or not moving at close range) is finished off:
  // the bot drives right into it and keeps its melee weapons swinging instead of
  // avoiding it, retreating from it or backing off after every bump.
  const bashing = !playerOut && (playerState?.name === 'battery' || robotImmobile(targetSp) || (stationary && pdist < 220));
  if (bashing) {
    bot.retreatUntil = 0;
    bot.escapeUntil = 0;
    bot.escapePendingAt = 0;
  }

  // Detect a circling dance: the bot keeps turning around the player without closing in.
  // Break it by backing away and turning the other way for a random 5-10 seconds.
  if (bot.circleCheckAt === 0) {
    bot.circleCheckAt = now;
    bot.circleAngleStart = b.angle;
    bot.circleDistStart = pdist;
  }
  if (bot.tactic !== 'attack' && bot.rank < 4 && !bashing && bot.chasing && now - bot.circleCheckAt > bot.circleCheckInterval) {
    const angleDelta = (((b.angle - bot.circleAngleStart + 540) % 360) + 360) % 360 - 180;
    const distChange = Math.abs(pdist - bot.circleDistStart);
    if (Math.abs(angleDelta) > 90 && distChange < 40 && bot.escapePendingAt === 0 && now > bot.escapeUntil + 1000) {
      // Start backing up after a random 4-9s, not immediately.
      bot.escapePendingAt = now + 4000 + Math.random() * 5000;
      bot.escapeSide = Math.random() < 0.5 ? -bot.escapeSide : (angleDelta > 0 ? -1 : 1);
    }
    bot.circleCheckAt = now;
    bot.circleCheckInterval = 1600 + Math.floor(Math.random() * 1000);
    bot.circleAngleStart = b.angle;
    bot.circleDistStart = pdist;
  }
  // When the scheduled time arrives, begin a short back-up + turn.
  if (bot.escapePendingAt > 0 && now >= bot.escapePendingAt && bot.rank < 4 && !bashing) {
    bot.escapePendingAt = 0;
    bot.escapeUntil = now + bot.escapeDuration;
  }
  const armourNow = num(pget(ds, 'pansar'));
  // Low armour: retreat for a while instead of staying in the fight.
  // Full-on-attack bots never retreat.
  if (bot.tactic !== 'attack' && armourNow > 0 && armourNow < 25 && bot.retreatUntil === 0 && !bashing) {
    bot.retreatUntil = now + 4000;
    bot.chasing = false;
  }
  if (bot.retreatUntil > 0 && now > bot.retreatUntil) bot.retreatUntil = 0;

  // Corner-camp tactic for a glue + laser build: when the opponent is actively closing
  // and there is a wall at the bot's back, hold the position and let them walk into the
  // glue while the laser burns. If they stop coming, resume the hunt instead of waiting.
  const targetApproaching = targetSpeed < 0.02 ||
    (tvx * (rh - ph) + tvy * (rv - pv)) > -0.1 * targetSpeed * Math.max(1, pdist);
  const botAtWall = nearWall(rh, rv);
  const campWindow = bot.rank >= 4 && bot.glueSlots.length > 0 && bot.laserSlots.length > 0 &&
    armourNow > bot.maxArmour * 0.5 && botAtWall && !playerOut && !bashing && lineOfSight &&
    pdist > 140 && pdist < 480 && targetApproaching;
  if (campWindow && bot.campUntil === 0 && now >= bot.campNextAt) bot.campUntil = now + 3500;
  if ((!campWindow || now > bot.campUntil) && bot.campUntil > 0) {
    bot.campUntil = 0;
    bot.campNextAt = now + 6000;
  }
  const defensiveCamp = campWindow && now < bot.campUntil;

  const holding = b.state?.name === 'slow';
  // Being dragged by an opponent's claw: fire the weapons that do not need aiming.
  const grabbed = b.state?.name === 'fast';
  let goal: Waypoint;
  // High ranks lead a moving target even while driving at it, so the body is already
  // pointed at the intercept point when the disc leaves the launcher.
  const chaseGoal: Waypoint = smart && leadAim && pdist < 430 && lineOfSight &&
    (!nav || segmentFree(nav, { h: rh, v: rv }, { h: aimPh, v: aimPv }))
    ? { h: aimPh, v: aimPv }
    : { h: ph, v: pv };
  if (bot.patrol) {
    if (bot.tactic === 'attack') {
      bot.chasing = !playerOut;
    } else {
      if (!bot.chasing && pdist < DETECT) bot.chasing = true;
      else if (bot.chasing && pdist > LOSE) bot.chasing = false;
      if (playerOut) bot.chasing = false;
    }
    if (!bot.chasing) {
      const wp = bot.patrol[bot.waypoint];
      if (Math.hypot(wp.h - rh, wp.v - rv) < 45) bot.waypoint = (bot.waypoint + 1) % bot.patrol.length;
    }
    // Out of the lane after a chase: come back down to it first (the left opening is
    // clear of the barrier, the right side of the block), then resume the patrol.
    goal = bot.chasing
      ? chaseGoal
      : rv < LANE_V - 80
        ? { h: rh < 1070 ? bot.patrol[0].h : bot.patrol[1].h, v: LANE_V }
        : bot.patrol[bot.waypoint];
  } else {
    // The map-wide searcher: the player is the target wherever they are; with the player
    // out of the game it works through its search waypoints.
    bot.chasing = !playerOut;
    if (bot.chasing) {
      goal = chaseGoal;
    } else {
      const wp = SEARCH[bot.waypoint];
      if (Math.hypot(wp.h - rh, wp.v - rv) < 55) bot.waypoint = (bot.waypoint + 1) % SEARCH.length;
      goal = SEARCH[bot.waypoint];
    }
  }
  if (defensiveCamp && !holding) goal = { h: rh, v: rv };

  // When the claw has grabbed the opponent, stop hunting the player (who is now being
  // dragged) and drag them into the nearest hazard (spike trap, then the pit, then the
  // fire pit) instead of holding still.
  if (holding) {
    bot.chasing = true;
    const gm = currentMap();
    const hazards: Waypoint[] = [];
    for (const t of gm.traps) hazards.push({ h: (t.left + t.right) / 2, v: (t.top + t.bottom) / 2 });
    if (gm.pit) hazards.push({ h: (gm.pit.left + gm.pit.right) / 2, v: (gm.pit.top + gm.pit.bottom) / 2 });
    if (gm.firePit) hazards.push({ h: gm.firePit.h, v: gm.firePit.v });
    if (hazards.length) {
      let best = hazards[0];
      let bestD = Infinity;
      for (const hz of hazards) {
        const d = Math.hypot(hz.h - rh, hz.v - rv);
        if (d < bestD) { bestD = d; best = hz; }
      }
      goal = best;
    }
  }

  // Route around the map's walls and fences rather than steering straight at the goal:
  // a player on the other side of a barrier is reached by driving around it, not by
  // pushing into it until the stuck probe backs the robot off.
  // Human-like players: adaptive playstyle and tricks.
  // Adaptive-tactic bots also use these tricks.
  if (bot.human || bot.tactic === 'adaptive') {
    const energy = num(pget(ds, 'energy'));
    const armour = num(pget(ds, 'pansar'));
    // Start dropping all nails in one place when close to the opponent.
    if (bot.hasNails && pdist < 90 && !bot.droppingNails) {
      bot.droppingNails = true;
      bot.dropUntil = now + 900;
    }
    if (bot.droppingNails) {
      if (now > bot.dropUntil) bot.droppingNails = false;
      else goal = { h: rh, v: rv };
    }
    // Low health: retreat for a few seconds instead of chasing forever. The timed
    // retreat below drives back to the start and then the bot returns to the fight.
    if (armour > 0 && armour < 30 && bot.chasing && bot.retreatUntil === 0 && !bashing) {
      bot.retreatUntil = now + 4000;
      bot.chasing = false;
    }
    // Keep energy for the trick: prefer turning keys (they push forward for free).
  }

  if (bot.retreatUntil > 0) {
    goal = { h: bot.start.h, v: bot.start.v };
    bot.chasing = false;
  }
  const other = otherRobot(bot, rh, rv);
  // Just bumped another robot: drive out of the clinch for a moment. Both bots
  // otherwise keep ramming each other and neither can turn away. A bot bashing its
  // target stays in there and keeps hitting it.
  if (other && !bashing && other.d < BOT_SIZE + 24 && now - bot.lastBump < 1500) {
    const ax = rh - other.h;
    const av = rv - other.v;
    const len = Math.hypot(ax, av) || 1;
    goal = { h: rh + (ax / len) * 220, v: rv + (av / len) * 220 };
  }
  const steer = routePoint(bot, rh, rv, goal, now);
  const dx = steer.h - rh;
  const dy = steer.v - rv;
  let want = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;

  // The other robot is in the way: turn out around it instead of driving into it.
  // A melee bot going for its target, or any bot finishing an immobilized one, does
  // not steer around it: it drives straight in.
  const goIn = !!other && other.sp === targetSp && (melee || bashing);
  if (other && !goIn) {
    const towards = ((Math.atan2(other.v - rv, other.h - rh) * 180) / Math.PI + 360) % 360;
    const away = (((towards - b.angle + 540) % 360) + 360) % 360 - 180;
    if (other.d < AVOID && Math.abs(away) < 70) {
      want = (towards + (away >= 0 ? -90 : 90) + 360) % 360;
    }
    // Head-on with another robot and almost touching: back off for a moment, or
    // the two push into each other and neither can turn away.
    if (other.d < BOT_SIZE + 10 && Math.abs(away) < 55 && now - bot.lastBump > 900) {
      bot.detourUntil = now + 500 + Math.floor(Math.random() * 400);
      bot.detourSide = -bot.detourSide;
      bot.lastBump = now;
    }
  }

  // Randomness keeps low-rank bots from acting in sync. +++ and higher steer at the
  // route instead of jittering, which used to swing them into pits and off edges.
  if (bot.rank < 3 && bot.tactic !== 'attack' && bot.chasing && Math.random() < 0.12) {
    want = (want + (Math.random() < 0.5 ? -55 : 55) + 360) % 360;
  }

  const targetHeading = ((Math.atan2(pv - rv, ph - rh) * 180) / Math.PI + 360) % 360;
  // A live laser beam follows the body: point the chassis straight at the target until
  // the beam expires, so a shot that started slightly off can be walked onto them. A
  // camped bot also faces the approach while holding its ground.
  if (laserActive || defensiveCamp) want = targetHeading;

  // A razor disc or spear coming at the bot: step off its line. safeHeading keeps the
  // sidestep on the floor and out of solids (and floor hazards) for every rank.
  const dodge = !holding ? dodgePoint(rh, rv, bot.sp) : null;
  const dodging = !!dodge;
  if (dodge) want = ((Math.atan2(dodge.v - rv, dodge.h - rh) * 180) / Math.PI + 360) % 360;

  // Never drive a high-rank bot's centre into a wall, pit, trap or off the floor. This
  // guards the final heading after avoidance and detours, not the A* route itself.
  let headingSafe = true;
  // A claw robot dragging its opponent is deliberately driving them onto a hazard, so
  // the hazard guard must not veto that goal.
  if ((bot.rank >= 3 || dodging) && !holding) {
    const safe = safeHeading(rh, rv, want);
    if (laserActive) {
      // The beam is on: keep the body aimed at the target even when the floor beyond
      // it is blocked. Only gate the throttle; the guard must not rotate the chassis
      // away from the ray's target while it is burning.
      headingSafe = safe.safe && Math.abs(safe.angle - want) < 0.5;
    } else {
      want = safe.angle;
      headingSafe = safe.safe;
    }
  }

  let diff = want - b.angle;
  diff = (((diff + 540) % 360) + 360) % 360 - 180;

  const keys = ['0', '0', '0', '0', '0', '0', '0', '0'];
  // Arcs toward the target: turn while driving, straighten when nearly on course.
  // While the beam is active and the target is well off the nose, turn on the spot
  // instead of driving an arc: driving would sweep the ray away from them.
  const laserTracking = laserActive && Math.abs(aimCurrentDiff) > 20;
  const driving = headingSafe && Math.abs(diff) < 45 && !laserTracking && (!defensiveCamp || dodging);
  // High ranks need a tight dead zone: a laser ray is only a few degrees wide, so
  // stopping the turn at 18 degrees off the target guarantees a miss.
  const turnDeadzone = bot.rank >= 3 ? (laserActive ? 1 : 3) : 18;
  const goalDist = Math.hypot(goal.h - rh, goal.v - rv);
  // Behind a wall the direct line is blocked even when the player is close: keep driving
  // until the route has taken the robot around it.
  const gm = currentMap();
  // Reversing is only safe when there is floor behind the robot: the old detours could
  // back a bot straight into a pit while turning away from a wall.
  const rearSafe = !nav || bot.rank < 3 ||
    !solidAt(nav, rh - Math.cos((b.angle * Math.PI) / 180) * 80, rv - Math.sin((b.angle * Math.PI) / 180) * 80, NAV_CLEARANCE);
  const opponentOnHazard = holding && (
    gm.traps.some((t) => ph >= t.left && ph <= t.right && pv >= t.top && pv <= t.bottom) ||
    (gm.pit !== null && ph >= gm.pit.left && ph <= gm.pit.right && pv >= gm.pit.top && pv <= gm.pit.bottom)
  );
  const blocked = !!nav && bot.chasing && !segmentFree(nav, { h: rh, v: rv }, goal);
  const closeEnough = holding
    ? opponentOnHazard
    : (bot.chasing ? ((melee || bashing) ? false : pdist <= 45) && !blocked : goalDist <= 35);
  const lowBattery = (bot.human || bot.tactic === 'adaptive') && num(pget(ds, 'energy')) < 30;
  // Glue is a defensive drop, not a ramming tool. Laying it while stopped (or while
  // driving at the target) just leaves the puddle under the bot itself, so a high-rank
  // bot only uses it while genuinely moving away and leaving it behind for a chaser.
  const movingAway = bot.selfSpeed >= GLUE_MIN_SPEED && pdist < 520 &&
    (selfVH * (rh - ph) + selfVV * (rv - pv)) > 0.25 * bot.selfSpeed * Math.max(1, pdist);
  // The other half of the glue tactic: a corner camp. With a laser to punish the
  // approach and enough armour to survive a rush, a puddle under a stationary bot at a
  // wall turns the opponent's closing move into a slow, easy target. Never do this in
  // the open or with the target already on top of the bot, where it only traps itself.
  const glueCamp = bot.rank >= 3 && bot.glueSlots.length > 0 && bot.laserSlots.length > 0 &&
    botAtWall && bot.selfSpeed < GLUE_MIN_SPEED && Math.abs(aimCurrentDiff) < 60 &&
    pdist > 120 && pdist < 460 && lineOfSight && num(pget(ds, 'pansar')) > bot.maxArmour * 0.4;
  // A moving drop can be refreshed after a few seconds; a camp drop stays put, so it
  // only refreshes once the bot has actually left that spot.
  const glueFresh = Math.hypot(rh - bot.glueDropH, rv - bot.glueDropV) > 120 ||
    (now - bot.glueDropAt > 7000 && bot.selfSpeed >= GLUE_MIN_SPEED);
  const glueOk = bot.rank < 3 ||
    (glueFresh && ((driving && !closeEnough && movingAway) || glueCamp));
  // Prioritize fighting with the front: always turn to face the target head-on, even
  // when back weapons are mounted, instead of swinging the back toward it.
  const turnDiff = diff;
  if (turnDiff > turnDeadzone) keys[1] = '1';
  else if (turnDiff < -turnDeadzone) keys[0] = '1';
  if (bot.human && lowBattery) {
    // Trick: pushing left+right moves forward without spending battery.
    if (Math.abs(diff) <= turnDeadzone && driving && !closeEnough) {
      keys[0] = '1';
      keys[1] = '1';
    }
  } else if (driving && (!closeEnough || dodging)) {
    keys[2] = '1';
  }

  // Blocked by a wall or a barrier while driving: back off and turn for a moment.
  if (now - bot.lastProbeAt > 500 + Math.floor(Math.random() * 400)) {
    const moved = Math.hypot(rh - bot.probeH, rv - bot.probeV);
    if (bot.probeDriving && driving && keys[2] === '1' && moved < 12 && !bashing) {
      bot.detourUntil = now + 1500 + Math.floor(Math.random() * 800);
      bot.detourSide = -bot.detourSide;
    }
    bot.lastProbeAt = now;
    bot.probeH = rh;
    bot.probeV = rv;
    bot.probeDriving = driving;
  }
  if (now < bot.detourUntil && !dodging && !(bashing && pdist < 180)) {
    // Reverse and turn: forward and both turn keys off, or the push into the wall
    // stays on and it never gets free. The side alternates, so a corner can't hold it.
    keys[0] = '0';
    keys[2] = '0';
    keys[bot.detourSide > 0 ? 1 : 0] = '1';
    keys[3] = rearSafe ? '1' : '0';
  }

  // Break a circling dance: back up and turn the opposite way for a random 5-10s.
  if (now < bot.escapeUntil && !dodging && !bashing) {
    keys[0] = '0';
    keys[1] = '0';
    keys[2] = '0';
    keys[3] = rearSafe ? '1' : '0';
    if (bot.escapeSide > 0) keys[1] = '1';
    else keys[0] = '1';
  }

  // Shots come in bursts, aimed forward: the behavior fires when a weapon key goes
  // from 0 to 1, so the burst toggles the three weapon keys. The claw is a hold
  // weapon, so its slot is kept pressed continuously while in range to give it
  // time to close and grab the opponent (toggling would release it too soon).
  // aimDiff/targetBehind already computed above; reuse them.
  // Aggression mode: healthy robots (high armour) fire from further away.
  // Full-on-attack bots fire from further away.
  const fireRange = bot.tactic === 'attack' ? 300 : (num(pget(ds, 'pansar')) > 80 ? 220 : FIRE);
  const inRange = bot.armed && bot.chasing && pdist < fireRange && lineOfSight;
  const batteryOk = num(pget(ds, 'energy')) > 0;
  // A ray or disc only hits if the body is pointed almost exactly at it. The old 30
  // degree gate fired the laser whenever the target was roughly in front, which is why
  // even a stationary robot was missed at range.
  const aimTolerance = (radius: number, min: number, max: number) =>
    Math.max(min, Math.min(max, (Math.atan2(radius, Math.max(40, pdist)) * 180) / Math.PI));
  const projectileTol = aimTolerance(34, 4, 14);
  // While the EMP effect is running the target is disabled or scrambled, so the discs
  // can be unloaded with a little more margin instead of waiting for a perfect line.
  const discTol = aimTolerance(38, 4, 15) + (bot.empActiveUntil > now ? 4 : 0);
  const laserTol = aimTolerance(26, 3, 10);
  // EMP first: it is not directional, so it fires even when mounted at the back and
  // the target is in front. While it is available no discs are spent; once it goes
  // off, the discs are unloaded into the disabled/scrambled target.
  const empSlot = bot.empSlots.find((slot) => slot >= 0 && slot < 3 && weaponCharges(bot, slot) > 0);
  const empPending = bot.rank >= 3 && bot.armed && bot.chasing && !playerOut &&
    pdist < EMP_RANGE && now >= bot.empNextAt && empSlot !== undefined;
  if (empPending && empSlot !== undefined && batteryOk) {
    keys[4 + empSlot] = '1';
    bot.empNextAt = now + 11000;
    bot.empActiveUntil = now + 10000;
  }
    if (bot.droppingNails && batteryOk) {
    // Drop all nails in one place: toggle the weapon keys rapidly.
    if (now - bot.lastBurst > 120) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (bot.firing) keys[4] = keys[5] = keys[6] = '1';
  } else if (holding && batteryOk) {
    // Dragging: keep the claw pressed until the opponent is on a hazard, then let go so
    // they are dropped there. While dragging, also unleash the other weapons that do not
    // need aiming (spear gun, flame thrower, remote charges, glue/oil/nail spreaders) to
    // do quick damage and slow the dragged opponent down.
    if (!opponentOnHazard) {
      for (const slot of bot.clawSlots) {
        if (slot >= 0 && slot < 3) keys[4 + slot] = '1';
      }
    }
    // Rapidly toggle the burst weapons so they keep firing while dragging.
    if (now - bot.lastBurst > 120) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (bot.firing) {
      for (let slot = 0; slot < 3; slot++) {
        if (bot.holdSlots.includes(slot)) continue;
        if (bot.cloakSlots.includes(slot)) continue;
        if (bot.miniGunSlots.includes(slot)) continue;
        if (bot.clawSlots.includes(slot)) continue;
        if (bot.razorSlots.includes(slot)) continue;
        if (bot.flameSlots.includes(slot) && !flameOk) continue;
        if (bot.glueSlots.includes(slot) && bot.rank >= 3) continue;
        // Reserve the last spear unless it is a killing shot.
        if (bot.spearSlots.includes(slot)) {
          try {
            const wbeh = sprite(bot.sp + 2 + slot).scriptInstanceList[0] as { amLeft?: string };
            if (wbeh?.amLeft) {
              const ammo = Number(rocket_decrypt(wbeh.amLeft));
              const spearDamage = Number(pget(pget(G.gPartDescription as LPropList, 'v24') as LValue, 'skada')) || 10;
              const targetArmor = num(pget(sprite(targetSp).behavior(RobotBehavior)?.damageStatus, 'pansar'));
              if (ammo <= 1 && targetArmor > spearDamage) continue;
            }
          } catch { /* ignore */ }
        }
        if (bot.glueSlots.includes(slot)) {
          bot.glueDropH = rh;
          bot.glueDropV = rv;
          bot.glueDropAt = now;
        }
        keys[4 + slot] = '1';
      }
    }
  } else if (grabbed && batteryOk) {
    // Grabbed by a claw: unleash the weapons that do not require aiming (spear gun,
    // flame thrower, remote charges, glue/oil/nail spreaders) for quick damage and to
    // slow the opponent down, regardless of aim or range.
    if (now - bot.lastBurst > 120) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (bot.firing) {
      for (let slot = 0; slot < 3; slot++) {
        if (bot.holdSlots.includes(slot)) continue;
        if (bot.cloakSlots.includes(slot)) continue;
        if (bot.miniGunSlots.includes(slot)) continue;
        if (bot.razorSlots.includes(slot)) continue;
        if (bot.flameSlots.includes(slot) && !flameOk) continue;
        if (bot.glueSlots.includes(slot) && !glueOk) continue;
        if (bot.spearSlots.includes(slot)) {
          try {
            const wbeh = sprite(bot.sp + 2 + slot).scriptInstanceList[0] as { amLeft?: string };
            if (wbeh?.amLeft) {
              const ammo = Number(rocket_decrypt(wbeh.amLeft));
              const spearDamage = Number(pget(pget(G.gPartDescription as LPropList, 'v24') as LValue, 'skada')) || 10;
              const targetArmor = num(pget(sprite(targetSp).behavior(RobotBehavior)?.damageStatus, 'pansar'));
              if (ammo <= 1 && targetArmor > spearDamage) continue;
            }
          } catch { /* ignore */ }
        }
        if (bot.glueSlots.includes(slot)) {
          bot.glueDropH = rh;
          bot.glueDropV = rv;
          bot.glueDropAt = now;
        }
        keys[4 + slot] = '1';
      }
    }
  } else if (inRange && batteryOk) {
    // Normal weapons fire in bursts; razor discs fire as fast as possible (rapid spam).
    if (now - bot.lastBurst > BURST_MS) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (now - bot.lastRazorBurst > 80) {
      bot.razorFiring = !bot.razorFiring;
      bot.lastRazorBurst = now;
    }
    if (bot.firing) {
      // Front-mounted weapons fire when the target is in front; back-mounted ones
      // only when the target is behind, so ammo is not wasted.
      for (let slot = 0; slot < 3; slot++) {
        if (bot.razorSlots.includes(slot)) continue;
        if (bot.flameSlots.includes(slot)) continue;
        if (bot.holdSlots.includes(slot)) continue;
        if (bot.cloakSlots.includes(slot)) continue;
        if (bot.miniGunSlots.includes(slot)) continue;
        if (bot.empSlots.includes(slot) && bot.rank >= 3) continue;
        if (bot.glueSlots.includes(slot) && bot.rank >= 3) continue;
        const isBack = bot.backSlots.includes(slot);
        if (isBack && !targetBehind) continue;
        if (!isBack && targetBehind) continue;
        // A spear is a slow projectile: high ranks close the distance before spending
        // one, instead of guessing at a lead from long range.
        if (bot.spearSlots.includes(slot) && bot.rank >= 3 && pdist > SPEAR_RANGE) continue;
        if (bot.rank >= 3) {
          const isLaser = bot.laserSlots.includes(slot);
          if (isLaser || bot.spearSlots.includes(slot)) {
            const err = isLaser ? aimCurrentDiff : aimLeadDiff;
            const tol = isLaser ? laserTol : projectileTol;
            const onTarget = isBack ? 180 - Math.abs(err) <= tol : Math.abs(err) <= tol;
            if (!onTarget) continue;
          }
        } else if (!isBack && Math.abs(aimCurrentDiff) >= 30) {
          continue;
        }
        // Spear gun: keep the last spear for a killing shot.
        if (bot.spearSlots.includes(slot)) {
          try {
            const wbeh = sprite(bot.sp + 2 + slot).scriptInstanceList[0] as { amLeft?: string };
            if (wbeh?.amLeft) {
              const ammo = Number(rocket_decrypt(wbeh.amLeft));
              // spear damage per shot
              const spearDamage = Number(pget(pget(G.gPartDescription as LPropList, 'v24') as LValue, 'skada')) || 10;
              const targetArmor = num(pget(sprite(targetSp).behavior(RobotBehavior)?.damageStatus, 'pansar'));
              if (ammo <= 1 && targetArmor > spearDamage) {
                // reserve last spear: skip firing this slot
                continue;
              }
            }
          } catch { /* ignore */ }
        }
        if (bot.glueSlots.includes(slot)) {
          bot.glueDropH = rh;
          bot.glueDropV = rv;
          bot.glueDropAt = now;
        }
        keys[4 + slot] = '1';
      }
    }
    // Razor discs: spam as fast as possible. Rear discs can fire while driving by,
    // so they trigger once the target is to the side or behind (not only directly behind).
    if (bot.razorFiring && !empPending) {
      for (const slot of bot.razorSlots) {
        if (slot < 0 || slot >= 3) continue;
        const isBack = bot.backSlots.includes(slot);
        if (bot.rank >= 3) {
          const err = Math.abs(aimLeadDiff);
          const onTarget = isBack ? 180 - err <= discTol : err <= discTol;
          if (!onTarget) continue;
        } else {
          if (isBack && Math.abs(aimDiff) <= 90) continue;
          if (!isBack && targetBehind) continue;
          if (!isBack && Math.abs(aimCurrentDiff) >= 30) continue;
        }
        keys[4 + slot] = '1';
      }
    }
    // Flame thrower: rapid fire only when the opponent is stationary or cornered.
    if (flameOk) {
      if (now - bot.lastFlameBurst > 80) {
        bot.flameFiring = !bot.flameFiring;
        bot.lastFlameBurst = now;
      }
    } else {
      bot.flameFiring = false;
    }
    if (bot.flameFiring) {
      for (const slot of bot.flameSlots) {
        if (slot < 0 || slot >= 3) continue;
        const isBack = bot.backSlots.includes(slot);
        if (isBack && !targetBehind) continue;
        if (!isBack && targetBehind) continue;
        if (bot.rank < 3 && !isBack && Math.abs(aimCurrentDiff) >= 30) continue;
        keys[4 + slot] = '1';
      }
    }
    // Keep the claw slot pressed continuously (overrides the burst's off phase).
    for (const slot of bot.clawSlots) {
      if (slot >= 0 && slot < 3) keys[4 + slot] = '1';
    }
  } else {
    bot.firing = false;
    bot.razorFiring = false;
    bot.flameFiring = false;
  }

  // Hold weapons (saw/drill/rolling pin): keep them on for the whole battle instead of
  // toggling each burst, so the saw stays spinning until the battle is over. They are
  // never turned off once the battle has started.
  if (batteryOk) {
    for (const slot of bot.holdSlots) {
      if (slot < 0 || slot >= 3) continue;
      keys[4 + slot] = '1';
    }
  }

  // Mini-gun: it must be held to spin up, and only fires once at full speed. Keep it
  // pressed from long range while the target is in the gun's line and nothing blocks
  // the shot; release it when the line closes or the target leaves the gun's aim.
  if (batteryOk) {
    for (const slot of bot.miniGunSlots) {
      if (slot < 0 || slot >= 3) continue;
      const isBack = bot.backSlots.includes(slot);
      const aimed = bot.rank >= 3
        ? (isBack ? 180 - Math.abs(aimLeadDiff) : Math.abs(aimLeadDiff)) <= Math.max(5, projectileTol)
        : isBack ? targetBehind : !targetBehind && Math.abs(aimDiff) < 25;
      const hold = lineOfSight && aimed && bot.chasing;
      keys[4 + slot] = hold ? '1' : '0';
    }
  }

  // Cloaking device: a press toggles it, so press once and then keep the key up. It is
  // on for the rest of the battle, so the bot goes invisible first and then attacks.
  if (batteryOk && bot.cloakSlots.length) {
    for (const slot of bot.cloakSlots) {
      if (slot < 0 || slot >= 3) continue;
      keys[4 + slot] = bot.cloakActivated ? '0' : '1';
    }
    bot.cloakActivated = true;
  }

  // Glue does not need line of sight: it is dropped under the bot, not fired at the
  // target. Keep it outside the in-range loop so a high-rank retreating/camping bot can
  // leave a puddle behind even when the opponent is around a corner.
  if (bot.rank >= 3 && batteryOk && glueOk && !holding && !grabbed) {
    if (now - bot.lastGlueBurst > BURST_MS) {
      bot.glueFiring = !bot.glueFiring;
      bot.lastGlueBurst = now;
    }
    if (bot.glueFiring) {
      for (const slot of bot.glueSlots) {
        if (slot < 0 || slot >= 3) continue;
        bot.glueDropH = rh;
        bot.glueDropV = rv;
        bot.glueDropAt = now;
        keys[4 + slot] = '1';
      }
    }
  } else {
    bot.glueFiring = false;
  }

  const map = keys.join('');
  if (map !== bot.lastMap) {
    sendSprite(bot.sp, sym('keyPressed'), map, 0);
    bot.lastMap = map;
  }
}

/** Wrecked: clear the smoke, rebuild the robot's paint, and send it out again. */
function respawn(bot: HouseBot, b: RobotBehavior) {
  const marker = sprite(bot.sp);
  marker.locH = bot.start.h;
  marker.locV = bot.start.v;
  const w = G.world as Shockwave3dMember | undefined;
  if (w) {
    if (w.model('blacksmoke')) w.deleteModel('blacksmoke');
    if (w.modelResource('blacksmoke')) w.deleteModelResource('blacksmoke');
  }
  b.InitRobot();
  sendSprite(bot.sp, sym('setrob'), robotUnits(bot.start.h, bot.start.v), 0);
  marker.locH = bot.start.h;
  marker.locV = bot.start.v;
  pset(b.damageStatus, 'pansar', bot.maxArmour);
  pset(b.damageStatus, 'energy', 100);
  // A fresh robot's cloak is off again: press it once more.
  bot.cloakActivated = false;
  bot.deadUntil = 0;
  bot.retreatUntil = 0;
  bot.escapeUntil = 0;
  bot.escapePendingAt = 0;
  bot.circleCheckAt = 0;
  bot.circleCheckInterval = 1600 + Math.floor(Math.random() * 1000);
  bot.circleAngleStart = 0;
  bot.circleDistStart = 0;
  bot.escapeDuration = 900 + Math.floor(Math.random() * 700);
  bot.waypoint = 0;
  bot.chasing = false;
  bot.firing = false;
  bot.lastMap = '';
  bot.detourUntil = 0;
  bot.lastProbeAt = the.milliSeconds;
  bot.probeH = bot.start.h;
  bot.probeV = bot.start.v;
  bot.probeDriving = false;
  bot.path = null;
  bot.pathIndex = 0;
  bot.pathGoal = { h: bot.start.h, v: bot.start.v };
  bot.pathAt = 0;
  bot.prevH = bot.start.h;
  bot.prevV = bot.start.v;
  bot.prevAt = the.milliSeconds;
  bot.selfSpeed = 0;
  bot.glueDropH = bot.start.h;
  bot.glueDropV = bot.start.v;
  bot.glueDropAt = 0;
  bot.glueFiring = false;
  bot.lastGlueBurst = 0;
  bot.campUntil = 0;
  bot.campNextAt = 0;
}
