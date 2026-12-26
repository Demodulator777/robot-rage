// The arena on its own, for development: the translated arena104 movie in the
// Director runtime, entered with the globals the garage or the lobby would leave.
// (game.html plays the whole game from the loader; this skips to the arena.)
//
//   index.html                                   Training with the test account's robot
//   index.html?user=rival@home.lan&pass=rage2005 another account (its first robot, or &robot=Name)
//   index.html?parts=r1,h2,ma1,b1,v6&pos=f&pansar=50&name=Crusher
//                                                Training with a robot from part ids, no server
//   index.html?map=test                         Training on the built-in test map
//   index.html?map=arena                        the local arena, rebuilt as map data
//   index.html?map=<name>                       Training on a map from the map builder
//   index.html?editor[&map=<name>]              the map builder (build, save and play maps)
//   index.html?assets                           the asset editor (weapon model colours and textures)
//   index.html?match=host&opp=1003               a match: this tab hosts (listens), opponent robot 1003
//   index.html?match=client&host=10.9.9.1&opp=1005&user=rival@home.lan&pass=rage2005
//                                                ... and joins the host at its tab address
//   &addr=10.9.9.1  this tab's address at the relay (the host's, for the client to join)
//   &ranked=1       a ranked match (setrobotscore after each round)
//   &hostparts=r3,t3,h2,ma1,b3,v36&hostpos=t   a match with the host's robot from part ids
//                   (and clientparts, clientpos); give both tabs the same
//
// The server is the dev server's test server (/api, /ws). Keys in the arena are the
// game's; L switches widescreen / 4:3 (movies/arena104/enhancements.ts).

import { G, boot, loadSystemFonts, member, newMultiuser, type MultiuserXtra } from './director';
import { changeSetting } from './settings';
import { DImage } from './director/image';
import { latin1Text } from './director/net';
import { LList, LPropList, TAB, item, itemCount, lingoString, propList, setItemDelimiter, sym, value, type LValue } from './lingo';
import './movies';
import { createPartDescription } from './movies/robotwars/s049-part-description';
import { cleanupLapRace, installCustomMap2D, resetCustomMap, useMap } from './custommap';
import { installRacing } from './race-panel';
import { installRacingGarage } from './racing-garage';
import { deserializeMap, findMap, mapsReady, refreshMaps, serializeMap, ensureMapSession, ensureAdminToken, getRacingSetupForRace, wearRacingSetup, type GameMap } from './mapdata';
import { propsReady, refreshProps as refreshPropsFromServer, getProp } from './propdata';
import { isCustomProp, isGeneratedProp } from './props3d';
import { openMapEditor } from './editor';
import { openAssetEditor } from './asseteditor';
import { createRobotSample2 } from './movies/robotwars/s013-robot-descriptions';
import { parseTabText } from './movies/robotwars/s011-purl';
import { parseIniFile } from './movies/loader002/s004-ini';
import { text2image } from './movies/robotwars/s007-jump-movie';
import { rocket_encrypt } from './movies/robotwars/s072-rocket-encrypt';
import { parts } from './parts';
import { setRacePartBonuses, setRaceWings, setRaceChassis } from './robot';
import { lobbyBotCard, lobbyBotFromName } from './lobbybots';

const query = new URLSearchParams(location.search);
const API = `${location.origin}/api/`;

async function mainAsp(fields: Record<string, string | number>): Promise<string> {
  const body = new URLSearchParams(Object.entries(fields).map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${API}main.asp`, { method: 'POST', body });
  return latin1Text(r);
}

const prop = (l: LValue, k: string): LValue => (l instanceof LPropList ? l.getaProp(sym(k)) : undefined);

interface Account {
  sid: string;
  memberId: number;
  /** getrobot's reply, as the garage's "load robot" keeps it. */
  robot: LPropList;
  map: string;
}

async function login(user: string, pass: string, robotName: string | null): Promise<Account> {
  const r = value(await mainAsp({ action: 'loginmember', membername: user, password: pass })) as LPropList;
  if (prop(r, 'err') !== 0) throw new Error(`login ${user}: ${lingoString(r)}`);
  const sid = String(prop(r, 'sid'));
  const list = prop(value(await mainAsp({ action: 'getmyrobots', sessionid: sid })), 'robotlist') as LList;
  const entry = [...list].find((e) => !robotName || String(prop(e, 'robotname')).toLowerCase() === robotName.toLowerCase());
  if (!entry) throw new Error(`no robot ${robotName ?? ''} for ${user}`);
  const robotid = prop(entry, 'robotid') as number;
  const robot = value(await mainAsp({ action: 'getrobot', sessionid: sid, robotid })) as LPropList;
  const map = await mainAsp({ action: 'getrobotmap', sessionid: sid, robotid });
  return { sid, memberId: Number(prop(r, 'id')), robot, map };
}

/** A robotDescription from part ids (?parts=), as the server's robot data has it. */
function describe(ids: string, positions: string): LPropList {
  const keys = ['ram', 'torn', 'hjul', 'motor', 'batteri', 'vapen', 'wpnPos', 'special', 'ammunition'];
  const lists = new Map(keys.map((k) => [k, new LList()]));
  for (const id of ids.split(',').filter(Boolean)) lists.get(parts[id]?.typ ?? '')?.append(sym(id));
  for (const p of positions.split(',').slice(0, lists.get('vapen')!.count)) lists.get('wpnPos')!.append(sym(p));
  return new LPropList(keys.map((k) => [sym(k), lists.get(k)!]));
}

function offlineRobot(): LPropList {
  const name = query.get('name') ?? 'Crusher';
  const pansar = Number(query.get('pansar') ?? 50);
  const pl = propList(
    sym('robotDescription'), describe(query.get('parts') ?? 'r1,h2,ma1,b1,v6', query.get('pos') ?? 'f'), sym('inventory'), new LList(),
    sym('money'), 50, sym('space'), 100, sym('spaceleft'), 10, sym('maxSpeed'), 40, sym('pansar'), pansar, sym('info1'), 1112 - 50, sym('saveMap'), 0,
    sym('soldweapons'), new LList(),
  );
  return propList(
    sym('err'), 0, sym('robotid'), 0, sym('robotname'), name, sym('UserLibName'), 'offline', sym('score'), 0, sym('propertyList'), pl,
    sym('friendslist'), new LList(), sym('GameStats'), propList(sym('Win'), 0, sym('lose'), 0, sym('draw'), 0),
  );
}

/** True when a robot card has a usable setup: a robotDescription with at least one part. */
function hasRobotDescription(robot: LPropList | null | undefined): boolean {
  const pl = robot ? prop(robot, 'propertyList') : undefined;
  const rd = pl instanceof LPropList ? pl.getaProp(sym('robotDescription')) : undefined;
  return rd instanceof LPropList && rd.count > 0;
}

/** The paint map text (getrobotmap: TAB-separated chassis and tower maps) into map<n>A/B. */
function loadMaps(n: 1 | 2, text: string) {
  setItemDelimiter(TAB);
  text2image(member(`map${n}A`).image as DImage, text ? item(text, 1) : undefined);
  if (text && itemCount(text) > 1) text2image(member(`map${n}B`).image as DImage, item(text, 2));
  else text2image(member(`map${n}B`).image as DImage, undefined);
}

async function main() {
  await propsReady;
  // ?assets (or ?editor&assets) is the asset editor: edit the weapon models' colours
  // and textures. It needs an admin token.
  if (query.has('assets')) {
    const token = await ensureAdminToken();
    if (!token) {
      document.body.textContent = 'Admin login required to use the asset editor.';
      return;
    }
    await openAssetEditor();
    return;
  }
  // ?editor is the map builder: no game, just the map (editor.ts).
  //   ?editor (no clean flag) is the admin builder: it needs an admin token.
  //   ?editor&clean is the platform user's builder: it needs a map session and shows
  //   only the selected shared maps, without the built-in base maps.
  if (query.has('editor')) {
    const clean = query.has('clean') || query.has('user');
    if (clean) {
      const sid = await ensureMapSession();
      if (!sid) {
        document.body.textContent = 'Login required to use the map editor.';
        return;
      }
      await refreshMaps(sid);
      await refreshPropsFromServer(sid);
      await openMapEditor();
      return;
    }
    const token = await ensureAdminToken();
    if (!token) {
      document.body.textContent = 'Admin login required to use the map editor.';
      return;
    }
    await refreshMaps();
    await refreshPropsFromServer();
    await openMapEditor();
    return;
  }
  await loadSystemFonts('/assets');
  const match = query.get('match');
  // ?watch=<addr>&p1=<robot>&p2=<robot>: a spectator of a running match. The relay
  // copies both players' messages here (server/relay.mjs watch); this page builds
  // their two robots and follows them. No login: nothing is played or reported.
  const watch = query.get('watch');
  if (query.get('addr')) sessionStorage.rrAddress = query.get('addr');

  // What the login and garage leave: the session, the robot, the part table...
  let account: Account | null = null;
  if (!query.get('parts') && !watch) {
    const sid = query.get('session') || sessionStorage.getItem('rr_race_session');
    const rid = Number(query.get('robotid') || sessionStorage.getItem('rr_race_robotid'));
    if (sid && Number.isFinite(rid) && rid > 0) {
      try {
        const robot = value(await mainAsp({ action: 'getrobot', sessionid: sid, robotid: rid })) as LPropList;
        if (prop(robot, 'err') !== 0) throw new Error('bad robot');
        const map = await mainAsp({ action: 'getrobotmap', sessionid: sid, robotid: rid });
        account = { sid, memberId: 0, robot, map };
        try { (window as any).__rrRaceIdentity = { session: sid, robotid: rid }; } catch { /* ignore */ }
        try { sessionStorage.removeItem('rr_race_session'); sessionStorage.removeItem('rr_race_robotid'); } catch { /* ignore */ }
      } catch {
        account = null;
      }
    }
    if (!account) account = await login(query.get('user') ?? 'tester@home.lan', query.get('pass') ?? 'rage2005', query.get('robot'));
  }
  // Apply the selected racing setup from the server (Custom Garage) in memory only,
  // without touching the robot's saved Regular Garage configuration.
  if (account?.robot) {
    try {
      setRaceWings(null);
      setRaceChassis(null);
      const league = query.get('rl') || '';
      const slot = Number(query.get('rs') || 0);
      const rid = Number(prop(account.robot, 'robotid'));
      if (league && Number.isFinite(slot) && slot >= 1 && slot <= 3 && rid > 0) {
        const o = await getRacingSetupForRace(account.sid, rid, league, slot);
        if (o && o.ram && o.hjul && o.motor && o.batteri) {
          const pl = prop(account.robot, 'propertyList') as LPropList;
          const rd = pl instanceof LPropList ? (pl.getaProp(sym('robotDescription')) as LPropList) : undefined;
          if (rd instanceof LPropList) {
            rd.setaProp(sym('ram'), new LList([sym(o.ram)]));
            rd.setaProp(sym('torn'), new LList([]));
            rd.setaProp(sym('hjul'), new LList([sym(o.hjul)]));
            rd.setaProp(sym('motor'), new LList([sym(o.motor)]));
            rd.setaProp(sym('batteri'), new LList([sym(o.batteri), ...(o.batteri2 ? [sym(o.batteri2)] : [])]));
            rd.setaProp(sym('vapen'), new LList([]));
            rd.setaProp(sym('wpnPos'), new LList([]));
            const stripV = (key: string) => {
              const l = rd.getaProp(sym(key));
              if (l instanceof LList) {
                const kept = [...l].filter((x) => !String(x).startsWith('v'));
                rd.setaProp(sym(key), new LList(kept));
              }
            };
            stripV('special');
            stripV('ammunition');
          }
          if (pl instanceof LPropList) pl.setaProp(sym('pansar'), o.pansar);
          setRacePartBonuses(o.bonuses);
          setRaceWings({ frontWing: o.frontWing, rearWing: o.rearWing, bargeboard: o.bargeboard });
          setRaceChassis(o.racingChassis);
          try {
            const wearKey = `rr_worn_${rid}_${league}_${slot}`;
            if (!sessionStorage.getItem(wearKey)) {
              sessionStorage.setItem(wearKey, '1');
              void wearRacingSetup(account.sid, rid, league, slot);
            }
          } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }
  // Races are weapon-free: strip any part whose id starts with "v".
  if (query.get('mode') === 'race' && account?.robot) {
    try {
      const pl = prop(account.robot, 'propertyList') as LPropList;
      const rd = pl instanceof LPropList ? (pl.getaProp(sym('robotDescription')) as LPropList) : undefined;
      if (rd instanceof LPropList) {
        rd.setaProp(sym('vapen'), new LList([]));
        rd.setaProp(sym('wpnPos'), new LList([]));
        for (const key of ['special', 'ammunition']) {
          const l = rd.getaProp(sym(key));
          if (l instanceof LList) rd.setaProp(sym(key), new LList([...l].filter((x) => !String(x).startsWith('v'))));
        }
      }
    } catch { /* ignore */ }
  }
  // Daily race limit: 20 free races per robot per day, then 10 credits per race.
  if (query.get('mode') === 'race' && account) {
    try {
      const rid = Number(prop(account.robot, 'robotid'));
      const reply = await mainAsp({ action: 'startrace', sessionid: account.sid, robotid: rid });
      const em = reply.match(/err:\s*(-?\d+)/);
      const err = em ? Number(em[1]) : -1;
      if (err !== 0) {
        if (err === -2) window.alert('You have used your 20 free races today. You need 10 credits to race again.');
        else window.alert('Could not start the race.');
        window.location.assign('/');
        return;
      }
    } catch { /* ignore network errors and continue */ }
  }
  let ud = account?.robot ?? offlineRobot();
  try {
    const sid = account?.sid;
    const rid = account ? Number(prop(account.robot, 'robotid')) : 0;
    if (sid && Number.isFinite(rid) && rid > 0) (window as any).__rrRaceIdentity = { session: sid, robotid: rid };
  } catch { /* ignore */ }
  // Guard against a server-stored robot with an empty/invalid propertyList (no parts):
  // such a setup crashes InitRobot/BuildRobots (rd is not iterable). Fall back to the
  // offline default robot, which always has a valid setup.
  if (!hasRobotDescription(ud)) {
    ud = offlineRobot();
  }
  const robotid = prop(ud, 'robotid');
  // ... and, for a match, what the lobby leaves: the opponent's robot (getrobotall).
  let opponent: LPropList | null = null;
  if (match) {
    const opp = value(await mainAsp({ action: 'getrobotall', robotid: query.get('opp') ?? '' })) as LPropList;
    if (prop(opp, 'err') !== 0) throw new Error(`opponent ${query.get('opp')}: ${lingoString(opp)}`);
    opponent = opp;
    // The lobby's host reports the match start (setrwgames, lobby060_ s033, with its
    // session as the port's lobby sends it); the server counts ranked results only for
    // a match it saw start.
    if (match === 'host' && account) {
      const description = propList(
        sym('server'), robotid, sym('client'), prop(opp, 'robotid'), sym('servername'), prop(ud, 'robotname'), sym('clientname'), prop(opp, 'robotname'),
        sym('serverip'), prop(ud, 'robotname'),
      );
      await mainAsp({ action: 'setrwgames', gamegescription: lingoString(description), sessionid: account.sid });
    }
  }

  // A watched match: both players' robots, by name (the lobby's list has them).
  if (watch) {
    const byName = async (name: string) => {
      const r = value(await mainAsp({ action: 'getrobotbyname', robotname: name })) as LPropList;
      if (prop(r, 'err') !== 0 || !(prop(r, 'propertyList') instanceof LPropList)) throw new Error(`no robot ${name}`);
      return r;
    };
    // A practice match's opponent is a lobby bot: it has no server profile, so it is
    // built from the lobby's own list (the watch URL carries practice=1).
    const practiceWatch = query.get('practice') === '1';
    const bot = practiceWatch ? lobbyBotFromName(query.get('p2') ?? '') : undefined;
    if (practiceWatch && !bot) throw new Error(`no bot ${query.get('p2') ?? ''}`);
    let p1: LPropList;
    let p2: LPropList;
    try { p1 = await byName(query.get('p1') ?? ''); } catch { p1 = offlineRobot(); }
    try { p2 = bot ? lobbyBotCard(bot) : await byName(query.get('p2') ?? ''); } catch { p2 = offlineRobot(); }
    // A watched robot with an unsaved/empty setup would crash BuildRobots and leave the
    // arena stuck on its black loading frame (Snurra never builds the world). Show the
    // default robot instead, so the spectator always gets a picture.
    if (!hasRobotDescription(p1)) p1 = offlineRobot();
    if (!hasRobotDescription(p2)) p2 = offlineRobot();
    ud = p1;
    opponent = p2;
  }

  // Test robots for a match, the same on both tabs.
  if (match) {
    const other = match === 'host' ? 'client' : 'host';
    for (const [who, robot] of [[match, ud], [other, opponent!]] as const) {
      const ids = query.get(`${who}parts`);
      if (ids) {
        // A robot that was never saved has no property list yet (the server's is an
        // empty list): give it one, as the garage's first save would, before setting
        // the test robotDescription.
        const existing = prop(robot, 'propertyList');
        let pl: LPropList;
        if (existing instanceof LPropList) {
          pl = existing;
        } else {
          pl = new LPropList();
          robot.setaProp(sym('propertyList'), pl);
        }
        pl.setaProp(sym('robotDescription'), describe(ids, query.get(`${who}pos`) ?? ''));
      }
    }
  }

  // What the loader leaves: main.ini (the file list JumpMovie uses, the server URL).
  const ini = parseIniFile(await (await fetch(`${location.origin}/game/main.ini`)).text());

  const player = boot(document.getElementById('stage') as HTMLDivElement, '/assets');
  installRacing(player);
  installRacingGarage(player);
  player.paused = true;
  // ?map=<name> swaps the arena for a map: a saved one from the builder, or the built-in
  // "test" (mapdata.ts). Its pieces build the 3D world (BuildWorld) and the hidden
  // collision bitmaps (after the movie starts).
  await mapsReady;
  const customMap: GameMap | undefined = query.get('map') ? findMap(query.get('map')!) : undefined;
  if (customMap) {
    useMap(customMap);
    G.gCustomMap = customMap.name;
    if (customMap.racetrack) {
      const quit = document.createElement('button');
      quit.type = 'button';
      quit.textContent = 'Back to game';
      quit.style.cssText = 'position:fixed;right:12px;bottom:6px;z-index:10001;padding:9px 18px;border:1px solid rgba(0,255,255,0.55);border-radius:0;background:linear-gradient(145deg, rgba(5,10,20,0.9), rgba(8,20,35,0.9));color:#d8f6ff;font:700 15px/1.2 ui-monospace,Consolas,monospace;letter-spacing:0.04em;text-transform:uppercase;cursor:pointer;clip-path:polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);box-shadow:0 0 20px rgba(0,220,255,0.35), inset 0 0 30px rgba(0,180,255,0.08);text-shadow:0 0 8px rgba(0,255,255,0.45);';
      quit.addEventListener('click', () => {
        try { changeSetting('gameMode', 'battle'); } catch { /* ignore */ }
        // Remove every race overlay, then go straight back to the garage.
        try { cleanupLapRace(); } catch { /* ignore */ }
        for (const el of document.querySelectorAll('#touch-controls, #rr-race-hud-style')) el.remove();
        quit.remove();
        try {
          resetCustomMap();
          G.gCustomMap = undefined;
        } catch { /* ignore */ }
        // Return to the site root and let it load the garage normally.
        window.location.assign('/');
      });
      document.body.append(quit);
    }
  }
  // A watched match's host publishes its arena as P2P_MapData before the match starts;
  // the relay replays the stored message here. Without this a spectator whose lobby
  // cannot fetch the map (a private one) would build the default arena instead.
  const watchMu = watch ? watchConnection(watch) : undefined;
  if (watchMu && !customMap) {
    const mapData = await watchMu.waitForMapData(2500);
    const watchedMap = mapData ? deserializeMap(mapData) : undefined;
    if (watchedMap) {
      for (const p of watchedMap.props ?? []) {
        if (isCustomProp(p.model) || isGeneratedProp(p.model)) continue;
        try { await getProp(p.model); } catch { /* ignore */ }
      }
      useMap(watchedMap);
      G.gCustomMap = watchedMap.name;
    }
  }
  const battle4 = query.has('battle4');
  await player.start('arena104', match || battle4 || watch ? 1 : 'backyard');
  if (G.gCustomMap) installCustomMap2D();

  // Globals that need the movie's members.
  G.gShockplay = ini;
  G.gUrl = prop(prop(ini, 'info'), 'gUrl') ?? API;
  G.gVersionList = parseTabText(member('version', 'robotwars').text);
  createPartDescription();
  G.gLobby = propList(sym('session'), account?.sid ?? '', sym('selectedid'), 1);
  G.gGameGlobals = propList(sym('userID'), robotid, sym('robotname'), prop(ud, 'robotname'), sym('friendslist'), new LList());
  ud.setaProp(sym('ircrobotname'), '_R' + lingoString(prop(ud, 'robotname')));
  G.gUserData = ud;
  G.gCHat = 1;
  G.gRender = 'openGL';
  loadMaps(1, account?.map ?? '');
  if (opponent) {
    G.gopponentdata = propList(
      sym('robotid'), prop(opponent, 'robotid'), sym('robotname'), prop(opponent, 'robotname'), sym('score'), prop(opponent, 'score'),
      sym('propertyList'), prop(opponent, 'propertyList'),
    );
    loadMaps(2, String(prop(opponent, 'map') ?? ''));
    G.gPlayer = prop(ud, 'robotname');
    G.gOpponent = prop(opponent, 'robotname');
    G.gLobbydata = propList(sym('rankgame'), query.get('ranked') === '1' ? 1 : 0);
    ud.setaProp(sym('server'), match === 'host' ? 1 : 0);
    G.gPlayerNumber = watch ? 1 : match === 'host' ? 1 : 2;
    if (watch) {
      // The arena follows the two robots it was given, not a robot of its own. Both
      // players' paint maps go in now that the movie's members exist.
      loadMaps(1, String(prop(ud, 'map') ?? ''));
      loadMaps(2, String(prop(opponent, 'map') ?? ''));
      G.gWatchMatch = 1;
      G.gWatchRobot = 10;
      G.muInstance = watchMu!;
    } else {
      G.muInstance = await connect(match === 'host', String(prop(ud, 'robotname')));
      // Direct ?match=host pages pick their map at boot (?map=), not through the
      // lobby's mapSelect: report it too, so spectators get the same arena. Sending the
      // map itself also covers a private map the spectator cannot fetch by name.
      if (match === 'host' && G.gCustomMap) {
        G.muInstance.announceMap(String(G.gCustomMap));
        const picked = findMap(String(G.gCustomMap));
        if (picked) G.muInstance.sendNetMessage('*', 'P2P_MapData', serializeMap(picked));
      }
    }
  } else {
    G.gopponentdata = createRobotSample2();
  }
  if (battle4) {
    // ?battle4: a local 4-way battle with the player and three bots. The bots are
    // built by Snurra (houserobot.ts) and the arena's match framescript runs it.
    G.gBattle4 = 1;
    G.gBattleOut = new Set<number>();
    G.gBotMatch = 1;
    G.gPlayerNumber = 1;
    G.gPlayer = prop(ud, 'robotname');
    G.gOpponent = 'Bots';
    G.gLobbydata = propList(sym('rankgame'), 0);
  }
  // The mrdoktor behavior's copy of the robot data (makedoktor).
  G.gDoktor = rocket_encrypt(G.gUserData);
  player.paused = false;
  document.title += ' (ready)';

  // Keep the futuristic race loading screen up until the arena starts its countdown/HUD,
  // covering both the black boot time and the original loading screen.
  const raceLoading = document.getElementById('race-loading');
  if (raceLoading && !(raceLoading as HTMLElement).hidden) {
    const reveal = () => {
      if (!document.getElementById('race-countdown') && !document.getElementById('lap-race-hud')) return false;
      raceLoading.classList.add('done');
      setTimeout(() => raceLoading.remove(), 450);
      return true;
    };
    if (!reveal()) {
      const poll = window.setInterval(() => { if (reveal()) clearInterval(poll); }, 100);
      window.setTimeout(() => {
        clearInterval(poll);
        if (raceLoading.isConnected) { raceLoading.classList.add('done'); setTimeout(() => raceLoading.remove(), 450); }
      }, 60000);
    }
  }
}

/** A spectator's connection: the relay sends it both players' match messages. */
function watchConnection(addr: string): MultiuserXtra {
  const mu = newMultiuser();
  mu.watchMatch(addr);
  return mu;
}

/** The lobby's P2P connection: the host listens, the client connects to the host's address. */
function connect(host: boolean, name: string): Promise<MultiuserXtra> {
  const mu = newMultiuser();
  const info = document.getElementById('info')!;
  return new Promise((resolve) => {
    const watcher = {
      connected(msg: LPropList) {
        const subject = String(prop(msg, 'subject'));
        if (prop(msg, 'errorCode') !== 0) {
          info.textContent = `${subject}: no connection (${String(prop(msg, 'errorCode'))}), retrying`;
          if (!host) setTimeout(() => mu.connectToNetServer(name, 'NoPassWord', query.get('host') ?? '', 1626, 'robotwars_lobby'), 1000);
          return;
        }
        if ((host && subject === 'WaitForNetConnection') || (!host && subject === 'ConnectToNetServer')) {
          info.textContent = '';
          resolve(mu);
        }
      },
    };
    mu.setNetMessageHandler(sym('connected'), watcher, '', '', 1);
    if (host) {
      info.textContent = `hosting as ${name} at ${sessionStorage.rrAddress ?? '?'}: waiting for the opponent`;
      mu.waitForNetConnection(propList(sym('userID'), name, sym('maxConnections'), 16));
    } else {
      info.textContent = `joining ${query.get('host')} as ${name}`;
      mu.connectToNetServer(name, 'NoPassWord', query.get('host') ?? '', 1626, 'robotwars_lobby');
    }
  });
}

main().catch((e) => {
  document.getElementById('race-loading')?.remove();
  document.getElementById('info')!.textContent = String(e);
  document.title = `error: ${e}`;
  console.error(e);
});
