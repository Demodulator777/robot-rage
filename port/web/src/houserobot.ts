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
import { lobbyBotFromOpponent } from './lobbybots';
import { ARENA_LAYOUT, mapExtents, type GameMap } from './mapdata';
import { RobotBehavior } from './movies/arena104/s003-robot-behavior';
import { initWeapons, initWheels } from './movies/arena104/s006-arena-3d';
import { BuildRobot } from './movies/robotwars/s006-3d-scripts';
import { eq } from './movies/arena104/weapon-util';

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
const BURST_MS = 700;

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

/**
 * Is a point solid for a robot centre? The clearance is the robot's own half-size, so a
 * route never runs along a wall or a fence. pad 0 is the bare geometry, used to escape a
 * start cell that touches a solid's clearance ring.
 */
function solidAt(g: NavGrid, h: number, v: number, pad = NAV_CLEARANCE): boolean {
  if (h < g.boundsLeft + 6 || h > g.boundsRight - 6 || v < g.boundsTop + 6 || v > g.boundsBottom - 6) return true;
  for (const w of g.data.walls) {
    if (h > w.left - pad && h < w.right + pad && v > w.top - pad && v < w.bottom + pad) return true;
  }
  for (const f of g.data.fences) {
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
function nearestFreeCell(g: NavGrid, h: number, v: number): NavCell | null {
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
        if (g.blocked[j * g.cols + i]) continue;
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

/** A* over the map's collision pixels; returns a smoothed route, or null if none. */
function findPath(g: NavGrid, from: Waypoint, to: Waypoint): Waypoint[] | null {
  const start = nearestFreeCell(g, from.h, from.v);
  const goal = nearestFreeCell(g, to.h, to.v);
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
        if (g.blocked[j * g.cols + i]) continue;
        // Don't cut a diagonal between two solids.
        if (di !== 0 && dj !== 0 && (g.blocked[cj * g.cols + i] || g.blocked[j * g.cols + ci])) continue;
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
  if (!bot.path || bot.path.length === 0) return goal;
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

/** One house robot: where it lives, and its AI's own state. */
interface HouseBot {
  /** The sprite channel its marker, behavior and (when armed) weapons live on. */
  sp: number;
  /** Its 3D group in the world, and the global that holds it. */
  group: string;
  global: 'gRobot2' | 'gRobot3';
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
  hasNails: boolean;
  droppingNails: boolean;
  dropUntil: number;

  /** Training's house robots come back after a wreck; a match-ending lobby bot does not. */
  respawnAfterDeath: boolean;
  deadUntil: number;
  waypoint: number;
  chasing: boolean;
  firing: boolean;
  lastMap: string;
  lastBurst: number;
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

function makeBot(sp: number, group: string, global: 'gRobot2' | 'gRobot3', start: Waypoint, patrol: Waypoint[] | null, maxArmour: number, armed: boolean, clawSlots: number[] = [], respawnAfterDeath = true, human = false, hasNails = false): HouseBot {
  return {
    sp,
    group,
    global,
    start,
    maxArmour,
    patrol,
    armed,
        clawSlots,
    respawnAfterDeath,
    human,
    hasNails,
    droppingNails: false,
    dropUntil: 0,
    deadUntil: 0,
    waypoint: 0,
    chasing: false,
    firing: false,
    lastMap: '',
    lastBurst: 0,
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
  };
}

/** Build the house robots for Training on the custom map (called from BuildRobots). */
export function buildHouseRobot() {
  if (!G.gCustomMap) return;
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
    makeBot(20, 'robot2', 'gRobot2', PATROL[0], PATROL, armour, true, clawSlots),
    makeBot(30, 'robot3', 'gRobot3', HUNTER_START, null, armour, true, clawSlots),
  ];

  for (const bot of bots) {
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

  // Fresh start: the first waypoint, facing along its route, full armour.
  behavior.InitRobot();
  sendSprite(bot.sp, sym('setrob'), robotUnits(bot.start.h, bot.start.v), 0);
  pset(behavior.damageStatus, 'pansar', bot.maxArmour);
  pset(behavior.damageStatus, 'energy', 100);
  bot.deadUntil = 0;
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
}

/** One AI step per house robot: called from Training's idle frames. */
export function updateHouseRobot() {
  if (G.gHouseRobot !== 1 || !G.gCustomMap) return;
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
  bots = [makeBot(20, 'robot2', 'gRobot2', start, null, armour, true, clawSlotsOf(rd), false, human, hasNails)];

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
  step(bots[0]);
}

export function clearLobbyBot() {
  G.gLobbyBot = 0;
  bots = [];
  nav = null;
}

/** The robot markers are this wide (map pixels), as rob2's matte is. */
const BOT_WIDTH = 33;
/** Within this range (map pixels) a robot steers around the other one. */
const AVOID = 80;
/** States in which a robot is not driving and must not be shoved around. */
const OUT_OF_PLAY = ['init', 'stop', 'fall', 'broken', 'over'];

/** Where the other house robot is, in map pixels, or null when it is not in the game. */
function otherRobot(bot: HouseBot): Waypoint | null {
  const other = bots.find((b) => b !== bot);
  const o = other && sprite(other.sp).behavior(RobotBehavior);
  if (!o || !o.state || OUT_OF_PLAY.includes(o.state.name ?? '')) return null;
  return { h: 1200 + o.x / 4, v: 200 + o.y / 4 };
}

/**
 * The two house robots are a match's two robots as far as their own behavior goes, but a
 * match's frame script is what keeps the two apart (`sprite a intersects b` plus the hit
 * impulses), and that only tests the player against an opponent. Nothing else checks them
 * against each other, so they would drive through: separate them here, each frame they
 * touch, and take the closing speed out of their velocities.
 */
function separateBots() {
  if (bots.length < 2) return;
  const sa = sprite(bots[0].sp);
  const sb = sprite(bots[1].sp);
  const ba = sa.behavior(RobotBehavior);
  const bb = sb.behavior(RobotBehavior);
  if (!ba || !bb || !ba.state || !bb.state) return;
  if (OUT_OF_PLAY.includes(ba.state.name ?? '') || OUT_OF_PLAY.includes(bb.state.name ?? '')) return;
  if (!intersects(sa, sb)) return;

  // The line between their centres, in map pixels (the behavior's x/y are 4x these).
  let nx = sb.locH - sa.locH;
  let ny = sb.locV - sa.locV;
  let d = Math.hypot(nx, ny);
  if (d === 0) {
    // Exactly on top of each other: any direction will do.
    nx = 1;
    ny = 0;
    d = 1;
  }
  nx /= d;
  ny /= d;

  // Half of what they overlap, so the two are clear of each other next frame.
  const each = Math.max(0, (BOT_WIDTH - d) / 2) + 0.5;
  ba.x = ba.x + nx * each * 4;
  ba.y = ba.y + ny * each * 4;
  bb.x = bb.x - nx * each * 4;
  bb.y = bb.y - ny * each * 4;
  // A robot that the other one (or the player) has just run into is rolled back to its
  // last frame's place by its hit handler; move that place too, or the push is undone.
  ba.lastx = ba.x;
  ba.lasty = ba.y;
  bb.lastx = bb.x;
  bb.lasty = bb.y;

  // Their velocities along that line: when they are closing, bounce them apart.
  const closing = (bb.dx - ba.dx) * nx + (bb.dy - ba.dy) * ny;
  if (closing < 0) {
    const kick = -closing / 2 + 0.5;
    ba.dx = ba.dx - nx * kick;
    ba.dy = ba.dy - ny * kick;
    bb.dx = bb.dx + nx * kick;
    bb.dy = bb.dy + ny * kick;
  }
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
  // A house robot that ran flat would sit still for good: keep it charged.
  if (num(pget(ds, 'energy')) < 20) pset(ds, 'energy', 100);

  const rh = 1200 + b.x / 4;
  const rv = 200 + b.y / 4;
  const ph = sprite(10).locH;
  const pv = sprite(10).locV;
  const pdist = Math.hypot(ph - rh, pv - rv);

  // The player has crashed: there is nothing to hunt.
  const playerState = sprite(10).getProp('state') as { name?: string } | undefined;
  const playerOut = !!playerState && ['stop', 'broken', 'fall', 'over'].includes(playerState.name ?? '');

  const holding = b.state?.name === 'slow';
  let goal: Waypoint;
  if (bot.patrol) {
    if (!bot.chasing && pdist < DETECT) bot.chasing = true;
    else if (bot.chasing && pdist > LOSE) bot.chasing = false;
    if (playerOut) bot.chasing = false;
    if (!bot.chasing) {
      const wp = bot.patrol[bot.waypoint];
      if (Math.hypot(wp.h - rh, wp.v - rv) < 45) bot.waypoint = (bot.waypoint + 1) % bot.patrol.length;
    }
    // Out of the lane after a chase: come back down to it first (the left opening is
    // clear of the barrier, the right side of the block), then resume the patrol.
    goal = bot.chasing
      ? { h: ph, v: pv }
      : rv < LANE_V - 80
        ? { h: rh < 1070 ? bot.patrol[0].h : bot.patrol[1].h, v: LANE_V }
        : bot.patrol[bot.waypoint];
  } else {
    // The map-wide searcher: the player is the target wherever they are; with the player
    // out of the game it works through its search waypoints.
    bot.chasing = !playerOut;
    if (bot.chasing) {
      goal = { h: ph, v: pv };
    } else {
      const wp = SEARCH[bot.waypoint];
      if (Math.hypot(wp.h - rh, wp.v - rv) < 55) bot.waypoint = (bot.waypoint + 1) % SEARCH.length;
      goal = SEARCH[bot.waypoint];
    }
  }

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
  if (bot.human) {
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
    // Low health: retreat instead of chase.
    if (armour < 30 && bot.chasing) {
      goal = { h: bot.start.h, v: bot.start.v };
      bot.chasing = false;
    }
    // Keep energy for the trick: prefer turning keys (they push forward for free).
  }

  const steer = routePoint(bot, rh, rv, goal, now);
  const dx = steer.h - rh;
  const dy = steer.v - rv;
  let want = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;

  // The other house robot is in the way: turn out around it instead of driving into it
  // (both hunt the player, so they constantly meet on the way).
  const other = otherRobot(bot);
  if (other) {
    const towards = ((Math.atan2(other.v - rv, other.h - rh) * 180) / Math.PI + 360) % 360;
    const away = (((towards - b.angle + 540) % 360) + 360) % 360 - 180;
    if (Math.hypot(other.h - rh, other.v - rv) < AVOID && Math.abs(away) < 70) {
      want = (towards + (away >= 0 ? -90 : 90) + 360) % 360;
    }
  }

  let diff = want - b.angle;
  diff = (((diff + 540) % 360) + 360) % 360 - 180;

  const keys = ['0', '0', '0', '0', '0', '0', '0', '0'];
  // Arcs toward the target: turn while driving, straighten when nearly on course.
  const driving = Math.abs(diff) < 45;
  const goalDist = Math.hypot(goal.h - rh, goal.v - rv);
  // Behind a wall the direct line is blocked even when the player is close: keep driving
  // until the route has taken the robot around it.
  const gm = currentMap();
  const opponentOnHazard = holding && (
    gm.traps.some((t) => ph >= t.left && ph <= t.right && pv >= t.top && pv <= t.bottom) ||
    (gm.pit !== null && ph >= gm.pit.left && ph <= gm.pit.right && pv >= gm.pit.top && pv <= gm.pit.bottom)
  );
  const blocked = !!nav && bot.chasing && !segmentFree(nav, { h: rh, v: rv }, goal);
  const closeEnough = holding
    ? opponentOnHazard
    : (bot.chasing ? pdist <= 45 && !blocked : goalDist <= 35);
    const lowBattery = bot.human && num(pget(ds, 'energy')) < 30;
  if (diff > 18) keys[1] = '1';
  else if (diff < -18) keys[0] = '1';
  if (bot.human && lowBattery) {
    // Trick: pushing left+right moves forward without spending battery.
    if (Math.abs(diff) <= 18 && driving && !closeEnough) {
      keys[0] = '1';
      keys[1] = '1';
    }
  } else if (driving && !closeEnough) {
    keys[2] = '1';
  }

  // Blocked by a wall or a barrier while driving: back off and turn for a moment.
  if (now - bot.lastProbeAt > 700) {
    const moved = Math.hypot(rh - bot.probeH, rv - bot.probeV);
    if (bot.probeDriving && driving && keys[2] === '1' && moved < 8) {
      bot.detourUntil = now + 1400;
      bot.detourSide = -bot.detourSide;
    }
    bot.lastProbeAt = now;
    bot.probeH = rh;
    bot.probeV = rv;
    bot.probeDriving = driving;
  }
  if (now < bot.detourUntil) {
    // Reverse and turn: forward and both turn keys off, or the push into the wall
    // stays on and it never gets free. The side alternates, so a corner can't hold it.
    keys[0] = '0';
    keys[2] = '0';
    keys[bot.detourSide > 0 ? 1 : 0] = '1';
    keys[3] = '1';
  }

  // Shots come in bursts, aimed forward: the behavior fires when a weapon key goes
  // from 0 to 1, so the burst toggles the three weapon keys. The claw is a hold
  // weapon, so its slot is kept pressed continuously while in range to give it
  // time to close and grab the opponent (toggling would release it too soon).
  const inRange = bot.armed && bot.chasing && pdist < FIRE && Math.abs(diff) < 40;
    if (bot.droppingNails) {
    // Drop all nails in one place: toggle the weapon keys rapidly.
    if (now - bot.lastBurst > 120) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (bot.firing) keys[4] = keys[5] = keys[6] = '1';
  } else if (holding) {
    // Dragging: keep the claw pressed until the opponent is on a hazard, then let go so
    // they are dropped there. No other weapons while dragging.
    if (!opponentOnHazard) {
      for (const slot of bot.clawSlots) {
        if (slot >= 0 && slot < 3) keys[4 + slot] = '1';
      }
    }
    bot.firing = false;
  } else if (inRange) {
    if (now - bot.lastBurst > BURST_MS) {
      bot.firing = !bot.firing;
      bot.lastBurst = now;
    }
    if (bot.firing) keys[4] = keys[5] = keys[6] = '1';
    // Keep the claw slot pressed continuously (overrides the burst's off phase).
    for (const slot of bot.clawSlots) {
      if (slot >= 0 && slot < 3) keys[4 + slot] = '1';
    }
  } else {
    bot.firing = false;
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
  pset(b.damageStatus, 'pansar', bot.maxArmour);
  pset(b.damageStatus, 'energy', 100);
  bot.deadUntil = 0;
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
}
