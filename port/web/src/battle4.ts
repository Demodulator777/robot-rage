// The 4-way battle: four robots (the player on sprite 10 and three bots on
// sprites 20, 30 and 90) fight until one is left. The last robot standing gets
// 50 credits (server/api.mjs, claimbattlewin). A player who is knocked out does
// not leave: they keep the camera and watch the rest of the battle.
//
// This file only keeps the battle's bookkeeping. The robots' AI lives in
// houserobot.ts, and the arena's match framescript calls battleCheckEnd() each
// frame.

import { G, dot, sendSprite, sprite } from './director';
import { LPropList, lingoString, sym } from './lingo';
import { RobotWarsReceive, RobotWarsSend } from './movies/robotwars/s019-net-lingo';

/** The four robot sprites, in slot order. Sprite 10 is always the local player. */
export const BATTLE_SPRITES = [10, 20, 30, 90];

/** How a robot is named in the battle's chat lines. */
export function battleRobotName(sp: number): string {
  return sp === 10 ? 'You' : 'Robot ' + { 20: '2', 30: '3', 90: '4' }[sp as 20 | 30 | 90];
}

/** Whether this run is a 4-way battle (main.ts sets gBattle4 from ?battle4). */
export const battleActive = () => G.gBattle4 === 1;

/** The sprites already knocked out. */
export function battleOut(): Set<number> {
  if (!(G.gBattleOut instanceof Set)) G.gBattleOut = new Set<number>();
  return G.gBattleOut as Set<number>;
}

/** A robot's state name, or '' when it has no behavior yet. */
function stateName(sp: number): string {
  const state = sprite(sp).getProp('state') as { name?: string } | undefined;
  return state?.name ?? '';
}

/** Whether a robot can no longer fight: it is out, or its armour is gone. */
export function battleRobotOut(sp: number): boolean {
  if (battleOut().has(sp)) return true;
  const state = stateName(sp);
  if (!state) return true;
  if (['init', 'stop', 'broken', 'fall'].includes(state)) return true;
  const ds = sprite(sp).getProp('damageStatus');
  const pansar = ds instanceof LPropList ? Number(ds.getaProp(sym('pansar')) ?? 1) : 1;
  return pansar <= 0;
}

/** The robots still fighting. */
export function battleAlive(): number[] {
  return BATTLE_SPRITES.filter((sp) => !battleRobotOut(sp));
}

/** Mark a robot out of the battle (called when its armor reaches 0). */
export function battleEliminate(sp: number) {
  if (!battleActive()) return;
  const out = battleOut();
  if (out.has(sp)) return;
  out.add(sp);
  if (sp === 10) {
    G.gBattleSpectate = 1;
    sendSprite(211, sym('addChatLine'), 'You are out. Drag to look around, wheel to zoom, and press C for the next robot.');
  } else {
    sendSprite(211, sym('addChatLine'), battleRobotName(sp) + ' is out.');
  }
}

/** The claim waiting for the server's reply (battleClaimReply), or undefined. */
let claimId: number | undefined;

/** The last-survivor prize: 50 credits, queued by the server like other prizes. */
export function battleClaim() {
  claimId = undefined;
  try {
    const info = new LPropList();
    info.addProp('action', 'claimbattlewin');
    info.addProp('sessionid', dot(G.gLobby, 'session'));
    const rid = Number(dot(G.gGameGlobals, 'userID')) || Number(dot(G.gUserData, 'robotid')) || 0;
    info.addProp('robotid', rid);
    info.addProp('robotname', dot(G.gUserData, 'robotname'));
    claimId = RobotWarsSend(lingoString(dot(G.gVersionList, 'mainasp', 'version')), info);
  } catch {
    // No session (offline play): the battle still runs, it just pays nothing.
  }
}

/**
 * The reply to the prize claim, said in the chat: the credits paid, or why nothing was
 * paid. A robot can win one prize per ten minutes (server/api.mjs, claimbattlewin), and
 * the battle must say so instead of promising credits it did not get. Called each frame
 * while the result is up.
 */
export function battleClaimReply() {
  if (claimId === undefined) return;
  const r = RobotWarsReceive(claimId);
  // Not a property list yet: the server has not answered.
  if (!(r instanceof LPropList)) return;
  claimId = undefined;
  const amount = Number(r.getaProp(sym('amount')) ?? 0);
  const wait = Number(r.getaProp(sym('wait')) ?? 0);
  if (amount > 0) {
    sendSprite(211, sym('addChatLine'), 'You won the battle: ' + amount + ' credits.');
  } else if (wait > 0) {
    sendSprite(211, sym('addChatLine'), 'No prize this time: this robot won a battle in the last 10 minutes. Try again in ' + Math.ceil(wait / 60000) + ' min.');
  } else {
    sendSprite(211, sym('addChatLine'), 'No prize this time.');
  }
}

/** A robot's armour and battery, or 0 when it has no behavior yet. */
function stats(sp: number): { armour: number; energy: number } {
  const ds = sprite(sp).getProp('damageStatus');
  if (!(ds instanceof LPropList)) return { armour: 0, energy: 0 };
  return {
    armour: Math.max(0, Number(ds.getaProp(sym('pansar')) ?? 0)),
    energy: Math.max(0, Number(ds.getaProp(sym('energy')) ?? 0)),
  };
}

/**
 * End the battle when one robot is left. It waits a moment before telling the
 * framescript to leave, so the result line can be read. Returns true on the
 * frame the battle ends.
 */
export function battleCheckEnd(): boolean {
  if (!battleActive() || G.gBattleStarted !== 1 || G.gBattleOver === 1) return false;
  let alive = battleAlive();
  let draw = false;
  if (alive.length > 1) {
    // Every robot out of battery: no robot can drive or fire, so the fight would
    // never end. Nobody won, so the battle is a draw and pays nothing.
    if (alive.some((sp) => stats(sp).energy > 0)) return false;
    for (const sp of alive) battleOut().add(sp);
    alive = [];
    draw = true;
  }
  G.gBattleOver = 1;
  const winner = alive[0];
  if (draw) {
    sendSprite(211, sym('addChatLine'), 'Every robot is out of battery. The battle is a draw.');
  } else if (winner === 10) {
    battleClaim();
    sendSprite(211, sym('addChatLine'), 'You are the last robot standing.');
  } else if (winner === undefined) {
    sendSprite(211, sym('addChatLine'), 'The battle is over: no robot is left.');
  } else {
    sendSprite(211, sym('addChatLine'), 'The battle is over: ' + battleRobotName(winner) + ' won. 50 credits to it.');
  }
  G.gBattleEndAt = Date.now() + 4000;
  return true;
}

/**
 * The robot the camera watches once the player is out: a robot still fighting.
 * Before that (and if no bot is left) it is the player's own robot.
 */
export function battleWatchSprite(): number {
  const alive = battleAlive().filter((sp) => sp !== 10);
  const pinned = Number(G.gSpectateTarget);
  if (alive.includes(pinned)) return pinned;
  const next = alive[0] ?? 10;
  G.gSpectateTarget = next;
  return next;
}

/** Whether the result line has been up long enough to leave the arena. */
export function battleReadyToLeave(): boolean {
  return G.gBattleOver === 1 && Date.now() >= Number(G.gBattleEndAt ?? 0);
}
