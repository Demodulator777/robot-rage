// Robot Rage self-hosted server: static files, the game's HTTP backend, the
// IRC lobby and the peer relay, all on one port.
//
//   PORT=8080 DATA_DIR=./data node server/index.mjs     serves public/ (dirplayer)
//   APP_DIR=port/web/dist ...   serves the port's production build instead (hosting):
//     ASSETS_DIR (default port/assets) as /assets, and of GAME_DIR (default
//     public/game) only the files the port reads, never the original movies
//   ICE_SERVERS=stun:stun.example.org:3478 ...   STUN for direct matches (default Google's; '' for none)
//   ADMIN_TOKEN=<secret> ...   enables the admin actions (credits, kicks and bans), from this machine only
//   TRUST_PROXY=cloudflare|xff ...   the client's address from CF-Connecting-IP or the last
//     X-Forwarded-For hop (for limits, logs and bans); unset: the socket's
//   LOG_DIR=./logs LOG_DAYS=14 ...   also log to one file per day, deleted after LOG_DAYS
//   Limits (server/limits.mjs, defaults in brackets): LOGIN_FAILS_PER_ACCOUNT [5],
//     LOGIN_FAILS_PER_ADDRESS [20], LOGIN_LOCK_MIN [1, doubling], LOGIN_LOCK_MAX_MIN [60],
//     LOGIN_FORGET_MIN [60], ACCOUNTS_PER_DAY [5], API_PER_MIN [600], API_MAX_BODY_KB [1024],
//     WS_PER_ADDRESS [40], WS_TOTAL [2000], WS_NEW_PER_MIN [120], WS_MAX_PAYLOAD_KB [256],
//     WS_PING_SEC [30], IRC_MAX_LINE [1024], IRC_LINES_PER_10S [200], IRC_CHAT_PER_10S [10],
//     IRC_REGISTER_SEC [60], RELAY_MSGS_PER_SEC [1000], RELAY_KB_PER_SEC [1024],
//     RELAY_PEERS_PER_HOST [8], RELAY_SILENT_SEC [20], SESSION_DAYS [30], CLIENT_ERRORS_PER_MIN [30]; 0 turns a
//     limit off
//   IRC_REQUIRE_SESSION=1 ...   the lobby takes a nick only with a session owning its robot as
//     PASS (the port sends it; the original and dirplayer send none, so they can't join)
//   MAP_REQUIRE_SESSION=1 ...   paint map saves only with a session (the port sends it), not
//     on the address of the robot's owner (the original's garage sends none)

import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Store } from "./store.mjs";
import { createApi } from "./api.mjs";
import { queueCredit, EMPTY_ROBOT_PROPLIST, isRobotData, payCredits, ledgerOf, withMoney } from "./economy.mjs";
import { RACE_LEAGUES, RACE_SLOTS, RACE_SHOP, RACE_EQUIP_SLOTS, shopItem, regularConfigOf, setupsOf, setupOf, ownedPartsOf, validateRacingSetup, inventoryOf, equipBonuses, migrateLeagueBuckets, setupKey, wearRacingSetup } from "./garages.mjs";
import { IrcServer, robotNameOfNick } from "./irc.mjs";
import { Relay } from "./relay.mjs";
import { RaceLobby } from "./racelobby.mjs";
import { builtInTrackGeometry } from "../port/shared/racebot.mjs";
import { LIMITS, SocketGuard, clientAddress } from "./limits.mjs";
import { createLog, redact } from "./logs.mjs";
import { createClientErrors } from "./clienterrors.mjs";
import { resolveIn, sendFile } from "./static.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

// Load a simple .env file from the project root (gitignored) so secrets such as
// ADMIN_TOKEN can live there instead of in the service environment. Existing
// environment variables always win.
function loadDotEnv(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const at = trimmed.indexOf("=");
    if (at < 0) continue;
    const key = trimmed.slice(0, at).trim();
    let value = trimmed.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}
loadDotEnv(join(ROOT, ".env"));
const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = resolve(process.env.PUBLIC_DIR || join(ROOT, "public"));
const DATA_DIR = resolve(process.env.DATA_DIR || join(ROOT, "data"));
const APP_DIR = process.env.APP_DIR ? resolve(process.env.APP_DIR) : "";
const ASSETS_DIR = resolve(process.env.ASSETS_DIR || join(ROOT, "port/assets"));
const GAME_DIR = resolve(process.env.GAME_DIR || join(PUBLIC_DIR, "game"));
// The game files the port fetches itself (main.ini is generated): the login screen's
// bad-language list (port/web/src/director/net.ts). The movies are translated.
const GAME_FILES = new Set(["badlanguage.txt"]);

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const MAPS_FILE = join(DATA_DIR, "maps.json");
const LAPS_FILE = join(DATA_DIR, "laptimes.json");
const RACES_FILE = join(DATA_DIR, "racetimes.json");
const HOURLY_FILE = join(DATA_DIR, "racehourly.json");
const FREE_RACES_PER_DAY = 20;
const HOURLY_PRIZE = 100;
const HOUR_MS = 60 * 60 * 1000;
// Built-in tracks in the hourly rotation. Add more names here as new built-in tracks ship.
const BUILTIN_RACE_TRACKS = ["track", "speedway", "neon", "canyon", "harbor", "alpine", "desert", "volcano", "arctic", "metro", "industrial", "zenith"];

/** Read the all-time lap times store: { [map]: { [league]: [{ time, at, name?, league? }] } }. */
function readLapsStore() {
  try {
    const raw = JSON.parse(readFileSync(LAPS_FILE, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out = {};
      for (const [key, value] of Object.entries(raw)) {
        if (Array.isArray(value)) {
          out[key] = { Beginner: topLaps(value) };
        } else if (value && typeof value === "object") {
          const migrated = migrateLeagueBuckets(value);
          const buckets = {};
          for (const [league, list] of Object.entries(migrated)) buckets[league] = topLaps(list);
          out[key] = buckets;
        }
      }
      return out;
    }
  } catch { /* no file yet */ }
  return {};
}

function writeLapsStore(store) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(LAPS_FILE, JSON.stringify(store, null, 1), "utf8");
}

/** Keep only valid laps, fastest first, at most 10. With perRobot, keep one entry per robot (its best). */
function topLaps(list, perRobot = false) {
  const sorted = list
    .filter((e) => e && typeof e === "object" && Number.isFinite(e.time) && e.time > 0)
    .map((e) => ({
      time: Math.round(e.time),
      at: Number.isFinite(e.at) ? e.at : 0,
      ...(typeof e.name === "string" && e.name ? { name: e.name.slice(0, 40) } : {}),
      ...(typeof e.league === "string" && e.league ? { league: e.league.slice(0, 32) } : {}),
      ...(Number.isFinite(e.robotid) && e.robotid > 0 ? { robotid: Math.round(e.robotid) } : {}),
    }))
    .sort((a, b) => a.time - b.time);
  if (!perRobot) return sorted.slice(0, 10);
  // Keep the fastest entry per robot. Entries saved before robot ids existed stay
  // as they are, so no old lap time is dropped.
  const seen = new Set();
  const out = [];
  for (const e of sorted) {
    if (e.robotid) {
      if (seen.has(e.robotid)) continue;
      seen.add(e.robotid);
    }
    out.push(e);
    if (out.length >= 10) break;
  }
  return out;
}

/** Read race-time store: { [map]: { [league]: [{ time, at, name?, league? }] } }. */
function readRacesStore() {
  try {
    const raw = JSON.parse(readFileSync(RACES_FILE, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out = {};
      for (const [key, value] of Object.entries(raw)) {
        if (Array.isArray(value)) out[key] = { Beginner: topLaps(value) };
        else if (value && typeof value === "object") {
          const migrated = migrateLeagueBuckets(value);
          const buckets = {};
          for (const [league, list] of Object.entries(migrated)) buckets[league] = topLaps(list);
          out[key] = buckets;
        }
      }
      return out;
    }
  } catch { /* no file yet */ }
  return {};
}

function writeRacesStore(store) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(RACES_FILE, JSON.stringify(store, null, 1), "utf8");
}

/** Hourly race store: { hours: { [hourStart]: { [map]: { [league]: entries } } }, paid: { [key]: true } }. */
function readHourlyStore() {
  try {
    const raw = JSON.parse(readFileSync(HOURLY_FILE, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const hours = raw.hours && typeof raw.hours === "object" ? raw.hours : {};
      for (const maps of Object.values(hours)) {
        if (!maps || typeof maps !== "object") continue;
        for (const [mapKey, buckets] of Object.entries(maps)) maps[mapKey] = migrateLeagueBuckets(buckets);
      }
      return { hours, paid: raw.paid && typeof raw.paid === "object" ? raw.paid : {} };
    }
  } catch { /* no file yet */ }
  return { hours: {}, paid: {} };
}

function writeHourlyStore(store) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(HOURLY_FILE, JSON.stringify(store, null, 1), "utf8");
}

const hourStartOf = (ms = Date.now()) => Math.floor(ms / HOUR_MS) * HOUR_MS;

/** The race tracks in rotation: the built-in track plus saved maps marked as racetracks. */
function raceTracks() {
  const out = [...BUILTIN_RACE_TRACKS];
  const seen = new Set(out.map((n) => n.toLowerCase()));
  const names = [];
  try {
    const ms = readMapsStore();
    for (const rec of Object.values(ms.maps || {})) {
      if (!rec || !rec.map || !rec.map.racetrack || rec.public === false) continue;
      const name = String(rec.name || rec.map.name || "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      names.push(name);
    }
  } catch { /* no maps store */ }
  names.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return out.concat(names);
}

/** The track raced this hour: the list rotates once every hour. */
function currentRaceTrack(tracks = raceTracks(), now = Date.now()) {
  const list = tracks.length ? tracks : ["track"];
  const hourIndex = Math.floor(hourStartOf(now) / HOUR_MS);
  return list[((hourIndex % list.length) + list.length) % list.length];
}

function hourlyEntries(store, hourStart, track, league) {
  const bucket = store.hours?.[hourStart]?.[String(track).toLowerCase()]?.[league];
  return Array.isArray(bucket) ? topHourly(bucket) : [];
}

/** Keep only the best time per robot (lowest time) for the hourly board. */
function topHourly(list) {
  const bestByRobot = new Map();
  const anon = [];
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || typeof e !== "object" || !Number.isFinite(e.time) || e.time <= 0) continue;
    if (Number.isFinite(e.robotid) && e.robotid > 0) {
      const cur = bestByRobot.get(e.robotid);
      if (!cur || e.time < cur.time || (e.time === cur.time && (Number(e.at) || 0) < (Number(cur.at) || 0))) {
        bestByRobot.set(e.robotid, e);
      }
    } else {
      anon.push(e);
    }
  }
  return topLaps([...bestByRobot.values(), ...anon]);
}

/** Keep the current hour's fastest 10 race times, with the robot that set them. */
function addHourlyEntry(entry, hourStart, track, league) {
  const store = readHourlyStore();
  const mapKey = String(track).toLowerCase();
  const hours = (store.hours[hourStart] ||= {});
  const maps = (hours[mapKey] ||= {});
  const list = (maps[league] ||= []);
  list.push(entry);
  maps[league] = topHourly(list);
  writeHourlyStore(store);
}

/** Pay the top 10 race times per league once an hour has ended: 100, 90, ..., 10 credits. */
function settleRaceHours(dbStore, now = Date.now()) {
  const store = readHourlyStore();
  let changed = false;
  const hourKeys = Object.keys(store.hours).map(Number).filter((n) => Number.isFinite(n));
  for (const h of hourKeys) {
    if (h + HOUR_MS > now) continue;
    const maps = store.hours[h];
    for (const [mapKey, leagues] of Object.entries(maps || {})) {
      if (!leagues || typeof leagues !== "object") continue;
      for (const [league, list] of Object.entries(leagues)) {
        if (!Array.isArray(list)) continue;
        const key = `${h}|${mapKey}|${league}`;
        if (store.paid[key]) continue;
        // One best time per robot: keep the fastest entry for each robotid.
        const bestByRobot = new Map();
        for (const e of list || []) {
          if (!e || !Number.isFinite(e.time) || !Number.isFinite(e.robotid) || e.robotid <= 0) continue;
          const cur = bestByRobot.get(e.robotid);
          if (!cur || e.time < cur.time || (e.time === cur.time && (Number(e.at) || 0) < (Number(cur.at) || 0))) {
            bestByRobot.set(e.robotid, e);
          }
        }
        const ranked = [...bestByRobot.values()]
          .sort((a, b) => a.time - b.time || (Number(a.at) || 0) - (Number(b.at) || 0))
          .slice(0, 10);
        for (let i = 0; i < ranked.length; i++) {
          const entry = ranked[i];
          const prize = (10 - i) * 10;
          const target = dbStore.robot(entry.robotid);
          if (target) {
            queueCredit(target, prize, `hourly race #${i + 1}: ${mapKey} ${league}`);
            log(`economy: hourly race ${mapKey} ${league} #${i + 1} ${target.robotname} queued ${prize} credits`);
            changed = true;
          }
        }
        store.paid[key] = true;
        changed = true;
      }
    }
  }
  // Keep two days of hourly boards.
  const oldest = hourStartOf(now) - 48 * HOUR_MS;
  for (const h of hourKeys) {
    if (h < oldest) {
      delete store.hours[h];
      for (const key of Object.keys(store.paid)) if (key.startsWith(`${h}|`)) delete store.paid[key];
      changed = true;
    }
  }
  if (changed) writeHourlyStore(store);
  return changed;
}

/** Read the map store, migrating the old flat {name: GameMap} format. */
function readMapsStore() {
  try {
    const raw = JSON.parse(readFileSync(MAPS_FILE, "utf8"));
    if (raw && typeof raw === "object" && raw.maps && typeof raw.maps === "object") return raw;
    const maps = {};
    if (raw && typeof raw === "object") {
      for (const [name, value] of Object.entries(raw)) {
        if (!value || typeof value !== "object") continue;
        if (value.version === 1) {
          maps[name.toLowerCase()] = {
            name: value.name || name,
            map: value,
            ownerId: null,
            ownerName: "",
            public: true,
            publicEdit: false,
            editors: [],
            stars: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
        } else if (value.map && value.map.version === 1) {
          maps[name.toLowerCase()] = value;
        }
      }
    }
    return { maps };
  } catch {
    return { maps: {} };
  }
}

function writeMapsStore(store) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(MAPS_FILE, JSON.stringify(store, null, 1), "utf8");
}

const PROPS_FILE = join(DATA_DIR, "props.json");
// Imported 3D models (Blender exports): uploaded once, then served by URL to every player.
const MODEL_DIR = join(DATA_DIR, "models");
const MODEL_TYPES = { ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".obj": "text/plain; charset=utf-8" };
// Weapon texture overrides from the asset editor (?assets): colours and texture URLs per model/material.
const ASSET_TEX_FILE = join(DATA_DIR, "asset-textures.json");
const ASSET_TEX_DIR = join(DATA_DIR, "asset-textures");
const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp" };
const MAP_IMAGE_DIR = join(DATA_DIR, "map-images");

/** Read the prop store. */
function readPropsStore() {
  try {
    const raw = JSON.parse(readFileSync(PROPS_FILE, "utf8"));
    if (raw && typeof raw === "object" && raw.props && typeof raw.props === "object") return raw;
    return { props: {} };
  } catch {
    return { props: {} };
  }
}

function writePropsStore(store) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(PROPS_FILE, JSON.stringify(store, null, 1), "utf8");
}

/** Read the weapon texture overrides document (empty object when missing). */
function readAssetTexStore() {
  try {
    const raw = JSON.parse(readFileSync(ASSET_TEX_FILE, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

// The game asks for a movie's index.json on every load, so keep the parsed store
// until asset-textures.json changes.
let assetTexCache = { key: "", doc: {} };
function readAssetTexStoreCached() {
  let key = "";
  try {
    const st = statSync(ASSET_TEX_FILE);
    key = `${st.mtimeMs}:${st.size}`;
  } catch {
    assetTexCache = { key: "", doc: {} };
    return assetTexCache.doc;
  }
  if (assetTexCache.key !== key) assetTexCache = { key, doc: readAssetTexStore() };
  return assetTexCache.doc;
}

function writeAssetTexStore(doc) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(ASSET_TEX_FILE, JSON.stringify(doc, null, 1), "utf8");
  assetTexCache = { key: "", doc: {} };
}

function mapMember(sid) {
  return sid ? store.memberForSession(String(sid)) : undefined;
}

function adminOkToken(value) {
  return !!ADMIN_TOKEN && String(value || "") === ADMIN_TOKEN;
}

function canViewMap(rec, member, admin) {
  if (admin) return true;
  if (rec.public) return true;
  if (!member) return false;
  if (rec.ownerId === member.id) return true;
  if ((rec.editors || []).includes(member.id)) return true;
  if (rec.publicEdit) return true;
  return false;
}

function canEditMap(rec, member, admin) {
  if (admin) return true;
  if (!member) return false;
  if (rec.ownerId === member.id) return true;
  if ((rec.editors || []).includes(member.id)) return true;
  if (rec.publicEdit) return true;
  return false;
}
const log = createLog();
const store = new Store(join(DATA_DIR, "db.json"));
const handleMainAsp = createApi(store, log, {
  adminToken: process.env.ADMIN_TOKEN || "",
  kick: (who) => irc.kick(who) + relay.kick(who),
});
// Settle finished hourly race prizes once a minute (and on startup after a restart).
if (settleRaceHours(store)) store.save();
setInterval(() => { if (settleRaceHours(store)) store.save(); }, 60_000).unref();
const clientErrors = createClientErrors(log, { perMinute: LIMITS.clientErrorsPerMinute });
const irc = new IrcServer({ log, motd: ["Welcome to your own Robot Rage server."] });
// STUN servers the page uses to connect a match's players directly (WebRTC); the
// relay stays the fallback, so no TURN. Comma-separated URLs, or a JSON
// RTCIceServer list; empty for host candidates only (one machine or one LAN).
function iceServers(value = "stun:stun.l.google.com:19302") {
  const v = value.trim();
  if (!v) return [];
  if (v.startsWith("[")) return JSON.parse(v);
  return [{ urls: v.split(",").map((u) => u.trim()).filter(Boolean) }];
}
const relay = new Relay({ log, iceServers: iceServers(process.env.ICE_SERVERS), onLeave: handleMainAsp.playerLeft });
/** The map geometry of a race track: a saved map with that name, else a built-in track. */
function raceTrackMap(track) {
  const key = String(track || "").trim().toLowerCase();
  if (!key) return null;
  try {
    const ms = readMapsStore();
    const maps = ms.maps && typeof ms.maps === "object" ? ms.maps : {};
    const exact = maps[key];
    const candidates = exact ? [exact, ...Object.values(maps).filter((rec) => rec !== exact)] : Object.values(maps);
    for (const rec of candidates) {
      if (!rec || !rec.map || typeof rec.map !== "object") continue;
      if (rec !== exact) {
        const names = [rec.name, rec.map.name].map((n) => String(n || "").trim().toLowerCase());
        if (!names.includes(key)) continue;
      }
      if (Array.isArray(rec.map.floorPieces)) return rec.map;
    }
  } catch { /* ignore */ }
  return builtInTrackGeometry(key);
}
const raceLobby = new RaceLobby({ store, log, trackMap: raceTrackMap });

/** The logged-in member and one of their robots for a race lobby request. */
function lobbyMemberRobot(sessionid, robotid) {
  const member = store.memberForSession(String(sessionid || ""));
  if (!member) return { status: 401, error: "login required" };
  const robot = store.robot(Number(robotid) || String(robotid || ""));
  if (!robot || robot.memberId !== member.id) return { status: 403, error: "forbidden" };
  return { member, robot };
}

// The game reads its server settings from main.ini. Hostnames ending in
// .robotrage.local never resolve; the page's socket resolver maps them to
// this server's WebSocket endpoints. There is no `fallbackip`: with one, the
// fan lobby wrapper first logs on to a Robot Rage relay server that this
// server does not implement, and the scripts it would need are compiled at
// runtime, which the emulator cannot do.
function mainIni(origin) {
  const api = `${origin}/api/`;
  return [
    "[info]",
    'version = "version 1.9"',
    'folder = ""',
    'ircprefix = "r"',
    `gurl = "${api}"`,
    `externalipurl = "${api}ip.php"`,
    `robotcounturl = "${api}robotcount.php"`,
    `ip2countryurl = "${api}ip2country.php"`,
    `passurl = "${api}sites/pass.php"`,
    `helpurl = "${api}sites/help.php"`,
    `subscribeurl = "${api}sites/subscribe.php"`,
    `shopurl = "${api}sites/shop.php"`,
    "debugplaybackenabled = false",
    "alwaysontop = false",
    "upnpenabled = false",
    "",
    "[server]",
    'ircip1 = "irc.robotrage.local"',
    'ircip2 = "irc.robotrage.local"',
    "ircwait = 50",
    "ircports = [8777, 8778, 8779, 8780, 8781]",
    "",
    "[defaultRooms]",
    'list = ["room1", "room2", "room3", "room4", "room5", "room6", "room7"]',
    "",
    "[filelist]",
    'arena = "arena104.dcr"',
    'factory = "factory0604.dcr"',
    'lobby = "lobby060.dcr"',
    'login = "login013.dcr"',
    'robotwars = "robotwars.cct"',
    'texter = "texter.cct"',
    "",
    "[stuff]",
    "p2pport = 1626",
    "laktare = 0",
    'mainasp = "main.asp"',
    "klo = 1",
    "raketer = 1",
    "missiler = 1",
    "minor = 1",
    "grk = 1",
    'newsflash = ""',
    "",
  ].join("\r\n");
}

class TooLarge extends Error {}
const CLIENT_ERROR_MAX_BODY = 32 * 1024;

async function readBody(req, max = LIMITS.apiMaxBody) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (max && size > max) throw new TooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("latin1");
}

/** Read a small JSON POST body (UTF-8) and return it, or undefined when it is not valid JSON. */
async function readJsonBody(req, max = 8 * 1024) {
  try {
    const body = Buffer.from(await readBody(req, max), "latin1").toString("utf8");
    return body ? JSON.parse(body) : {};
  } catch (err) {
    if (err instanceof TooLarge) throw err;
    return undefined;
  }
}

function sendJson(res, status, data) {
  return send(res, status, JSON.stringify(data), { "Content-Type": "application/json", "Cache-Control": "no-store" });
}

// The game's text is Latin-1 (Director; port/web/src/director/net.ts): its forms
// percent-encode one byte per character, and it reads replies byte for byte. So each %XX
// is one character, not a byte of UTF-8 as URLSearchParams takes it (a paint map's bytes
// above 127 became U+FFFD), and main.asp replies go back as Latin-1.
const LATIN1 = "text/plain; charset=iso-8859-1";
const latin1Decode = (s) => s.replace(/\+/g, " ").replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
function parseForm(text) {
  return Object.fromEntries(
    text.replace(/^\?/, "").split("&").filter(Boolean).map((pair) => {
      const at = pair.indexOf("=");
      return at < 0 ? [latin1Decode(pair), ""] : [latin1Decode(pair.slice(0, at)), latin1Decode(pair.slice(at + 1))];
    }),
  );
}

function originOf(req) {
  const proto = req.headers["x-forwarded-proto"] || "http";
  return `${proto}://${req.headers.host}`;
}

// A request from this machine that didn't come through a proxy (one that adds
// X-Forwarded-For, as a reverse proxy in front of the server would, or a Cloudflare
// Tunnel's CF-Connecting-IP).
function isLocal(req) {
  const addr = req.socket.remoteAddress || "";
  const h = req.headers;
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(addr) && !h["x-forwarded-for"] && !h.forwarded && !h["cf-connecting-ip"] && !h["x-real-ip"];
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  const headers = typeof type === "string" ? { "Content-Type": type } : { ...type };
  if (!headers["Cache-Control"]) headers["Cache-Control"] = "no-store";
  res.writeHead(status, headers);
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  const path = resolveIn(PUBLIC_DIR, pathname);
  if (!path) return send(res, 403, "forbidden");
  return sendFile(req, res, path, { index: true });
}

// The production build (APP_DIR): Vite's hashed files under /app never change, the
// extracted assets only when they're extracted again, the page itself on every build.
// A movie's index.json is checked on every load (a 304 when unchanged): it describes the
// other assets, and a day-old copy could hide newly extracted member properties.
async function serveApp(req, res, pathname) {
  const route = (root, rel, cacheControl) => {
    const path = resolveIn(root, rel);
    return path ? sendFile(req, res, path, { cacheControl }) : send(res, 403, "forbidden");
  };
  if (pathname.startsWith("/assets/")) return route(ASSETS_DIR, pathname.slice("/assets".length), pathname.endsWith("/index.json") ? "no-cache" : "public, max-age=86400");
  if (pathname.startsWith("/game/")) {
    const name = pathname.slice("/game/".length);
    return GAME_FILES.has(name) ? route(GAME_DIR, name, "no-cache") : send(res, 404, "not found");
  }
  if (pathname.startsWith("/app/")) return route(APP_DIR, pathname, "public, max-age=31536000, immutable");
  let rel = pathname === "/" ? "/game.html" : pathname;
  // Clean URLs: /platform, /index, ... serve the matching .html page.
  if (!rel.includes(".") && existsSync(resolve(APP_DIR, rel.slice(1) + ".html"))) rel = rel + ".html";
  return route(APP_DIR, rel, "no-cache");
}

// Workshop preview images from the asset editor: every bitmap member in a movie's
// index.json names its png path, and the saved file holds the picture with its frame.
// Swap the path for the uploaded image so the game shows the new picture.
function assetIndexWithPreviews(pathname) {
  const m = /^\/assets\/([^/]+)\/index\.json$/.exec(pathname);
  if (!m) return null;
  const previews = readAssetTexStoreCached().__previews;
  if (!previews || typeof previews !== "object" || Array.isArray(previews)) return null;
  const path = resolveIn(ASSETS_DIR, pathname.slice("/assets".length));
  if (!path) return null;
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  let changed = false;
  for (const member of Array.isArray(doc?.members) ? doc.members : []) {
    if (!member || typeof member.png !== "string") continue;
    const url = previews[`${m[1]}/${member.png}`];
    if (typeof url === "string" && url.startsWith("/asset-texture/")) {
      member.png = url;
      changed = true;
    }
  }
  return changed ? JSON.stringify(doc) : null;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  // The game builds some paths as moviePath & "/" & file, giving "//".
  const pathname = url.pathname.replace(/\/{2,}/g, "/");
  try {
    if (pathname === "/game/main.ini") {
      return send(res, 200, mainIni(originOf(req)));
    }
    if (pathname.startsWith("/api/")) {
      const address = clientAddress(req, LIMITS.trustProxy, log);
      const name = pathname.slice("/api/".length).toLowerCase();
      let body;
      try {
        // The page's error reports are small (src/error-report.ts).
        body = req.method === "POST" ? await readBody(req, name === "clienterror" ? CLIENT_ERROR_MAX_BODY : undefined) : url.search;
      } catch (err) {
        if (!(err instanceof TooLarge)) throw err;
        log(`api: request body too large (${address})`);
        res.setHeader("Connection", "close");
        return send(res, 413, "too large");
      }
      if (name === "clienterror") {
        if (req.method !== "POST") return send(res, 405, "POST only");
        // JSON in UTF-8 (readBody reads Latin-1, for the game's forms).
        res.writeHead(clientErrors(Buffer.from(body, "latin1").toString("utf8"), address)).end();
        return;
      }
      const params = parseForm(body);
      switch (name) {
        case "main.asp":
        case "abuse.asp": { // the arena's report button
          const reply = handleMainAsp(params, { trusted: isLocal(req), address });
          return typeof reply === "string" ? send(res, 200, Buffer.from(reply, "latin1"), LATIN1) : send(res, reply.status, reply.body);
        }
        case "live":
          // The matches a spectator can watch (the lobby's list).
          return send(res, 200, JSON.stringify(relay.liveMatches()), { "Content-Type": "application/json", "Cache-Control": "no-store" });
        case "ip.php":
          // The page supplies the real per-tab address as the sw1 param.
          return send(res, 200, "");
        case "robotcount.php":
          return send(res, 200, String(irc.clients.size));
        case "ip2country.php":
          // The login screen reads the part after "=".
          return send(res, 200, "country=SE");
        default:
          log(`api: unhandled ${req.method} ${name} (${address})`, redact(params));
          return send(res, 200, "[#err: 0]");
      }
    }
    if (pathname === "/admin/check") {
      if (!ADMIN_TOKEN) return send(res, 503, "admin token not configured");
             const token = req.headers["x-admin-token"] || url.searchParams.get("token") || "";
       return token === ADMIN_TOKEN ? send(res, 200, "ok") : send(res, 401, "unauthorized");
    }
    const mapPaths = new Set(["/maps", "/maps/list", "/maps/get", "/maps/save", "/maps/star", "/maps/share", "/maps/delete", "/maps/editor", "/maps/ingame"]);
    if (mapPaths.has(pathname)) {
      const ms = readMapsStore();
      const sid = url.searchParams.get("sessionid") || req.headers["x-session-id"];
      const member = mapMember(sid);
      const admin = adminOkToken(req.headers["x-admin-token"] || url.searchParams.get("token"));

      if (pathname === "/maps" && req.method === "GET") {
        const out = {};
        for (const [name, rec] of Object.entries(ms.maps)) {
          if (admin || rec.public || canViewMap(rec, member, admin)) {
            // A map counts as "in the game" for the person viewing it when an admin has
            // promoted it, or when they own it themselves.
            const inGame = !!(rec.inGame || (member && rec.ownerId === member.id));
            out[name] = { ...rec.map, inGame };
          }
        }
        return send(res, 200, JSON.stringify(out), { "Content-Type": "application/json" });
      }

      if (pathname === "/maps/list" && req.method === "GET") {
        const q = (url.searchParams.get("q") || "").toLowerCase();
        const list = Object.values(ms.maps)
          .filter((rec) => admin || rec.public || canViewMap(rec, member, admin))
          .filter((rec) => !q || rec.name.toLowerCase().includes(q) || String(rec.ownerName || "").toLowerCase().includes(q))
          .map((rec) => ({
            name: rec.name,
            ownerName: rec.ownerName || "",
            public: !!rec.public,
            publicEdit: !!rec.publicEdit,
            stars: (rec.stars || []).length,
            starred: member ? (rec.stars || []).includes(member.id) : false,
            inGame: !!rec.inGame,
            racetrack: !!(rec.map && rec.map.racetrack),
            canEdit: canEditMap(rec, member, admin),
            isOwner: member ? rec.ownerId === member.id : false,
            updatedAt: rec.updatedAt || 0,
          }))
          .sort((a, b) => (b.stars - a.stars) || (b.updatedAt - a.updatedAt));
        return send(res, 200, JSON.stringify(list), { "Content-Type": "application/json" });
      }

      if (pathname === "/maps/get" && req.method === "GET") {
        const name = String(url.searchParams.get("name") || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!canViewMap(rec, member, admin)) return send(res, 403, "forbidden");
        return send(res, 200, JSON.stringify(rec.map), { "Content-Type": "application/json" });
      }

      if (req.method !== "POST") return send(res, 405, "method not allowed");
      let body = "";
      try { body = await readBody(req, 50 * 1024 * 1024); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, "too large"); }
        throw err;
      }
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, "bad json"); }
      const postMember = mapMember(data.sessionid || sid);
      const postAdmin = admin || adminOkToken(data.adminToken || data.token);

      if (pathname === "/maps/save") {
        const map = data.map;
        if (!map || typeof map !== "object" || !map.name) return send(res, 400, "bad map");
        const key = String(map.name).trim().toLowerCase();
        if (!key) return send(res, 400, "bad name");
        const existing = ms.maps[key];
        if (existing && !canEditMap(existing, postMember, postAdmin)) return send(res, 403, "forbidden");
        const now = Date.now();
        // Resolve the display name: either the account's email local part or one of
        // the member's robot names (validated against the store).
        const defaultName = postMember ? String(postMember.name).split("@")[0] : "admin";
        let chosenName = defaultName;
        const requested = String(data.displayName || data.ownerName || "").trim();
        if (requested && postMember) {
          const robots = Object.values(store.db.robots).filter((r) => r.memberId === postMember.id);
          if (requested.toLowerCase() === defaultName.toLowerCase()) chosenName = defaultName;
          else {
            const match = robots.find((r) => String(r.robotname).toLowerCase() === requested.toLowerCase());
            if (match) chosenName = match.robotname;
          }
        }
        const rec = existing || {
          name: map.name,
          ownerId: postMember ? postMember.id : null,
          ownerName: chosenName,
          public: false,
          publicEdit: false,
          editors: [],
          stars: [],
          inGame: false,
          createdAt: now,
        };
        // Store embedded image data URLs as files so saved maps stay small.
        if (map && Array.isArray(map.images)) {
          mkdirSync(MAP_IMAGE_DIR, { recursive: true });
          for (const layer of map.images) {
            if (!layer || typeof layer.src !== "string") continue;
            const m = layer.src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
            if (!m) continue;
            const mime = m[1];
            const buf = Buffer.from(m[2], "base64");
            if (buf.length < 4) continue;
            let ext = ".png";
            if (mime.includes("jpeg")) ext = ".jpg";
            else if (mime.includes("webp")) ext = ".webp";
            else if (mime.includes("gif")) ext = ".gif";
            const name = `${createHash("sha1").update(buf).digest("hex").slice(0, 20)}${ext}`;
            writeFileSync(join(MAP_IMAGE_DIR, name), buf);
            layer.src = `/map-image/${name}`;
          }
        }
        rec.map = map;
        rec.updatedAt = now;
        if (!existing) {
          rec.ownerId = postMember ? postMember.id : null;
          rec.ownerName = chosenName;
        } else if (postMember && rec.ownerId === postMember.id) {
          // Allow the owner to change the display name on re-save.
          rec.ownerName = chosenName;
        }
        ms.maps[key] = rec;
        writeMapsStore(ms);
        return send(res, 200, "ok");
      }

      if (pathname === "/maps/star") {
        const name = String(data.name || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!postMember) return send(res, 401, "login required");
        const stars = rec.stars || (rec.stars = []);
        const idx = stars.indexOf(postMember.id);
        if (idx >= 0) stars.splice(idx, 1); else stars.push(postMember.id);
        rec.updatedAt = Date.now();
        writeMapsStore(ms);
        return send(res, 200, JSON.stringify({ stars: stars.length, starred: stars.includes(postMember.id) }), { "Content-Type": "application/json" });
      }

      if (pathname === "/maps/share") {
        const name = String(data.name || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(postAdmin || (postMember && rec.ownerId === postMember.id))) return send(res, 403, "forbidden");
        if (data.public !== undefined) rec.public = !!data.public;
        if (data.publicEdit !== undefined) rec.publicEdit = !!data.publicEdit;
        rec.updatedAt = Date.now();
        writeMapsStore(ms);
        return send(res, 200, "ok");
      }

      if (pathname === "/maps/delete") {
        const name = String(data.name || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(postAdmin || (postMember && rec.ownerId === postMember.id))) return send(res, 403, "forbidden");
        delete ms.maps[name.toLowerCase()];
        writeMapsStore(ms);
        return send(res, 200, "ok");
      }

      if (pathname === "/maps/ingame") {
        const name = String(data.name || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!postAdmin) return send(res, 403, "admin token required");
        if (rec.map && rec.map.racetrack && data.inGame !== false) return send(res, 400, "racetracks are not in the PvP rotation");
        rec.inGame = data.inGame === undefined ? true : !!data.inGame;
        rec.updatedAt = Date.now();
        writeMapsStore(ms);
        return send(res, 200, "ok");
      }

      if (pathname === "/maps/editor") {
        const name = String(data.name || "").trim();
        const rec = ms.maps[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(postAdmin || (postMember && rec.ownerId === postMember.id))) return send(res, 403, "forbidden");
        const editorUser = String(data.username || "").trim();
        const editorMember = store.findMember(editorUser);
        if (!editorMember) return send(res, 404, "user not found");
        rec.editors = rec.editors || [];
        if (!rec.editors.includes(editorMember.id)) rec.editors.push(editorMember.id);
        rec.updatedAt = Date.now();
        writeMapsStore(ms);
        return send(res, 200, "ok");
      }

      // Legacy admin replace of the whole map store.
      if (pathname === "/maps") {
        if (!ADMIN_TOKEN) return send(res, 503, "admin token not configured");
        const token = req.headers["x-admin-token"] || url.searchParams.get("token") || "";
        if (token !== ADMIN_TOKEN) return send(res, 401, "unauthorized");
        let incoming;
        try { incoming = JSON.parse(body || "{}"); } catch { return send(res, 400, "bad json"); }
        if (incoming && incoming.maps) {
          writeMapsStore(incoming);
        } else if (incoming && typeof incoming === "object") {
          const wrapped = { maps: {} };
          for (const [name, value] of Object.entries(incoming)) {
            if (value && value.version === 1) {
              wrapped.maps[name.toLowerCase()] = {
                name: value.name || name,
                map: value,
                ownerId: null,
                ownerName: "admin",
                public: true,
                publicEdit: false,
                editors: [],
                stars: [],
                createdAt: Date.now(),
                updatedAt: Date.now(),
              };
            }
          }
          writeMapsStore(wrapped);
        }
        return send(res, 200, "ok");
      }

      return send(res, 404, "not found");
    }

    // All-time lap times per track (racetrack mode): top 10 fastest, from any player.
    if (pathname === "/laps" || pathname === "/laps/get") {
      if (req.method !== "GET") return send(res, 405, "method not allowed");
      const mapName = String(url.searchParams.get("map") || "").trim().toLowerCase();
      if (!mapName) return send(res, 400, "missing map");
      const league = String(url.searchParams.get("league") || "").trim();
      const store = readLapsStore();
      const entry = store[mapName];
      let list = [];
      if (Array.isArray(entry)) list = entry;
      else if (entry && typeof entry === "object") {
        if (league) list = entry[league] || [];
        else list = Object.values(entry).flat();
      }
      return send(res, 200, JSON.stringify(topLaps(list)), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }
    if (pathname === "/laps/submit") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      let body = "";
      try { body = Buffer.from(await readBody(req, 8 * 1024), "latin1").toString("utf8"); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, "too large"); }
        throw err;
      }
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, "bad json"); }
      const mapName = String(data.map || "").trim().toLowerCase();
      const time = Number(data.time);
      if (!mapName || mapName.length > 64) return send(res, 400, "bad map");
      if (!Number.isFinite(time) || time < 1000 || time > 3600000) return send(res, 400, "bad time");
      const league = typeof data.league === "string" ? data.league.trim().slice(0, 32) : '';
      const bucketName = league || 'Beginner';
      const lapsStore = readLapsStore();
      if (!lapsStore[mapName] || Array.isArray(lapsStore[mapName])) {
        const old = Array.isArray(lapsStore[mapName]) ? lapsStore[mapName] : [];
        lapsStore[mapName] = old.length ? { Beginner: topLaps(old) } : {};
      }
      const buckets = lapsStore[mapName];
      buckets[bucketName] = buckets[bucketName] || [];
      const entry = { time: Math.round(time), at: Date.now() };
      if (typeof data.racer === "string" && data.racer.trim()) entry.name = data.racer.trim().slice(0, 40);
      if (league) entry.league = league;
      // Store the lap under the robot that set it, so the board keeps one best lap per robot.
      let robotid = 0;
      const sid = typeof data.session === "string" ? data.session : "";
      const claimed = Number(data.robotid);
      if (sid && Number.isFinite(claimed) && claimed > 0) {
        const member = mapMember(sid);
        const robot = store.robot(claimed);
        if (member && robot && robot.memberId === member.id) robotid = robot.robotid;
      }
      if (robotid > 0) entry.robotid = robotid;
      buckets[bucketName] = topLaps([...buckets[bucketName], entry]);
      writeLapsStore(lapsStore);
      return send(res, 200, JSON.stringify(buckets[bucketName]), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Public race lobby: list open rooms and enter/join/leave/submit a room.
    if (pathname === "/race/lobby/list" && req.method === "GET") {
      return sendJson(res, 200, raceLobby.list());
    }
    if (pathname === "/race/lobby/state" && req.method === "GET") {
      const room = raceLobby.state(String(url.searchParams.get("room") || ""));
      if (!room) return sendJson(res, 404, { error: "race not found" });
      return sendJson(res, 200, room);
    }
    if (pathname === "/race/lobby/enter" || pathname === "/race/lobby/join" || pathname === "/race/lobby/leave" || pathname === "/race/lobby/submit" || pathname === "/race/lobby/ready" || pathname === "/race/lobby/loading") {
      if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
      let data;
      try { data = await readJsonBody(req, 8 * 1024); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return sendJson(res, 413, { error: "too large" }); }
        throw err;
      }
      if (!data || typeof data !== "object") return sendJson(res, 400, { error: "bad json" });
      const who = lobbyMemberRobot(data.sessionid, data.robotid);
      if (!who.member) return sendJson(res, who.status, { error: who.error });
      if (pathname === "/race/lobby/enter") {
        const out = raceLobby.enter({ member: who.member, robot: who.robot, track: data.track, league: data.league, slot: data.slot });
        return out.ok ? sendJson(res, 200, { ok: true, room: out.room }) : sendJson(res, out.status, { error: out.error });
      }
      if (pathname === "/race/lobby/join") {
        const out = raceLobby.join({ member: who.member, robot: who.robot, room: data.room, slot: data.slot });
        return out.ok ? sendJson(res, 200, { ok: true, room: out.room }) : sendJson(res, out.status, { error: out.error });
      }
      if (pathname === "/race/lobby/ready") {
        const out = raceLobby.ready({ member: who.member, robot: who.robot, room: data.room });
        return out.ok ? sendJson(res, 200, { ok: true, room: out.room }) : sendJson(res, out.status, { error: out.error });
      }
      if (pathname === "/race/lobby/loading") {
        const out = raceLobby.loading({ member: who.member, robot: who.robot, room: data.room });
        return out.ok ? sendJson(res, 200, { ok: true, room: out.room }) : sendJson(res, out.status, { error: out.error });
      }
      if (pathname === "/race/lobby/leave") {
        const out = raceLobby.leave({ member: who.member, robot: who.robot, room: data.room });
        return sendJson(res, 200, { ok: true, room: out.room });
      }
      const out = raceLobby.submit({ member: who.member, robot: who.robot, room: data.room, time: data.time });
      return out.ok ? sendJson(res, 200, { ok: true, room: out.room }) : sendJson(res, out.status, { error: out.error });
    }

    if (pathname === "/race/lobby/robot" && req.method === "GET") {
      const info = raceLobby.robot(String(url.searchParams.get("room") || ""), Number(url.searchParams.get("robotid") || 0));
      if (!info) return sendJson(res, 404, { error: "racer not found" });
      return sendJson(res, 200, info);
    }

    if (pathname === "/race/lobby/pos") {
      if (req.method === "GET") {
        const list = raceLobby.positions(String(url.searchParams.get("room") || ""));
        if (list === null) return sendJson(res, 404, { error: "race not found" });
        return sendJson(res, 200, list);
      }
      if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
      let data;
      try { data = await readJsonBody(req, 8 * 1024); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return sendJson(res, 413, { error: "too large" }); }
        throw err;
      }
      if (!data || typeof data !== "object") return sendJson(res, 400, { error: "bad json" });
      const who = lobbyMemberRobot(data.sessionid, data.robotid);
      if (!who.member) return sendJson(res, who.status, { error: who.error });
      const out = raceLobby.updatePosition({ member: who.member, robot: who.robot, room: data.room, h: data.h, v: data.v, r: data.r });
      return out.ok ? sendJson(res, 200, { ok: true }) : sendJson(res, out.status, { error: out.error });
    }

    // The current hourly race: track in rotation, hours left, and each league's top 10.
    if (pathname === "/race/hourly" || pathname === "/race/current") {
      if (req.method !== "GET") return send(res, 405, "method not allowed");
      if (settleRaceHours(store)) store.save();
      const tracks = raceTracks();
      const now = Date.now();
      const hourStart = hourStartOf(now);
      const currentTrack = currentRaceTrack(tracks, now);
      const askedTrack = String(url.searchParams.get("map") || "").trim();
      const track = tracks.find((t) => t.toLowerCase() === askedTrack.toLowerCase()) || currentTrack;
      const league = String(url.searchParams.get("league") || "Beginner").trim() || "Beginner";
      const storeH = readHourlyStore();
      const entries = hourlyEntries(storeH, hourStart, track, league).map(({ robotid, ...rest }) => rest);
      return send(res, 200, JSON.stringify({
        track,
        currentTrack,
        tracks,
        league,
        hourStart,
        endsAt: hourStart + HOUR_MS,
        prize: HOURLY_PRIZE,
        entries,
      }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // All-time race times per track/league: total time for a full race.
    if (pathname === "/races" || pathname === "/races/get") {
      if (req.method !== "GET") return send(res, 405, "method not allowed");
      const mapName = String(url.searchParams.get("map") || "").trim().toLowerCase();
      if (!mapName) return send(res, 400, "missing map");
      const league = String(url.searchParams.get("league") || "").trim();
      const store = readRacesStore();
      const entry = store[mapName];
      let list = [];
      if (Array.isArray(entry)) list = entry;
      else if (entry && typeof entry === "object") {
        if (league) list = entry[league] || [];
        else list = Object.values(entry).flat();
      }
      return send(res, 200, JSON.stringify(topLaps(list)), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }
    if (pathname === "/races/submit") {
      if (req.method !== "POST") return send(res, 405, "method not allowed");
      let body = "";
      try { body = Buffer.from(await readBody(req, 8 * 1024), "latin1").toString("utf8"); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, "too large"); }
        throw err;
      }
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, "bad json"); }
      const mapName = String(data.map || "").trim().toLowerCase();
      const time = Number(data.time);
      if (!mapName || mapName.length > 64) return send(res, 400, "bad map");
      if (!Number.isFinite(time) || time < 1000 || time > 36000000) return send(res, 400, "bad time");
      const league = typeof data.league === "string" ? data.league.trim().slice(0, 32) : '';
      const bucketName = league || 'Beginner';
      const races = readRacesStore();
      if (!races[mapName] || Array.isArray(races[mapName])) {
        const old = Array.isArray(races[mapName]) ? races[mapName] : [];
        races[mapName] = old.length ? { Beginner: topLaps(old) } : {};
      }
      const buckets = races[mapName];
      buckets[bucketName] = buckets[bucketName] || [];
      const entry = { time: Math.round(time), at: Date.now() };
      if (typeof data.racer === "string" && data.racer.trim()) entry.name = data.racer.trim().slice(0, 40);
      if (league) entry.league = league;
      buckets[bucketName] = topLaps([...buckets[bucketName], entry]);
      writeRacesStore(races);
      // The hourly prize counts race time on the track in rotation, per league.
      const hourlyTrack = currentRaceTrack();
      if (mapName === hourlyTrack.toLowerCase()) {
        let robotid = 0;
        const sid = typeof data.session === "string" ? data.session : "";
        const claimed = Number(data.robotid);
        if (sid && Number.isFinite(claimed) && claimed > 0) {
          const member = mapMember(sid);
          const robot = store.robot(claimed);
          if (member && robot && robot.memberId === member.id) robotid = robot.robotid;
        }
        const hourlyEntry = { ...entry, league: bucketName };
        if (robotid > 0) hourlyEntry.robotid = robotid;
        addHourlyEntry(hourlyEntry, hourStartOf(entry.at), hourlyTrack, bucketName);
      }
      return send(res, 200, JSON.stringify(buckets[bucketName].map(({ robotid, ...rest }) => rest)), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Pending race credits: list and claim queued credits for the logged-in member's robots.
    if (pathname === "/credits/pending" && req.method === "GET") {
      const sid = String(url.searchParams.get("sessionid") || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, "login required", { "Content-Type": "application/json" });
      if (settleRaceHours(store)) store.save();
      const robots = store.robotsOf(member.id).map((r) => ({
        robotid: r.robotid,
        robotname: r.robotname,
        pending: (r.credits || []).reduce((s, c) => s + (Number(c.amount) || 0), 0),
      }));
      return send(res, 200, JSON.stringify(robots), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }
    if (pathname === "/credits/claim" && req.method === "POST") {
      let body = "";
      try { body = Buffer.from(await readBody(req, 8 * 1024), "latin1").toString("utf8"); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, "too large"); }
        throw err;
      }
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, "bad json", { "Content-Type": "application/json" }); }
      const sid = String(data.sessionid || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, "login required", { "Content-Type": "application/json" });
      const robot = store.robot(data.robotid);
      if (!robot || robot.memberId !== member.id) return send(res, 403, "forbidden", { "Content-Type": "application/json" });
      if (settleRaceHours(store)) store.save();
      if (!isRobotData(robot.propertyList)) robot.propertyList = EMPTY_ROBOT_PROPLIST;
      const amount = payCredits(robot);
      if (amount) store.save();
      const money = ledgerOf(robot).money;
      const pending = (robot.credits || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
      return send(res, 200, JSON.stringify({ amount, money, pending }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // One shared credit balance for the whole account (Regular Garage and Custom Garage).
    if (pathname === "/credits/balance" && req.method === "GET") {
      const sid = String(url.searchParams.get("sessionid") || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const robots = store.robotsOf(member.id);
      const money = robots[0] ? ledgerOf(robots[0]).money : 0;
      return send(res, 200, JSON.stringify({ money }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Regular Garage: the robot's actual saved configuration (read only here; it is
    // saved through the game's authenticated setrobot action).
    if (pathname === "/garage/regular" && req.method === "GET") {
      const sid = String(url.searchParams.get("sessionid") || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const robot = store.robot(Number(url.searchParams.get("robotid")) || String(url.searchParams.get("robotid") || ""));
      if (!robot) return send(res, 404, JSON.stringify({ error: "robot not found" }), { "Content-Type": "application/json" });
      if (robot.memberId !== member.id) return send(res, 403, JSON.stringify({ error: "forbidden" }), { "Content-Type": "application/json" });
      return send(res, 200, JSON.stringify({ robotid: robot.robotid, robotname: robot.robotname, ...regularConfigOf(robot) }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Custom Garage (Racing Garage): owned robots, their regular config, all nine
    // racing setup slots, the shared credit balance and the racing shop.
    if (pathname === "/garage/racing" && req.method === "GET") {
      const sid = String(url.searchParams.get("sessionid") || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const owned = store.robotsOf(member.id);
      const credits = owned[0] ? ledgerOf(owned[0]).money : 0;
      const today = new Date().toISOString().slice(0, 10);
      const robots = owned.map((r) => {
        const regular = regularConfigOf(r);
        const count = r.raceDay === today ? (Number(r.raceCount) || 0) : 0;
        return { robotid: r.robotid, robotname: r.robotname, regular, owned: ownedPartsOf(r), setups: setupsOf(store, r), raceCount: count, freeRacesRemaining: Math.max(0, FREE_RACES_PER_DAY - count) };
      });
      const inventories = {};
      for (const r of owned) inventories[r.robotid] = inventoryOf(member, r.robotid);
      return send(res, 200, JSON.stringify({ credits, robots, inventory: inventoryOf(member, owned[0]?.robotid), inventories, shop: RACE_SHOP, leagues: RACE_LEAGUES, slots: RACE_SLOTS }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Save one racing setup slot (player's own robot only). The robot's actual
    // Regular Garage configuration is never changed.
    if (pathname === "/garage/racing/save" && req.method === "POST") {
      let data;
      try {
        const body = Buffer.from(await readBody(req, 16 * 1024), "latin1").toString("utf8");
        data = body ? JSON.parse(body) : {};
      } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, JSON.stringify({ error: "too large" }), { "Content-Type": "application/json" }); }
        return send(res, 400, JSON.stringify({ error: "bad json" }), { "Content-Type": "application/json" });
      }
      const member = store.memberForSession(String(data.sessionid || ""));
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const robot = store.robot(Number(data.robotid) || String(data.robotid || ""));
      if (!robot) return send(res, 404, JSON.stringify({ error: "robot not found" }), { "Content-Type": "application/json" });
      if (robot.memberId !== member.id) return send(res, 403, JSON.stringify({ error: "forbidden" }), { "Content-Type": "application/json" });
      const league = String(data.league || "");
      const slot = Number(data.slot);
      if (!RACE_LEAGUES.includes(league)) return send(res, 400, JSON.stringify({ error: "bad league" }), { "Content-Type": "application/json" });
      if (!RACE_SLOTS.includes(slot)) return send(res, 400, JSON.stringify({ error: "bad slot" }), { "Content-Type": "application/json" });
      const checked = validateRacingSetup(robot, league, slot, data.setup, inventoryOf(member, robot.robotid));
      if (!checked.ok) return send(res, 400, JSON.stringify({ error: checked.error }), { "Content-Type": "application/json" });
      const key = setupKey(robot.robotid, league, slot);
      const existing = store.db.raceSetups[key];
      const record = { id: existing?.id ?? store.nextId(), memberId: member.id, robotid: robot.robotid, league, slot, ...checked.setup, updatedAt: Date.now() };
      store.db.raceSetups[key] = record;
      store.save();
      return send(res, 200, JSON.stringify({ ok: true, setup: record }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Read one saved racing setup (used when starting a race). Ownership checked.
    if (pathname === "/garage/racing/setup" && req.method === "GET") {
      const sid = String(url.searchParams.get("sessionid") || "");
      const member = store.memberForSession(sid);
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const robot = store.robot(Number(url.searchParams.get("robotid")) || String(url.searchParams.get("robotid") || ""));
      if (!robot) return send(res, 404, JSON.stringify({ error: "robot not found" }), { "Content-Type": "application/json" });
      if (robot.memberId !== member.id) return send(res, 403, JSON.stringify({ error: "forbidden" }), { "Content-Type": "application/json" });
      const league = String(url.searchParams.get("league") || "");
      const slot = Number(url.searchParams.get("slot"));
      if (!RACE_LEAGUES.includes(league) || !RACE_SLOTS.includes(slot)) return send(res, 400, JSON.stringify({ error: "bad league or slot" }), { "Content-Type": "application/json" });
      const saved = setupOf(store, robot.robotid, league, slot);
      if (!saved) return send(res, 200, JSON.stringify({ setup: null }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
      const owned = new Set(ownedPartsOf(robot));
      const partsList = [saved.ram, saved.torn, saved.hjul, saved.motor, saved.batteri].filter(Boolean);
      if (partsList.some((p) => !owned.has(p))) return send(res, 200, JSON.stringify({ setup: null }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
      const inventory = inventoryOf(member, robot.robotid);
      if (RACE_EQUIP_SLOTS.some((eq) => saved[eq] && !(Number(inventory[saved[eq]]) > 0))) return send(res, 200, JSON.stringify({ setup: null }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return send(res, 200, JSON.stringify({ setup: saved, bonuses: equipBonuses(saved) }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Wear one race off the racing parts in a setup (called when a race starts).
    // Parts that reach zero races are removed from the setup.
    if (pathname === "/garage/racing/wear" && req.method === "POST") {
      let data = {};
      try { data = JSON.parse(Buffer.from(await readBody(req, 4 * 1024), "latin1").toString("utf8") || "{}"); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, JSON.stringify({ error: "too large" }), { "Content-Type": "application/json" }); }
        return send(res, 400, JSON.stringify({ error: "bad json" }), { "Content-Type": "application/json" });
      }
      const member = store.memberForSession(String(data.sessionid || ""));
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const robot = store.robot(Number(data.robotid) || String(data.robotid || ""));
      if (!robot || robot.memberId !== member.id) return send(res, 403, JSON.stringify({ error: "forbidden" }), { "Content-Type": "application/json" });
      const league = String(data.league || "");
      const slot = Number(data.slot);
      if (!RACE_LEAGUES.includes(league) || !RACE_SLOTS.includes(slot)) return send(res, 400, JSON.stringify({ error: "bad league or slot" }), { "Content-Type": "application/json" });
      const saved = setupOf(store, robot.robotid, league, slot);
      if (!saved) return send(res, 200, JSON.stringify({ ok: true, setup: null }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
      const before = {};
      for (const eq of RACE_EQUIP_SLOTS) before[eq] = (typeof saved[eq] === 'string') ? saved[eq] : '';
      wearRacingSetup(saved);
      const inv = inventoryOf(member, robot.robotid);
      for (const eq of RACE_EQUIP_SLOTS) {
        if (before[eq] && !saved[eq]) {
          if (Number(inv[before[eq]]) > 0) inv[before[eq]] -= 1;
        }
      }
      store.db.raceSetups[setupKey(robot.robotid, league, slot)] = saved;
      store.save();
      return send(res, 200, JSON.stringify({ ok: true, setup: saved, bonuses: equipBonuses(saved) }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Racing shop purchase: deducts from the same shared account balance, atomically.
    if (pathname === "/shop/race/buy" && req.method === "POST") {
      let data;
      try {
        const body = Buffer.from(await readBody(req, 4 * 1024), "latin1").toString("utf8");
        data = body ? JSON.parse(body) : {};
      } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, JSON.stringify({ error: "too large" }), { "Content-Type": "application/json" }); }
        return send(res, 400, JSON.stringify({ error: "bad json" }), { "Content-Type": "application/json" });
      }
      const member = store.memberForSession(String(data.sessionid || ""));
      if (!member) return send(res, 401, JSON.stringify({ error: "login required" }), { "Content-Type": "application/json" });
      const item = shopItem(String(data.item || ""));
      if (!item) return send(res, 400, JSON.stringify({ error: "unknown item" }), { "Content-Type": "application/json" });
      const robotid = Number(data.robotid) || 0;
      const robot = robotid ? store.robot(robotid) : null;
      if (!robot || robot.memberId !== member.id) return send(res, 403, JSON.stringify({ error: "forbidden" }), { "Content-Type": "application/json" });
      const ledger = ledgerOf(robot);
      const balance = ledger.money;
      if (balance < item.price) return send(res, 402, JSON.stringify({ error: "Not enough credits", money: balance }), { "Content-Type": "application/json" });
      const newMoney = balance - item.price;
      if (isRobotData(robot.propertyList)) {
        robot.propertyList = withMoney(robot.propertyList, newMoney);
      }
      robot.ledger = { money: newMoney, parts: ledger.parts };
      const inv = inventoryOf(member, robot.robotid);
      if (!member.raceInventoryByRobot[robot.robotid]) member.raceInventoryByRobot[robot.robotid] = inv;
      const bucket = member.raceInventoryByRobot[robot.robotid];
      bucket[item.id] = (bucket[item.id] || 0) + 1;
      store.save();
      return send(res, 200, JSON.stringify({ ok: true, money: newMoney, owned: bucket[item.id] }), { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // Weapon texture overrides (asset editor): GET the saved document, POST the whole
    // document to /asset-textures/save, and upload/serve the replacement images.
    if (pathname === "/asset-textures" && req.method === "GET") {
      return send(res, 200, JSON.stringify(readAssetTexStore()), { "Content-Type": "application/json" });
    }
    if (pathname === "/asset-textures/save" && req.method === "POST") {
      if (!ADMIN_TOKEN) return send(res, 503, "admin token not configured");
      const token = req.headers["x-admin-token"] || url.searchParams.get("token") || "";
      if (!adminOkToken(token)) return send(res, 401, "unauthorized");
      let data;
      try {
        const body = Buffer.from(await readBody(req, 10 * 1024 * 1024), "latin1").toString("utf8");
        data = JSON.parse(body);
      } catch {
        return send(res, 400, "bad json");
      }
      const overrides = data && typeof data === "object" && data.overrides && typeof data.overrides === "object" ? data.overrides : null;
      if (!overrides) return send(res, 400, "bad overrides");
      writeAssetTexStore(overrides);
      return send(res, 200, "ok");
    }
    if (pathname.startsWith("/asset-texture/")) {
      const file = basename(decodeURIComponent(pathname.slice("/asset-texture/".length)));
      const ext = extname(file).toLowerCase();
      if (file.startsWith("upload.") && req.method === "POST") {
        if (!ADMIN_TOKEN) return send(res, 503, "admin token not configured");
        const token = req.headers["x-admin-token"] || url.searchParams.get("token") || "";
        if (!adminOkToken(token)) return send(res, 401, "unauthorized");
        if (!IMAGE_TYPES[ext]) return send(res, 400, "bad image type");
        let body;
        try { body = await readBody(req, 8 * 1024 * 1024); } catch (err) {
          if (!(err instanceof TooLarge)) throw err;
          res.setHeader("Connection", "close");
          return send(res, 413, "too large");
        }
        const data = Buffer.from(body, "latin1");
        if (data.length < 4) return send(res, 400, "empty image");
        const name = `${createHash("sha1").update(data).digest("hex").slice(0, 20)}${ext}`;
        mkdirSync(ASSET_TEX_DIR, { recursive: true });
        writeFileSync(join(ASSET_TEX_DIR, name), data);
        return send(res, 200, JSON.stringify({ url: `/asset-texture/${name}` }), { "Content-Type": "application/json" });
      }
      if (req.method === "GET") {
        if (!IMAGE_TYPES[ext]) return send(res, 404, "not found");
        let data;
        try { data = readFileSync(join(ASSET_TEX_DIR, file)); } catch { return send(res, 404, "not found"); }
        res.writeHead(200, {
          "Content-Type": IMAGE_TYPES[ext],
          "Content-Length": data.length,
          "Cache-Control": "public, max-age=31536000, immutable",
          "Access-Control-Allow-Origin": "*",
        });
        return res.end(data);
      }
      return send(res, 405, "method not allowed");
    }

    // Map image files uploaded from saved maps: serve them by URL.
    if (pathname.startsWith("/map-image/")) {
      const file = basename(decodeURIComponent(pathname.slice("/map-image/".length)));
      const ext = extname(file).toLowerCase();
      if (!IMAGE_TYPES[ext]) return send(res, 404, "not found");
      if (req.method !== "GET") return send(res, 405, "method not allowed");
      let data;
      try { data = readFileSync(join(MAP_IMAGE_DIR, file)); } catch { return send(res, 404, "not found"); }
      res.writeHead(200, {
        "Content-Type": IMAGE_TYPES[ext],
        "Content-Length": data.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(data);
    }

    // Imported 3D models: POST a file to /prop-model/upload.glb (or .obj, .gltf), then GET its URL.
    if (pathname.startsWith("/prop-model/")) {
      const file = basename(decodeURIComponent(pathname.slice("/prop-model/".length)));
      const ext = extname(file).toLowerCase();
      if (!MODEL_TYPES[ext]) return send(res, 400, "bad model type");
      if (req.method === "GET") {
        let data;
        try { data = readFileSync(join(MODEL_DIR, file)); } catch { return send(res, 404, "not found"); }
        res.writeHead(200, {
          "Content-Type": MODEL_TYPES[ext],
          "Content-Length": data.length,
          "Cache-Control": "public, max-age=31536000, immutable",
          "Access-Control-Allow-Origin": "*",
        });
        return res.end(data);
      }
      if (req.method === "POST") {
        let body;
        try { body = await readBody(req, 12 * 1024 * 1024); } catch (err) {
          if (!(err instanceof TooLarge)) throw err;
          res.setHeader("Connection", "close");
          return send(res, 413, "too large");
        }
        // readBody gives Latin-1 text, one character per byte, so the file comes back whole.
        const data = Buffer.from(body, "latin1");
        if (data.length < 4) return send(res, 400, "empty model");
        const name = `${createHash("sha1").update(data).digest("hex").slice(0, 20)}${ext}`;
        mkdirSync(MODEL_DIR, { recursive: true });
        writeFileSync(join(MODEL_DIR, name), data);
        return send(res, 200, JSON.stringify({ url: `/prop-model/${name}` }), { "Content-Type": "application/json" });
      }
      return send(res, 405, "method not allowed");
    }

    const propPaths = new Set(["/props", "/props/list", "/props/get", "/props/save", "/props/star", "/props/share", "/props/delete"]);
    if (propPaths.has(pathname)) {
      const ps = readPropsStore();
      const sid = url.searchParams.get("sessionid") || req.headers["x-session-id"];
      const member = mapMember(sid);
      const admin = adminOkToken(req.headers["x-admin-token"] || url.searchParams.get("token"));

      if (pathname === "/props" && req.method === "GET") {
        const out = {};
        for (const [name, rec] of Object.entries(ps.props)) {
          if (admin || rec.public || (member && rec.ownerId === member.id)) out[name] = rec.prop;
        }
        return send(res, 200, JSON.stringify(out), { "Content-Type": "application/json" });
      }

      if (pathname === "/props/list" && req.method === "GET") {
        const q = (url.searchParams.get("q") || "").toLowerCase();
        const list = Object.values(ps.props)
          .filter((rec) => admin || rec.public || (member && rec.ownerId === member.id))
          .filter((rec) => !q || rec.name.toLowerCase().includes(q) || String(rec.ownerName || "").toLowerCase().includes(q))
          .map((rec) => ({
            name: rec.name,
            ownerName: rec.ownerName || "",
            public: !!rec.public,
            publicEdit: !!rec.publicEdit,
            stars: (rec.stars || []).length,
            starred: member ? (rec.stars || []).includes(member.id) : false,
            canEdit: admin || (member && rec.ownerId === member.id),
            isOwner: member ? rec.ownerId === member.id : false,
            updatedAt: rec.updatedAt || 0,
          }))
          .sort((a, b) => (b.stars - a.stars) || (b.updatedAt - a.updatedAt));
        return send(res, 200, JSON.stringify(list), { "Content-Type": "application/json" });
      }

      if (pathname === "/props/get" && req.method === "GET") {
        const name = String(url.searchParams.get("name") || "").trim();
        const rec = ps.props[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(admin || rec.public || (member && rec.ownerId === member.id))) return send(res, 403, "forbidden");
        return send(res, 200, JSON.stringify(rec.prop), { "Content-Type": "application/json" });
      }

      if (req.method !== "POST") return send(res, 405, "method not allowed");
      let body = "";
      try { body = await readBody(req, 10 * 1024 * 1024); } catch (err) {
        if (err instanceof TooLarge) { res.setHeader("Connection", "close"); return send(res, 413, "too large"); }
        throw err;
      }
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, "bad json"); }
      const postMember = mapMember(data.sessionid || sid);
      const postAdmin = admin || adminOkToken(data.adminToken || data.token);

      if (pathname === "/props/save") {
        const prop = data.prop;
        if (!prop || typeof prop !== "object" || !prop.name) return send(res, 400, "bad prop");
        const key = String(prop.name).trim().toLowerCase();
        if (!key) return send(res, 400, "bad name");
        const existing = ps.props[key];
        if (existing && !(postAdmin || (postMember && existing.ownerId === postMember.id))) return send(res, 403, "forbidden");
        const now = Date.now();
        const rec = existing || {
          name: prop.name,
          ownerId: postMember ? postMember.id : null,
          ownerName: postMember ? String(postMember.name).split("@")[0] : "admin",
          public: true,
          publicEdit: false,
          editors: [],
          stars: [],
          createdAt: now,
        };
        rec.prop = prop;
        rec.updatedAt = now;
        if (!existing) {
          rec.ownerId = postMember ? postMember.id : null;
          rec.ownerName = postMember ? String(postMember.name).split("@")[0] : "admin";
        }
        ps.props[key] = rec;
        writePropsStore(ps);
        return send(res, 200, "ok");
      }

      if (pathname === "/props/star") {
        const name = String(data.name || "").trim();
        const rec = ps.props[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!postMember) return send(res, 401, "login required");
        const stars = rec.stars || (rec.stars = []);
        const idx = stars.indexOf(postMember.id);
        if (idx >= 0) stars.splice(idx, 1); else stars.push(postMember.id);
        rec.updatedAt = Date.now();
        writePropsStore(ps);
        return send(res, 200, JSON.stringify({ stars: stars.length, starred: stars.includes(postMember.id) }), { "Content-Type": "application/json" });
      }

      if (pathname === "/props/share") {
        const name = String(data.name || "").trim();
        const rec = ps.props[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(postAdmin || (postMember && rec.ownerId === postMember.id))) return send(res, 403, "forbidden");
        if (data.public !== undefined) rec.public = !!data.public;
        if (data.publicEdit !== undefined) rec.publicEdit = !!data.publicEdit;
        rec.updatedAt = Date.now();
        writePropsStore(ps);
        return send(res, 200, "ok");
      }

      if (pathname === "/props/delete") {
        const name = String(data.name || "").trim();
        const rec = ps.props[name.toLowerCase()];
        if (!rec) return send(res, 404, "not found");
        if (!(postAdmin || (postMember && rec.ownerId === postMember.id))) return send(res, 403, "forbidden");
        delete ps.props[name.toLowerCase()];
        writePropsStore(ps);
        return send(res, 200, "ok");
      }

      return send(res, 404, "not found");
    }

    if (APP_DIR) {
      // Saved workshop preview images replace the icon members' png paths.
      if ((req.method === "GET" || req.method === "HEAD") && pathname.startsWith("/assets/") && pathname.endsWith("/index.json")) {
        const patched = assetIndexWithPreviews(pathname);
        if (patched) return send(res, 200, patched, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      }
      return serveApp(req, res, pathname);
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    log("http error", err);
    send(res, 500, "error");
  }
});

// Limits on WebSockets (limits.mjs): message size, connections per address and in
// total, new connections per minute, and a heartbeat that closes dead sockets.
const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.wsMaxPayload || undefined });
const sockets = new SocketGuard(LIMITS, log);
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://local");
  const params = Object.fromEntries(url.searchParams);
  const address = clientAddress(req, LIMITS.trustProxy, log);
  const reject = (status, text) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  if (store.banFor({ address })) return reject(403, "Forbidden");
  const refused = sockets.refuse(address);
  if (refused) {
    log(`ws: ${url.pathname} from ${address} refused (${refused[1]})`);
    return reject(...refused);
  }
  // The emulator reports a successful connectToNetServer as soon as the socket
  // opens, so a connection to nobody must fail before that.
  if (url.pathname === "/ws/p2p/connect" && !relay.isListening(params.addr)) return reject(404, "Not Found");
  const admission = { clientAddress: address, admit: handleMainAsp.robotRefused, authenticate: handleMainAsp.sessionOwnsRobot };
  wss.handleUpgrade(req, socket, head, (ws) => {
    sockets.track(ws, address);
    ws.on("error", (err) => log(`ws: ${url.pathname} error (${address}): ${err.message}`));
    // Why each socket closed, to tell the network's drops (1006, no closing handshake)
    // from the page's closes and the heartbeat's (SocketGuard).
    const opened = Date.now();
    let heard = opened;
    ws.on("message", () => (heard = Date.now()));
    ws.on("close", (code, reason) => {
      const now = Date.now();
      const why = ws.closedBy ? `${ws.closedBy}, ` : "";
      log(`ws: ${url.pathname} closed (${address}, ${why}code ${code}${reason?.length ? ` "${reason}"` : ""}, open ${Math.round((now - opened) / 1000)} s, last message ${((now - heard) / 1000).toFixed(1)} s ago)`);
    });
    switch (url.pathname) {
      case "/ws/irc": {
        const session = irc.connect({
          address: params.addr || "0.0.0.0",
          send: (line) => ws.readyState === ws.OPEN && ws.send(line),
          close: () => ws.close(),
          clientAddress: address,
          admit: (nick, pass) => handleMainAsp.ircRefused(robotNameOfNick(nick), pass),
        });
        // The emulator's Multiuser Xtra writes text-mode messages as UTF-8.
        ws.on("message", (data) => session.receive(data.toString("utf8")));
        ws.on("close", () => session.disconnect());
        ws.keepAliveLine = session.ping;
        return;
      }
      case "/ws/p2p/listen":
        return relay.listen(ws, params, admission);
      case "/ws/p2p/connect":
        return relay.connect(ws, params, admission);
      case "/ws/p2p/watch":
        return relay.watch(ws, params);
      case "/ws/race/pos": {
        const who = lobbyMemberRobot(params.sid, params.robotid);
        if (!who.member || !who.robot) return ws.close(1008, who.error || "forbidden");
        const out = raceLobby.attachGhost({ member: who.member, robot: who.robot, room: params.room }, ws);
        if (!out.ok) return ws.close(1008, out.error || "forbidden");
        ws.on("message", (data) => {
          let msg;
          try { msg = JSON.parse(data.toString("utf8")); } catch { return; }
          if (!msg || typeof msg !== "object" || msg.t !== "p" || !Array.isArray(msg.d)) return;
          const [h, v, r] = msg.d;
          raceLobby.updatePosition({ member: who.member, robot: who.robot, room: params.room, h, v, r });
        });
        ws.on("close", () => raceLobby.detachGhost(params.room, who.robot.robotid, ws));
        return;
      }
      default:
        ws.close(1008, "unknown endpoint");
    }
  });
});

if (APP_DIR) {
  for (const [what, path] of [["the build (npm run build in port/web)", join(APP_DIR, "game.html")], ["the extracted assets", join(ASSETS_DIR, "loader002")], ["the game files", join(GAME_DIR, "badlanguage.txt")]])
    if (!existsSync(path)) log(`warning: ${path} missing: ${what}`);
}
server.listen(PORT, () => log(`Robot Rage server on http://localhost:${PORT}` + (APP_DIR ? ` (the port from ${APP_DIR}, assets from ${ASSETS_DIR})` : ` (${PUBLIC_DIR})`)));

// docker stop: stop taking requests, give the store's debounced write (250 ms) time to
// land, then exit.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log(`${signal}: shutting down`);
    server.close();
    setTimeout(() => process.exit(0), 500).unref();
  });
}
