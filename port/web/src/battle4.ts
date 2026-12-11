// The 4-way battle: four robots (the player on sprite 10 and three bots on
// sprites 20, 30 and 40) fight until one is left. The last robot standing gets
// 50 credits (server/api.mjs, claimbattlewin). A player who is knocked out does
// not leave: they keep the camera and watch the rest of the battle.
//
// This file only keeps the battle's bookkeeping. The robots' AI lives in
// houserobot.ts, and the arena's match framescript calls battleCheckEnd() each
// frame.

import { G, dot, postNetText, sendSprite, sprite } from './director';
import { LPropList, lingoString, sym } from './lingo';

/** The four robot sprites, in slot order. Sprite 10 is always the local player. */
export const BATTLE_SPRITES = [10, 20, 30, 40];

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
    sendSprite(211, sym('addChatLine'), 'Robot ' + sp / 10 + ' is out.');
  }
}

/** The last-survivor prize: 50 credits, queued by the server like other prizes. */
export function battleClaim() {
  try {
    const url = lingoString(G.gUrl) + lingoString(dot(G.gVersionList, 'mainasp', 'version'));
    const info = new LPropList();
    info.addProp('action', 'claimbattlewin');
    info.addProp('sessionid', dot(G.gLobby, 'session'));
    const rid = Number(dot(G.gGameGlobals, 'userID')) || Number(dot(G.gUserData, 'robotid')) || 0;
    info.addProp('robotid', rid);
    info.addProp('robotname', dot(G.gUserData, 'robotname'));
    postNetText(url, info);
  } catch {
    // No session (offline play): the battle still runs, it just pays nothing.
  }
}

/**
 * End the battle when one robot is left. It waits a moment before telling the
 * framescript to leave, so the result line can be read. Returns true on the
 * frame the battle ends.
 */
export function battleCheckEnd(): boolean {
  if (!battleActive() || G.gBattleStarted !== 1 || G.gBattleOver === 1) return false;
  const alive = battleAlive();
  if (alive.length > 1) return false;
  G.gBattleOver = 1;
  const winner = alive[0];
  if (winner === 10) {
    battleClaim();
    sendSprite(211, sym('addChatLine'), 'You are the last robot standing: 50 credits!');
  } else if (winner === undefined) {
    sendSprite(211, sym('addChatLine'), 'The battle is over: no robot is left.');
  } else {
    sendSprite(211, sym('addChatLine'), 'The battle is over: Robot ' + winner / 10 + ' won. 50 credits to it.');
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
