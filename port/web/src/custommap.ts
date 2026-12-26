// The custom arenas: a map (mapdata.ts) becomes a 3D world and the hidden collision
// bitmaps.
//
// The original arena is two independent layers (docs/collision.md):
//   * the Shockwave 3D world, set up by BuildWorld (s006-arena-3d.ts), and
//   * four hidden 2D alpha bitmaps (sprites 15-18) that the robot tests with
//     `sprite 10 intersects N`, stretched over rect(822, -180, 1582, 578).
//
// This module replaces both with the map's own pieces. BuildWorld calls
// buildCustomMapWorld() at its end when G.gCustomMap is set; main.ts calls
// installCustomMap2D() after the movie has started, once the sprites and casts exist.
// The score's own hazard sprites are reused, moved onto the map's pieces: 5 is the fire
// pit (its FireBehavior hears initFire), 6 the floor pit the robot tips into, 25/26 the
// fence lines.
//
// Map coordinates are the hidden map's own: locH/locV -> world x/z is
// (locH - 1200) * 20 and (locV - 200) * 20 (the robot's worldPosition is x*5 and
// VectorToPoint divides by 4). The floor is at the robot's ground height, z = -530.

import { G, member, sendSprite, sprite, the } from './director';
import { dot, keyPressed, player } from './director/api';
import { cycleHooks } from './director/player';
import { sym, vector } from './lingo';
import { DImage } from './director/image';
import { newMember, type BitmapMember } from './director/members';
import type { Model, Shockwave3dMember } from './director/s3d';
import { MAP, defaultMap, findMap, mapExtents, mapFloorRects, getLapTimes, submitLapTime, submitRaceTime, raceIdentity, engineLeague, markRaceReady, pingRaceLoading, getRaceRobot, submitRaceLobbyResult, FENCE_OFFSET, FENCE_WIDTH, KERB_HEIGHT, type GameMap, type LapEntry, type Rect, type Fence, type RaceLeague, type RaceLobbyRoom } from './mapdata';
import * as THREE from 'three';
import { raceEnvironment } from './raceenv';
import { applyPaintMap, buildRobot, setFallBounds, setFallFloor, type RobotDescription } from './robot';
import { parts } from './parts';
import { setting } from './settings';
import { macCodeForEventCode } from './director/keys';
import { W3dMember } from './director/s3d/w3d';
import { imageTexture } from './director/s3d/resources';
import { text2image } from './movies/robotwars/s007-jump-movie';
import { GROUND, buildMapScene, stageX, stageZ, type Trap } from './mapscene';
import { ARENA_MODELS } from './arenaworld';
import { FireBehavior } from './movies/arena104/s010-fire-behavior';

const TRAP_DELAY = 1000;
const TRAP_UP = 1600;
const TRAP_RISE = 300;
const TRAP_HIT_MS = 400;
const TRAP_DAMAGE = 12;

/** The map being played (main.ts sets it before the movie starts). */
let map: GameMap = defaultMap();
/** The name of the map whose collisions are currently installed on sprites 15-18. */
let installedMapName: string | undefined;

/** Reset the module-level map state for a new match. */
export function resetCustomMap() {
  map = defaultMap();
  installedMapName = undefined;
  setFallBounds(mapExtents(map));
  setFallFloor(mapFloorRects(map));
  resetLapRace();
}

/** Choose the map to build: call before the movie starts. */
export function useMap(data: GameMap) {
  map = data;
  // Robots fall off where the map's floor ends, which an extension moves outward.
  setFallBounds(mapExtents(map));
  setFallFloor(mapFloorRects(map));
  resetLapRace();
}

/** The map being played. */
export function currentMap(): GameMap {
  return map;
}

/**
 * The extra floor hole (the builder's Floor hole tool) a robot sprite overlaps, and the
 * hole's centre in map pixels. The primary pit is still sprite 6; this covers the holes a
 * map cuts for itself, so a robot tips into any of them.
 */
export function floorHoleAt(spriteNumber: number): { h: number; v: number } | null {
  const holes = map.floorHoles;
  if (!holes?.length) return null;
  const s = sprite(spriteNumber);
  if (!s) return null;
  const b = s.bounds;
  for (const r of holes) {
    if (b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom) continue;
    return { h: (r.left + r.right) / 2, v: (r.top + r.bottom) / 2 };
  }
  return null;
}

/**
 * The area one set of collision bitmaps covers. The arena's own maps are 488 x 487 pixels
 * for its 760 x 758 map rect; a map that extends its floor keeps about that pixel density
 * (so a huge track does not allocate huge bitmaps) but stretches the sprite over the whole
 * extended rect, which is what makes the extension driveable.
 */
interface CollisionBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  scale: number;
  cols: number;
  rows: number;
}

function collisionBounds(rect: Rect): CollisionBounds {
  const width = Math.max(1, rect.right - rect.left);
  const height = Math.max(1, rect.bottom - rect.top);
  const scale = Math.min(1, MAP.width / width, MAP.height / height);
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    scale,
    cols: Math.max(1, Math.round(width * scale)),
    rows: Math.max(1, Math.round(height * scale)),
  };
}

/** Original arena models that weapon effects move around: keep those visible. */
const EFFECTS = new Set([
  'laserray', 'olja', 'oljaa', 'oljab', 'oljac', 'oljad', 'lim', 'lima', 'limb', 'limc', 'limd',
  'pang', 'granat', 'mina', 'spik', 'explosion',
]);

function underRobot(m: Model): boolean {
  for (let p = m.parentNode; p; p = p.parentNode) {
    if (/^(robot[12]|rotgrp[12])$/i.test(p.name)) return true;
  }
  return false;
}

/** Hide the original arena's scenery, then add the map's floor and pieces. */
export function buildCustomMapWorld(world: Shockwave3dMember) {
  // Keep the module-level map in sync with the one actually chosen for this match (G.gCustomMap).
  // Only override when the module map is stale (its name differs); a deserialized map
  // transferred over P2P (useMap) already matches and must not be replaced by a
  // same-named saved map on this client.
  if (G.gCustomMap && map.name !== G.gCustomMap) {
    const found = findMap(G.gCustomMap);
    if (found) map = found;
  }
  // A map on the local arena (base 'arena') keeps the arena's own world: its floor, its
  // props, its fence and the city behind them are the assets the map is built on, so
  // nothing is hidden and the map only adds its own pieces on top.
  const onArena = map.base === 'arena';
  // Props can place the arena's own models on any map, so those models stay visible
  // even when the rest of the arena's world is hidden for a custom map.
  const propModels = new Set((map.props ?? []).map((p) => p.model.toLowerCase()));
  if (!onArena) {
    const original = new Set((world.file?.doc.nodes ?? []).filter((n) => n.type === 'model').map((n) => n.name.toLowerCase()));
    for (const m of world.models) {
      const name = m.name.toLowerCase();
      if (original.has(name) && !EFFECTS.has(name) && !underRobot(m) && !propModels.has(name)) m.visibility = 'none';
    }
  }

  // `world` is rebuilt by resetWorld; drop a previous copy of our group before adding it.
  const old = world.world.obj.getObjectByName('testmap');
  if (old) world.world.obj.remove(old);

  const scene = buildMapScene(map);

  // The fire pit's smoke and flame particles are 3D particles InitFirePit keeps below the
  // original floor at y -900; a custom floor is a slab topping out at GROUND, so lift them
  // up. On the arena they already sit on the arena's own floor.
  if (scene.firePit && !onArena) {
    for (const name of ['pitsmoke', 'pitfire']) {
      const m = world.model(name);
      if (m) m.worldPosition = vector(scene.firePit.x, GROUND + 4, scene.firePit.z);
    }
  }

  traps = scene.traps;

  // Apply the map's props on every map that has them: on the arena they move the
  // arena's own models, and on a custom map they bring those models in as props.
  if ((map.props ?? []).length) applyArenaProps(world);
  if (onArena) {
    applyArenaTextures(world);
  }

  // Raw three.js meshes under the world group: member.prepare() updates their matrices
  // every frame (Shockwave3dMember.scene has matrixWorldAutoUpdate off).
  world.world.obj.add(scene.group);
}

/** Move, turn, resize and show or hide the arena's models as the map has them. */
function applyArenaProps(world: Shockwave3dMember) {
  for (const prop of map.props ?? []) {
    const model = world.model(prop.model);
    if (!model) continue;
    const t = model.transform;
    const s = t.scale;
    t.scale = vector(s.x * prop.scale, s.y * prop.scale, s.z * prop.scale);
    if (prop.rotation) model.rotate(0, prop.rotation, 0);
    model.worldPosition = vector(stageX(prop.h), GROUND + prop.elevation, stageZ(prop.v));
    // A model the arena keeps hidden (its crates, its spare fence) is shown front on when
    // the map places it; the others keep the side the game gives them.
    const staged = ARENA_MODELS.find((m) => m.name === prop.model.toLowerCase());
    model.visibility = sym(prop.visible ? staged?.vis ?? 'front' : 'none');
  }
}

/** Replace the arena's textures the map changes, one asset at a time. */
function applyArenaTextures(world: Shockwave3dMember) {
  for (const swap of map.textures ?? []) {
    const tex = world.texture(swap.name);
    if (!tex) continue;
    const img = new Image();
    img.src = swap.src;
    void img
      .decode()
      .then(() => {
        tex.three.image = img;
        tex.three.needsUpdate = true;
      })
      .catch(() => undefined);
  }
}

/** The traps of the current world, if buildCustomMapWorld has run. */
let traps: Trap[] = [];

// ---------------------------------------------------------------- lap race

interface LapRaceState {
  key: string;
  target: number;
  league: RaceLeague;
  done: number;
  /** True after the first forward crossing of the line: lap 1 timing has started. */
  started: boolean;
  /** milliSeconds value until which the 3,2,1,RAGE countdown is shown. */
  countdownUntil: number;
  /** Server wall-clock start time for synchronized multiplayer races (0 if none). */
  startAtServer: number;
  /** Client clock offset (serverNow - clientNow) for synchronized races. */
  clockOffset: number;
  lapStart: number;
  /** milliSeconds value when the race timer started (after countdown). */
  raceStart: number;
  /** milliSeconds value when the race finished, or null while still racing. */
  raceEnd: number | null;
  last: number | null;
  best: number | null;
  prevH: number | null;
  prevV: number | null;
  /** True once the robot has crossed the start/finish line in the race direction. */
  crossedStart: boolean;
  finished: boolean;
  shown: number;
  /** True once the mid-track checkpoint has been crossed this lap. */
  checkpointReached: boolean;
  /** When the robot started moving the wrong way (ms), or null. */
  wrongWaySince: number | null;
}

let lapRace: LapRaceState | null = null;
let lapHud: HTMLDivElement | null = null;
let batteryHud: HTMLDivElement | null = null;
let batteryPct: HTMLSpanElement | null = null;
let batteryFill: HTMLDivElement | null = null;
let boostButton: HTMLDivElement | null = null;
let speedHud: HTMLDivElement | null = null;
let lapBoard: HTMLDivElement | null = null;
let wrongWayEl: HTMLDivElement | null = null;
let countdownEl: HTMLDivElement | null = null;
let hudStyle: HTMLStyleElement | null = null;
let postRaceOverlay: HTMLDivElement | null = null;
let postRaceResults: HTMLDivElement | null = null;
let lastLobbyRoom: RaceLobbyRoom | null = null;
let postRaceShown = false;

// Ghost cars for multiplayer races: other racers' robots rendered translucently.
let ghostRoomId: string | null = null;
const ghosts = new Map<number, THREE.Group>();
interface GhostSample { h: number; v: number; r: number; t: number; }
/** Compact position wire format: [robotid, h, v, r, sendTime]. */
type GhostPosTuple = [number, number, number, number, number?];
const ghostHistory = new Map<number, GhostSample[]>();
const ghostSpins = new Map<number, { wheels: THREE.Group[]; lastH: number | null; lastV: number | null }>();
const ghostLooks = new Map<number, { parts: string[]; pos: string[]; map: string }>();
const ghostPending = new Set<number>();
/** Ghost bots in a public race: robotid -> total race time (0 = not known yet) and a provisional time. */
const ghostBots = new Map<number, { time: number; provisional: number; pace: number; finished: boolean }>();
const ghostChassis = new Map<string, Promise<W3dMember | null>>();
let ghostSocket: WebSocket | null = null;
let ghostReconnectTimer: number | undefined;
let ghostSentCycle = -1;
let raceReadySent = false;
let racePingTimer: number | undefined;
let raceUnloadHooked = false;
let raceServer: { status: string; startAt: number; offset: number; at: number; present: boolean } | null = null;

const HUD_CSS = `
#lap-race-hud { position:fixed; top:0; left:0; right:0; z-index:9999; box-sizing:border-box; display:grid; grid-template-columns:1fr auto 1fr; align-items:center; column-gap:18px; padding:6px 16px 18px; color:#eef9ff; font:700 13px/1.15 ui-monospace,Consolas,monospace; letter-spacing:0.04em; white-space:nowrap; pointer-events:none; text-align:center;
  background: linear-gradient(180deg, rgba(2,8,16,0.62) 0%, rgba(2,8,16,0.32) 55%, rgba(2,8,16,0) 100%);
  text-shadow: 0 1px 4px rgba(0,0,0,0.85), 0 0 10px rgba(0,240,255,0.25); }
#lap-race-hud .hud-zone { display:flex; align-items:center; gap:10px; min-width:0; }
#lap-race-hud .hud-left { justify-self:start; }
#lap-race-hud .hud-center { justify-self:center; flex-direction:column; gap:1px; }
#lap-race-hud .hud-right { justify-self:end; flex-direction:column; align-items:flex-end; gap:1px; }
#lap-race-hud .hud-lap { display:flex; align-items:baseline; gap:6px; }
#lap-race-hud .hud-lapnum { font-size:26px; font-weight:900; line-height:0.95; color:#fff; font-variant-numeric:tabular-nums; }
#lap-race-hud .hud-laptot { font-size:14px; font-weight:800; color:#8fd8e8; margin-left:1px; }
#lap-race-hud .hud-timeval { font-size:26px; font-weight:900; line-height:1; color:#fff; font-variant-numeric:tabular-nums; letter-spacing:0.02em; }
#lap-race-hud .hud-sub { display:flex; align-items:baseline; gap:6px; font-size:11px; font-weight:700; color:#bfe6f2; font-variant-numeric:tabular-nums; }
#lap-race-hud .hud-sub b { font-weight:800; color:#eaf9ff; font-variant-numeric:tabular-nums; }
#lap-race-hud .hud-sub b.muted { color:#9dbfcb; }
#lap-race-hud .hud-sub b.best { color:#8bffd6; text-shadow:0 1px 4px rgba(0,0,0,0.85), 0 0 10px rgba(60,255,200,0.45); }
#lap-race-hud .hud-label, #lap-race-battery .hud-label { font-size:9px; font-weight:800; letter-spacing:0.16em; text-transform:uppercase; color:#7ed8e8; opacity:0.9; }
#lap-race-hud .hud-msg { font-size:13px; color:#ffe66d; font-weight:800; letter-spacing:0.08em; text-transform:uppercase; text-shadow:0 1px 4px rgba(0,0,0,0.85), 0 0 12px rgba(255,210,70,0.45); }
#lap-race-hud .hud-league { padding:2px 7px; font-size:9px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; color:#bfefff; border:1px solid rgba(0,220,255,0.28); background:rgba(0,60,85,0.22); clip-path: polygon(4px 0, 100% 0, 100% calc(100% - 4px), calc(100% - 4px) 100%, 0 100%, 0 4px); }
#lap-race-battery { position:fixed; bottom:52px; left:12px; z-index:9999; width:156px; box-sizing:border-box; padding:5px 10px 8px 11px; color:#eef9ff; font:700 12px/1.15 ui-monospace,Consolas,monospace; letter-spacing:0.04em; white-space:nowrap; pointer-events:none; text-align:left;
  background: linear-gradient(90deg, rgba(2,8,16,0.62), rgba(2,8,16,0.16)); border-left:2px solid rgba(0,229,255,0.75);
  text-shadow: 0 1px 4px rgba(0,0,0,0.85), 0 0 8px rgba(0,240,255,0.25); }
#lap-race-battery .hud-batt-head { display:flex; align-items:baseline; justify-content:space-between; margin-bottom:4px; }
#lap-race-battery .hud-batt-pct { font:800 14px/1 ui-monospace,Consolas,monospace; color:#fff; font-variant-numeric:tabular-nums; }
#lap-race-battery .hud-batt-track { height:5px; background:rgba(0,18,32,0.78); overflow:hidden; }
#lap-race-battery .hud-batt-fill { height:100%; width:100%; background:linear-gradient(90deg, #00d9ff, #80ffe0); box-shadow:0 0 8px rgba(0,240,255,0.6); transition:width 0.15s linear; }
#lap-race-battery.low { border-left-color:#ff4d4d; }
#lap-race-battery.low .hud-batt-fill { background:linear-gradient(90deg, #ff4d4d, #ffa33c); box-shadow:0 0 8px rgba(255,90,60,0.7); }
#lap-race-battery.low .hud-batt-pct { color:#ffb0a0; }
#rr-boost-btn { position:fixed; bottom:8px; left:12px; z-index:10000; min-width:156px; box-sizing:border-box; padding:9px 16px; height:auto; border-radius:0; display:flex; align-items:center; justify-content:center; cursor:pointer; user-select:none; -webkit-user-select:none; touch-action:none;
  background: linear-gradient(90deg, rgba(0,190,255,0.26), rgba(0,90,150,0.14)); border:1px solid rgba(0,229,255,0.5); border-left:2px solid rgba(0,240,255,0.9); color:#e8fbff;
  font:800 14px/1 ui-monospace,Consolas,monospace; letter-spacing:0.18em; text-transform:uppercase;
  box-shadow: 0 0 18px rgba(0,200,255,0.22), inset 0 1px 0 rgba(255,255,255,0.14);
  text-shadow: 0 1px 4px rgba(0,0,0,0.85), 0 0 10px rgba(0,240,255,0.45); transition: transform 0.07s ease, box-shadow 0.15s ease, border-color 0.15s ease, color 0.15s ease, background 0.15s ease; }
#rr-boost-btn:hover { box-shadow: 0 0 26px rgba(0,230,255,0.4), inset 0 1px 0 rgba(255,255,255,0.18); }
#rr-boost-btn.down { transform:translateY(1px) scale(0.985); background:linear-gradient(90deg, rgba(255,180,40,0.5), rgba(255,140,0,0.3)); border-color:rgba(255,225,90,0.9); border-left-color:#ffe66d; color:#fff6b0; box-shadow:0 0 26px rgba(255,210,70,0.75); text-shadow:0 0 12px rgba(255,230,120,0.9); }
#rr-speed-hud { position:fixed; bottom:8px; left:176px; z-index:9999; min-width:84px; box-sizing:border-box; padding:5px 14px 6px 11px; color:#fff; font:900 26px/1 ui-monospace,Consolas,monospace; letter-spacing:0.02em; font-variant-numeric:tabular-nums; white-space:nowrap; pointer-events:none; text-align:left;
  background: linear-gradient(90deg, rgba(2,8,16,0.62), rgba(2,8,16,0.16)); border-left:2px solid rgba(255,220,90,0.8);
  text-shadow: 0 1px 4px rgba(0,0,0,0.85), 0 0 14px rgba(0,240,255,0.55); }
#lap-race-battery.boosting { animation: rr-batt-flash 0.22s ease-in-out infinite; }
#lap-race-battery.boosting .hud-batt-fill { background:linear-gradient(90deg, #ffb300, #fff07a); box-shadow:0 0 14px rgba(255,210,70,0.95); }
@keyframes rr-batt-flash { 0%,100% { border-left-color:rgba(0,229,255,0.75); background:linear-gradient(90deg, rgba(2,8,16,0.62), rgba(2,8,16,0.16)); } 50% { border-left-color:#ffe66d; background:linear-gradient(90deg, rgba(255,180,40,0.5), rgba(255,140,0,0.28)); } }
@media (max-width: 760px) { #lap-race-hud { padding:4px 10px 14px; column-gap:8px; } #lap-race-hud .hud-zone { gap:6px; } #lap-race-hud .hud-lapnum, #lap-race-hud .hud-timeval { font-size:19px; } #lap-race-hud .hud-laptot { font-size:11px; } #lap-race-hud .hud-sub { font-size:9px; gap:4px; } #lap-race-hud .hud-msg { font-size:10px; } #lap-race-hud .hud-label { font-size:8px; } #lap-race-hud .hud-league { padding:1px 5px; font-size:8px; } }
@media (pointer: coarse) { #rr-boost-btn { padding:11px 16px; font-size:15px; bottom:max(6px, env(safe-area-inset-bottom)); } #rr-speed-hud { bottom:max(6px, env(safe-area-inset-bottom)); font-size:24px; } #lap-race-battery { bottom:56px; } }
.rr-boost-particle { position:fixed; border-radius:50%; pointer-events:none; z-index:9998; background:radial-gradient(circle, #fffbe0 0%, #ffb300 70%); box-shadow:0 0 12px rgba(255,200,60,0.95); opacity:1; transition:transform 0.6s ease-out, opacity 0.6s ease-out; }
#lap-race-top10 { position:fixed; top:72px; right:14px; z-index:9999; padding:10px 14px 12px; min-width:200px; color:#dcf7ff; font:600 12px/1.6 ui-monospace,Consolas,monospace; white-space:nowrap; pointer-events:none;
  background:linear-gradient(160deg, rgba(8,30,46,0.6), rgba(3,10,20,0.72)); border:1px solid rgba(0,240,255,0.3); border-top-color:rgba(0,240,255,0.55);
  clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 12px 100%, 0 calc(100% - 12px));
  box-shadow: 0 12px 30px rgba(0,0,0,0.45), inset 0 0 28px rgba(0,200,255,0.06); }
#lap-race-top10 > div:first-child { color:#ffe66d; margin-bottom:6px; padding-bottom:6px; border-bottom:1px solid rgba(0,240,255,0.22); font-weight:800; letter-spacing:0.08em; text-transform:uppercase; text-shadow:0 0 10px rgba(255,220,60,0.4); }
#lap-race-top10 > div:nth-child(2) { color:#fff6b0; font-weight:800; text-shadow:0 0 8px rgba(255,220,90,0.35); }
@media (max-width: 768px), (max-height: 500px) { #lap-race-top10 { top:50%; left:50%; right:auto; transform:translate(-50%,-50%); } }
#race-countdown { position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); z-index:10000; padding:30px 66px; color:#fff6c8; text-align:center; white-space:nowrap;
  background:radial-gradient(circle at 50% 0%, rgba(0,240,255,0.22), rgba(4,8,16,0.96) 70%); border:2px solid rgba(0,240,255,0.85);
  clip-path: polygon(18px 0, 100% 0, 100% calc(100% - 18px), calc(100% - 18px) 100%, 0 100%, 0 18px);
  font:900 72px/1 ui-monospace,Consolas,monospace; letter-spacing:0.14em;
  text-shadow:0 0 14px #ffd24a, 0 0 36px rgba(255,90,0,0.65); box-shadow:0 0 44px rgba(0,240,255,0.4), 0 0 90px rgba(255,180,30,0.16), inset 0 0 50px rgba(0,240,255,0.1);
  animation: rr-countdown-pulse 0.8s ease-in-out infinite; }
@keyframes rr-countdown-pulse { 0%,100% { transform:translate(-50%,-50%) scale(1); } 50% { transform:translate(-50%,-50%) scale(1.035); } }
#rr-wrong-way { position:fixed; inset:0; display:none; align-items:center; justify-content:center; z-index:10001; pointer-events:none; }
#rr-wrong-way .rr-wrong-way-box { padding:18px 44px; color:#ff6a6a; font:900 54px/1 ui-monospace,Consolas,monospace; letter-spacing:0.14em; text-transform:uppercase; text-align:center;
  background:linear-gradient(180deg, rgba(70,0,0,0.78), rgba(22,0,0,0.84)); border:2px solid #ff3b3b;
  clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px);
  text-shadow:0 0 14px #ff0000, 0 0 34px rgba(255,0,0,0.6); box-shadow:0 0 42px rgba(255,40,40,0.5), inset 0 0 30px rgba(255,0,0,0.2);
  animation: rr-wrong-pulse 0.55s ease-in-out infinite; }
@keyframes rr-wrong-pulse { 0%,100% { opacity:1; } 50% { opacity:0.55; } }
`;

function ensureHudStyle() {
  if (hudStyle || typeof document === 'undefined') return;
  hudStyle = document.createElement('style');
  hudStyle.id = 'rr-race-hud-style';
  hudStyle.textContent = HUD_CSS;
  document.head.append(hudStyle);
}
let lapTop: LapEntry[] = [];
let lapTopMap = '';
let lapTopLeague: RaceLeague | null = null;
let lapTopSeq = 0;

/** Clear the lap count (a new map or a new match). The saved best lap stays. */
export function closePostRace() {
  if (postRaceOverlay) { postRaceOverlay.remove(); postRaceOverlay = null; postRaceResults = null; }
}

/** Close the live ghost channel and stop its timers. */
function stopGhostSocket() {
  if (ghostReconnectTimer !== undefined) { clearTimeout(ghostReconnectTimer); ghostReconnectTimer = undefined; }
  if (ghostRaf !== undefined) { cancelAnimationFrame(ghostRaf); ghostRaf = undefined; }
  const ws = ghostSocket;
  ghostSocket = null;
  if (ws) {
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try { ws.close(); } catch { /* already gone */ }
  }
}
(window as any).__closePostRace = closePostRace;

export function resetLapRace() {
  stopGhostSocket();
  if (racePingTimer !== undefined) { clearInterval(racePingTimer); racePingTimer = undefined; }
  for (const g of ghosts.values()) g.parent?.remove(g);
  ghosts.clear();
  ghostHistory.clear();
  ghostSpins.clear();
  ghostJitter.length = 0;
  ghostLooks.clear();
  ghostPending.clear();
  ghostBots.clear();
  botPathCache = null;
  raceReadySent = false;
  raceServer = null;
  ghostRoomId = null;
  lapRace = null;
  lapTop = [];
  lapTopMap = '';
  lapTopSeq++;
  postRaceShown = false;
  postRaceResults = null;
  lastLobbyRoom = null;
  if (postRaceOverlay) { postRaceOverlay.remove(); postRaceOverlay = null; }
  if (lapHud) lapHud.style.display = 'none';
  if (batteryHud) batteryHud.style.display = 'none';
  if (boostButton) boostButton.style.display = 'none';
  if (speedHud) speedHud.style.display = 'none';
  if (lapBoard) lapBoard.style.display = 'none';
  if (wrongWayEl) wrongWayEl.style.display = 'none';
}

/** Remove the race HUD, board and countdown from the page (leaving the race). */
export function cleanupLapRace() {
  stopGhostSocket();
  if (racePingTimer !== undefined) { clearInterval(racePingTimer); racePingTimer = undefined; }
  for (const g of ghosts.values()) g.parent?.remove(g);
  ghosts.clear();
  ghostHistory.clear();
  ghostSpins.clear();
  ghostJitter.length = 0;
  ghostLooks.clear();
  ghostPending.clear();
  raceReadySent = false;
  raceServer = null;
  ghostRoomId = null;
  resetLapRace();
  postRaceOverlay?.remove(); postRaceOverlay = null;
  lapHud?.remove(); lapHud = null;
  batteryHud?.remove(); batteryHud = null; batteryPct = null; batteryFill = null;
  boostButton?.remove(); boostButton = null;
  speedHud?.remove(); speedHud = null;
  lapBoard?.remove(); lapBoard = null;
  countdownEl?.remove(); countdownEl = null;
  wrongWayEl?.remove(); wrongWayEl = null;
}

/** True while the 3, 2, 1, RAGE countdown is running. */
export function raceCountdownActive(): boolean {
  return !!lapRace && !lapRace.started;
}

/** True once the race is finished. */
export function raceFinished(): boolean {
  return !!lapRace && lapRace.finished;
}

/** Show the post-race choices: race again, or open the racing garage. */
function showPostRaceOverlay() {
  if (postRaceOverlay) return;
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);';
  const box = document.createElement('div');
  box.style.cssText = 'padding:22px 28px;min-width:260px;text-align:center;color:#d8f6ff;font:700 15px/1.4 ui-monospace,Consolas,monospace;background:linear-gradient(145deg,rgba(5,10,20,0.95),rgba(8,20,35,0.95));border:1px solid rgba(0,255,255,0.55);box-shadow:0 0 24px rgba(0,220,255,0.35);';
  const title = document.createElement('div');
  title.textContent = 'Race complete!';
  title.style.cssText = 'font:900 22px/1.2 ui-monospace,Consolas,monospace;margin-bottom:14px;color:#ffe66d;text-shadow:0 0 10px rgba(255,220,60,0.5);';
  const results = document.createElement('div');
  postRaceResults = results;
  if (lastLobbyRoom) renderLobbyResults(lastLobbyRoom);
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap;';
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = 'Race again';
  again.style.cssText = 'padding:9px 18px;border:0;cursor:pointer;font:900 13px/1 ui-monospace,Consolas,monospace;letter-spacing:0.08em;text-transform:uppercase;background:linear-gradient(135deg,#ffe45c,#ffb300);color:#140e00;box-shadow:0 0 14px rgba(255,190,30,0.5);';
  again.addEventListener('click', () => {
    if (new URLSearchParams(location.search).get('room')) {
      const openRacing = (window as any).__openRacing;
      if (typeof openRacing === 'function') {
        overlay.remove();
        postRaceOverlay = null;
        postRaceResults = null;
        openRacing();
        return;
      }
    }
    try {
      const id = (window as any).__rrRaceIdentity;
      if (id?.session) sessionStorage.setItem('rr_race_session', id.session);
      if (id?.robotid) sessionStorage.setItem('rr_race_robotid', String(id.robotid));
    } catch { /* ignore */ }
    location.reload();
  });
  const racing = document.createElement('button');
  racing.type = 'button';
  racing.textContent = 'Racing';
  racing.style.cssText = 'padding:9px 18px;border:1px solid rgba(0,255,255,0.5);background:rgba(0,30,45,0.7);color:#aff;cursor:pointer;font:700 13px/1 ui-monospace,Consolas,monospace;letter-spacing:0.08em;text-transform:uppercase;';
  racing.addEventListener('click', () => {
    closePostRace();
    const fn = (window as any).__openRacing;
    if (typeof fn === 'function') fn();
  });
  const garage = document.createElement('button');
  garage.type = 'button';
  garage.textContent = 'Racing garage';
  garage.style.cssText = 'padding:9px 18px;border:1px solid rgba(0,255,255,0.5);background:rgba(0,30,45,0.7);color:#aff;cursor:pointer;font:700 13px/1 ui-monospace,Consolas,monospace;letter-spacing:0.08em;text-transform:uppercase;';
  garage.addEventListener('click', () => {
    const fn = (window as any).__openRacingGarage;
    if (typeof fn === 'function') fn();
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.cssText = 'padding:9px 18px;border:1px solid rgba(0,255,255,0.3);background:rgba(0,20,30,0.6);color:#9fe9f5;cursor:pointer;font:700 13px/1 ui-monospace,Consolas,monospace;letter-spacing:0.08em;text-transform:uppercase;';
  close.addEventListener('click', () => { overlay.remove(); postRaceOverlay = null; postRaceResults = null; });
  row.append(again, racing, garage, close);
  box.append(title, results, row);
  overlay.append(box);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      overlay.remove();
      postRaceOverlay = null;
      postRaceResults = null;
    }
  });
  document.body.append(overlay);
  postRaceOverlay = overlay;
}

/** Render a public race room's standings in the post-race box. */
function renderLobbyResults(room: RaceLobbyRoom | null): void {
  lastLobbyRoom = room;
  const el = postRaceResults;
  if (!el) return;
  el.replaceChildren();
  el.style.cssText = 'margin:0 0 14px;text-align:left;font:600 12px/1.65 ui-monospace,Consolas,monospace;color:#d8f6ff;';
  if (!room) { el.textContent = 'Race results unavailable.'; return; }
  if (room.status !== 'done') {
    const finished = room.players.filter((p) => p.time !== null).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    const waiting = room.players.filter((p) => p.time === null && !p.bot).map((p) => p.name);
    for (const p of finished) {
      const line = document.createElement('div');
      const t = formatLapTime(p.time as number);
      line.textContent = `${p.name}  ${t}${p.prize && p.prize > 0 ? `  +${p.prize} credits` : ''}`;
      if (p.robotid === raceIdentity().robotid) line.style.color = '#ffe66d';
      el.append(line);
    }
    const w = document.createElement('div');
    w.style.color = '#7f9fb0';
    w.textContent = `Waiting for other racers…${waiting.length ? ' ' + waiting.join(', ') : ''}`;
    el.append(w);
    return;
  }
  const totalRacers = room.players.length || room.results.length;
  const myId = raceIdentity().robotid;
  const myResult = room.results.find((r) => r.robotid === myId);
  if (myResult) {
    const posLine = document.createElement('div');
    posLine.style.cssText = 'margin-bottom:6px;color:#ffe66d;font-weight:800;';
    posLine.textContent = `Position: ${myResult.rank}/${totalRacers}`;
    el.append(posLine);
  }
  for (const r of room.results) {
    const line = document.createElement('div');
    const t = r.time !== null ? formatLapTime(r.time) : 'DNF';
    line.textContent = `${r.rank}. ${r.name}  ${t}${r.prize > 0 ? `  +${r.prize} credits` : ''}`;
    if (r.robotid === raceIdentity().robotid) line.style.color = '#ffe66d';
    el.append(line);
  }
}

/** Reset lap state after a crash respawn on a racetrack: the robot returns to the
 *  start grid, so the in-progress lap must not count until the checkpoint is hit again. */
export function respawnLapRace() {
  if (!lapRace) return;
  const now = the.milliSeconds;
  lapRace.checkpointReached = false;
  lapRace.crossedStart = false;
  lapRace.wrongWaySince = null;
  lapRace.prevH = null;
  lapRace.prevV = null;
  if (lapRace.started) lapRace.lapStart = now;
}

// Best lap is stored per robot, map and league, so one robot never shows another robot's time.
const bestLapKey = (name: string, league?: RaceLeague, robotid?: number) =>
  'robotrage.bestLap.v3.' + name.toLowerCase() + '.' + (league ?? 'Beginner').toLowerCase() + '.' + (robotid && robotid > 0 ? robotid : 'guest');

/** The name of the robot racing, for the all-time leaderboard. */
function racerName(): string {
  try {
    const ud = G.gUserData as any;
    const n = ud?.getaProp?.(sym('robotname'));
    if (typeof n === 'string' && n.trim()) return n.trim();
  } catch { /* ignore */ }
  if (typeof (G as any).gPlayer === 'string' && (G as any).gPlayer.trim()) return (G as any).gPlayer.trim();
  return 'Crusher';
}

function currentMotor(): string {
  try {
    const rd = dot(G.gUserData, 'propertyList', 'robotDescription');
    const motor = (rd instanceof Object && typeof (rd as any).getaProp === 'function') ? (rd as any).getaProp(sym('motor')) : undefined;
    if (motor && typeof motor.getAt === 'function') {
      const v = motor.getAt(1);
      let name = typeof v === 'string' ? v : String(v);
      if (name.startsWith('#')) name = name.slice(1);
      return name;
    }
    if (typeof motor === 'string') return motor;
  } catch { /* ignore */ }
  return 'ma1';
}

function selectedRaceLeague(): RaceLeague | null {
  try {
    const rl = new URLSearchParams(location.search).get('rl');
    if (rl === 'Beginner' || rl === 'Intermediate' || rl === 'Advanced') return rl as RaceLeague;
  } catch { /* ignore */ }
  return null;
}

function currentLeague(): RaceLeague {
  return selectedRaceLeague() ?? engineLeague(currentMotor());
}

function formatLapTime(timeMs: number): string {
  const total = Math.max(0, Math.round(timeMs));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const ms = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** Draw the track's all-time top 10 board at the top right. */
function renderLapBoard() {
  if (!lapBoard) {
    ensureHudStyle();
    lapBoard = document.createElement('div');
    lapBoard.id = 'lap-race-top10';
    document.body.append(lapBoard);
  }
  lapBoard.style.display = (lapRace?.finished) ? '' : 'none';
  lapBoard.replaceChildren();
  const heading = document.createElement('div');
  heading.textContent = `Top 10 all-time — ${map.name}${lapTopLeague ? ' (' + lapTopLeague + ')' : ''}`;
  lapBoard.append(heading);
  if (!lapTop.length) {
    const empty = document.createElement('div');
    empty.style.color = '#9aa4b2';
    empty.textContent = 'No lap times yet';
    lapBoard.append(empty);
    return;
  }
      lapTop.slice(0, 10).forEach((entry, i) => {
      const row = document.createElement('div');
      row.textContent = `${String(i + 1).padStart(2, ' ')}. ${formatLapTime(entry.time)}${entry.name ? '  ' + entry.name : ''}`;
      if (entry.robotid && entry.robotid === raceIdentity().robotid) row.style.color = '#ffe66d';
      lapBoard!.append(row);
    });
}

/** Load the all-time top 10 of a track from the server. */
async function loadLapTop(name: string, league?: RaceLeague) {
  const seq = ++lapTopSeq;
  lapTopMap = name.toLowerCase();
  lapTopLeague = league ?? null;
  lapTop = [];
  renderLapBoard();
        const list = await getLapTimes(name, league);
  if (seq !== lapTopSeq || map.name.toLowerCase() !== lapTopMap) return;
  lapTop = list;
  renderLapBoard();
  useServerBest(list);
}

/** Take the selected robot's own best lap from the server board, if it is faster than the local one. */
function useServerBest(list: LapEntry[]) {
  if (!lapRace) return;
  const robotid = raceIdentity().robotid;
  if (!robotid) return;
  const mine = list.find((e) => e.robotid === robotid);
  if (!mine || !Number.isFinite(mine.time)) return;
  if (lapRace.best === null || mine.time < lapRace.best) {
    lapRace.best = mine.time;
    try { localStorage.setItem(bestLapKey(map.name, lapRace.league, robotid), String(mine.time)); } catch { /* ignore */ }
  }
}

/** Send a finished lap to the server and show the new top 10. */
async function sendLapTime(name: string, time: number, racer?: string, league?: RaceLeague) {
  const seq = ++lapTopSeq;
  lapTopMap = name.toLowerCase();
  lapTopLeague = league ?? null;
        const id = raceIdentity();
        const list = await submitLapTime(name, time, racer, league, id.session, id.robotid);
  if (seq !== lapTopSeq || map.name.toLowerCase() !== lapTopMap) return;
  lapTop = list;
  renderLapBoard();
}

/** Send a finished race's total time to the server. */
async function sendRaceTime(name: string, time: number, racer?: string, league?: RaceLeague) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const id = raceIdentity();
      await submitRaceTime(name, time, racer, league, id.session, id.robotid);
      return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
}

/** Send a finished public-race time to its room and show the standings. */
async function sendLobbyResult(roomId: string, time: number) {
  try {
    const id = raceIdentity();
    const room = await submitRaceLobbyResult(roomId, id.session, id.robotid, time);
    renderLobbyResults(room);
    // Later room changes (other racers finishing, final results) arrive over the ghost socket.
  } catch { /* ignore */ }
}

/**
 * One tick of the lap race (the map's laps and lap line): count each forward crossing
 * of the line by the player robot, time the laps, keep the best lap, and finish after
 * the target number of laps. The HUD sits at the top of the screen.
 */
function ghostDescription(look: { parts: string[]; pos: string[] }): RobotDescription {
  const rd: RobotDescription = { ram: [], torn: [], hjul: [], motor: [], batteri: [], vapen: [], wpnPos: [], special: [], ammunition: [] };
  for (const id of look.parts) {
    const typ = parts[id]?.typ as keyof RobotDescription | undefined;
    if (typ && Array.isArray(rd[typ])) (rd[typ] as string[]).push(id);
  }
  rd.wpnPos = look.pos.slice(0, rd.vapen.length);
  return rd;
}

function loadGhostChassis(chassis: string): Promise<W3dMember | null> {
  let p = ghostChassis.get(chassis);
  if (!p) {
    const rig = (G as any).world?.rig;
    p = rig ? W3dMember.load('/assets/robotwars/w3d', chassis, rig).catch(() => null) : Promise.resolve(null);
    ghostChassis.set(chassis, p);
  }
  return p;
}

/** Decode one of the racer's paint maps (map1A / map1B text) into a texture. */
function ghostPaintTexture(mapText: string, part: 1 | 2): THREE.Texture | null {
  if (!mapText) return null;
  const chunks = mapText.split('\t');
  const text = chunks[part - 1];
  if (!text || text.length < 40) return null;
  try {
    const ref = member('map1A')?.image as DImage | undefined;
    const w = ref?.width || 128;
    const h = ref?.height || 128;
    const im = new DImage(w, h, 8);
    const pal = member('map palette');
    if (pal?.colors) im.palette = pal.colors;
    text2image(im, text);
    return imageTexture(im);
  } catch {
    return null;
  }
}

async function createGhost(rid: number, roomId: string, look: { parts: string[]; pos: string[]; map: string }): Promise<THREE.Group | null> {
  const world = (G as any).world;
  if (!world?.world?.obj) return null;
  const rd = ghostDescription(look);
  if (!rd.ram.length) return null;
  const ram = rd.ram[0];
  const chassis = ram === 'r2' ? 'robot2' : ram === 'r3' ? 'robot3' : 'robot1';
  const src = await loadGhostChassis(chassis);
  if (!src || ghostRoomId !== roomId) return null;
  if (ghosts.has(rid)) return ghosts.get(rid)!;
  const suffix = 'g' + rid;
  let model;
  try {
    model = buildRobot(src, rd, suffix);
  } catch {
    return null;
  }
  const rot = model.rotGroup;
  try {
    const rig = (world as any).rig;
    const m1 = ghostPaintTexture(look.map, 1);
    if (m1) applyPaintMap(model, rd, 1, suffix, m1, rig);
    if (rd.torn.length) {
      const m2 = ghostPaintTexture(look.map, 2);
      if (m2) applyPaintMap(model, rd, 2, suffix, m2, rig);
    }
  } catch { /* keep the base part look */ }
  // Keep the opponent's own parts and paint, but render them as a translucent ghost car.
  rot.traverse((o: any) => {
    o.matrixAutoUpdate = true;
    const mat = o.material;
    if (!mat) return;
    const mats = Array.isArray(mat) ? mat : [mat];
    for (const m of mats) {
      if (!m) continue;
      if (m.uniforms?.uOpacity) {
        m.uniforms.uOpacity.value = 0.65;
        m.transparent = true;
        m.depthWrite = false;
        m.needsUpdate = true;
      } else {
        m.transparent = true;
        m.opacity = 0.65;
        m.depthWrite = false;
        m.needsUpdate = true;
      }
    }
  });
  rot.matrixAutoUpdate = true;
  rot.scale.set(1, 1, 1);
  rot.name = 'ghost' + rid;
  world.world.obj.add(rot);
  ghosts.set(rid, rot);
  // Wheels roll as the ghost moves. The original wheel scripts spin the first models of
  // the wheel part's model list by the robot's speed each frame (h1 only in matches).
  const wheelId = rd.hjul[0];
  const wheelCount = ({ h1: 2, h2: 4, h3: 6, h4: 4, h5: 6 } as Record<string, number>)[wheelId] ?? 0;
  const wheels = wheelCount
    ? (parts[wheelId]?.model ?? [])
        .map((m) => model.models.get((m + suffix).toLowerCase()))
        .filter((g): g is THREE.Group => !!g)
        .slice(0, wheelCount)
    : [];
  ghostSpins.set(rid, { wheels, lastH: null, lastV: null });
  return rot;
}

const GHOST_RENDER_DELAY = 16;    // ms behind the latest sample (interpolation buffer)
const GHOST_MAX_EXTRAP = 0;      // no prediction: avoids jumps when a new sample arrives
const GHOST_JITTER_WINDOW = 240;  // recent (recv - sent) values used to align clocks
// No jitter window: sample times come from the server clock + the known offset, so
// they stay monotonic and evenly spaced even when packets arrive late or in bursts.
const ghostJitter: number[] = [];
let ghostRaf: number | undefined;

function ghostSampleTime(recv: number, at: number | undefined): number {
  // Align the server's send time to this client's clock using the offset learned from
  // the room state. Fall back to the receive time when no offset is known yet.
  const offset = raceServer?.offset ?? 0;
  if (Number.isFinite(at)) return (at as number) - offset;
  return recv;
}

function shortestAngleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/** Sample a ghost's position at a given render time, interpolating between known
 *  samples or extrapolating slightly beyond the newest one. */
function sampleGhost(hist: GhostSample[], renderTime: number): { h: number; v: number; r: number } {
  if (hist.length === 1) return { h: hist[0].h, v: hist[0].v, r: hist[0].r };
  const first = hist[0];
  const last = hist[hist.length - 1];
  if (renderTime <= first.t) return { h: first.h, v: first.v, r: first.r };
  if (renderTime >= last.t) {
    // Extrapolate with a velocity averaged over a short window (~48 ms), so noisy
    // single samples do not make the predicted speed wobble.
    const elapsed = Math.min(renderTime - last.t, GHOST_MAX_EXTRAP);
    let prev = hist[0];
    for (let i = hist.length - 2; i >= 0; i--) {
      prev = hist[i];
      if (last.t - prev.t >= 48) break;
    }
    const dt = last.t - prev.t;
    if (dt < 8) return { h: last.h, v: last.v, r: last.r };
    const vx = (last.h - prev.h) / dt;
    const vy = (last.v - prev.v) / dt;
    const vr = shortestAngleDelta(prev.r, last.r) / dt;
    let r = last.r + vr * elapsed;
    while (r > 180) r -= 360;
    while (r < -180) r += 360;
    return { h: last.h + vx * elapsed, v: last.v + vy * elapsed, r };
  }
  // Find the surrounding pair and linearly interpolate.
  for (let i = 0; i < hist.length - 1; i++) {
    const a = hist[i];
    const b = hist[i + 1];
    if (renderTime >= a.t && renderTime <= b.t) {
      const span = b.t - a.t;
      if (span <= 0) return { h: b.h, v: b.v, r: b.r };
      const t = (renderTime - a.t) / span;
      const h = a.h + (b.h - a.h) * t;
      const v = a.v + (b.v - a.v) * t;
      const dr = shortestAngleDelta(a.r, b.r);
      let r = a.r + dr * t;
      while (r > 180) r -= 360;
      while (r < -180) r += 360;
      return { h, v, r };
    }
  }
  return { h: last.h, v: last.v, r: last.r };
}

interface BotPath {
  mapRef: GameMap | null;
  pts: { h: number; v: number }[];
  cum: number[];
  total: number;
  /** Distance back along the path from the finish line to the start grid (map pixels). */
  gridLead: number;
}
let botPathCache: BotPath | null = null;

/** Distance along a closed path (in cum units) of the point nearest (h, v). */
function pathDistanceNear(pts: { h: number; v: number }[], cum: number[], h: number, v: number): number {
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

// Per-bot pace factors per league (the same lists the race server uses).
const BOT_PACE_LISTS: Record<RaceLeague, number[]> = {
  Beginner: [1.12, 1.18, 1.24, 1.3, 1.36, 1.42, 1.48, 1.54, 1.6],
  Intermediate: [0.98, 1.04, 1.1, 1.16, 1.22, 1.28, 1.34, 1.4, 1.46],
  Advanced: [0.84, 0.9, 0.96, 1.02, 1.08, 1.14, 1.2, 1.26, 1.32],
};

function botPaceFor(rid: number): number {
  const list = BOT_PACE_LISTS[currentLeague()] ?? BOT_PACE_LISTS.Beginner;
  return list[(Math.abs(rid) - 1) % list.length];
}

/** Reference lap time for bot pace before the server's bot times arrive. */
function botLapReferenceMs(): number {
  if (lapTop.length && Number(lapTop[0].time) > 1000) return Number(lapTop[0].time);
  // Match the server's fallback reference race time: a 60 s lap (240 s for 4 laps).
  return 60000;
}

/** A bot's total race time: the server's value once known, else a provisional estimate. */
function botTotalTime(rid: number, info: { time: number; provisional: number; pace: number }): number {
  if (info.time > 0) return info.time;
  if (info.provisional > 0) return info.provisional;
  const pace = info.pace > 0 ? info.pace : botPaceFor(rid);
  return Math.max(1000, botLapReferenceMs() * (map.laps ?? 4) * pace);
}

/** A bot's race distance along the path at an elapsed race time (map pixels, all laps).
 *  Negative is the grid behind the start line; total path * laps is the finish line. */
function botRaceDistance(path: BotPath, info: { time: number; provisional: number; pace: number }, rid: number, elapsed: number): number {
  const totalTime = botTotalTime(rid, info);
  const totalRace = path.total * (map.laps ?? 4);
  const t = Math.max(0, elapsed);
  if (!(totalTime > 0) || !(totalRace > 0)) return -path.gridLead;
  return -path.gridLead + (t / totalTime) * (totalRace + path.gridLead);
}

/**
 * The track centreline for ghost bots and live positions: each floor piece's own line,
 * joined where consecutive pieces meet (the corner vertex, not the extended piece ends),
 * split at the start/finish line and oriented in the race direction. The result starts
 * at distance 0 on the line and runs one full lap around the circuit with no jumps.
 */
function botTrackPath(): BotPath | null {
  if (botPathCache && botPathCache.mapRef === map) return botPathCache.total > 0 ? botPathCache : null;
  const pieces = (map.floorPieces ?? []).filter((p) => p.right > p.left && p.bottom > p.top);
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
  // Built-in tracks stretch each piece out to its mitered kerb corner, so consecutive
  // piece ends overlap / backtrack; their lines still meet at the true track vertex.
  const verts: { h: number; v: number }[] = [];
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
  if (verts.length < 3) {
    botPathCache = { mapRef: map, pts: [], cum: [], total: 0, gridLead: 0 };
    return null;
  }

  const line = map.lapLine;
  let ordered: { h: number; v: number }[];
  if (line) {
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
    // The forward direction across the line, as used by the lap crossing test.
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

  // Round the corners (leaving the line point fixed) so the ghosts steer through bends.
  // The cut stays well inside the 150 px lane (at most ~12 px from the centreline) and
  // the curve is sampled finely so the heading turns smoothly through every bend.
  const CORNER_R = 48;
  const CORNER_STEPS = 24;
  const pts: { h: number; v: number }[] = [ordered[0]];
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
    if (l1 < 0.5 || l2 < 0.5) { pts.push(cur); continue; }
    // Turn away from straight: 0 on a straight, pi on a full reversal.
    const turn = Math.PI - Math.atan2(Math.abs(v1x * v2y - v1y * v2x), v1x * v2x + v1y * v2y);
    const r = Math.min(CORNER_R, l1 / 3, l2 / 3);
    if (r < 2 || turn < 0.06) { pts.push(cur); continue; }
    const p0 = { h: cur.h + (v1x / l1) * r, v: cur.v + (v1y / l1) * r };
    const p2 = { h: cur.h + (v2x / l2) * r, v: cur.v + (v2y / l2) * r };
    const bez = (t: number) => ({
      h: (1 - t) * (1 - t) * p0.h + 2 * (1 - t) * t * cur.h + t * t * p2.h,
      v: (1 - t) * (1 - t) * p0.v + 2 * (1 - t) * t * cur.v + t * t * p2.v,
    });
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const p = k === 0 ? p0 : k === CORNER_STEPS ? p2 : bez(k / CORNER_STEPS);
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(p.h - last.h, p.v - last.v) > 0.05) pts.push(p);
    }
  }
  if (pts.length > 3 && Math.hypot(pts[0].h - pts[pts.length - 1].h, pts[0].v - pts[pts.length - 1].v) < 0.05) pts.pop();
  if (pts.length < 3) {
    botPathCache = { mapRef: map, pts: [], cum: [], total: 0, gridLead: 0 };
    return null;
  }
  const cum = [0];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    total += Math.hypot(b.h - a.h, b.v - a.v);
    cum.push(total);
  }
  // The start grid sits a little behind the line: race distance starts there so bots
  // line up on the grid with the player instead of on the line ahead of them.
  let gridLead = 0;
  const start = map.starts?.[0];
  if (start && total > 0) {
    const s = pathDistanceNear(pts, cum, start.h, start.v);
    const lead = total - s;
    if (lead > 0.5 && lead < Math.min(400, total * 0.1)) gridLead = lead;
  }
  botPathCache = { mapRef: map, pts, cum, total, gridLead };
  return botPathCache;
}

/** Pose on the bot path at a distance (map pixels) from the start. */
function botPathPose(path: BotPath, dist: number): { h: number; v: number; r: number } {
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

/** A provisional total race time for a bot, before the server settles its real time. */
function botProvisionalTime(rid: number): number {
  const laps = map.laps ?? 4;
  let lapMs = 0;
  if (lapTop.length && Number(lapTop[0].time) > 1000) lapMs = Number(lapTop[0].time);
  if (!lapMs) {
    try {
      const raw = localStorage.getItem(bestLapKey(map.name, currentLeague(), raceIdentity().robotid));
      if (raw) {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 1000) lapMs = n;
      }
    } catch { /* ignore */ }
  }
  if (!lapMs) lapMs = botLapReferenceMs();
  return Math.round(lapMs * laps * botPaceFor(rid));
}

function updateBotGhosts(now: number) {
  if (!ghostBots.size) return;
  const rs = raceServer;
  if (!rs || !(rs.startAt > 0)) return;
  const path = botTrackPath();
  if (!path) return;
  // Before the start (during the countdown) the elapsed race time stays 0, so the bots
  // wait on the starting grid.
  const elapsed = Math.max(0, now + rs.offset - rs.startAt);
  const totalRace = path.total * (map.laps ?? 4);
  const roomId = ghostRoomId;
  if (!roomId) return;
  for (const [rid, info] of ghostBots) {
    const botDist = botRaceDistance(path, info, rid, elapsed);
    if (botDist >= totalRace) {
      if (!info.finished) {
        info.finished = true;
        const finishPose = botPathPose(path, path.total - 0.001);
        const hist = ghostHistory.get(rid) ?? [];
        const last = hist.length ? hist[hist.length - 1] : null;
        if (!last || now > last.t) hist.push({ h: finishPose.h, v: finishPose.v, r: finishPose.r, t: now });
        ghostHistory.set(rid, hist);
      }
      continue; // finished: stop samples, the ghost stays at the finish line
    }
    const wrapped = ((botDist % path.total) + path.total) % path.total;
    const pose = botPathPose(path, wrapped);
    const hist = ghostHistory.get(rid) ?? [];
    const last = hist.length ? hist[hist.length - 1] : null;
    if (last && now <= last.t) continue;
    hist.push({ h: pose.h, v: pose.v, r: pose.r, t: now });
    while (hist.length > 60) hist.shift();
    while (hist.length > 1 && now - hist[0].t > 2000) hist.shift();
    ghostHistory.set(rid, hist);
    ensureGhostCar(roomId, rid);
  }
}

/** Create a ghost car for an opponent or a bot once its robot look is known. */
function ensureGhostCar(roomId: string, rid: number) {
  if (ghosts.has(rid) || ghostPending.has(rid)) return;
  ghostPending.add(rid);
  void (async () => {
    try {
      let look = ghostLooks.get(rid);
      if (!look) {
        const got = await getRaceRobot(roomId, rid);
        if (got) {
          look = { parts: got.parts, pos: got.pos, map: got.map };
          ghostLooks.set(rid, look);
        }
      }
      if (look && ghostRoomId === roomId && !ghosts.has(rid)) await createGhost(rid, roomId, look);
    } finally {
      ghostPending.delete(rid);
    }
  })();
}

function updateGhosts() {
  const baseY = -530;
  const now = Date.now();
  for (const [rid, g] of ghosts) {
    if (!g) continue;
    const spin = ghostSpins.get(rid);
    const hist = ghostHistory.get(rid);
    if (!hist || !hist.length) { g.visible = false; if (spin) { spin.lastH = null; spin.lastV = null; } continue; }
    const last = hist[hist.length - 1];
    const finishedBot = ghostBots.get(rid)?.finished === true;
    if (!finishedBot && now - last.t > 5000) { g.visible = false; if (spin) { spin.lastH = null; spin.lastV = null; } continue; }
    g.visible = true;
    const renderTime = now - GHOST_RENDER_DELAY;
    const s = sampleGhost(hist, renderTime);
    if (g.position) g.position.set(stageX(s.h), baseY, stageZ(s.v));
    // The robot's 3D group is rotated by its parent: world Y = -angle + 90.
    if (g.rotation) g.rotation.y = ((-Number(s.r) + 90) * Math.PI) / 180;
    // Roll the wheels by the signed movement since the last drawn frame, matching the
    // game's k = 2*speed + 0.5*|dx| + 0.5*|dy| (speed is signed along the heading).
    if (spin && spin.wheels.length) {
      if (spin.lastH !== null && spin.lastV !== null) {
        const dh = s.h - spin.lastH;
        const dv = s.v - spin.lastV;
        const radH = (Number(s.r) * Math.PI) / 180;
        // Signed speed along the ghost's heading: positive = forward, negative = backward.
        // Only the signed component decides the spin direction, so the wheels roll the
        // way the ghost actually travels instead of always one way.
        const speed = 4 * (dh * Math.cos(radH) + dv * Math.sin(radH));
        const k = -2 * speed;
        if (Math.abs(k) > 0.001) {
          for (const w of spin.wheels) w.rotateX((k * Math.PI) / 180);
        }
      }
      spin.lastH = s.h;
      spin.lastV = s.v;
    }
    g.updateMatrix();
    g.updateMatrixWorld(true);
  }
}

/** Redraw the ghosts on every display frame, not only on logic ticks or messages. */
function ghostFrame() {
  ghostRaf = undefined;
  updateBotGhosts(Date.now());
  updateGhosts();
  // Keep redrawing after the player finishes until the ghost bots have crossed the line.
  const botsRunning = [...ghostBots.values()].some((b) => !b.finished);
  if (ghostRoomId && (!(lapRace && lapRace.finished) || botsRunning) && typeof requestAnimationFrame !== 'undefined') {
    ghostRaf = requestAnimationFrame(ghostFrame);
  }
}

function startGhostFrames() {
  if (ghostRaf === undefined && typeof requestAnimationFrame !== 'undefined') ghostRaf = requestAnimationFrame(ghostFrame);
}

/** Feed opponent position samples (compact arrays) into the ghost history. */
function ingestGhostPositions(list: GhostPosTuple[], recv: number) {
  const roomId = ghostRoomId;
  if (!roomId) return;
  const myId = raceIdentity().robotid;
  for (const p of list) {
    if (!Array.isArray(p)) continue;
    const rid = Number(p[0]);
    const h = Number(p[1]);
    const v = Number(p[2]);
    const r = Number(p[3]);
    const at = Number.isFinite(p[4]) ? Number(p[4]) : undefined;
    if (!Number.isFinite(rid) || rid === myId || !Number.isFinite(h) || !Number.isFinite(v)) continue;
    const hist = ghostHistory.get(rid) ?? [];
    const last = hist.length ? hist[hist.length - 1] : null;
    let t = ghostSampleTime(recv, at);
    if (last && t <= last.t) t = last.t + 0.01;
    // Drop history on a real teleport / long gap so we do not interpolate across it.
    if (last && (Math.hypot(h - last.h, v - last.v) > 200 || t - last.t > 2000)) {
      hist.length = 0;
    }
    hist.push({ h, v, r: Number.isFinite(r) ? r : 0, t });
    while (hist.length > 60) hist.shift();
    while (hist.length > 1 && t - hist[0].t > 2000) hist.shift();
    ghostHistory.set(rid, hist);
    if (!ghosts.has(rid) && !ghostPending.has(rid)) ensureGhostCar(roomId, rid);
  }
  startGhostFrames();
}

/** The local racer's float pose (map units and degrees) from its driving behavior.
 *  The marker sprite rounds to whole map pixels (20 world units), which is far too
 *  coarse for a ghost: it makes slow movement jump. Read the behavior's own x/y/angle. */
function localRacePose(): { h: number; v: number; r: number } | null {
  const frame = (G as any).gFrame;
  const spNum = Number(frame?.playerSp) || 10;
  const list = sprite(spNum)?.scriptInstanceList ?? [];
  for (const inst of list) {
    const b = inst as any;
    if (b && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.angle)) {
      return { h: 1200 + b.x / 4, v: 200 + b.y / 4, r: b.angle };
    }
  }
  const sp = sprite(spNum) ?? sprite(10);
  const h = Number(sp?.locH);
  const v = Number(sp?.locV);
  if (!Number.isFinite(h) || !Number.isFinite(v)) return null;
  return { h, v, r: Number((sp as any)?.rotation ?? 0) };
}

/** Send our current position over the live ghost socket. */
function sendGhostPosition(ws: WebSocket) {
  if (ws.readyState !== WebSocket.OPEN) return;
  const pose = localRacePose();
  if (!pose) return;
  try { ws.send(JSON.stringify({ t: 'p', d: [pose.h, pose.v, pose.r] })); } catch { /* closing */ }
}

/** Live ghost channel: send our position and receive opponents' positions as they move. */
function connectGhostSocket(roomId: string) {
  if (ghostSocket || ghostRoomId !== roomId) return;
  const id = raceIdentity();
  if (!id.session || !id.robotid) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/ws/race/pos?room=${encodeURIComponent(roomId)}&sid=${encodeURIComponent(id.session)}&robotid=${id.robotid}`;
  let ws: WebSocket;
  try { ws = new WebSocket(url); } catch { return; }
  ghostSocket = ws;
  ws.onopen = () => {
    if (ghostSocket !== ws || ghostRoomId !== roomId) { try { ws.close(); } catch { /* gone */ } return; }
    if (ghostReconnectTimer !== undefined) { clearTimeout(ghostReconnectTimer); ghostReconnectTimer = undefined; }
    ghostSentCycle = player ? player.frameCycles : -1;
    sendGhostPosition(ws);
  };
  ws.onmessage = (e) => {
    if (ghostSocket !== ws || ghostRoomId !== roomId) return;
    let msg: any;
    try { msg = JSON.parse(String(e.data)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'snapshot' && Array.isArray(msg.positions)) {
      ingestGhostPositions(msg.positions, Date.now());
    } else if (msg.t === 'p' && Array.isArray(msg.d)) {
      ingestGhostPositions([msg.d], Date.now());
    } else if (msg.t === 'state') {
      const now = Date.now();
      const id = raceIdentity();
      const players = Array.isArray(msg.players) ? msg.players : [];
      const status = String(msg.status || 'waiting');
      // Ghost bots in this public race room: register their times and load their car looks.
      for (const p of players as { robotid?: number; bot?: boolean; botTime?: number; pace?: number }[]) {
        if (!p || !p.bot) continue;
        const rid = Number(p.robotid);
        if (!Number.isFinite(rid)) continue;
        const time = Number(p.botTime) || 0;
        const pace = Number(p.pace) || 0;
        const prev = ghostBots.get(rid);
        if (prev && prev.time === time && prev.pace === pace) continue;
        // Keep the existing motion history: the bot position is derived from the clock
        // and its total time, so a state update moves it without a pop or restart.
        ghostBots.set(rid, { time, provisional: prev?.provisional ?? botProvisionalTime(rid), pace: pace || prev?.pace || 0, finished: false });
        ensureGhostCar(roomId, rid);
      }
      // Keep the established clock alignment across state updates: network jitter
      // on each message must not shift the bots back and forth along the track.
      const measuredOffset = (Number(msg.now) || now) - now;
      const prevOffset = raceServer?.offset;
      const offset = prevOffset !== undefined && Math.abs(measuredOffset - prevOffset) < 250 ? prevOffset : measuredOffset;
      raceServer = {
        status,
        startAt: Number(msg.startAt) || 0,
        offset,
        at: now,
        present: !id.robotid || players.some((p: { robotid?: number }) => p?.robotid === id.robotid),
      };
      const room = {
        id: roomId,
        track: '',
        league: '',
        public: true,
        startAt: Number(msg.startAt) || 0,
        waitUntil: 0,
        loadDeadline: 0,
        now,
        status,
        playerCount: players.length,
        players,
        results: Array.isArray(msg.results) ? msg.results : [],
      } as unknown as RaceLobbyRoom;
      renderLobbyResults(room);
    } else if (msg.t === 'l') {
      const rid = Number(msg.robotid);
      const g = ghosts.get(rid);
      if (g) g.parent?.remove(g);
      ghosts.delete(rid);
      ghostHistory.delete(rid);
      ghostSpins.delete(rid);
      updateGhosts();
    }
  };
  ws.onclose = () => {
    if (ghostSocket === ws) ghostSocket = null;
    if (ghostRoomId !== roomId || (lapRace && (lapRace as any).finished)) return;
    // No HTTP fallback: wait for the socket to come back and reconnect.
    if (ghostReconnectTimer === undefined) {
      ghostReconnectTimer = window.setTimeout(() => {
        ghostReconnectTimer = undefined;
        if (ghostRoomId === roomId) connectGhostSocket(roomId);
      }, 1500);
    }
  };
  ws.onerror = () => { /* close follows */ };
}

/** Tell the server this racer's map is loaded; retry until the server confirms. */
async function sendRaceReady(roomId: string) {
  const id = raceIdentity();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (ghostRoomId !== roomId) return;
    if (await markRaceReady(id.session, id.robotid, roomId)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** While the race map is still loading, keep telling the server this racer is alive. */
function startRaceLoadingPing() {
  const roomId = new URLSearchParams(location.search).get('room');
  if (!roomId || racePingTimer !== undefined) return;
  racePingTimer = window.setInterval(() => {
    if (raceReadySent) {
      if (racePingTimer !== undefined) { clearInterval(racePingTimer); racePingTimer = undefined; }
      return;
    }
    const id = raceIdentity();
    void pingRaceLoading(id.session, id.robotid, roomId);
  }, 5000);
}

/** If the tab closes, leave the room so the others can start (the server ignores this once the countdown runs). */
function hookRaceUnload() {
  if (raceUnloadHooked || typeof window === 'undefined') return;
  raceUnloadHooked = true;
  window.addEventListener('pagehide', () => {
    const roomId = new URLSearchParams(location.search).get('room');
    if (!roomId) return;
    try {
      const id = raceIdentity();
      const body = new Blob([JSON.stringify({ sessionid: id.session, robotid: id.robotid, room: roomId })], { type: 'text/plain' });
      navigator.sendBeacon('/race/lobby/leave', body);
    } catch { /* ignore */ }
  });
}

// On a race page, start the loading heartbeat and the leave hook as soon as the script runs.
if (typeof window !== 'undefined' && new URLSearchParams(location.search).get('room')) {
  startRaceLoadingPing();
  hookRaceUnload();
}

function startGhostSync() {
  const roomId = new URLSearchParams(location.search).get('room');
  if (!roomId || ghostRoomId === roomId) return;
  ghostRoomId = roomId;
  ghostJitter.length = 0;
  startGhostFrames();
  if (!raceReadySent) {
    raceReadySent = true;
    void sendRaceReady(roomId);
  }
  connectGhostSocket(roomId);
}

// Send our position once per game frame cycle (after the physics step), not on a timer.
cycleHooks.add(() => {
  const ws = ghostSocket;
  if (!ws || ws.readyState !== WebSocket.OPEN || !ghostRoomId || !player) return;
  const cycle = player.frameCycles;
  if (cycle === ghostSentCycle) return;
  ghostSentCycle = cycle;
  sendGhostPosition(ws);
});

function showCountdownText(text: string, small = false) {
  if (!countdownEl) {
    ensureHudStyle();
    countdownEl = document.createElement('div');
    countdownEl.id = 'race-countdown';
    document.body.append(countdownEl);
  }
  countdownEl.style.display = '';
  countdownEl.style.fontSize = small ? '38px' : '';
  countdownEl.textContent = text;
  if (lapHud) lapHud.style.display = 'none';
  if (batteryHud) batteryHud.style.display = 'none';
  if (boostButton) boostButton.style.display = 'none';
  if (speedHud) speedHud.style.display = 'none';
}

let boostParticleCooldown = 0;
function spawnBoostParticles(anchor: HTMLDivElement) {
  if (boostParticleCooldown > 0) { boostParticleCooldown--; return; }
  boostParticleCooldown = 2;
  const rect = anchor.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  for (let i = 0; i < 3; i++) {
    const p = document.createElement('div');
    p.className = 'rr-boost-particle';
    const size = 4 + Math.random() * 4;
    p.style.width = size + 'px';
    p.style.height = size + 'px';
    p.style.left = (cx - size / 2 + (Math.random() - 0.5) * 24) + 'px';
    p.style.top = (cy - size / 2) + 'px';
    document.body.append(p);
    const dx = (Math.random() - 0.5) * 40;
    const dy = -20 - Math.random() * 40;
    requestAnimationFrame(() => {
      p.style.transform = `translate(${dx}px, ${dy}px)`;
      p.style.opacity = '0';
    });
    window.setTimeout(() => p.remove(), 650);
  }
}

export function updateLapRace() {
  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) { startGhostSync(); startGhostFrames(); }
  updateGhosts();
  const line = map.lapLine;
  const target = map.laps ?? 0;
  if (!line || target <= 0) {
    if (lapHud) lapHud.style.display = 'none';
    if (batteryHud) batteryHud.style.display = 'none';
    if (boostButton) boostButton.style.display = 'none';
    if (speedHud) speedHud.style.display = 'none';
    if (wrongWayEl) wrongWayEl.style.display = 'none';
    return;
  }
  if (!lapHud) {
    ensureHudStyle();
    lapHud = document.createElement('div');
    lapHud.id = 'lap-race-hud';
    document.body.append(lapHud);
  }
  if (!batteryHud) {
    ensureHudStyle();
    batteryHud = document.createElement('div');
    batteryHud.id = 'lap-race-battery';
    batteryHud.innerHTML = '<div class="hud-batt-head"><span class="hud-label">Battery</span><span class="hud-batt-pct">100%</span></div><div class="hud-batt-track"><div class="hud-batt-fill"></div></div>';
    batteryPct = batteryHud.querySelector('.hud-batt-pct');
    batteryFill = batteryHud.querySelector('.hud-batt-fill');
    document.body.append(batteryHud);
  }
  if (!boostButton) {
    boostButton = document.createElement('div');
    boostButton.id = 'rr-boost-btn';
    boostButton.textContent = 'BOOST';
    const setHeld = (down: boolean) => {
      (window as any).__rrBoostHeld = down;
      boostButton?.classList.toggle('down', down);
    };
    boostButton.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); boostButton?.setPointerCapture(e.pointerId); setHeld(true); });
    const end = (e: PointerEvent) => { e.stopPropagation(); setHeld(false); };
    boostButton.addEventListener('pointerup', end);
    boostButton.addEventListener('pointercancel', end);
    document.body.append(boostButton);
  }
  if (!speedHud) {
    ensureHudStyle();
    speedHud = document.createElement('div');
    speedHud.id = 'rr-speed-hud';
    speedHud.textContent = '0';
    document.body.append(speedHud);
  }
  lapHud.style.display = '';
  batteryHud.style.display = '';
  if (boostButton) boostButton.style.display = '';
  if (speedHud) speedHud.style.display = '';
  if (!lapBoard) renderLapBoard();
  if (lapBoard) lapBoard.style.display = (lapRace?.finished) ? '' : 'none';
  const sp = sprite(10);
  const h = Number(sp?.locH);
  const v = Number(sp?.locV);
  const now = the.milliSeconds;
      const cp = map.checkpoint;
    const key = `${map.name.toLowerCase()}|${line.h},${line.v},${line.rotation},${line.length}|${cp ? `${cp.h},${cp.v},${cp.rotation},${cp.length}` : ''}`;
  if (!lapRace || lapRace.key !== key) {
    const raceLeague = currentLeague();
    let best: number | null = null;
    try {
      const raw = localStorage.getItem(bestLapKey(map.name, raceLeague, raceIdentity().robotid));
      if (raw) {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) best = n;
      }
    } catch { /* ignore */ }
          let countdownMs = 4000;
    let startAtServer = 0;
    let clockOffset = 0;
    try {
      const startAt = Number(new URLSearchParams(location.search).get('start'));
      const offset = Number(new URLSearchParams(location.search).get('offset'));
      clockOffset = Number.isFinite(offset) ? offset : 0;
      if (Number.isFinite(startAt) && startAt > 0) {
        startAtServer = startAt;
        const remaining = startAt - (Date.now() + clockOffset);
        countdownMs = remaining > 0 ? Math.max(0, remaining) : 0;
        if (countdownMs < 4000 && countdownMs > 0) countdownMs = 4000;
      }
    } catch { /* ignore */ }
    lapRace = {
      key,
      target,
      league: raceLeague,
      done: 0,
      started: false,
      countdownUntil: now + countdownMs,
      startAtServer,
      clockOffset,
      lapStart: now,
      raceStart: now,
      raceEnd: null,
      last: null,
      best,
      prevH: Number.isFinite(h) ? h : null,
      prevV: Number.isFinite(v) ? v : null,
      crossedStart: false,
      finished: false,
      shown: 0,
      checkpointReached: !map.checkpoint,
      wrongWaySince: null,
    };
    if (lapTopMap !== map.name.toLowerCase() || lapTopLeague !== raceLeague) void loadLapTop(map.name, raceLeague);
  }
  const st = lapRace;
  if (!st.started) {
    let remaining: number;
    let waitText = '';
    const rs = roomParam ? raceServer : null;
    if (roomParam) {
      if (rs && !rs.present) {
        showCountdownText('RACE CLOSED', true);
        if (Number.isFinite(h) && Number.isFinite(v)) { st.prevH = h; st.prevV = v; }
        return;
      }
      if (!rs || rs.status === 'waiting' || rs.status === 'loading') {
        waitText = rs?.status === 'loading' ? 'LOADING' : 'WAITING FOR RACERS';
        remaining = 1;
      } else {
        remaining = rs.startAt - (Date.now() + rs.offset);
        if (rs.status !== 'countdown' || remaining <= 0) remaining = 0;
      }
    } else if (st.startAtServer > 0) {
      remaining = st.startAtServer - (Date.now() + st.clockOffset);
      if (remaining <= 0) remaining = 0;
    } else {
      remaining = st.countdownUntil - now;
    }
    if (waitText) {
      showCountdownText(waitText, true);
      if (Number.isFinite(h) && Number.isFinite(v)) { st.prevH = h; st.prevV = v; }
      return;
    }
    if (remaining > 0) {
      let text = 'RAGE';
      if (remaining > 4000) text = String(Math.ceil((remaining - 1000) / 1000));
      else if (remaining > 3000) text = '3';
      else if (remaining > 2000) text = '2';
      else if (remaining > 1000) text = '1';
      showCountdownText(text);
      if (Number.isFinite(h) && Number.isFinite(v)) { st.prevH = h; st.prevV = v; }
      return;
    }
    if (countdownEl) countdownEl.style.display = 'none';
    st.started = true;
    // Align the race timer with the server's shared start time, so a client whose
    // state poll arrived a little late is not penalised on its total time.
    let lateMs = 0;
    if (rs && rs.startAt > 0) lateMs = Math.min(2000, Math.max(0, (Date.now() + rs.offset) - rs.startAt));
    st.lapStart = now - lateMs;
    st.raceStart = now - lateMs;
    st.raceEnd = null;
  }
  if (Number.isFinite(h) && Number.isFinite(v)) {
    if (st.prevH === null || st.prevV === null) {
      st.prevH = h;
      st.prevV = v;
    } else if (!st.finished) {
      // Mid-track checkpoint: a lap only counts if it has been crossed since the last finish.
      const cp = map.checkpoint;
      if (cp) {
        const acp = (cp.rotation * Math.PI) / 180;
        const dxcp = Math.cos(acp);
        const dycp = Math.sin(acp);
        const fxcp = dycp;
        const fycp = -dxcp;
        const p0cp = (st.prevH - cp.h) * fxcp + (st.prevV - cp.v) * fycp;
        const p1cp = (h - cp.h) * fxcp + (v - cp.v) * fycp;
        if (p0cp <= 0 && p1cp > 0) {
          const tcp = p0cp / (p0cp - p1cp);
          const chcp = st.prevH + (h - st.prevH) * tcp;
          const cvcp = st.prevV + (v - st.prevV) * tcp;
          const latcp = (chcp - cp.h) * dxcp + (cvcp - cp.v) * dycp;
          if (Math.abs(latcp) <= cp.length / 2 + 8) st.checkpointReached = true;
        }
      }
      const a = (line.rotation * Math.PI) / 180;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      // The forward direction across the line (the track's direction at the start).
      const fx = dy;
      const fy = -dx;
      const p0 = (st.prevH - line.h) * fx + (st.prevV - line.v) * fy;
      const p1 = (h - line.h) * fx + (v - line.v) * fy;
      if (p0 <= 0 && p1 > 0) {
        const t = p0 / (p0 - p1);
        const ch = st.prevH + (h - st.prevH) * t;
        const cv = st.prevV + (v - st.prevV) * t;
        const lat = (ch - line.h) * dx + (cv - line.v) * dy;
        if (Math.abs(lat) <= line.length / 2 + 8) {
          st.crossedStart = true;
          if (st.checkpointReached) {
            const lapTime = now - st.lapStart;
            if (lapTime > 1000) {
              st.last = lapTime;
              st.lapStart = now;
              st.done++;
              if (st.best === null || lapTime < st.best) {
                st.best = lapTime;
                try { localStorage.setItem(bestLapKey(map.name, st.league, raceIdentity().robotid), String(lapTime)); } catch { /* ignore */ }
              }
              if (st.done >= st.target) {
                st.finished = true;
                st.raceEnd = now;
                const total = now - st.raceStart;
                void sendRaceTime(map.name, total, racerName(), st.league);
                try {
                  const roomId = new URLSearchParams(location.search).get('room');
                  if (roomId) void sendLobbyResult(roomId, total);
                } catch { /* ignore */ }
              }
              void sendLapTime(map.name, lapTime, racerName(), st.league);
            }
            st.checkpointReached = !map.checkpoint;
          }
        }
      }
    }
    // Wrong-way detection: compare movement to the expected track direction for the current half.
    const prevH = st.prevH;
    const prevV = st.prevV;
    if (prevH !== null && prevV !== null) {
      const dh = h - prevH;
      const dv = v - prevV;
      const speed = Math.hypot(dh, dv);
      // Expected travel direction: use the track segment nearest to the robot. Each floor
      // piece's rotation is the travel direction of that segment, so this stays correct
      // everywhere on the circuit (no half-track ambiguity).
      let ex = 0;
      let ey = 0;
      const pieces = map.floorPieces ?? [];
      let bestD = Infinity;
      for (const p of pieces) {
        if (typeof p.rotation !== 'number') continue;
        const cx = (p.left + p.right) / 2;
        const cy = (p.top + p.bottom) / 2;
        const d = Math.hypot(h - cx, v - cy);
        if (d < bestD) {
          bestD = d;
          const a = (p.rotation * Math.PI) / 180;
          ex = Math.cos(a);
          ey = Math.sin(a);
        }
      }
      if (bestD === Infinity) {
        // Fallback for tracks without floor pieces: two-half direction by checkpoint.
        const cp = map.checkpoint;
        if (cp) {
          if (st.checkpointReached) {
            ex = line.h - cp.h; ey = line.v - cp.v;
          } else {
            ex = cp.h - line.h; ey = cp.v - line.v;
          }
        } else {
          const a = (line.rotation * Math.PI) / 180;
          ex = Math.sin(a); ey = -Math.cos(a);
        }
      }
      const elen = Math.hypot(ex, ey) || 1;
      ex /= elen; ey /= elen;
      const dot = (dh * ex + dv * ey) / (speed || 1);
      const moving = speed >= 1.5;
      const wrong = moving && dot < -0.5;
      if (wrong) {
        if (st.wrongWaySince === null) st.wrongWaySince = now;
      } else if (!moving || dot > 0.3) {
        st.wrongWaySince = null;
      }
    }
    // Show "WRONG WAY" in the center after 2 seconds of wrong-way travel.
    if (!wrongWayEl) {
      wrongWayEl = document.createElement('div');
      wrongWayEl.id = 'rr-wrong-way';
      const box = document.createElement('div');
      box.className = 'rr-wrong-way-box';
      box.textContent = 'WRONG WAY';
      wrongWayEl.append(box);
      document.body.append(wrongWayEl);
    }
    const show = st.wrongWaySince !== null && now - st.wrongWaySince > 2000 && !st.finished;
    wrongWayEl.style.display = show ? 'flex' : 'none';
    st.prevH = h;
    st.prevV = v;
  }
  if (now - st.shown > 90) {
    st.shown = now;
    const leagueChip = `<span class="hud-league">${st.league}</span>`;
    const lapBlock = (num: number, tot: number) =>
      `<div class="hud-lap"><span class="hud-lapnum">${num}<span class="hud-laptot">/${tot}</span></span><span class="hud-label">Lap</span></div>`;
    const sub = (label: string, value: string, cls = '') =>
      `<div class="hud-sub"><span class="hud-label">${label}</span><b${cls ? ` class="${cls}"` : ''}>${value}</b></div>`;
    const bestStr = st.best !== null ? formatLapTime(st.best) : '-:--.--';
    if (st.finished) {
      const totalMs = (st.raceEnd ?? now) - st.raceStart;
      lapHud.innerHTML =
        `<div class="hud-zone hud-left"><span class="hud-msg">Race complete!</span>${leagueChip}</div>` +
        `<div class="hud-zone hud-center">${sub('Best', formatLapTime(st.best ?? 0), 'best')}${sub('Total', formatLapTime(totalMs))}</div>` +
        `<div class="hud-zone hud-right"><span class="hud-league">${st.target} laps</span></div>`;
      if (!postRaceShown) {
        postRaceShown = true;
        showPostRaceOverlay();
      }
    } else if (!st.started) {
      lapHud.innerHTML =
        `<div class="hud-zone hud-left">${lapBlock(1, st.target)}${leagueChip}</div>` +
        `<div class="hud-zone hud-center"><span class="hud-msg">Cross the line to start</span></div>` +
        `<div class="hud-zone hud-right">${sub('Best', bestStr, 'best')}</div>`;
    } else {
      const lapNum = Math.min(st.done + 1, st.target);
      const lastStr = st.last !== null ? formatLapTime(st.last) : '-:--.--';
      let posSub = '';
      if (ghostBots.size) {
        const path = botTrackPath();
        const laps = map.laps ?? 4;
        const totalRace = path && path.total > 0 ? path.total * laps : 0;
        const rs = raceServer;
        const nowMs = Date.now();
        const elapsed = rs && rs.startAt > 0 ? nowMs + rs.offset - rs.startAt : 0;
        // Human progress along the same centreline the ghost bots drive on, measured
        // from the start/finish line. Before the first line crossing the car is on the
        // grid behind the line (negative distance, matching the bots' grid offset).
        let hd = 0;
        if (st.finished) {
          hd = totalRace;
        } else if (st.started && path && path.total > 0) {
          let s = Number.isFinite(h) && Number.isFinite(v) ? pathDistanceNear(path.pts, path.cum, h, v) : 0;
          if (!st.crossedStart && s > path.total * 0.5) s -= path.total;
          hd = st.done * path.total + s;
          if (hd > totalRace) hd = totalRace;
        }
        let rank = 1;
        if (path && totalRace > 0) {
          for (const [rid, info] of ghostBots) {
            if (botRaceDistance(path, info, rid, elapsed) > hd) rank++;
          }
        }
        const total = lastLobbyRoom?.players?.length ?? (ghostBots.size + 1);
        posSub = sub('Pos', `${rank}/${total}`);
      }
      lapHud.innerHTML =
        `<div class="hud-zone hud-left">${lapBlock(lapNum, st.target)}${leagueChip}</div>` +
        `<div class="hud-zone hud-center"><div class="hud-timeval">${formatLapTime(now - st.lapStart)}</div>${sub('Total', formatLapTime(now - st.raceStart))}</div>` +
        `<div class="hud-zone hud-right">${sub('Last', lastStr, 'muted')}${sub('Best', bestStr, 'best')}${posSub}</div>`;
    }
    // Battery indicator (left bottom corner).
    if (batteryHud) {
      let energy = 0;
      try {
        const ds = sprite(10).getProp('damageStatus');
        if (ds && typeof (ds as any).getaProp === 'function') energy = Math.max(0, Number((ds as any).getaProp(sym('energy')) ?? 0));
      } catch { /* ignore */ }
      const boostCode = String(setting('boostKey') || 'Space');
      const boostDown = keyPressed(macCodeForEventCode(boostCode)) || !!(window as any).__rrBoostHeld;
      const pct = Math.round(energy);
      if (batteryPct) batteryPct.textContent = `${pct}%`;
      if (batteryFill) batteryFill.style.width = `${Math.max(0, Math.min(100, energy))}%`;
      batteryHud.classList.toggle('low', energy <= 20);
      batteryHud.classList.toggle('boosting', boostDown);
      if (boostButton && batteryHud) boostButton.style.width = batteryHud.offsetWidth + 'px';
      if (boostDown) spawnBoostParticles(batteryHud);
      // Speed indicator to the right of the boost button (HUD style).
      if (speedHud) {
        let speedVal = 0;
        try {
          const v = Number(sprite(10).getProp('speed'));
          if (Number.isFinite(v)) speedVal = v;
        } catch { /* ignore */ }
        speedHud.textContent = String(Math.round(Math.abs(speedVal)));
        if (boostButton) {
          const r = boostButton.getBoundingClientRect();
          speedHud.style.left = `${Math.round(r.right + 8)}px`;
        }
      }
    }
  }
}

const onPlate = (r: Rect, s: { locH: number; locV: number }) =>
  s.locH >= r.left && s.locH <= r.right && s.locV >= r.top && s.locV <= r.bottom;

/** One frame of the spike traps: the 1 s arming, the rise/fall, and the damage. */
export function updateSpikeTrap() {
  if (!traps.length) return;
  const now = the.milliSeconds;
  for (const trap of traps) {
    const on = new Set<number>();
    // A 4-way battle has three bots on sprites 20, 30 and 90; every robot that stands on
    // the plate is hurt.
    const sprites = G.gBattle4 === 1 ? [10, 20, 30, 90] : [10, 20];
    for (const n of sprites) {
      const s = sprite(n);
      if (!s || !s.member || !onPlate(trap.rect, s)) continue;
      const state = (s.getProp('state') as { name?: string } | undefined)?.name;
      if (state && ['fall', 'stop', 'broken', 'over'].includes(state)) continue;
      on.add(n);
    }
    for (const n of [...trap.standing.keys()]) if (!on.has(n)) trap.standing.delete(n);
    for (const n of on) if (!trap.standing.has(n)) trap.standing.set(n, now);

    if (trap.upAt === 0 && [...trap.standing.values()].some((t) => now - t >= TRAP_DELAY)) {
      trap.upAt = now;
      trap.hitAt = 0;
    }

    let lift = 0;
    if (trap.upAt) {
      const age = now - trap.upAt;
      if (age < TRAP_RISE) lift = age / TRAP_RISE;
      else if (age < TRAP_UP) lift = 1;
      else if (age < TRAP_UP + TRAP_RISE) lift = 1 - (age - TRAP_UP) / TRAP_RISE;
      else {
        trap.upAt = 0;
        trap.standing.clear();
      }
      if (lift > 0.7 && (trap.hitAt === 0 || now - trap.hitAt >= TRAP_HIT_MS)) {
        trap.hitAt = now;
        for (const n of on) sendSprite(n, 'damage', TRAP_DAMAGE, sym('dirt'));
      }
    }
    trap.parts.position.y = trap.down + lift * trap.rise * 0.9;
    // The world's scene updates matrices without forcing them, so a mesh that moves needs
    // its own update or it draws where it was built (under the floor).
    trap.parts.updateMatrixWorld(true);
  }
}

/**
 * One alpha bitmap per direction, as sprites 15-18. Alpha 255 is wall, 0 is floor.
 *
 * Each map holds only the faces that stop *its* direction, as the original arena's four
 * maps do (a wall's right face stops motion in -x, its left face +x, and so on). A full
 * wall volume in every map made the robot stick: moving into the left wall, map 15
 * bounced it back (+dx), and the same frame's map 16 — which also held that wall and
 * now saw dx > 0 — bounced it forward again, so the robot ground into the wall from
 * that side and not from the other. A face band is also half outside the solid, so the
 * bounce comes before the robot is visibly inside the wall.
 */
type Face = 'left' | 'right' | 'up' | 'down';
/** The band across a solid's face that the matching direction collides with (map pixels). */
const FACE = 8;

function faceBand(s: Rect, dir: Face, kerb = false): Rect {
  // Walls keep a band half outside the solid (prevents tunneling). Kerbs are low, so
  // their band sits entirely inside the solid: the robot stops with its leading edge
  // at the kerb's visual edge (no invisible border outside it).
  if (kerb) {
    switch (dir) {
      case 'left':
        return { left: s.right - FACE, top: s.top, right: s.right, bottom: s.bottom };
      case 'right':
        return { left: s.left, top: s.top, right: s.left + FACE, bottom: s.bottom };
      case 'up':
        return { left: s.left, top: s.bottom - FACE, right: s.right, bottom: s.bottom };
      case 'down':
        return { left: s.left, top: s.top, right: s.right, bottom: s.top + FACE };
    }
  }
  const h = FACE / 2;
  switch (dir) {
    // Moving -x meets the solid's right face; +x its left face; -y its bottom; +y its top.
    case 'left':
      return { left: s.right - h, top: s.top, right: s.right + h, bottom: s.bottom };
    case 'right':
      return { left: s.left - h, top: s.top, right: s.left + h, bottom: s.bottom };
    case 'up':
      return { left: s.left, top: s.bottom - h, right: s.right, bottom: s.bottom + h };
    case 'down':
      return { left: s.left, top: s.top - h, right: s.right, bottom: s.top + h };
  }
}

/** Fill map-pixel rects into an existing alpha bitmap (alpha 255). */
function fillRects(img: DImage, rects: Rect[], bounds: CollisionBounds) {
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor((r.left - bounds.left) * bounds.scale));
    const x1 = Math.min(img.width, Math.ceil((r.right - bounds.left) * bounds.scale));
    const y0 = Math.max(0, Math.floor((r.top - bounds.top) * bounds.scale));
    const y1 = Math.min(img.height, Math.ceil((r.bottom - bounds.top) * bounds.scale));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * img.width + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = img.data[i + 3] = 255;
      }
    }
  }
  img.touch();
}

/** An alpha bitmap over the map's floor (its own rect, or the extended one). */
function mask(rects: Rect[]): DImage {
  const bounds = collisionBounds(mapExtents(map));
  const img = new DImage(bounds.cols, bounds.rows, 32);
  img.useAlpha = true;
  img.data.fill(0);
  fillRects(img, rects, bounds);
  return img;
}

/**
 * A map on the local arena (base 'arena') keeps the arena's own collisions and hazards,
 * so the robot is stopped by the crates, walls and fence exactly where the arena stops it.
 * The map's own walls are added on top of the arena's four alpha maps instead of replacing
 * them: a copy of each map gets the new walls' faces drawn in.
 */
function installArenaExtras() {
  if (!map.walls.length) return;
  // The arena puts its collision bitmaps on sprites 15-18 as its first frames run, which
  // can be after main.ts installs (?map=): wait for them, then add to copies of them.
  let tries = 0;
  const attempt = () => {
    const ready = [15, 16, 17, 18].every((n) => {
      const img = (sprite(n)?.member as BitmapMember | undefined)?.image;
      return !!img && img.width === MAP.width && img.height === MAP.height;
    });
    if (ready) return addToArenaMaps();
    if (++tries < 50) window.setTimeout(attempt, 100);
  };
  attempt();
}

/** Draw the map's own walls into copies of the arena's four collision maps. */
function addToArenaMaps() {
  const cast = (member('smoke') as BitmapMember | undefined)?.castLib ?? member('arena')?.castLib ?? G.world?.castLib;
  if (!cast) throw new Error('custom map: no cast to add the wall bitmaps to');
  const dirs: Face[] = ['left', 'right', 'up', 'down'];
  const copies = dirs.map((dir, i) => {
    const s = sprite(15 + i);
    const existing = (s?.member as BitmapMember | undefined)?.image;
    const same = existing && existing.width === MAP.width && existing.height === MAP.height;
    const image = new DImage(MAP.width, MAP.height, 32, same ? new Uint8ClampedArray(existing.data) : new Uint8ClampedArray(MAP.width * MAP.height * 4));
    image.useAlpha = true;
    fillRects(image, map.walls.map((w) => faceBand(w, dir, w.height <= KERB_HEIGHT)), collisionBounds(MAP));
    const m = newMember(cast, 'bitmap') as BitmapMember;
    m.name = `map-extra-wall-${i + 1}`;
    m.useAlpha = true;
    m.depth = 32;
    m.regPoint = [0, 0];
    m.image = image;
    return m;
  });
  cast.reindex();
  [15, 16, 17, 18].forEach((n, i) => {
    const s = sprite(n);
    // Puppeted, as the replaced maps are: without it the score puts the arena's own member
    // back on the next frame and the map's walls never collide.
    s.puppet = true;
    s.member = copies[i];
    s.visible = false;
  });
}

/** How deep the solid at each end of a fence is (map pixels). */
const FENCE_CAP = 6;

/**
 * The fence's two collision lines leave a gap between them, open at the fence's ends: a
 * robot driving along the fence could enter there and end up inside it (the lines only
 * answer motion across them, so they cannot close the ends themselves). A short solid at
 * each end, in the wall maps (which stop every direction), closes it.
 */
function fenceHalfWidth(f: Fence): number {
  return ((f.width ?? FENCE_OFFSET * 2) + FENCE_WIDTH) / 2;
}

function fenceEnds(): Rect[] {
  return map.fences.flatMap((f) => {
    if (f.rotation) return [];
    const half = fenceHalfWidth(f);
    return [
      { left: f.h - half, top: f.top - FENCE_CAP / 2, right: f.h + half, bottom: f.top + FENCE_CAP / 2 },
      { left: f.h - half, top: f.bottom - FENCE_CAP / 2, right: f.h + half, bottom: f.bottom + FENCE_CAP / 2 },
    ];
  });
}

/** Rotate a 2D vector by deg degrees. */
function rotVec(x: number, y: number, deg: number): { x: number; y: number } {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Fill a rotated rectangle (map coords) into an alpha bitmap. */
function fillRotatedRect(img: DImage, cx: number, cy: number, w: number, h: number, deg: number, bounds: CollisionBounds) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const hw = w / 2;
  const hh = h / 2;
  const corners = [
    { x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh },
  ].map((p) => ({
    x: cx + p.x * c - p.y * s,
    y: cy + p.x * s + p.y * c,
  }));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const x0 = Math.max(0, Math.floor((Math.min(...xs) - bounds.left) * bounds.scale));
  const x1 = Math.min(img.width, Math.ceil((Math.max(...xs) - bounds.left) * bounds.scale));
  const y0 = Math.max(0, Math.floor((Math.min(...ys) - bounds.top) * bounds.scale));
  const y1 = Math.min(img.height, Math.ceil((Math.max(...ys) - bounds.top) * bounds.scale));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const mx = bounds.left + (x + 0.5) / bounds.scale;
      const my = bounds.top + (y + 0.5) / bounds.scale;
      const dx = mx - cx;
      const dy = my - cy;
      const lx = dx * c + dy * s;
      const ly = -dx * s + dy * c;
      if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) {
        const i = (y * img.width + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = img.data[i + 3] = 255;
      }
    }
  }
  img.touch();
}

/** Add the four face bands of a rotated rectangle to the bitmap for dir. */
function addRotatedRectBands(img: DImage, dirIndex: number, cx: number, cy: number, w: number, h: number, deg: number, bounds: CollisionBounds, kerb = false) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const hw = w / 2;
  const hh = h / 2;
  const corners = [
    { x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh },
  ].map((p) => ({ x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c }));
  const origNormals = [
    { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
  ];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    let mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const n = rotVec(origNormals[i].x, origNormals[i].y, deg);
    const idx = Math.abs(n.x) >= Math.abs(n.y) ? (n.x >= 0 ? 0 : 1) : (n.y >= 0 ? 2 : 3);
    if (idx !== dirIndex) continue;
    // Kerbs: shift the band into the solid so it starts at the visual edge instead of
    // extending past it (no invisible border outside the kerb).
    if (kerb) {
      mid = { x: mid.x - (n.x * FACE) / 2, y: mid.y - (n.y * FACE) / 2 };
    }
    // The band runs along the face: its length is the edge length and its thickness is FACE.
    fillRotatedRect(img, mid.x, mid.y, len, FACE, angle, bounds);
  }
}

function wallMask(dir: Face): DImage {
  const bounds = collisionBounds(mapExtents(map));
  const img = new DImage(bounds.cols, bounds.rows, 32);
  img.useAlpha = true;
  img.data.fill(0);
  const dirIndex = (['left', 'right', 'up', 'down'] as Face[]).indexOf(dir);

  // Kerbs collide on every track by default. A built-in race environment can set
  // solidKerbs: false to make its kerbs visual only.
  const kerbEnv = map.racetrack === true ? raceEnvironment(map.name) : null;
  const openKerbs = kerbEnv !== null && kerbEnv.solidKerbs === false;

  // Axis-aligned walls (and rotated ones via oriented bands).
  for (const w of map.walls) {
    if (openKerbs && w.height <= KERB_HEIGHT) continue;
    const rot = w.rotation ?? 0;
    const isKerb = w.height <= KERB_HEIGHT;
    if (Math.abs(rot) < 0.001) {
      fillRects(img, [faceBand(w, dir, isKerb)], bounds);
    } else {
      const cx = (w.left + w.right) / 2;
      const cy = (w.top + w.bottom) / 2;
      const bw = w.right - w.left;
      const bh = w.bottom - w.top;
      addRotatedRectBands(img, dirIndex, cx, cy, bw, bh, rot, bounds, isKerb);
    }
  }

  // Non-rotated fence end caps.
  const caps = fenceEnds();
  for (const c of caps) fillRects(img, [faceBand(c, dir, false)], bounds);

  // Rotated fence end caps.
  for (const f of map.fences) {
    if (!f.rotation) continue;
    const width = f.width ?? FENCE_OFFSET * 2;
    const halfLen = (f.bottom - f.top) / 2;
    const cy = (f.top + f.bottom) / 2;
    for (const end of [-1, 1]) {
      const localY = end * halfLen;
      const rot = f.rotation;
      const off = rotVec(0, localY, rot);
      const capCx = f.h + off.x;
      const capCy = cy + off.y;
      addRotatedRectBands(img, dirIndex, capCx, capCy, width, FENCE_CAP, rot, bounds);
    }
  }

  img.touch();
  return img;
}

/** An alpha bitmap of one piece, the size of the piece, as sprites 5 and 6 need. */
function pieceBitmap(width: number, height: number, inside: (x: number, y: number) => boolean): DImage {
  const img = new DImage(Math.max(1, width), Math.max(1, height), 32);
  img.useAlpha = true;
  img.data.fill(0);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (!inside(x, y)) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = img.data[i + 3] = 255;
    }
  }
  img.touch();
  return img;
}

/**
 * Replace the hidden collision maps with the arena's own walls, one per direction, and
 * point the score's hazard sprites at the map's pieces. The sprites are puppeted so the
 * score doesn't put the original bitmaps back.
 *
 * 5 is the fire pit's grate (the robot behavior lights the pit and takes damage on it),
 * 6 is the floor pit that makes the robot tip, 25/26 are the fence lines.
 */
export function installCustomMap2D() {
  // Keep the module-level map in sync with the one actually chosen for this match.
  // Only override when stale; preserve a transferred (useMap) map.
  if (G.gCustomMap && map.name !== G.gCustomMap) {
    const found = findMap(G.gCustomMap);
    if (found) map = found;
  }
  // main.ts installs before playback for ?map=, while the arena's first frame installs
  // for lobby matches. Skip only when the same map is already installed; a different map
  // (a new match, or a new ?map=) must rebuild the collision bitmaps.
  if (installedMapName !== undefined && installedMapName === map.name) return;
  if (map.base === 'arena') {
    installArenaExtras();
    installedMapName = map.name;
    return;
  }
  const cast = (member('smoke') as BitmapMember | undefined)?.castLib ?? member('arena')?.castLib ?? G.world?.castLib;
  if (!cast) throw new Error('custom map: no cast to add the collision bitmaps to');
  // The floor the map drives on: the arena's rect, or the area the builder extended.
  const ext = mapExtents(map);

  const bitmap = (name: string, image: DImage) => {
    const m = newMember(cast, 'bitmap') as BitmapMember;
    m.name = name;
    m.useAlpha = true;
    m.depth = 32;
    m.regPoint = [0, 0];
    m.image = image;
    return m;
  };

  // 15 stops -x, 16 +x, 17 -y, 18 +y (s003's handleMove), so each gets its own faces.
  const dirs: Face[] = ['left', 'right', 'up', 'down'];
  const walls = dirs.map((dir, i) => bitmap(`map-wall-${i + 1}`, wallMask(dir)));
  cast.reindex();

  [15, 16, 17, 18].forEach((n, i) => {
    const s = sprite(n);
    s.puppet = true;
    s.member = walls[i];
    s.locH = ext.left;
    s.locV = ext.top;
    s.width = ext.right - ext.left;
    s.height = ext.bottom - ext.top;
    s.ink = 8; // matte ink: the alpha channel is the wall
    s.rotation = 0;
    s.skew = 0;
    s.visible = false;
  });

  // The fences: two thin lines per fence, one either side of it. Sprite 25 stops motion in
  // -x and 26 in +x, and each bounces (reversing dx) as it is hit, so the two lines must
  // not overlap: a robot's box (33 map pixels wide) meeting both at once bounces off one,
  // then off the other in the same frame, and grinds into the fence instead of leaving it.
  // The arena's own fence is built the same way (25 at h 1390, 26 at h 1382).
  const fenceLine = (side: -1 | 1) =>
    map.fences.flatMap((f) => {
      if (f.rotation) return [];
      const half = (f.width ?? FENCE_OFFSET * 2) / 2;
      const cx = f.h + side * half;
      return [{
        left: cx - FENCE_WIDTH / 2,
        top: f.top,
        right: cx + FENCE_WIDTH / 2,
        bottom: f.bottom,
      }];
    });
  const fences = [bitmap('map-fence-east', mask(fenceLine(1))), bitmap('map-fence-west', mask(fenceLine(-1)))];
  [25, 26].forEach((n, i) => {
    const s = sprite(n);
    s.puppet = true;
    s.member = fences[i];
    s.locH = ext.left;
    s.locV = ext.top;
    s.width = ext.right - ext.left;
    s.height = ext.bottom - ext.top;
    s.ink = 8;
    s.rotation = 0;
    s.skew = 0;
    s.visible = false;
  });

  // The fire pit: its grate bitmap, over the piece the map has (or an empty one).
  if (map.firePit) {
    const r = Math.round(map.firePit.radius);
    const size = Math.max(3, r * 2 + 1);
    const m = bitmap(
      'map-fire-pit',
      pieceBitmap(size, size, (x, y) => {
        const dx = x - (size - 1) / 2;
        const dy = y - (size - 1) / 2;
        return dx * dx + dy * dy <= r * r;
      }),
    );
    m.regPoint = [(size - 1) / 2, (size - 1) / 2];
    const s = sprite(5);
    s.puppet = true;
    s.member = m;
    // Puppeting keeps the score from putting its own bitmap back, but it also stops the
    // score's behavior channel, which is what gives this sprite its FireBehavior (the
    // robot behavior's initFire / stopFire light and douse the flames). Put it back by
    // hand, or the pit only ever smokes.
    s.scriptInstanceList = [new FireBehavior()];
    s.locH = map.firePit.h;
    s.locV = map.firePit.v;
    s.width = size;
    s.height = size;
    s.ink = 8;
    s.visible = false;
  } else {
    const s = sprite(5);
    s.puppet = true;
    s.member = bitmap('map-no-fire', mask([]));
    s.locH = ext.left;
    s.locV = ext.top;
    s.width = ext.right - ext.left;
    s.height = ext.bottom - ext.top;
    s.ink = 8;
    s.visible = false;
  }

  // The floor pit: the score tips a robot that `intersects` this rect, toward its loc,
  // so the sprite is exactly the pit, centred on it.
  const s6 = sprite(6);
  s6.puppet = true;
  s6.ink = 8;
  s6.rotation = 0;
  s6.visible = false;
  if (map.pit) {
    const w = Math.max(1, map.pit.right - map.pit.left);
    const h = Math.max(1, map.pit.bottom - map.pit.top);
    const m = bitmap('map-floor-pit', pieceBitmap(w, h, () => true));
    m.regPoint = [w / 2, h / 2];
    s6.member = m;
    s6.width = w;
    s6.height = h;
    s6.locH = (map.pit.left + map.pit.right) / 2;
    s6.locV = (map.pit.top + map.pit.bottom) / 2;
  } else {
    s6.member = bitmap('map-no-pit', mask([]));
    s6.width = ext.right - ext.left;
    s6.height = ext.bottom - ext.top;
    s6.locH = ext.left;
    s6.locV = ext.top;
  }
  cast.reindex();
  installedMapName = map.name;
}
