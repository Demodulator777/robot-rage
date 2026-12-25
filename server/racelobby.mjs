// Public racing rooms: a player joins or creates a room, the room waits 60 seconds
// for more players, then everyone starts together. Each player races locally and
// submits a total time. Public rooms with at least two players pay credits by rank:
// rank N of P players gets 10 * (P - N) credits (winner gets 10 per opponent).

import { randomBytes } from "node:crypto";
import { queueCredit } from "./economy.mjs";

export const RACE_LOBBY_WAIT_MS = 60_000;
export const RACE_LOBBY_MAX_PLAYERS = 16;
const RACE_LOBBY_FINISH_MS = 15 * 60_000;
const RACE_LOBBY_TTL_MS = 30 * 60_000;
const RACE_LOBBY_POINTS = 10;

/** Snapshot sent to clients. Player times stay null until submitted. */
export function roomSnapshot(room, now = Date.now()) {
  const players = [...room.players.values()].map((p) => ({
    robotid: p.robotid,
    name: p.robotname,
    time: Number.isFinite(p.time) ? p.time : null,
    prize: Number.isFinite(p.prize) ? p.prize : 0,
  }));
  return {
    id: room.id,
    track: room.track,
    league: room.league,
    public: true,
    startAt: room.startAt,
    now,
    status: room.settled ? "done" : now < room.startAt ? "waiting" : "racing",
    playerCount: players.length,
    players,
    results: room.results || [],
  };
}

export class RaceLobby {
  constructor({ store, log }) {
    this.store = store;
    this.log = log;
    this.rooms = new Map();
    this.timer = setInterval(() => this.cleanup(), 60_000);
    this.timer.unref?.();
  }

  cleanup(now = Date.now()) {
    for (const [id, room] of this.rooms) {
      if (!room.settled && now > room.startAt + RACE_LOBBY_FINISH_MS) this.settle(room);
      if (now > room.startAt + RACE_LOBBY_TTL_MS) this.rooms.delete(id);
    }
  }

  /** Public rooms still waiting for players. */
  list(now = Date.now()) {
    this.cleanup(now);
    return [...this.rooms.values()]
      .filter((room) => !room.settled && now < room.startAt && room.players.size > 0)
      .sort((a, b) => a.startAt - b.startAt)
      .map((room) => roomSnapshot(room, now));
  }

  enter({ member, robot, track, league }, now = Date.now()) {
    this.cleanup(now);
    const trackKey = String(track || "").trim().toLowerCase();
    const lg = String(league || "Beginner");
    if (!trackKey || trackKey.length > 64) return { ok: false, status: 400, error: "bad track" };
    const matches = (room) => !room.settled && now < room.startAt && room.track.toLowerCase() === trackKey && room.league === lg && (room.players.has(robot.robotid) || room.players.size < RACE_LOBBY_MAX_PLAYERS);
    // Reuse the room this robot is already in, else the first open matching room.
    const existing = [...this.rooms.values()]
      .filter(matches)
      .sort((a, b) => Number(b.players.has(robot.robotid)) - Number(a.players.has(robot.robotid)) || a.startAt - b.startAt)[0];
    // One waiting room per robot: leave any other waiting room.
    for (const old of [...this.rooms.values()]) {
      if (old === existing) continue;
      const p = old.players.get(robot.robotid);
      if (p && p.memberId === member.id && !old.settled) {
        old.players.delete(robot.robotid);
        if (old.players.size === 0) this.rooms.delete(old.id);
      }
    }
    const room = existing || this.createRoom(track, lg, now);
    this.addPlayer(room, member, robot);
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
      startAt: now + RACE_LOBBY_WAIT_MS,
      settled: false,
      results: null,
      players: new Map(),
      positions: new Map(),
    };
    this.rooms.set(id, room);
    return room;
  }

  addPlayer(room, member, robot) {
    room.players.set(robot.robotid, {
      robotid: robot.robotid,
      memberId: member.id,
      robotname: robot.robotname,
      time: null,
      finishedAt: null,
      prize: 0,
      awarded: false,
    });
  }

  join({ member, robot, room: roomId }, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    if (room.settled) return { ok: false, status: 409, error: "race already finished" };
    if (now >= room.startAt) return { ok: false, status: 409, error: "race already started" };
    if (!room.players.has(robot.robotid) && room.players.size >= RACE_LOBBY_MAX_PLAYERS) return { ok: false, status: 409, error: "race is full" };
    this.addPlayer(room, member, robot);
    this.log(`race lobby: ${robot.robotname} joined ${room.id} (${room.players.size} players)`);
    return { ok: true, room: roomSnapshot(room, now) };
  }

  leave({ member, robot, room: roomId }, now = Date.now()) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: true };
    const p = room.players.get(robot.robotid);
    if (p && p.memberId === member.id) {
      room.players.delete(robot.robotid);
      if (room.players.size === 0 && !room.settled) this.rooms.delete(room.id);
    }
    return { ok: true, room: this.rooms.has(room.id) ? roomSnapshot(room, now) : null };
  }

  state(roomId, now = Date.now()) {
    this.cleanup(now);
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return null;
    if (!room.settled && now > room.startAt + RACE_LOBBY_TTL_MS) {
      this.rooms.delete(room.id);
      return null;
    }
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
      const finished = [...room.players.values()].filter((p) => Number.isFinite(p.time)).length;
      const rank = finished;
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
    // Settle once every player has finished.
    if (!room.settled && [...room.players.values()].every((p) => Number.isFinite(p.time))) {
      this.settle(room);
    }
    return { ok: true, room: roomSnapshot(room, now) };
  }

  updatePosition({ member, robot, room: roomId, h, v, r }, now = Date.now()) {
    const room = this.rooms.get(String(roomId || ""));
    if (!room) return { ok: false, status: 404, error: "race not found" };
    if (room.settled) return { ok: false, status: 409, error: "race finished" };
    const player = room.players.get(robot.robotid);
    if (!player || player.memberId !== member.id) return { ok: false, status: 403, error: "forbidden" };
    const hh = Number(h);
    const vv = Number(v);
    if (!Number.isFinite(hh) || !Number.isFinite(vv)) return { ok: false, status: 400, error: "bad position" };
    room.positions.set(robot.robotid, {
      robotid: robot.robotid,
      name: player.robotname,
      h: Math.round(hh),
      v: Math.round(vv),
      r: Number.isFinite(Number(r)) ? Number(r) : 0,
      at: now,
    });
    return { ok: true };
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
      const prize = Number.isFinite(p.prize) ? p.prize : (room.public && n >= 2 ? Math.max(0, (n - rank) * RACE_LOBBY_POINTS) : 0);
      p.prize = prize;
      if (prize > 0 && !p.awarded) {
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
    if (changed) this.store.save();
  }
}
