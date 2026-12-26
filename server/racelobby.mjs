// Public racing rooms: a player joins or creates a room, the room waits 60 seconds
// for more players, then enters the loading phase. Clients open the race map, ping
// while it is loading and report when it is loaded. When every player in the room
// has loaded, the server starts one synchronized 3,2,1,RAGE countdown for all
// players at once (startAt = now + 4 seconds). A racer that stops pinging (closed
// tab or crash) is dropped only after a long silence, never while still loading.
// Each player races locally and submits a total time. Public rooms with at least two
// players pay credits by rank: rank N of P players gets 10 * (P - N) credits (winner
// gets 10 per opponent).

import { randomBytes } from "node:crypto";
import { queueCredit, parseRobot } from "./economy.mjs";
import { setupOf } from "./garages.mjs";

export const RACE_LOBBY_WAIT_MS = 60_000;
export const RACE_LOBBY_MAX_PLAYERS = 16;
const RACE_LOAD_TIMEOUT_MS = 45_000;
const RACE_COUNTDOWN_MS = 4_000;
const RACE_LOBBY_FINISH_MS = 15 * 60_000;
const RACE_LOBBY_TTL_MS = 30 * 60_000;
const RACE_LOBBY_POINTS = 10;
// Public races fill every open spot with ghost bots up to this many racers.
const RACE_LOBBY_BOT_TARGET = 10;
// Each bot gets a fixed total race time: a per-league pace factor of the track's
// reference race time, so driving faster beats some bots and slower loses to them.
const BOT_NAMES = ["Rusty", "Vulture", "Rivet", "Torch", "Bulldozer", "Sprocket", "Nitro", "Wrecker", "Blitz"];
// Pace factors per league: Beginner bots are slower, Advanced bots are faster.
const BOT_PACE_BY_LEAGUE = {
  Beginner: [1.12, 1.18, 1.24, 1.3, 1.36, 1.42, 1.48, 1.54, 1.6],
  Intermediate: [0.98, 1.04, 1.1, 1.16, 1.22, 1.28, 1.34, 1.4, 1.46],
  Advanced: [0.84, 0.9, 0.96, 1.02, 1.08, 1.14, 1.2, 1.26, 1.32],
};
// Bots use simple robot builds (ram, wheels, motor, batteries); no weapon slot.
const BOT_LOOKS_BY_LEAGUE = {
  Beginner: [
    { parts: ["r1", "h2", "ma1", "b1"], pos: [] },
    { parts: ["r2", "h3", "mb1", "b2"], pos: [] },
    { parts: ["r1", "h2", "ma1", "b1", "b2"], pos: [] },
    { parts: ["r2", "h3", "mb1", "b1"], pos: [] },
    { parts: ["r1", "h3", "ma1", "b2"], pos: [] },
  ],
  Intermediate: [
    { parts: ["r2", "h3", "mb2", "b2"], pos: [] },
    { parts: ["r3", "h4", "mb2", "b3"], pos: [] },
    { parts: ["r2", "h4", "mb2", "b2", "b3"], pos: [] },
    { parts: ["r3", "h3", "mb2", "b3"], pos: [] },
    { parts: ["r2", "h4", "mb2", "b2"], pos: [] },
  ],
  Advanced: [
    { parts: ["r3", "h4", "mb3", "b3"], pos: [] },
    { parts: ["r3", "h5", "mb3", "b3", "b3"], pos: [] },
    { parts: ["r2", "h5", "mb3", "b3"], pos: [] },
    { parts: ["r3", "h4", "mb3", "b3"], pos: [] },
    { parts: ["r3", "h5", "mb3", "b3", "b3"], pos: [] },
  ],
};

/** Snapshot sent to clients. Player times stay null until submitted. */
export function roomSnapshot(room, now = Date.now()) {
  const players = [...room.players.values()].map((p) => ({
    robotid: p.robotid,
    name: p.robotname,
    time: Number.isFinite(p.time) ? p.time : null,
    prize: Number.isFinite(p.prize) ? p.prize : 0,
    loaded: !!p.loaded,
    // Bots are ghost cars; botTime is their total race time once it is known.
    ...(p.bot ? { bot: true, botTime: Number.isFinite(p.time) ? p.time : 0, pace: p.pace } : {}),
  }));
  const status = room.settled ? "done" : room.phase || "waiting";
  return {
    id: room.id,
    track: room.track,
    league: room.league,
    public: true,
    startAt: room.startAt || 0,
    waitUntil: room.waitUntil || 0,
    loadDeadline: room.loadDeadline || 0,
    now,
    status,
    playerCount: players.length,
    players,
    results: room.results || [],
  };
}

export class RaceLobby {
  constructor({ store, log, referenceRaceMs }) {
    this.store = store;
    this.log = log;
    this.referenceRaceMs = typeof referenceRaceMs === 'function' ? referenceRaceMs : () => 240000;
    this.rooms = new Map();
    this.timer = setInterval(() => this.cleanup(), 60_000);
    this.timer.unref?.();
  }

  /** Advance a room's phase from the server clock (waiting -> loading -> countdown -> racing -> done). */
  tick(room, now = Date.now()) {
    if (room.settled) {
      room.phase = "done";
      return;
    }
    if (room.phase === "waiting" && now >= room.waitUntil) {
      room.phase = "loading";
      room.loadDeadline = now + RACE_LOAD_TIMEOUT_MS;
      this.fillBots(room);
      this.log(`race lobby: ${room.id} loading (${room.players.size} players)`);
      this.broadcastGhost(room, this.stateMessage(room, now), null);
    }
    if (room.phase === "loading") {
      let players = [...room.players.values()];
      // Never start while a racer is still loading. Only racers that stopped pinging
      // (closed tab or crash) are dropped, after a long silence.
      if (now >= room.loadDeadline && players.some((p) => !p.loaded)) {
        for (const p of players.filter((x) => !x.loaded)) {
          room.players.delete(p.robotid);
          room.positions.delete(p.robotid);
          this.log(`race lobby: ${p.robotname} dropped from ${room.id} (map not loaded)`);
        }
        players = [...room.players.values()];
        if (!players.some((p) => !p.bot)) {
          this.rooms.delete(room.id);
          this.log(`race lobby: ${room.id} closed (no racer loaded the map)`);
          return;
        }
      }
      if (players.length > 0 && players.every((p) => p.loaded)) {
        room.phase = "countdown";
        room.startAt = now + RACE_COUNTDOWN_MS;
        this.log(`race lobby: ${room.id} countdown startAt=${room.startAt} (${players.length}/${players.length} loaded)`);
        this.broadcastGhost(room, this.stateMessage(room, now), null);
      }
    }
    if (room.phase === "countdown" && now >= room.startAt) {
      room.phase = "racing";
      this.broadcastGhost(room, this.stateMessage(room, now), null);
    }
    if (room.phase === "racing" && now > room.startAt + RACE_LOBBY_FINISH_MS) {
      this.settle(room);
      room.phase = "done";
    }
  }

  cleanup(now = Date.now()) {
    for (const [id, room] of this.rooms) {
      this.tick(room, now);
      if (now > room.waitUntil + RACE_LOBBY_TTL_MS) {
        this.closeGhostSockets(room);
        this.rooms.delete(id);
      }
    }
  }

  /** Close every live ghost update socket in a room. */
  closeGhostSockets(room) {
    for (const ws of room.ghostSockets?.values() || []) {
      try { ws.close(); } catch { /* already gone */ }
    }
    room.ghostSockets?.clear();
  }

  /** Send a JSON message to every ghost socket in the room, optionally skipping one racer. */
  broadcastGhost(room, msg, exceptRobotid) {
    if (!room.ghostSockets?.size) return;
    const text = JSON.stringify(msg);
    for (const [rid, ws] of room.ghostSockets) {
      if (rid === exceptRobotid || ws.readyState !== 1) continue;
      try { ws.send(text); } catch { /* closing */ }
    }
  }

  /** Compact room state pushed over the ghost socket (clients no longer poll the HTTP state). */
  stateMessage(room, now = Date.now()) {
    const snap = roomSnapshot(room, now);
    return { t: "state", status: snap.status, startAt: snap.startAt, now, players: snap.players, results: snap.results };
  }

  /** Public rooms still waiting for players. */
  list(now = Date.now()) {
    this.cleanup(now);
    return [...this.rooms.values()]
      .filter((room) => !room.settled && room.phase === "waiting" && room.players.size > 0)
      .sort((a, b) => a.waitUntil - b.waitUntil)
      .map((room) => roomSnapshot(room, now));
  }

  /** A racer's effective robot parts (regular robot, or the chosen racing setup slot). */
  racerRobot(robot, slot, league) {
    const slots = { ram: [], torn: [], hjul: [], motor: [], batteri: [], vapen: [] };
    let pos = [];
    try {
      const r = parseRobot(robot.propertyList);
      for (const k of Object.keys(slots)) slots[k] = [...(r.slots[k] || [])];
      pos = [...(r.wpnPos || [])];
    } catch { /* never-saved robot: no parts */ }
    const s = Number(slot);
    if (Number.isFinite(s) && s >= 1) {
      const setup = setupOf(this.store, robot.robotid, league, s);
      if (setup) {
        if (setup.ram) slots.ram = [setup.ram];
        if (setup.hjul) slots.hjul = [setup.hjul];
        if (setup.motor) slots.motor = [setup.motor];
        if (setup.batteri) slots.batteri = [setup.batteri];
        if (setup.batteri2) slots.batteri.push(setup.batteri2);
        slots.vapen = [];
        slots.torn = setup.torn ? [setup.torn] : [];
      }
    }
    let parts = [...slots.ram, ...slots.torn, ...slots.hjul, ...slots.motor, ...slots.batteri, ...slots.vapen];
    // Never-saved robots race as the client's default test robot (main.ts offlineRobot).
    if (!parts.length) {
      parts = ["r1", "h2", "ma1", "b1", "v6"];
      pos = ["f"];
    }
    return { parts, pos, map: robot.map || "" };
  }

  enter({ member, robot, track, league, slot }, now = Date.now()) {
    this.cleanup(now);
    const trackKey = String(track || "").trim().toLowerCase();
    const lg = String(league || "Beginner");
    if (!trackKey || trackKey.length > 64) return { ok: false, status: 400, error: "bad track" };
    const matches = (room) => !room.settled && room.phase === "waiting" && room.track.toLowerCase() === trackKey && room.league === lg && (room.players.has(robot.robotid) || room.players.size < RACE_LOBBY_MAX_PLAYERS);
    // Reuse the room this robot is already in, else the first open matching room.
    const existing = [...this.rooms.values()]
      .filter(matches)
      .sort((a, b) => Number(b.players.has(robot.robotid)) - Number(a.players.has(robot.robotid)) || a.waitUntil - b.waitUntil)[0];
    // One waiting room per robot: leave any other waiting room.
    for (const old of [...this.rooms.values()]) {
      if (old === existing) continue;
      if (old.settled || old.phase !== "waiting") continue;
      const p = old.players.get(robot.robotid);
      if (p && p.memberId === member.id) {
        old.players.delete(robot.robotid);
        old.positions.delete(robot.robotid);
        const oldWs = old.ghostSockets?.get(robot.robotid);
        if (oldWs) { old.ghostSockets.delete(robot.robotid); try { oldWs.close(); } catch { /* gone */ } }
        this.broadcastGhost(old, { t: "l", robotid: robot.robotid }, robot.robotid);
        if (old.players.size === 0) { this.closeGhostSockets(old); this.rooms.delete(old.id); }
      }
    }
    const room = existing || this.createRoom(track, lg, now);
    this.addPlayer(room, member, robot, slot);
    this.log(`race lobby: ${robot.robotname} entered ${room.id} (${room.track} ${room.league}, ${room.players.size} players)`);
    return { ok: true, room: roomSnapshot(room, now) };
  }

  createRoom(track, league, now) {
    let id = "";
    do id = randomBytes(6).toString("hex");
    while (this.rooms.has(id));
    const room = {
      id,
      track,
      league,
      public: true,
      createdAt: now,
      waitUntil: now + RACE_LOBBY_WAIT_MS,
      phase: "waiting",
      startAt: 0,
      loadDeadline: 0,
      settled: false,
      botTimesSet: false,
      results: null,
      players: new Map(),
      positions: new Map(),
      ghostSockets: new Map(),
    };
    this.rooms.set(id, room);
    return room;
  }

  /** Fill a public room with ghost bots, so every race has RACE_LOBBY_BOT_TARGET racers. */
  fillBots(room) {
    if (![...room.players.values()].some((p) => !p.bot)) return;
    const need = Math.max(0, RACE_LOBBY_BOT_TARGET - room.players.size);
    if (!need) return;
    const reference = Math.max(1000, Number(this.referenceRaceMs(room.track, room.league)) || 240000);
    let seed = 0;
    for (const ch of room.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const paceList = BOT_PACE_BY_LEAGUE[room.league] || BOT_PACE_BY_LEAGUE.Beginner;
    const lookList = BOT_LOOKS_BY_LEAGUE[room.league] || BOT_LOOKS_BY_LEAGUE.Beginner;
    // Mixed pace list per room, so consecutive rooms do not use the same bot speeds.
    const paces = paceList.map((pace, i) => ({ pace, k: (seed + i * 7919) % 1000 }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.pace);
    for (let i = 0; i < need; i++) {
      let rid = -(i + 1);
      while (room.players.has(rid)) rid--;
      const look = lookList[(seed + i) % lookList.length];
      room.players.set(rid, {
        robotid: rid,
        memberId: 0,
        robotname: BOT_NAMES[(seed + i) % BOT_NAMES.length],
        bot: true,
        pace: paces[i % paces.length],
        time: Math.max(1000, Math.round(reference * paces[i % paces.length])),
        finishedAt: null,
        prize: 0,
        awarded: false,
        loaded: true,
        robot: { parts: [...look.parts], pos: [...look.pos], map: "" },
      });
    }
    this.log(`race lobby: ${room.id} added ${need} ghost bots (${room.players.size} racers)`);
  }

  addPlayer(room, member, robot, slot = 0) {
    const prev = room.players.get(robot.robotid);
    room.players.set(robot.robotid, {
      robotid: robot.robotid,
      memberId: member.id,
      robotname: robot.robotname,
      time: prev ? prev.time : null,
      finishedAt: prev ? prev.finishedAt : null,
      prize: prev ? prev.prize : 0,
      awarded: prev ? prev.awarded : false,
      loaded: false,
      robot: this.racerRobot(robot, slot, room.league),
    });
  }

  join({ member, robot, room: roomId, slot }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    if (room.settled) return { ok: false, status: 409, error: "race already finished" };
    if (room.phase !== "waiting") return { ok: false, status: 409, error: "race already started" };
    if (!room.players.has(robot.robotid) && room.players.size >= RACE_LOBBY_MAX_PLAYERS) return { ok: false, status: 409, error: "race is full" };
    this.addPlayer(room, member, robot, slot);
    this.log(`race lobby: ${robot.robotname} joined ${room.id} (${room.players.size} players)`);
    return { ok: true, room: roomSnapshot(room, now) };
  }

  leave({ member, robot, room: roomId }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: true };
    // Once the countdown starts the racer belongs to the race: leaving the page must
    // not remove them from the room or from its results.
    if (room.phase !== "waiting" && room.phase !== "loading") {
      return { ok: true, room: roomSnapshot(room, now) };
    }
    const p = room.players.get(robot.robotid);
    if (p && p.memberId === member.id) {
      room.players.delete(robot.robotid);
      room.positions.delete(robot.robotid);
      const ws = room.ghostSockets?.get(robot.robotid);
      if (ws) { room.ghostSockets.delete(robot.robotid); try { ws.close(); } catch { /* gone */ } }
      this.broadcastGhost(room, { t: "l", robotid: robot.robotid }, robot.robotid);
      const humansLeft = [...room.players.values()].some((p) => !p.bot);
      if ((room.players.size === 0 || !humansLeft) && !room.settled) { this.closeGhostSockets(room); this.rooms.delete(room.id); }
      else this.tick(room, now);
    }
    return { ok: true, room: this.rooms.has(room.id) ? roomSnapshot(room, now) : null };
  }

  /** An unloaded racer is still loading its map: keep the room's load deadline open. */
  loading({ member, robot, room: roomId }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    if (!player.loaded && room.phase === "loading") {
      room.loadDeadline = now + RACE_LOAD_TIMEOUT_MS;
      player.loadingAt = now;
    }
    return { ok: true, room: roomSnapshot(room, now) };
  }

  /** A racer reports that its map is loaded. The server counts it towards the synchronized countdown. */
  ready({ member, robot, room: roomId }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    if (!player.loaded) {
      player.loaded = true;
      player.loadedAt = now;
      this.log(`race lobby: ${player.robotname} loaded ${room.id} (${[...room.players.values()].filter((p) => p.loaded).length}/${room.players.size})`);
    }
    this.tick(room, now);
    return { ok: true, room: roomSnapshot(room, now) };
  }

  /** One racer's robot look (parts and paint map) for opponents' ghost cars. */
  robot(roomId, robotid, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return null;
    const p = room.players.get(Number(robotid));
    if (!p || !p.robot) return null;
    return { robotid: p.robotid, name: p.robotname, parts: p.robot.parts, pos: p.robot.pos, map: p.robot.map };
  }

  state(roomId, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return null;
    return roomSnapshot(room, now);
  }

  submit({ member, robot, room: roomId, time }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    const t = Number(time);
    if (!Number.isFinite(t) || t < 1000 || t > 3600000) return { ok: false, status: 400, error: "bad time" };
    let changed = false;
    if (!Number.isFinite(player.time)) {
      player.time = Math.round(t);
      player.finishedAt = now;
      const n = room.players.size;
      // Rank counts every racer with a faster time, bots included.
      const better = [...room.players.values()].filter(
        (p) => p !== player && Number.isFinite(p.time) && p.time < player.time,
      ).length;
      const rank = better + 1;
      const prize = room.public && n >= 2 ? Math.max(0, (n - rank) * RACE_LOBBY_POINTS) : 0;
      player.prize = prize;
      if (prize > 0 && !player.awarded) {
        const target = this.store.robot(player.robotid);
        if (target && target.memberId === player.memberId) {
          queueCredit(target, prize, `public race ${room.track} ${room.league}: rank ${rank}/${n}`);
          this.log(`economy: public race ${room.track} ${room.league} #${rank}/${n} ${target.robotname} queued ${prize} credits`);
          player.awarded = true;
          changed = true;
        }
      }
    }
    if (changed) this.store.save();
    // Settle once every player has finished; otherwise push the updated standings.
    if (!room.settled && [...room.players.values()].every((p) => Number.isFinite(p.time))) {
      this.settle(room);
    } else {
      this.broadcastGhost(room, this.stateMessage(room, now), null);
    }
    this.tick(room, now);
    return { ok: true, room: roomSnapshot(room, now) };
  }

  updatePosition({ member, robot, room: roomId, h, v, r }, now = Date.now()) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    if (room.settled) return { ok: true };
    this.tick(room, now);
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    const hh = Number(h);
    const vv = Number(v);
    if (!Number.isFinite(hh) || !Number.isFinite(vv)) return { ok: false, status: 400, error: "bad position" };
    const pos = {
      robotid: robot.robotid,
      name: player.robotname,
      // Keep sub-pixel precision: one map pixel is 20 world units, so rounding
      // makes slow ghosts step in visible jumps.
      h: Math.round(hh * 1000) / 1000,
      v: Math.round(vv * 1000) / 1000,
      r: Number.isFinite(Number(r)) ? Math.round(Number(r) * 100) / 100 : 0,
      at: now,
    };
    room.positions.set(robot.robotid, pos);
    // Compact array payload: [robotid, h, v, r, sendTime].
    this.broadcastGhost(room, { t: "p", d: [pos.robotid, pos.h, pos.v, pos.r, pos.at] }, robot.robotid);
    return { ok: true };
  }

  /** A racer opens the live ghost channel: push opponents' positions over the socket. */
  attachGhost({ member, robot, room: roomId }, ws, now = Date.now()) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    this.tick(room, now);
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    if (!room.ghostSockets) room.ghostSockets = new Map();
    const old = room.ghostSockets.get(robot.robotid);
    if (old && old !== ws) { try { old.close(4000, "replaced"); } catch { /* gone */ } }
    room.ghostSockets.set(robot.robotid, ws);
    const positions = [...room.positions.values()]
      .filter((p) => p.robotid !== robot.robotid && now - p.at < 10_000)
      .map((p) => [p.robotid, p.h, p.v, p.r, p.at]);
    try {
      ws.send(JSON.stringify({ t: "snapshot", positions, now }));
      ws.send(JSON.stringify(this.stateMessage(room, now)));
    } catch { /* closing */ }
    return { ok: true, room };
  }

  /** A racer's ghost socket closed. */
  detachGhost(roomId, robotid, ws) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room?.ghostSockets) return;
    if (room.ghostSockets.get(robotid) === ws) room.ghostSockets.delete(robotid);
  }

  positions(roomId, now = Date.now()) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return null;
    return [...room.positions.values()].filter((p) => now - p.at < 10_000);
  }

  settle(room) {
    if (room.settled) return;
    const players = [...room.players.values()];
    const n = players.length;
    const ranked = players
      .filter((p) => Number.isFinite(p.time))
      .sort((a, b) => a.time - b.time || (a.finishedAt || 0) - (b.finishedAt || 0));
    const results = [];
    let changed = false;
    for (let i = 0; i < ranked.length; i++) {
      const p = ranked[i];
      const rank = i + 1;
      const prize = p.bot ? 0 : Number.isFinite(p.prize) ? p.prize : (room.public && n >= 2 ? Math.max(0, (n - rank) * RACE_LOBBY_POINTS) : 0);
      p.prize = prize;
      if (!p.bot && prize > 0 && !p.awarded) {
        const target = this.store.robot(p.robotid);
        if (target && target.memberId === p.memberId) {
          queueCredit(target, prize, `public race ${room.track} ${room.league}: rank ${rank}/${n}`);
          this.log(`economy: public race ${room.track} ${room.league} #${rank}/${n} ${target.robotname} queued ${prize} credits`);
          p.awarded = true;
          changed = true;
        }
      }
      results.push({ rank, robotid: p.robotid, name: p.robotname, time: p.time, prize });
    }
    // Include unfinished players after the finishers, with no prize.
    for (const p of players.filter((x) => !Number.isFinite(x.time))) {
      results.push({ rank: results.length + 1, robotid: p.robotid, name: p.robotname, time: null, prize: 0 });
    }
    room.results = results;
    room.settled = true;
    room.phase = "done";
    this.broadcastGhost(room, this.stateMessage(room), null);
    this.broadcastGhost(room, { t: "done" }, null);
    this.closeGhostSockets(room);
    if (changed) this.store.save();
  }
}
