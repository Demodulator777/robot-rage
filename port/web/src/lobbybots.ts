// Local opponents for the lobby. They are ordinary room-list entries and ordinary
// arena robots, but no P2P peer exists: the lobby loads their robot data from here and
// the challenge goes straight to a local match. Most rounds pay credits only and never
// touch ranked scores or match statistics (server/api.mjs, claimbotmatch). The five
// newer bots (raven, titan, viper, phantom, colossus) are different: they own a real
// account and robot on the server, and their matches move both sides' score and stats.

import { G, dot, sendAllSprites, the } from './director';
import { LList, LPropList, lingoEquals, lingoString, propList, sym, type LValue } from './lingo';
import { formatInternalUserName, FormatUserName } from './movies/robotwars/s004-new-init';

export interface LobbyBot {
  /** A negative synthetic id: it can never collide with a robot stored by the server. */
  id: number;
  key: string;
  name: string;
  /** The lobby's IRC-style name (the room object and challenge list use it). */
  nick: string;
  description: string;
  score: number;
  rank: number;
  wins: number;
  losses: number;
  draws: number;
    ranked: boolean;
  human: boolean;
  room: string;
  inMatch: boolean;
  propertyList: LPropList;
  /** Cached paint map text from the server (ranked bots only). */
  map: string;
}

const robotDescription = (ram: string, torn: string[], hjul: string, motor: string, batteri: string | string[], vapen: string[], wpnPos: string[]) =>
  propList(
    sym('ram'), new LList([sym(ram)]),
    sym('torn'), new LList(torn.map((x) => sym(x))),
    sym('hjul'), new LList([sym(hjul)]),
    sym('motor'), new LList([sym(motor)]),
    sym('batteri'), new LList((Array.isArray(batteri) ? batteri : [batteri]).map((x) => sym(x))),
    sym('vapen'), new LList(vapen.map((x) => sym(x))),
    sym('wpnPos'), new LList(wpnPos.map((x) => sym(x))),
    sym('special'), new LList(),
    sym('ammunition'), new LList(),
  );

export function rankingIndex(score: number): number {
  const s = Number(score) || 0;
  if (s < 250) return 0;
  if (s < 500) return 1;
  if (s < 1000) return 2;
  if (s < 2000) return 3;
  if (s < 4000) return 4;
  return 5;
}

function makeBot(
  id: number,
  key: string,
  name: string,
  description: string,
  chassis: { ram: string; torn?: string[]; hjul: string; motor: string; batteri: string | string[]; vapen: string[]; wpnPos: string[]; pansar: number; score: number; wins: number; losses: number; draws: number; money?: number },
  human = false,
): LobbyBot {
  const rank = rankingIndex(chassis.score);
  const nick = formatInternalUserName(name, '0000');
  const pl = propList(
    sym('robotDescription'), robotDescription(chassis.ram, chassis.torn ?? [], chassis.hjul, chassis.motor, chassis.batteri, chassis.vapen, chassis.wpnPos),
    sym('inventory'), new LList(),
    sym('money'), 0,
    sym('space'), 100,
    sym('spaceleft'), 0,
    sym('maxSpeed'), 40,
    sym('pansar'), chassis.pansar,
        sym('info1'), 1112,
  );
  const money = human ? (chassis.money ?? 50) : 0;
  if (human) {
    pl.setaProp(sym('money'), money);
    pl.setaProp(sym('info1'), 1112 - money);
  }
  return {
    id,
    key,
    name,
    // The lobby's nicks are `_R`, the ranking class, the name, the ipcode. The helper
    // emits the name without the ranking character; leaving it out makes FormatUserName
    // strip the name's first letter when the room list renders it.
    nick: nick.slice(0, 2) + String(rank) + nick.slice(2),
    description,
    score: chassis.score,
    rank: rank,
    wins: chassis.wins,
    losses: chassis.losses,
    draws: chassis.draws,
        ranked: id <= -105 || human,
    human,
    room: human ? `rw${String(1 + Math.floor(Math.random() * 14)).padStart(2, '0')}${['e', 'w', 'n', 's', '1', '2', '3'][Math.floor(Math.random() * 7)]}` : 'rw11e',
    inMatch: false,
    propertyList: pl,
    map: '',
  };
}

/** The setups offered in the room list, from a one-part fresh robot to a super-weapon build. */
export const LOBBY_BOTS: readonly LobbyBot[] = [
  makeBot(-101, 'dagger', 'Dagger Bot', 'A quick starter robot with a front spike. Good for learning the arena.', {
    ram: 'r1', hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v7'], wpnPos: ['f'], pansar: 50,
    score: 0, wins: 8, losses: 12, draws: 0,
  }),
  makeBot(-102, 'axe', 'Axe Bot', 'A medium chassis with a power axe on the front.', {
    ram: 'r2', hjul: 'h3', motor: 'ma2', batteri: 'b2', vapen: ['v8', 'v24'], wpnPos: ['f', 'b'], pansar: 90,
    score: 120, wins: 21, losses: 19, draws: 1,
  }),
  makeBot(-103, 'warrior', 'Warrior Bot', 'Dagger up front, flame thrower on the tower, glue spreader at the back, two nuclear batteries.', {
    ram: 'r3', torn: ['t2'], hjul: 'h4', motor: 'mb2', batteri: ['b3', 'b3'], vapen: ['v7', 'v2', 'v14'], wpnPos: ['f', 't', 'b'], pansar: 120,
    score: 480, wins: 54, losses: 31, draws: 3,
  }),
  makeBot(-104, 'doom', 'Doom Bot', 'Rolling pin up front, laser cannon on the tower, spear gun at the back, two nuclear batteries.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'ma3', batteri: ['b3', 'b3'], vapen: ['v12', 'v3', 'v24'], wpnPos: ['f', 't', 'b'], pansar: 160,
    score: 1650, wins: 132, losses: 44, draws: 7,
  }),
  // Five fresh accounts: each starts from nothing and climbs the ladder with its own
  // build and play style, challenging real players rather than each other.
  makeBot(-105, 'raven', 'Raven', 'A light, fast striker that hits first and keeps moving.', {
    ram: 'r1', hjul: 'h3', motor: 'ma2', batteri: 'b2', vapen: ['v24', 'v10'], wpnPos: ['f', 'b'], pansar: 60,
    score: 0, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-106, 'titan', 'Titan', 'A slow heavy tank that soaks damage and grinds opponents down.', {
    ram: 'r3', torn: ['t2'], hjul: 'h5', motor: 'mb3', batteri: 'b3', vapen: ['v24', 'v26'], wpnPos: ['f', 'b'], pansar: 200,
    score: 0, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-107, 'viper', 'Viper', 'An agile skirmisher that circles and picks at weak points.', {
    ram: 'r2', hjul: 'h4', motor: 'ma3', batteri: 'b2', vapen: ['v26', 'v15', 'v11'], wpnPos: ['f', 'f', 'b'], pansar: 110,
    score: 0, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-108, 'phantom', 'Phantom', 'A towered sniper that keeps its distance and fires from range.', {
    ram: 'r2', torn: ['t1'], hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v24', 'v13'], wpnPos: ['f', 'b'], pansar: 95,
    score: 0, wins: 0, losses: 0, draws: 0,
  }),
    makeBot(-109, 'colossus', 'Colossus', 'A balanced brawler with a tower weapon and a plow.', {
    ram: 'r3', torn: ['t3'], hjul: 'h4', motor: 'mb2', batteri: 'b3', vapen: ['v24', 'v17', 'v6'], wpnPos: ['f', 't', 'b'], pansar: 175,
    score: 0, wins: 0, losses: 0, draws: 0,
  }),
  // Extra AI robots for 4-way battles: at least three per rank (+ ... +++++).
  makeBot(-80, 'plus1a', 'Plus One A', 'A rank + brawler for 4-way battles.', {
    ram: 'r2', hjul: 'h3', motor: 'ma2', batteri: 'b2', vapen: ['v7', 'v10'], wpnPos: ['f', 'b'], pansar: 80,
    score: 300, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-81, 'plus1b', 'Plus One B', 'A rank + guard for 4-way battles.', {
    ram: 'r2', hjul: 'h3', motor: 'mb2', batteri: 'b2', vapen: ['v8', 'v24'], wpnPos: ['f', 'b'], pansar: 90,
    score: 300, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-82, 'plus1c', 'Plus One C', 'A rank + trapper for 4-way battles.', {
    ram: 'r2', hjul: 'h4', motor: 'mb1', batteri: 'b2', vapen: ['v11', 'v13'], wpnPos: ['f', 'b'], pansar: 85,
    score: 300, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-83, 'plus2a', 'Plus Two A', 'A rank ++ brawler for 4-way battles.', {
    ram: 'r3', torn: ['t1'], hjul: 'h4', motor: 'mb1', batteri: ['b2', 'b2'], vapen: ['v12', 'v24'], wpnPos: ['f', 'b'], pansar: 249,
    score: 750, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-84, 'plus2b', 'Plus Two B', 'A rank ++ guard for 4-way battles.', {
    ram: 'r3', hjul: 'h4', motor: 'mb2', batteri: 'b3', vapen: ['v8', 'v26'], wpnPos: ['f', 'b'], pansar: 130,
    score: 750, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-85, 'plus2c', 'Plus Two C', 'A rank ++ skirmisher for 4-way battles.', {
    ram: 'r2', torn: ['t2'], hjul: 'h4', motor: 'mb1', batteri: 'b2', vapen: ['v26', 'v24'], wpnPos: ['f', 'b'], pansar: 208,
    score: 750, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-86, 'plus3a', 'Plus Three A', 'A rank +++ brawler for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb2', batteri: ['b3', 'b3'], vapen: ['v12', 'v3'], wpnPos: ['f', 't'], pansar: 249,
    score: 1500, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-87, 'plus3b', 'Plus Three B', 'A rank +++ runner with an armour regenerator: spear gun front, razor discs back.', {
    ram: 'r2', torn: ['t3'], hjul: 'h5', motor: 'mb1', batteri: ['b3', 'b3'], vapen: ['v24', 'v26', 'v22'], wpnPos: ['f', 'b', 't'], pansar: 208,
    score: 1500, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-88, 'plus3c', 'Plus Three C', 'A rank +++ striker for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h4', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v7', 'v24', 'v17'], wpnPos: ['f', 'b', 't'], pansar: 150,
    score: 1500, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-89, 'plus4a', 'Plus Four A', 'A rank ++++ brawler for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v12', 'v3', 'v24'], wpnPos: ['f', 't', 'b'], pansar: 200,
    score: 3000, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-90, 'plus4b', 'Plus Four B', 'A rank ++++ guard for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v35', 'v3', 'v26'], wpnPos: ['f', 't', 'b'], pansar: 249,
    score: 3000, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-91, 'plus4c', 'Plus Four C', 'A rank ++++ striker for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v9', 'v34', 'v36'], wpnPos: ['f', 't', 'b'], pansar: 249,
    score: 3000, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-92, 'plus5a', 'Plus Five A', 'A rank +++++ brawler for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v9', 'v3', 'v24'], wpnPos: ['f', 't', 'b'], pansar: 249,
    score: 5000, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-93, 'plus5b', 'Plus Five B', 'A rank +++++ guard for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v24', 'v3', 'v14'], wpnPos: ['f', 't', 'b'], pansar: 249,
    score: 5000, wins: 0, losses: 0, draws: 0,
  }),
  makeBot(-94, 'plus5c', 'Plus Five C', 'A rank +++++ striker for 4-way battles.', {
    ram: 'r3', torn: ['t3'], hjul: 'h5', motor: 'mb3', batteri: ['b3', 'b3'], vapen: ['v26', 'v3', 'v36'], wpnPos: ['f', 't', 'b'], pansar: 249,
    score: 5000, wins: 0, losses: 0, draws: 0,
  }),

  // with one cheap weapon each, so they can fight and buy more later.
  makeBot(-110, 'ghost', 'Ghost', 'A light striker armed with a dagger.', {
    ram: 'r1', hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v7'], wpnPos: ['f'], pansar: 50,
    score: 0, wins: 0, losses: 0, draws: 0, money: 40,
  }, true),
  makeBot(-111, 'nova', 'Nova', 'A brawler with a plow.', {
    ram: 'r1', hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v6'], wpnPos: ['f'], pansar: 50,
    score: 0, wins: 0, losses: 0, draws: 0, money: 25,
  }, true),
  makeBot(-112, 'echo', 'Echo', 'A trapper with a nail spreader.', {
    ram: 'r1', hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v13'], wpnPos: ['b'], pansar: 50,
    score: 0, wins: 0, losses: 0, draws: 0, money: 0,
  }, true),
  makeBot(-113, 'flux', 'Flux', 'A skirmisher with a saw.', {
    ram: 'r1', hjul: 'h2', motor: 'ma1', batteri: 'b1', vapen: ['v11'], wpnPos: ['f'], pansar: 50,
    score: 0, wins: 0, losses: 0, draws: 0, money: 0,
  }, true),
];

// Place non-human bots in Sweden (rw11) rooms by rank: most in Pro (room 3),
// 1-2 in Master (4) and Elite (5); low ranks spread among open/low rooms.
function rankThreshold(room: string): number {
  const n = Number(room);
  return Number.isNaN(n) ? 0 : n;
}
function allowedRooms(rank: number): string[] {
  const out = ['e', 'w', 'n', 's'];
  if (rank >= 1) out.push('1');
  if (rank >= 2) out.push('2');
  if (rank >= 3) out.push('3');
  if (rank >= 4) out.push('4');
  if (rank >= 5) out.push('5');
  return out;
}
const roomCounts: Record<string, number> = {};
for (const bot of LOBBY_BOTS) {
  if (bot.human) continue;
  if (bot.id > -80 || bot.id < -94) continue;
  const rank = bot.rank;
  let room = 'e';
  if (rank >= 5) {
    if ((roomCounts['5'] ?? 0) < 2) room = '5';
    else if ((roomCounts['4'] ?? 0) < 2) room = '4';
    else room = '3';
  } else if (rank >= 4) {
    if ((roomCounts['4'] ?? 0) < 2) room = '4';
    else room = '3';
  } else if (rank >= 3) {
    room = '3';
  } else if (rank >= 2) {
    room = '2';
  } else if (rank >= 1) {
    room = '1';
  } else {
    // spread rank 0 bots among open rooms to keep East clean
    const opens = ['e', 'w', 'n', 's'];
    room = opens.reduce((a, b) => ((roomCounts[a] ?? 0) <= (roomCounts[b] ?? 0) ? a : b));
  }
  if (!allowedRooms(rank).includes(room)) room = allowedRooms(rank)[0];
  bot.room = 'rw11' + room;
  roomCounts[room] = (roomCounts[room] ?? 0) + 1;
}

const botByNick = new Map(LOBBY_BOTS.map((b) => [b.nick.toLowerCase(), b]));
const botByName = new Map(LOBBY_BOTS.map((b) => [b.name.toLowerCase(), b]));
const botById = new Map(LOBBY_BOTS.map((b) => [b.id, b]));

// Persist ranked bot stats across page reloads so the lobby always shows the
// last known scores/stats instead of resetting to the hardcoded defaults.
const BOT_STATS_KEY = 'robotrage.lobbybotstats';
type CachedBotStats = { score: number; wins: number; losses: number; draws: number; map?: string };
function loadCachedBotStats() {
  try {
    const raw = localStorage.getItem(BOT_STATS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, CachedBotStats>;
    for (const bot of LOBBY_BOTS) {
      if (!bot.ranked) continue;
      const c = data?.[bot.key];
      if (!c) continue;
      bot.score = Number(c.score) || bot.score;
      bot.wins = Number(c.wins) || bot.wins;
      bot.losses = Number(c.losses) || bot.losses;
      bot.draws = Number(c.draws) || bot.draws;
      if (typeof c.map === 'string') bot.map = c.map;
      const newRank = rankingIndex(bot.score);
      if (newRank !== bot.rank) {
        const oldNick = bot.nick;
        bot.rank = newRank;
        bot.nick = bot.nick.slice(0, 2) + String(newRank) + bot.nick.slice(3);
        botByNick.delete(oldNick.toLowerCase());
        botByNick.set(bot.nick.toLowerCase(), bot);
      }
    }
  } catch {
    // ignore
  }
}
function saveCachedBotStats() {
  try {
    const data: Record<string, CachedBotStats> = {};
    for (const bot of LOBBY_BOTS) {
      if (!bot.ranked) continue;
      data[bot.key] = { score: bot.score, wins: bot.wins, losses: bot.losses, draws: bot.draws, map: bot.map };
    }
    localStorage.setItem(BOT_STATS_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}
loadCachedBotStats();

/** The bot named by an internal nick, display name or robot id. */
export function lobbyBotFromName(name: LValue): LobbyBot | undefined {
  const text = lingoString(name);
  return botByNick.get(text.toLowerCase()) ?? botByName.get(text.toLowerCase()) ?? botByName.get(FormatUserName(text).toLowerCase());
}

export function lobbyBotFromOpponent(data: LValue): LobbyBot | undefined {
  if (!(data instanceof LPropList)) return undefined;
  const direct = lobbyBotFromName(data.getaProp(sym('ircrobotname'))) ?? lobbyBotFromName(data.getaProp(sym('robotname')));
  if (direct) return direct;
  const id = data.getaProp(sym('robotid'));
  return typeof id === 'number' ? botById.get(id) : undefined;
}

/** The card/challenge data the rest of the lobby expects from getrobotall. */
export function lobbyBotCard(bot: LobbyBot): LPropList {
  return propList(
    sym('robotname'), bot.name,
    sym('ircrobotname'), bot.nick,
    sym('robotid'), bot.id,
    sym('Userip'), undefined,
    sym('rank'), bot.rank,
    sym('firewall'), 0,
    sym('FWuserip'), undefined,
    sym('ping'), 0,
    sym('ipcode'), '0000',
    sym('score'), bot.score,
    sym('propertyList'), bot.propertyList.duplicate(),
        sym('map'), bot.map || '',
    sym('GameStats'), propList(sym('Win'), bot.wins, sym('lose'), bot.losses, sym('draw'), bot.draws),
    sym('UserLibName'), 'Robot Rage',
    sym('description'), bot.description,
    sym('datadone'), 1,
    sym('bot'), bot.human ? 0 : 1,
    sym('human'), bot.human ? 1 : 0,
  );
}

/** Add the bots to the room's pUserList (once), before buildUserList renders it. */
export function ensureLobbyBotUsers(users: LList, room?: string) {
  for (const bot of LOBBY_BOTS) {
    if (bot.inMatch) continue;
    if (!room || bot.room !== room) continue;
    let present = false;
    for (const u of users) if (lingoEquals(u instanceof LPropList ? u.getaProp(sym('name')) : undefined, bot.nick)) present = true;
    if (present) continue;
    users.add(propList(sym('id'), bot.id, sym('name'), bot.nick, sym('displayName'), bot.name, sym('status'), 3, sym('bot'), bot.human ? 0 : 1, sym('human'), bot.human ? 1 : 0));
  }
}

/** A synthetic incoming challenge for the bot, in the shape the IRC Challenge makes. */
export function lobbyBotChallenge(bot: LobbyBot, start: number): LPropList {
  return propList(
    sym('ircrobotname'), bot.nick,
    sym('start'), start,
    sym('server'), 1,
    sym('ip'), '',
    sym('robotid'), bot.id,
    sym('rank'), bot.rank,
    sym('bot'), 1,
    sym('ranked'), bot.ranked ? 1 : 0,
  );
}

/** Update a (ranked) bot's cached score/stats after a match so the lobby reflects it. */
export function updateLobbyBotStats(key: string, score: number, wins: number, losses: number, draws: number) {
  const bot = LOBBY_BOTS.find((b) => b.key === key);
  if (!bot) return;
  bot.score = score;
  bot.wins = wins;
  bot.losses = losses;
  bot.draws = draws;
  const newRank = rankingIndex(bot.score);
  if (newRank !== bot.rank) {
    const oldNick = bot.nick;
    bot.rank = newRank;
    bot.nick = bot.nick.slice(0, 2) + String(newRank) + bot.nick.slice(3);
    botByNick.delete(oldNick.toLowerCase());
    botByNick.set(bot.nick.toLowerCase(), bot);
  }
  saveCachedBotStats();
}

/**
 * Occasionally let a bot make the first move. Called only while the lobby is waiting;
 * one challenge at a time, and not while a challenge card is already open.
 */
export function maybeLobbyBotChallenge() {
  const now = the.milliSeconds;
  if (G.gBotChallengeNextAt === undefined) {
    G.gBotChallengeNextAt = now + 25_000 + Math.floor(Math.random() * 25_000);
    return;
  }
  if (now < Number(G.gBotChallengeNextAt) || G.gBotMatch === 1) return;
  const list = G.ChallengeList;
  if (!(list instanceof LList) || list.count > 0) return;
  if (!G.gRoom || !G.gRoom.pRoom) return;
  const bot = LOBBY_BOTS[Math.floor(Math.random() * LOBBY_BOTS.length)];
  list.add(lobbyBotChallenge(bot, now));
  G.gBotChallengeNextAt = now + 60_000 + Math.floor(Math.random() * 60_000);
  sendAllSprites('updateChallengeList');
}

/** Mark this challenge as a local, unranked bot match and return the chosen bot. */
export function botsInRoom(room: string): LobbyBot[] {
  return LOBBY_BOTS.filter((b) => !b.inMatch && b.room === room);
}
export function botsInCountry(country: string): LobbyBot[] {
  return LOBBY_BOTS.filter((b) => !b.inMatch && b.room.startsWith(country));
}

let lastBotRoomMoveAt = 0;
export function maybeMoveLobbyBots() {
  const now = the.milliSeconds;
  if (now - lastBotRoomMoveAt < 25_000) return;
  lastBotRoomMoveAt = now;
  // Human/traveling bots keep their original random movement, rank-gated.
  const humans = LOBBY_BOTS.filter((b) => b.human && !b.inMatch);
  if (humans.length) {
    const bot = humans[Math.floor(Math.random() * humans.length)];
    const country = `rw${String(1 + Math.floor(Math.random() * 14)).padStart(2, '0')}`;
    const allRooms = ['e', 'w', 'n', 's', '1', '2', '3'];
    const rooms = allRooms.filter((r) => bot.rank >= (Number.isNaN(Number(r)) ? 0 : Number(r)));
    if (rooms.length) {
      const room = rooms[Math.floor(Math.random() * rooms.length)];
      bot.room = country + room;
    }
  }
  // New Plus bots occasionally change rooms within Sweden, sometimes visiting East.
  const newBots = LOBBY_BOTS.filter((b) => b.id <= -80 && b.id >= -94 && !b.inMatch);
  if (newBots.length) {
    const bot = newBots[Math.floor(Math.random() * newBots.length)];
    const opens = ['e', 'w', 'n', 's'];
    const allowed = ['e'];
    if (bot.rank >= 1) allowed.push('1');
    if (bot.rank >= 2) allowed.push('2');
    if (bot.rank >= 3) allowed.push('3');
    if (bot.rank >= 4) allowed.push('4');
    if (bot.rank >= 5) allowed.push('5');
    // ensure at least East
    if (!allowed.includes('e')) allowed.push('e');
    const room = allowed[Math.floor(Math.random() * allowed.length)];
    bot.room = 'rw11' + room;
  }
}

export function beginLobbyBotMatch(data: LValue): LobbyBot | undefined {
  const bot = lobbyBotFromOpponent(data);
  if (!bot) return undefined;
  G.gBotMatch = 1;
  G.gBotKey = bot.key;
  G.gBotId = bot.id;
  G.gBotName = bot.name;
  G.gHouseRobot = 0;
    bot.inMatch = true;
  (G as any).gHumanBot = bot.human ? 1 : 0;
  try { (G as any).gRoom.pRefreshTime = the.milliSeconds - 1; } catch { /* ignore */ }
  const playerScore = Number(dot(G.gUserData, 'score')) || 0;
  const botScore = bot?.score ?? 0;
  const sameClass = rankingIndex(playerScore) === rankingIndex(botScore);
  if (G.gLobbydata instanceof LPropList) G.gLobbydata.setaProp(sym('rankgame'), sameClass ? 1 : 0);
  return bot;
}

export function endLobbyBotMatch() {
  const key = (G as any).gBotKey;
  const bot = LOBBY_BOTS.find((b) => b.key === key);
  if (bot) bot.inMatch = false;
  // A 4-way battle takes three bots out of the lobby: put them all back.
  const battleBots = (G as any).gBattleBots;
  if (Array.isArray(battleBots)) {
    for (const card of battleBots as LPropList[]) {
      const extra = lobbyBotFromOpponent(card);
      if (extra) extra.inMatch = false;
    }
  }
  (G as any).gBattleBots = undefined;
  (G as any).gHumanBot = 0;
  try { (G as any).gRoom.pRefreshTime = the.milliSeconds - 1; } catch { /* ignore */ }
  G.gBotMatch = 0;
  G.gBotKey = undefined;
  G.gBotId = undefined;
  G.gBotName = undefined;
  G.gBotToken = undefined;
}

/** Fetch the ranked bots' current score/stats from the server so the lobby never shows stale 0s. */
export async function refreshLobbyBotStatsFromServer() {
  try {
    const res = await fetch('/api/main.asp', { method: 'POST', body: new URLSearchParams({ action: 'getbotstats' }) });
    const text = await res.text();
    const re = /botid:\s*"([^"]+)"[\s\S]*?#map:\s*"([^"]*)"[\s\S]*?botscore:\s*(\d+)[\s\S]*?botwins:\s*(\d+)[\s\S]*?botlosses:\s*(\d+)[\s\S]*?botdraws:\s*(\d+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const [, key, map, score, wins, losses, draws] = m;
      const bot = LOBBY_BOTS.find((b) => b.key === key);
      if (bot) bot.map = map;
      updateLobbyBotStats(key, Number(score), Number(wins), Number(losses), Number(draws));
    }
    saveCachedBotStats();
  } catch {
    // ignore network/parse errors; cached values remain
  }
}

if (typeof window !== 'undefined' && typeof fetch === 'function') {
  void refreshLobbyBotStatsFromServer();
}
