// Shared racing-bot route and speed model, used by both the web client (ghost cars
// and live HUD positions) and the game server (final bot race times). Keeping the
// geometry and timing math in one pure ES module guarantees the cars seen on track
// finish at exactly the times the server ranks them by.
//
// Game speed units: the robot behavior runs at 20 fps and moves its hidden world x/y
// by `speed` per tick, while map coordinates are one quarter of world coordinates
// (`VectorToPoint` divides by 4). So one displayed speed unit is 20 / 4 = 5 map
// pixels per second: speed 40 = 200 px/s, 45 = 225 px/s, 50 = 250 px/s.

export const BOT_SPEED_TO_MAP_PX = 5;

/** Bot top-speed caps, in the same speed units the player's HUD shows. */
export const BOT_TOP_SPEED_BY_LEAGUE = Object.freeze({
  Beginner: 40,
  Intermediate: 45,
  Advanced: 50,
});

// Per-bot pace factors per league (kept from the server's race pacing). The first
// entry is the fastest bot in that league; faster factors are normalized so that
// bot drives at the league's speed cap and slower bots drive proportionally below it.
export const BOT_PACE_BY_LEAGUE = Object.freeze({
  Beginner: Object.freeze([1.12, 1.18, 1.24, 1.3, 1.36, 1.42, 1.48, 1.54, 1.6]),
  Intermediate: Object.freeze([0.98, 1.04, 1.1, 1.16, 1.22, 1.28, 1.34, 1.4, 1.46]),
  Advanced: Object.freeze([0.84, 0.9, 0.96, 1.02, 1.08, 1.14, 1.2, 1.26, 1.32]),
});

/** How hard bots slow for corners (fraction of their straight-line cap). */
export const BOT_CORNER_MIN_FACTOR = 0.3;
export const BOT_CORNER_DEGREE_LOSS = 0.0105;

/** Braking and acceleration along the route, in map pixels per second squared. */
export const BOT_ACCEL_PX = 110;
export const BOT_DECEL_PX = 170;

/** Ultimate fallback when a room names a track the server cannot find geometry for. */
export const BOT_FALLBACK_RACE_MS = 300_000;

const CORNER_R = 48;
const CORNER_STEPS = 24;
const BOT_PATH_STEP_PX = 2;
const MIN_PROFILE_SAMPLES = 240;
const MAX_PROFILE_SAMPLES = 20_000;

const SQRT1_2 = Math.SQRT1_2;

// Centreline layouts of the built-in race tracks (u along the start straight, w to
// the left of it), matching port/web/src/mapdata.ts. Bots need only the drivable
// floor, start line and grid, not the kerbs/walls/decals the client builds around it.
const TRACK_CENTRELINES = {
  track: [
    [0, 0], [1600, 0],
    [1650, 380], [1400, 520], [1420, 820], [1700, 900], [1680, 1250],
    [1950, 1480], [1900, 2050], [1500, 2200], [1500, 2450], [1200, 2520],
    [1100, 2280], [800, 2350], [650, 2600], [350, 2500], [350, 2150],
    [50, 2050], [-250, 2150], [-320, 1700], [-50, 1500], [-100, 1150],
    [-350, 1000], [-350, 650], [-120, 520], [-40, 280], [0, 80],
  ],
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
  // simplified with a 2 m tolerance and scaled to 3.75 map pixels per metre; origin at
  // the Parabolica exit. Keep identical to TRACK_LAYOUTS.monza in
  // port/web/src/mapdata.ts.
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

/** Robot speed multiplier per track (matches TRACK_SPEED_SCALES in mapdata.ts). */
const TRACK_SPEED_SCALES = {
  'temple of speed': 2.5,
};

/** Road width per track, in map pixels; the rest use the default 150. */
const TRACK_WIDTHS = {
  'temple of speed': 120,
};

/** Start/finish offset along the first straight, where it differs from the default. */
const TRACK_FINISH_D = {
  // 309.488 m from the Parabolica exit, at 3.75 map pixels per metre.
  'temple of speed': 309.488 * 3.75,
};

export const BUILT_IN_TRACK_NAMES = Object.freeze(Object.keys(TRACK_CENTRELINES));

/** The floor geometry of a built-in race track (same numbers as mapdata.ts), or null. */
export function builtInTrackGeometry(name) {
  const key = String(name || '').trim().toLowerCase();
  const uv = TRACK_CENTRELINES[key];
  if (!uv) return null;
  const W = TRACK_WIDTHS[key] ?? 150;
  const lane = Math.min(30, W / 2 - 43);
  const A = { h: 700, v: -300 };
  const pts = uv.map(([u, w]) => ({ h: A.h + (u - w) * SQRT1_2, v: A.v + (u + w) * SQRT1_2 }));
  const n = pts.length;
  const seg = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const dh = b.h - a.h;
    const dv = b.v - a.v;
    const len = Math.hypot(dh, dv);
    const dx = dh / len;
    const dy = dv / len;
    return { a, b, len, dx, dy, ang: (Math.atan2(dy, dx) * 180) / Math.PI };
  });
  const turn = pts.map((_, i) => {
    const p = seg[(i - 1 + n) % n];
    const q = seg[i];
    return Math.atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy);
  });
  const extAt = turn.map((t) => Math.min(180, (W / 2) * Math.tan(Math.abs(t) / 2)));
  const floorPieces = [];
  for (let i = 0; i < n; i++) {
    const s = seg[i];
    const e0 = extAt[i];
    const e1 = extAt[(i + 1) % n];
    const L = s.len + e0 + e1;
    const shift = (e1 - e0) / 2;
    const cx = (s.a.h + s.b.h) / 2 + s.dx * shift;
    const cy = (s.a.v + s.b.v) / 2 + s.dy * shift;
    floorPieces.push({ left: cx - L / 2, right: cx + L / 2, top: cy - W / 2, bottom: cy + W / 2, rotation: s.ang });
  }
  if (key === 'track') {
    const finish = { h: 1200, v: 200 };
    return {
      version: 1,
      name: key,
      floorPieces,
      laps: 4,
      racetrack: true,
      lapLine: { h: finish.h, v: finish.v, rotation: 135, length: W },
      starts: [
        { h: finish.h - SQRT1_2 * 55 - SQRT1_2 * 30, v: finish.v - SQRT1_2 * 55 + SQRT1_2 * 30, angle: 45 },
        { h: finish.h - SQRT1_2 * 115 + SQRT1_2 * 30, v: finish.v - SQRT1_2 * 115 - SQRT1_2 * 30, angle: 45 },
      ],
    };
  }
  const finishD = Math.min(TRACK_FINISH_D[key] ?? 500 * Math.SQRT2, seg[0].len - 180);
  const finish = { h: seg[0].a.h + seg[0].dx * finishD, v: seg[0].a.v + seg[0].dy * finishD };
  return {
    version: 1,
    name: key,
    floorPieces,
    laps: 4,
    racetrack: true,
    lapLine: { h: finish.h, v: finish.v, rotation: seg[0].ang + 90, length: W },
    starts: [
      { h: finish.h - seg[0].dx * 55 + -seg[0].dy * lane, v: finish.v - seg[0].dy * 55 + seg[0].dx * lane, angle: seg[0].ang },
      { h: finish.h - seg[0].dx * 115 - -seg[0].dy * lane, v: finish.v - seg[0].dy * 115 - seg[0].dx * lane, angle: seg[0].ang },
    ],
  };
}

function normalizeLeague(league) {
  const key = String(league || '');
  return Object.prototype.hasOwnProperty.call(BOT_TOP_SPEED_BY_LEAGUE, key) ? key : 'Beginner';
}

/** Race-time multiplier for a pace factor (fastest bot in the league = 1). */
export function botPaceTimeScale(league, pace) {
  const key = normalizeLeague(league);
  const list = BOT_PACE_BY_LEAGUE[key];
  const raw = Number(pace);
  const p = Number.isFinite(raw) && raw > 0 ? raw : list[0];
  return Math.max(1, p / list[0]);
}

/** Corner speed limit as a fraction of the bot's straight-line speed cap. */
function cornerSpeedFactor(turnRad) {
  const deg = Math.min(180, (Math.abs(turnRad) * 180) / Math.PI);
  return Math.max(BOT_CORNER_MIN_FACTOR, 1 - BOT_CORNER_DEGREE_LOSS * deg);
}

/**
 * The track centreline for bots and live positions: join consecutive floor-piece
 * centrelines at their true intersection, split at the start/finish line, orient in
 * the race direction, and round the corners with quadratic Bezier arcs. Also returns
 * a speed-limit factor per path segment: 1 on straights, lower through corners.
 */
export function buildBotPath(map) {
  if (!map || typeof map !== 'object') return null;
  const pieces = (Array.isArray(map.floorPieces) ? map.floorPieces : []).filter(
    (p) => p && p.right > p.left && p.bottom > p.top,
  );
  if (pieces.length < 3) return null;
  const lines = pieces.map((p) => {
    const len = p.right - p.left;
    const ang = ((p.rotation || 0) * Math.PI) / 180;
    return {
      cx: (p.left + p.right) / 2,
      cy: (p.top + p.bottom) / 2,
      dx: Math.cos(ang),
      dy: Math.sin(ang),
      half: len / 2,
      width: p.bottom - p.top,
    };
  });
  // The vertex entering each piece i is where piece i-1's centreline meets piece i's.
  const verts = [];
  const n = lines.length;
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n];
    const cur = lines[i];
    const pe = { h: prev.cx + prev.dx * prev.half, v: prev.cy + prev.dy * prev.half };
    const cs = { h: cur.cx - cur.dx * cur.half, v: cur.cy - cur.dy * cur.half };
    let vx = (pe.h + cs.h) / 2;
    let vy = (pe.v + cs.v) / 2;
    const cross = prev.dx * cur.dy - prev.dy * cur.dx;
    if (Math.abs(cross) > 1e-4) {
      const pa = { h: prev.cx - prev.dx * prev.half, v: prev.cy - prev.dy * prev.half };
      const pb = { h: cur.cx - cur.dx * cur.half, v: cur.cy - cur.dy * cur.half };
      const t = ((pb.h - pa.h) * cur.dy - (pb.v - pa.v) * cur.dx) / cross;
      const ix = pa.h + prev.dx * t;
      const iy = pa.v + prev.dy * t;
      const limit = Math.max(260, Math.max(prev.width, cur.width) * 2.2);
      if (Math.hypot(ix - pe.h, iy - pe.v) <= limit && Math.hypot(ix - cs.h, iy - cs.v) <= limit) {
        vx = ix;
        vy = iy;
      }
    }
    if (!verts.length || Math.hypot(vx - verts[verts.length - 1].h, vy - verts[verts.length - 1].v) > 0.5) {
      verts.push({ h: vx, v: vy });
    }
  }
  if (verts.length > 3 && Math.hypot(verts[0].h - verts[verts.length - 1].h, verts[0].v - verts[verts.length - 1].v) < 0.5) verts.pop();
  if (verts.length < 3) return null;

  const line = map.lapLine;
  let ordered;
  if (line && Number.isFinite(line.h) && Number.isFinite(line.v)) {
    let bestI = 0;
    let bestT = 0;
    let bestD = Infinity;
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      const dx = b.h - a.h;
      const dy = b.v - a.v;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((line.h - a.h) * dx + (line.v - a.v) * dy) / len2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const d = Math.hypot(line.h - (a.h + dx * t), line.v - (a.v + dy * t));
      if (d < bestD) { bestD = d; bestI = i; bestT = t; }
    }
    const a = verts[bestI];
    const b = verts[(bestI + 1) % verts.length];
    const start = { h: a.h + (b.h - a.h) * bestT, v: a.v + (b.v - a.v) * bestT };
    const ang = ((line.rotation || 0) * Math.PI) / 180;
    const fx = Math.sin(ang);
    const fy = -Math.cos(ang);
    const forward = (b.h - a.h) * fx + (b.v - a.v) * fy >= 0;
    ordered = [start];
    for (let k = 1; k <= verts.length; k++) {
      const idx = forward ? (bestI + k) % verts.length : (bestI - k + 1 + verts.length * 4) % verts.length;
      ordered.push(verts[idx]);
    }
  } else {
    ordered = verts.slice();
  }

  // Round the corners (leaving the line point fixed) so bots steer through bends.
  const pts = [ordered[0]];
  /** Incoming speed factor for each point after the first (segment prev -> point). */
  const incoming = [];
  const addPoint = (p, factor) => {
    const last = pts[pts.length - 1];
    if (last && Math.hypot(p.h - last.h, p.v - last.v) <= 0.05) return;
    pts.push(p);
    incoming.push(factor);
  };
  for (let i = 1; i < ordered.length; i++) {
    const cur = ordered[i];
    const prev = ordered[i - 1];
    const next = i + 1 < ordered.length ? ordered[i + 1] : ordered[0];
    const v1x = prev.h - cur.h;
    const v1y = prev.v - cur.v;
    const v2x = next.h - cur.h;
    const v2y = next.v - cur.v;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 0.5 || l2 < 0.5) { pts.push(cur); incoming.push(1); continue; }
    const turn = Math.PI - Math.atan2(Math.abs(v1x * v2y - v1y * v2x), v1x * v2x + v1y * v2y);
    const r = Math.min(CORNER_R, l1 / 3, l2 / 3);
    if (r < 2 || turn < 0.06) { pts.push(cur); incoming.push(1); continue; }
    const cornerFactor = cornerSpeedFactor(turn);
    const p0 = { h: cur.h + (v1x / l1) * r, v: cur.v + (v1y / l1) * r };
    const p2 = { h: cur.h + (v2x / l2) * r, v: cur.v + (v2y / l2) * r };
    const bez = (t) => ({
      h: (1 - t) * (1 - t) * p0.h + 2 * (1 - t) * t * cur.h + t * t * p2.h,
      v: (1 - t) * (1 - t) * p0.v + 2 * (1 - t) * t * cur.v + t * t * p2.v,
    });
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const p = k === 0 ? p0 : k === CORNER_STEPS ? p2 : bez(k / CORNER_STEPS);
      if (k === 0) addPoint(p, 1); // straight up to the corner entry
      else addPoint(p, cornerFactor); // the corner arc itself
    }
  }
  if (pts.length > 3 && Math.hypot(pts[0].h - pts[pts.length - 1].h, pts[0].v - pts[pts.length - 1].v) < 0.05) {
    pts.pop();
    incoming.pop();
  }
  if (pts.length < 3) return null;

  const cum = [0];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    total += Math.hypot(b.h - a.h, b.v - a.v);
    cum.push(total);
  }
  if (!(total > 0)) return null;
  const segFactor = new Array(pts.length);
  // incoming[j] belongs to point j+1, i.e. the segment from point j to point j+1.
  for (let i = 0; i < pts.length - 1; i++) segFactor[i] = incoming[i] ?? 1;
  segFactor[pts.length - 1] = 1; // closing straight back to the line point

  // The start grid sits a little behind the line: race distance starts there so bots
  // line up on the grid with the player instead of on the line ahead of them.
  let gridLead = 0;
  const start = Array.isArray(map.starts) ? map.starts[0] : null;
  if (start && Number.isFinite(start.h) && Number.isFinite(start.v)) {
    const s = pathDistanceNear({ pts, cum }, start.h, start.v);
    const lead = total - s;
    if (lead > 0.5 && lead < Math.min(400, total * 0.1)) gridLead = lead;
  }
  return { pts, cum, total, gridLead, segFactor };
}

/** Distance along a closed path (in cum units) of the point nearest (h, v). */
export function pathDistanceNear(path, h, v) {
  const pts = path.pts;
  const cum = path.cum;
  let bestD = Infinity;
  let bestS = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.h - a.h;
    const dy = b.v - a.v;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((h - a.h) * dx + (v - a.v) * dy) / len2 : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const d = Math.hypot(h - (a.h + dx * t), v - (a.v + dy * t));
    if (d < bestD) {
      bestD = d;
      bestS = cum[i] + t * (cum[i + 1] - cum[i]);
    }
  }
  return bestS;
}

/**
 * Build the speed-vs-distance profile for one league's top-speed cap. Speeds are
 * reduced through corners and smoothed by braking/acceleration limits, then turned
 * into a cumulative race clock over the route (including the grid lead and all laps).
 */
export function buildBotSpeedProfile(map, league) {
  const path = buildBotPath(map);
  if (!path) return null;
  const leagueKey = normalizeLeague(league);
  const speedScale = TRACK_SPEED_SCALES[String(map?.name || '').trim().toLowerCase()] ?? 1;
  const topSpeedUnits = BOT_TOP_SPEED_BY_LEAGUE[leagueKey] * speedScale;
  const topSpeedPx = topSpeedUnits * BOT_SPEED_TO_MAP_PX;
  const laps = Number.isFinite(Number(map?.laps)) && Number(map.laps) > 0 ? Math.floor(Number(map.laps)) : 4;
  const N = Math.max(MIN_PROFILE_SAMPLES, Math.min(MAX_PROFILE_SAMPLES, Math.ceil(path.total / BOT_PATH_STEP_PX)));
  const stepPx = path.total / N;

  const speeds = new Float64Array(N);
  let seg = 0;
  const segCount = path.pts.length;
  for (let i = 0; i < N; i++) {
    const d = i * stepPx;
    while (seg + 1 < segCount && d >= path.cum[seg + 1]) seg++;
    const factor = path.segFactor[seg] ?? 1;
    speeds[i] = topSpeedPx * factor;
  }
  // Braking envelope backwards, acceleration envelope forwards, repeated around the
  // closed lap so the profile is periodic and smooth at the start/finish line.
  for (let pass = 0; pass < 4; pass++) {
    for (let i = N - 1; i >= 0; i--) {
      const j = (i + 1) % N;
      const cap = Math.sqrt(speeds[j] * speeds[j] + 2 * BOT_DECEL_PX * stepPx);
      if (speeds[i] > cap) speeds[i] = cap;
    }
    for (let i = 0; i < N; i++) {
      const j = (i - 1 + N) % N;
      const cap = Math.sqrt(speeds[j] * speeds[j] + 2 * BOT_ACCEL_PX * stepPx);
      if (speeds[i] > cap) speeds[i] = cap;
    }
  }

  const segTime = new Float64Array(N);
  const cumTime = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    segTime[i] = stepPx / ((speeds[i] + speeds[j]) / 2);
    cumTime[i + 1] = cumTime[i] + segTime[i];
  }
  const lapTimeSec = cumTime[N];

  const timeAtPathDistance = (s) => {
    if (s <= 0) return 0;
    if (s >= path.total) return lapTimeSec;
    const f = s / stepPx;
    const i = Math.min(N - 1, Math.floor(f));
    return cumTime[i] + (f - i) * segTime[i];
  };
  const pathDistanceAtTime = (t) => {
    if (t <= 0) return 0;
    if (t >= lapTimeSec) return path.total;
    let lo = 0;
    let hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumTime[mid] <= t) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(0, Math.min(N - 1, lo - 1));
    const frac = segTime[i] > 0 ? (t - cumTime[i]) / segTime[i] : 0;
    return Math.min(path.total, (i + frac) * stepPx);
  };

  // F(u) is the cumulative clock along the unwrapped route (u = 0 on the line of lap 0).
  // The grid is `gridLead` behind the line, so the race starts at uStart = total - gridLead.
  const gridStart = path.total - path.gridLead;
  // F(total) is one full lap of clock, so the same expression is right for gridLead 0.
  const gridStartClock = timeAtPathDistance(gridStart);
  const leadTimeSec = path.gridLead > 0 ? lapTimeSec - gridStartClock : 0;
  const raceTimeSec = leadTimeSec + laps * lapTimeSec;
  const raceDistance = path.total * laps;
  const baseRaceMs = Math.max(1, Math.ceil(raceTimeSec * 1000));

  const distanceAtTimeSec = (t) => {
    const clamped = Math.max(0, Math.min(raceTimeSec, t));
    const target = gridStartClock + clamped;
    const lap = Math.floor(target / lapTimeSec);
    const rem = target - lap * lapTimeSec;
    const s = pathDistanceAtTime(rem);
    const d = lap * path.total + s - path.total;
    return Math.max(-path.gridLead, Math.min(raceDistance, d));
  };

  return {
    path,
    league: leagueKey,
    laps,
    topSpeedUnits,
    topSpeedPx,
    speeds,
    stepPx,
    lapTimeSec,
    raceTimeSec,
    baseRaceMs,
    raceDistance,
    gridLeadTimeSec: leadTimeSec,
    distanceAtTimeSec,
  };
}

/** A bot's total race time in ms; pace factors slow only below the league cap. */
export function botRaceTimeMs(profile, pace) {
  if (!profile) return 0;
  const scale = botPaceTimeScale(profile.league, pace);
  return Math.max(profile.baseRaceMs, Math.round(profile.baseRaceMs * scale));
}

/** Race time for a track whose map geometry could not be found (keeps bots ranked sensibly). */
export function botFallbackRaceTimeMs(league, pace) {
  const key = normalizeLeague(league);
  const speedScale = BOT_TOP_SPEED_BY_LEAGUE.Intermediate / BOT_TOP_SPEED_BY_LEAGUE[key];
  return Math.max(1000, Math.round(BOT_FALLBACK_RACE_MS * speedScale * botPaceTimeScale(key, pace)));
}

/**
 * A bot's race distance (map pixels, from -gridLead on the grid to laps * total at
 * the finish line) at an elapsed race time. `raceMs` is the bot's total race time.
 */
export function botDistanceAtElapsed(profile, elapsedMs, raceMs) {
  if (!profile) return 0;
  const totalTime = Number.isFinite(raceMs) && raceMs > 0 ? raceMs : profile.baseRaceMs;
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  if (elapsed >= totalTime) return profile.raceDistance;
  const tauSec = (elapsed / totalTime) * profile.raceTimeSec;
  return profile.distanceAtTimeSec(tauSec);
}

/** Pose on the bot path at a distance (map pixels) from the start/finish line. */
export function botPathPose(path, dist) {
  const d = Math.max(0, Math.min(path.total, dist));
  let i = 0;
  let lo = 0;
  let hi = path.pts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (path.cum[mid] <= d) { i = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const a = path.pts[i];
  const b = path.pts[(i + 1) % path.pts.length];
  const segLen = path.cum[i + 1] - path.cum[i];
  const t = segLen > 0 ? (d - path.cum[i]) / segLen : 0;
  const h = a.h + (b.h - a.h) * t;
  const v = a.v + (b.v - a.v) * t;
  const r = (Math.atan2(b.v - a.v, b.h - a.h) * 180) / Math.PI;
  return { h, v, r };
}
