// Server-side garage data: the Regular Garage configuration (read from the robot's
// actual saved propertyList) and the Custom Garage / Racing Garage setups, stored
// one row per player, robot, league and slot (1-3) in store.db.raceSetups.
// Also the racing shop catalog and its server-side purchase validation.

import { PARTS, ledgerOf, maxArmour, parseRobot, structureProblem } from "./economy.mjs";

// The three competitive leagues (renamed from the old Beginner/Advanced/Expert;
// the race-time stores migrate the old keys on read).
export const RACE_LEAGUES = ["Beginner", "Intermediate", "Advanced"];
export const RACE_SLOTS = [1, 2, 3];
const OLD_LEAGUES = { Advanced: "Intermediate", Expert: "Advanced" };

/** The new league name for a stored league key (keeps old boards readable). */
export function migrateLeague(name) {
  return OLD_LEAGUES[name] ?? name;
}

/** True when a buckets object still uses the old league keys. */
function isOldLeagueFormat(buckets) {
  if (!buckets || typeof buckets !== "object" || Array.isArray(buckets)) return false;
  // Old data always had an "Expert" league; new data never does.
  if (Object.prototype.hasOwnProperty.call(buckets, "Expert")) return true;
  // Old data used "Advanced" but never "Intermediate".
  if (Object.prototype.hasOwnProperty.call(buckets, "Advanced") && !Object.prototype.hasOwnProperty.call(buckets, "Intermediate")) {
    const list = buckets.Advanced;
    if (!Array.isArray(list) || list.length === 0) return true;
    // New submissions always carry a league field; legacy entries often do not.
    for (const e of list) {
      if (!e || typeof e !== "object") return true;
      if (typeof e.league !== "string") return true;
      if (e.league === "Expert" || e.league === "Advanced" && !Object.prototype.hasOwnProperty.call(buckets, "Intermediate")) {
        // Only treat as legacy when no entry claims the new Intermediate/Advanced meaning.
        if (e.league !== "Intermediate" && e.league !== "Advanced") return true;
      }
    }
    // If every entry already declares a new league, leave it alone.
    const allNew = list.every((e) => e && typeof e === "object" && (e.league === "Beginner" || e.league === "Intermediate" || e.league === "Advanced"));
    // Ambiguous (all Advanced): protect new data, do not migrate.
    return false;
  }
  return false;
}

/** Merge a map's league buckets after renaming old league keys. */
export function migrateLeagueBuckets(buckets) {
  if (!buckets || typeof buckets !== "object" || Array.isArray(buckets)) return buckets;
  if (!isOldLeagueFormat(buckets)) return buckets;
  const out = {};
  for (const [league, list] of Object.entries(buckets)) {
    if (!Array.isArray(list)) continue;
    const key = migrateLeague(league);
    out[key] = [...(out[key] || []), ...list];
  }
  return out;
}

/** Racing shop items. They use the player's one shared credit balance and can be
 * installed in racing setups (one per slot, league tier or lower). */
export const RACE_SHOP = [
  { id: "fw-b", name: "Novice Front Wing", price: 100, description: "Beginner front wing", slot: "frontWing", tier: "Beginner", grip: 1, turn: 1, speed: 0 },
  { id: "fw-a", name: "Pro Front Wing", price: 400, description: "Intermediate front wing", slot: "frontWing", tier: "Intermediate", grip: 2, turn: 2, speed: 1 },
  { id: "fw-e", name: "Elite Front Wing", price: 1200, description: "Advanced front wing", slot: "frontWing", tier: "Advanced", grip: 3, turn: 3, speed: 2 },
  { id: "rw-b", name: "Novice Rear Wing", price: 100, description: "Beginner rear wing", slot: "rearWing", tier: "Beginner", grip: 1, turn: 0, speed: 1 },
  { id: "rw-a", name: "Pro Rear Wing", price: 400, description: "Intermediate rear wing", slot: "rearWing", tier: "Intermediate", grip: 2, turn: 1, speed: 2 },
  { id: "rw-e", name: "Elite Rear Wing", price: 1200, description: "Advanced rear wing", slot: "rearWing", tier: "Advanced", grip: 3, turn: 2, speed: 3 },
  { id: "bb-b", name: "Novice Bargeboard", price: 80, description: "Beginner bargeboard", slot: "bargeboard", tier: "Beginner", grip: 1, turn: 1, speed: 0 },
  { id: "bb-a", name: "Pro Bargeboard", price: 320, description: "Intermediate bargeboard", slot: "bargeboard", tier: "Intermediate", grip: 2, turn: 2, speed: 1 },
  { id: "bb-e", name: "Elite Bargeboard", price: 960, description: "Advanced bargeboard", slot: "bargeboard", tier: "Advanced", grip: 3, turn: 3, speed: 2 },
  { id: "rc-b", name: "Racing Chassis", price: 300, description: "Racing chassis", slot: "racingChassis", tier: "Beginner", grip: 0, turn: 0, speed: 1 },
];

export const RACE_EQUIP_SLOTS = ["frontWing", "rearWing", "bargeboard", "racingChassis"];
const LEAGUE_RANK = { Beginner: 0, Intermediate: 1, Advanced: 2 };

export function shopItem(id) {
  return RACE_SHOP.find((item) => item.id === id);
}

/** Total bonuses of the racing shop parts installed in a setup. */
export function equipBonuses(setup) {
  const out = { grip: 0, turn: 0, speed: 0 };
  for (const slot of RACE_EQUIP_SLOTS) {
    const id = setup && typeof setup[slot] === "string" ? setup[slot] : "";
    const item = id && shopItem(id);
    if (!item) continue;
    out.grip += item.grip || 0;
    out.turn += item.turn || 0;
    out.speed += item.speed || 0;
  }
  return out;
}

export function setupKey(robotid, league, slot) {
  return `${robotid}:${league}:${slot}`;
}

const SLOT_TYPES = { ram: "ram", torn: "torn", hjul: "hjul", motor: "motor", batteri: "batteri" };

/** The league an engine belongs to (same rule as the client's engineLeague). */
export function engineLeague(motor) {
  if (motor === "mb3") return "Advanced";
  if (motor === "mb2") return "Intermediate";
  return "Beginner";
}

/** A robot's actual (Regular Garage) configuration, read from its saved propertyList. */
export function regularConfigOf(robot) {
  let slots = {};
  let pansar = 50;
  let owned = [];
  try {
    const r = parseRobot(robot.propertyList);
    slots = r.slots;
    pansar = typeof r.pansar === "number" ? r.pansar : 50;
    owned = [...new Set(r.owned)].sort();
  } catch {
    // Never saved robot: report the empty default and its default parts.
    owned = [...ledgerOf(robot).parts].sort();
  }
  return {
    ram: slots.ram?.[0] || "",
    torn: slots.torn?.[0] || "",
    hjul: slots.hjul?.[0] || "",
    motor: slots.motor?.[0] || "",
    batteri: slots.batteri?.[0] || "",
    batteri2: slots.batteri?.[1] || "",
    pansar,
    owned,
    money: ledgerOf(robot).money,
    updatedAt: robot.updatedAt || robot.created || 0,
  };
}

/** A robot's owned part ids (installed or in its inventory). */
export function ownedPartsOf(robot) {
  return [...new Set(ledgerOf(robot).parts)].sort();
}

/**
 * Validate a racing setup against the robot's owned parts and the workshop rules.
 * Returns { ok: true, setup } with normalized values, or { ok: false, error }.
 */
export function validateRacingSetup(robot, league, slot, input, inventory = {}) {
  if (!input || typeof input !== "object") return { ok: false, error: "missing setup" };
  const owned = new Set(ownedPartsOf(robot));
  const setup = {};
  for (const [field, typ] of Object.entries(SLOT_TYPES)) {
    if (field === "torn") {
      setup.torn = "";
      continue;
    }
    let id = typeof input[field] === "string" ? input[field].trim() : "";
    if (!id) return { ok: false, error: `${field} is required` };
    const part = PARTS[id];
    if (!part) return { ok: false, error: `unknown ${field} part ${id}` };
    if (part.typ !== typ) return { ok: false, error: `${id} is not a ${typ} part` };
    if (!owned.has(id)) return { ok: false, error: `${id} is not owned by this robot` };
    setup[field] = id;
  }
  // Optional second battery.
  const batteri2Raw = typeof input.batteri2 === "string" ? input.batteri2.trim() : "";
  if (batteri2Raw) {
    const part2 = PARTS[batteri2Raw];
    if (!part2) return { ok: false, error: `unknown batteri2 part ${batteri2Raw}` };
    if (part2.typ !== "batteri") return { ok: false, error: `${batteri2Raw} is not a batteri part` };
    if (!owned.has(batteri2Raw)) return { ok: false, error: `${batteri2Raw} is not owned by this robot` };
    if (batteri2Raw === setup.batteri) return { ok: false, error: `batteri2 must be a different battery than batteri` };
    setup.batteri2 = batteri2Raw;
  } else {
    setup.batteri2 = "";
  }
  const problem = structureProblem({
    ram: [setup.ram],
    torn: setup.torn ? [setup.torn] : [],
    hjul: [setup.hjul],
    motor: [setup.motor],
    batteri: [setup.batteri, setup.batteri2].filter(Boolean),
    vapen: [],
  });
  if (problem) return { ok: false, error: problem };
  const motorLeague = engineLeague(setup.motor);
  if (LEAGUE_RANK[motorLeague] > LEAGUE_RANK[league]) {
    return { ok: false, error: `Engine ${setup.motor} belongs to the ${motorLeague} League and cannot be used in a ${league} League setup` };
  }
  for (const equipSlot of RACE_EQUIP_SLOTS) {
    const id = typeof input[equipSlot] === "string" ? input[equipSlot].trim() : "";
    if (!id) {
      setup[equipSlot] = "";
      continue;
    }
    const item = shopItem(id);
    if (!item || item.slot !== equipSlot) return { ok: false, error: `unknown ${equipSlot} part ${id}` };
    if (LEAGUE_RANK[item.tier] > LEAGUE_RANK[league]) return { ok: false, error: `${item.name} belongs to the ${item.tier} League and cannot be used in a ${league} League setup` };
    if (!(Number(inventory[id]) > 0)) return { ok: false, error: `${item.name} is not owned` };
    setup[equipSlot] = id;
  }
  const armour = maxArmour({ ram: [setup.ram], torn: setup.torn ? [setup.torn] : [] });
  const pansar = Number(input.pansar);
  if (!Number.isFinite(pansar) || pansar < 0 || pansar > armour) {
    return { ok: false, error: `armor must be between 0 and ${armour}` };
  }
  setup.pansar = Math.round(pansar);
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 40) : "";
  setup.name = name || `Setup ${slot}`;
  // Racing wings/bargeboards wear out after 10 races; a freshly saved setup
  // starts each equipped part at 10 races remaining.
  setup.wear = {
    frontWing: setup.frontWing ? 10 : 0,
    rearWing: setup.rearWing ? 10 : 0,
    bargeboard: setup.bargeboard ? 10 : 0,
  };
  return { ok: true, setup };
}

/** Wear one race off the racing parts in a setup; remove parts that reach 0. */
export function wearRacingSetup(setup) {
  if (!setup || typeof setup !== "object") return setup;
  const wear = setup.wear && typeof setup.wear === "object" ? { ...setup.wear } : {};
  for (const slot of RACE_EQUIP_SLOTS) {
    const id = typeof setup[slot] === "string" ? setup[slot] : "";
    if (!id) {
      wear[slot] = 0;
      continue;
    }
    let left = Number(wear[slot]);
    if (!Number.isFinite(left) || left <= 0) left = 10;
    left -= 1;
    if (left <= 0) {
      setup[slot] = "";
      wear[slot] = 0;
    } else {
      wear[slot] = left;
    }
  }
  setup.wear = wear;
  return setup;
}

/** The three setup slots for one robot and league (null where empty). */
export function setupsOf(store, robot) {
  const out = {};
  for (const league of RACE_LEAGUES) {
    out[league] = RACE_SLOTS.map((slot) => store.db.raceSetups[setupKey(robot.robotid, league, slot)] || null);
  }
  return out;
}

/** A robot's racing setup for one league/slot, with ownership checked by the caller. */
export function setupOf(store, robotid, league, slot) {
  if (!RACE_LEAGUES.includes(league) || !RACE_SLOTS.includes(slot)) return null;
  return store.db.raceSetups[setupKey(robotid, league, slot)] || null;
}

export function inventoryOf(member, robotid = null) {
  if (!member || typeof member !== "object") return {};
  if (!member.raceInventoryByRobot || typeof member.raceInventoryByRobot !== "object") member.raceInventoryByRobot = {};
  if (robotid != null) {
    const bucket = member.raceInventoryByRobot[robotid];
    return bucket && typeof bucket === "object" ? bucket : {};
  }
  if (member.raceInventory && typeof member.raceInventory === "object") return member.raceInventory;
  return {};
}
