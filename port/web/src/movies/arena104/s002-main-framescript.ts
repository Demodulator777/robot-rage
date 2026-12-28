// arena104 behavior 2 "main framescript", the frame script of the match frame (10):
// start sync with the opponent (ready / ready ok), the 3-2-1-RAGE countdown, the
// player's keys and position sent to the opponent, robot-on-robot collisions, the
// opponent's messages (#Received), winning, losing, ties, surrender (walkover), the
// result overlay, reporting the score (setrobotscore), revenge and draw offers, and the
// sprites shots and sparkles borrow (createSprite / createSparkle).

import { SILENCE_MS, arenaFixes, pageAway, takeTabSwitch } from './enhancements';
import {
  G, dot, externalParamValue, go, intersects, keyPressed, member, netDone, netError, pass, postNetText, puppetSprite, put, script, sendAllSprites, sendSprite,
  sound, sprite, the, type MultiuserXtra, type SoundMember,
} from '../../director';
import type { Shockwave3dMember } from '../../director/s3d';
import {
  LList, LPoint, LPropList, TAB, abs, add, contains, div, integer, lingoString, mod, mul, point, propList, random, sub, sym, voidp,
  type LSymbol, type LValue,
} from '../../lingo';
import { FilterBadLanguage, FilterBadLanguage2 } from '../robotwars/s065-badlanguage';
import { RobotWarsReceive, RobotWarsSend } from '../robotwars/s019-net-lingo';
import { playsound } from '../robotwars/s030-soundscript';
import { CameraScript } from './s007-camera-script';
import { UpdateBatteryHeight, UpdatePansarWidth, VectorToPoint, rankatspel, theOVerlay } from './s006-arena-3d';
import { floorHoleAt, updateLapRace, updateSpikeTrap } from '../../custommap';
import { setting } from '../../settings';
import { macCodeForEventCode } from '../../director/keys';
import { eq, n, pget, pset, setSp, sp, world } from './util';
import { clearLobbyBot, updateBattleBots, updateLobbyBot, recordBattleOutcome } from '../../houserobot';
import { endLobbyBotMatch, updateLobbyBotStats } from '../../lobbybots';
import { BATTLE_SPRITES, battleCheckEnd, battleClaimReply, battleReadyToLeave } from '../../battle4';

// global gDelay, gTimeDiff, gBatt, gFrame, gGamePlace, gCamera, gLastReceivedTime,
// gWatchMatch, gLobbydata, gUserData, gopponentdata, world, gRobot1, gRobot2, muInstance,
// gPlayer, gOpponent, gPlayerNumber, gpingtime, gUseUDP, gOpponentReady, gWinnerName,
// gWinnerID, gMatchResult, gMatchscore, gLastHitTime, gGameGlobals, gMyIP, gOpIP,
// gWonGames, gLostGames, gVersionList, gArenaStartTime, gRev, gCHat, gdraw

const s = (name: string) => sym(name);
const mu = (): MultiuserXtra => G.muInstance;
const camera1 = () => (G.world as Shockwave3dMember).camera(1);
/** world.camera[1].overlay[theOVerlay(name)] */
const overlay = (name: string) => camera1().overlay(theOVerlay(name)!);
const botMatch = () => G.gBotMatch === 1;

let botLeaveGuardInstalled = false;

/**
 * A page exit is not a #goLobby click: bank the bot rounds won so closing the tab or
 * navigating back still pays them. The token stays open for a later final claim.
 */
function watchBotLeave() {
  if (botLeaveGuardInstalled) return;
  botLeaveGuardInstalled = true;
  addEventListener('pagehide', () => {
    if (!botMatch() || voidp(G.gBotToken) || n(G.gWonGames) <= 0) return;
    const params = new URLSearchParams({
      action: 'claimbotmatch',
      token: lingoString(G.gBotToken),
      won: String(n(G.gWonGames)),
      lost: String(n(G.gLostGames)),
      robotid: String(n(dot(G.gGameGlobals, 'userID'))),
      sessionid: lingoString(dot(G.gLobby, 'session')),
    });
    const url = lingoString(G.gUrl) + lingoString(dot(G.gVersionList, 'mainasp', 'version'));
    const body = new Blob([params.toString()], { type: 'application/x-www-form-urlencoded' });
    if (!navigator.sendBeacon?.(url, body)) {
      void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params, keepalive: true }).catch(() => {});
    }
  });
}

/** sendNetMessage([#recipients: gOpponent, #subject:, #content:, <udpKey>: udp]): the original writes #upd for #udp in places. */
function send(subject: string, content: LValue, udpKey: 'udp' | 'upd', udp: LValue): number {
  const msg = propList(s('recipients'), G.gOpponent, s('subject'), subject);
  if (content !== undefined) msg.addProp(s('content'), content);
  msg.addProp(s(udpKey), udp);
  return mu().sendNetMessage(msg);
}

export class MainFramescript {
  state: LSymbol | undefined = undefined;
  keyQueue: LValue = undefined;
  lastMap: string = undefined as unknown as string;
  pCounter: LValue = undefined;
  pstartTime: number = undefined as unknown as number;
  pCounter2: number = undefined as unknown as number;
  wait: LValue = undefined;
  playerSp: number = undefined as unknown as number;
  opponentSp: number = undefined as unknown as number;
  pPongCount: number = undefined as unknown as number;
  freeSpriteList: LList = undefined as unknown as LList;
  removeSpriteList: LList = undefined as unknown as LList;
  overlaySize: number = undefined as unknown as number;
  overlayCentered = false;
  lastMap2: LValue = undefined;
  pnetId: number | undefined = undefined;
  pPong: LValue = undefined;
  pCounterTime: LValue = undefined;
  pFrameCounter: LValue = undefined;
  pt: LPoint = undefined as unknown as LPoint;
  norevenge: number = undefined as unknown as number;
  pwait: number = undefined as unknown as number;
  pSeconds: number = undefined as unknown as number;
  pTime: number = undefined as unknown as number;
  pSend: number = undefined as unknown as number;
  /** arenaFixes.awayLoss: when the last frame ran, and whether the page was away too long to play on. */
  pLastFrame = 0;
  pAway = false;
  /** The relay said the opponent left (before this page found its own connection gone). */
  pOpponentLeft = false;
  /** The one-use bot prize token is claimed once, when the final round ends. */
  pBotPrizeSent = false;

  beginSprite() {
    this.pLastFrame = the.milliSeconds;
    this.pAway = false;
    this.pOpponentLeft = false;
    this.pBotPrizeSent = false;
    if (botMatch()) watchBotLeave();
    sendSprite(1, s('usedoktor'));
    G.gFrame = this;
    this.pPongCount = 0;
    this.norevenge = 0;
    G.gMatchResult = s('nada');
    this.pCounterTime = the.milliSeconds;
    this.keyQueue = new LList();
    G.gWatcher = new LPropList();
    this.lastMap = '00000000';
    this.playerSp = 10;
    this.opponentSp = 20;
    G.gLastHitTime = the.milliSeconds;
    if (eq(G.gPlayerNumber, 2)) {
      this.playerSp = 20;
      this.opponentSp = 10;
    }
    this.pPong = 0;
    this.wait = 0;
    this.freeSpriteList = new LList();
    this.removeSpriteList = new LList();
    for (const i of arenaSpritePool()) this.freeSpriteList.add(i);
    this.state = s('init');
    this.pFrameCounter = 0;
    this.pstartTime = the.milliSeconds;
    G.gMyIP = '193.150.228.134';
    if (eq(the.runMode, 'plugin')) {
      G.gMyIP = externalParam('sw1');
    }
    G.gRev = undefined;
    G.gdraw = undefined;
    this.pSeconds = the.systemDate.seconds;
    this.pwait = 0;
    this.pSend = 0;
    this.pTime = the.milliSeconds;
    G.gLastReceivedTime = this.pSeconds;
    if (botMatch()) G.gDelay = 0;
  }

  sendRev(str: string) {
    const s1 = lingoString(pget(G.gUserData, 'robotname')) + ':' + TAB + str;
    // the machineType is 256 (Windows): no Mac character conversion.
    if (contains(str, 'PLAY AGAIN')) {
      if (botMatch()) {
        if (G.gPublishMatch === 1) send('revenge1', propList(s('text'), s1), 'upd', 0);
        sendSprite(211, s('addChatLine'), s1, 1);
        this.state = s('gorevenge');
        return;
      }
      send('revenge1', propList(s('text'), s1), 'upd', 0);
      sendSprite(211, s('addChatLine'), s1, 1);
      G.gRev = G.gPlayer;
    } else {
      if (contains(str, 'OK')) {
        if (botMatch()) {
          if (G.gPublishMatch === 1) send('revenge2', propList(s('text'), s1), 'upd', 0);
          sendSprite(211, s('addChatLine'), s1, 0);
          this.state = s('gorevenge');
          return;
        }
        send('revenge2', propList(s('text'), s1), 'upd', 0);
        sendSprite(211, s('addChatLine'), s1, 0);
        G.gRev = undefined;
        this.state = s('gorevenge');
      }
    }
  }

  sendDRAW(str: string) {
    put('senddraw', str);
    const s1 = lingoString(pget(G.gUserData, 'robotname')) + ':' + TAB + str;
    if (contains(str, 'DRAW')) {
      send('draw1', propList(s('text'), s1), 'upd', 0);
      sendSprite(211, s('addChatLine'), s1, 1);
      G.gdraw = G.gPlayer;
    } else {
      if (contains(str, 'OK')) {
        send('draw2', propList(s('text'), s1), 'upd', 0);
        sendSprite(211, s('addChatLine'), s1, 0);
        G.gdraw = undefined;
        this.state = s('gorevenge');
      }
    }
  }

  godraw() {
    this.state = s('godraw');
  }

  gorevenge() {
    this.state = s('gorevenge');
  }

  walkover() {
    sendAllSprites(s('stopshoot'));
    if (!botMatch()) send('walkover', new LList(), 'udp', G.gUseUDP);
    G.gWinnerID = pget(G.gopponentdata, 'robotid');
    G.gWinnerName = pget(G.gopponentdata, 'robotname');
    G.gMatchResult = s('lost');
    G.gLostGames = n(G.gLostGames) + 1;
    if (rankatspel()) {
      if (n(G.gWonGames) < n(G.gLostGames)) {
        const diff = abs(sub(pget(G.gopponentdata, 'score'), pget(G.gUserData, 'score')));
        if (n(pget(G.gopponentdata, 'score')) < n(pget(G.gUserData, 'score'))) {
          const mresult = integer(sub(mul(-0.25, diff), 10));
          G.gMatchscore = mresult;
        } else {
          G.gMatchscore = -10;
        }
      }
    } else {
      G.gMatchscore = 0;
    }
    G.gMatchResult = s('walkover');
    this.gameover();
  }

  sendChatMessage(str: string) {
    const s1 = lingoString(pget(G.gUserData, 'robotname')) + ':' + TAB + FilterBadLanguage(str);
    if (eq(G.gPlayerNumber, 1)) {
      if (!FilterBadLanguage2(str)) {
        mu().sendNetMessage(propList(s('recipients'), mu().getPeerConnectionList(), s('subject'), 'chat2', s('content'), propList(s('text'), s1), s('upd'), 0));
      }
    } else {
      if (!FilterBadLanguage2(str)) {
        send('chat1', propList(s('text'), s1), 'upd', 0);
      }
    }
    sendSprite(211, s('addChatLine'), s1);
  }

  makeTie() {
    G.gMatchResult = s('tie');
    this.gameover();
    sendSprite(211, s('addChatLine'), score());
  }

  makeWinner(smokearg?: LValue) {
    sendAllSprites(s('stopshoot'));
    if (G.gMatchResult !== s('nada')) {
      return;
    }
    G.gWinnerID = pget(G.gUserData, 'robotid');
    G.gWinnerName = pget(G.gUserData, 'robotname');
    G.gMatchResult = s('won');
    G.gWonGames = n(G.gWonGames) + 1;
    this.claimBotProgress();
    if (rankatspel()) {
      if (n(G.gWonGames) > n(G.gLostGames)) {
        const diff = abs(sub(pget(G.gopponentdata, 'score'), pget(G.gUserData, 'score')));
        if (n(pget(G.gopponentdata, 'score')) > n(pget(G.gUserData, 'score'))) {
          G.gMatchscore = integer(add(mul(0.25, diff), 10));
        } else {
          G.gMatchscore = 10;
        }
      }
    } else {
      G.gMatchscore = 0;
    }
    if (smokearg === s('smoke')) {
      sendSprite(this.opponentSp, s('breakdown'));
    }
    this.gameover();
    sendSprite(211, s('addChatLine'), score());
  }

  goLobby() {
    if (botMatch()) {
      // A bot has no opponent to tell: claim the credits already won before leaving.
      this.finishBotMatch();
      return;
    }
    send('norevenge', undefined, 'upd', 0);
    this.state = s('gameover');
  }

  /** First to three rounds, or the match ended early (a walkover or leaving). */
  private botMatchOver(): boolean {
    return n(G.gWonGames) >= 3 || n(G.gLostGames) >= 3 || G.gMatchResult === s('walkover') || this.norevenge === 1;
  }

  /**
   * The last round of a bot match: claim its one-use prize token before the save/lobby
   * frames run. The server queues credits for the rounds won; it never changes this
   * robot's score or GameStats. The claim is not repeated.
   */
  private finishBotMatch() {
    if (this.pBotPrizeSent) {
      this.state = s('gameover');
      return;
    }
    this.pBotPrizeSent = true;
    if (voidp(G.gBotToken)) {
      this.state = s('gameover');
      return;
    }
    const infoList = this.botClaimInfo(true);
    this.pnetId = RobotWarsSend(lingoString(dot(G.gVersionList, 'mainasp', 'version')), infoList);
    this.state = s('botClaim');
  }

  /** The server's fields for a bot-match claim; the final one also closes its token. */
  private botClaimInfo(final: boolean): LPropList {
    const infoList = new LPropList();
    infoList.addProp(sym('action'), 'claimbotmatch');
    infoList.addProp(sym('token'), G.gBotToken);
    infoList.addProp(sym('won'), n(G.gWonGames));
    infoList.addProp(sym('lost'), n(G.gLostGames));
    if (final) infoList.addProp(sym('final'), 1);
    infoList.addProp(sym('robotid'), dot(G.gGameGlobals, 'userID'));
    infoList.addProp(sym('robotname'), dot(G.gGameGlobals, 'robotname'));
    infoList.addProp(sym('sessionid'), dot(G.gLobby, 'session'));
    infoList.addProp(sym('botscore'), dot(G.gopponentdata, 'score'));
    return infoList;
  }

  /** Bank each bot-round win as it happens, so leaving or closing the page cannot lose it. */
  private claimBotProgress() {
    if (!botMatch() || voidp(G.gBotToken) || n(G.gWonGames) <= 0) return;
    const url = lingoString(G.gUrl) + lingoString(dot(G.gVersionList, 'mainasp', 'version'));
    postNetText(url, this.botClaimInfo(false));
  }

  /** A bot has no opponent to ask for a rematch: show the round buttons, or finish the match. */
  private endBotRound() {
    if (this.botMatchOver()) this.finishBotMatch();
    else this.showRoundButtons();
  }

  /** After a round: PLAY AGAIN (sprite 208) and NO REVENGE (sprite 206) come up. */
  private showRoundButtons() {
    sprite(206).locV = sprite(206).locV - 100;
    sprite(207).locV = sprite(207).locV - 100;
    sprite(208).locV = sprite(208).locV - 100;
    sprite(209).locV = sprite(209).locV - 100;
    sprite(214).locV = sprite(214).locV + 100;
    sprite(215).locV = sprite(215).locV + 100;
    this.state = s('wait');
  }

  checkCollision() {
    // A 4-way battle collides every pair of the four robots; a match only the two.
    const pairs: [number, number][] = [];
    if (G.gBattle4 === 1) {
      for (let i = 0; i < BATTLE_SPRITES.length; i++) {
        for (let j = i + 1; j < BATTLE_SPRITES.length; j++) pairs.push([BATTLE_SPRITES[i], BATTLE_SPRITES[j]]);
      }
    } else {
      // In a match the opponent sprite can be 10 for the joining player: compare the
      // two robots, not 10 against itself (always intersecting).
      pairs.push([this.playerSp, this.opponentSp]);
    }
    for (const [a, b] of pairs) {
      if (a === b) continue;
      if (!intersects(a, b)) continue;
      if (sp(a, 'state') === s('fast') || sp(b, 'state') === s('fast')) continue;
      const dxA = sp(a, 'dx');
      const dyA = sp(a, 'dy');
      const angleA = sp(a, 'angle');
      const speedA = sp(a, 'speed');
      if (the.milliSeconds > n(G.gLastHitTime) + 400) {
        playsound('regular_krock', 255);
        sendSprite(a, s('damage'), 1, s('no'));
        sendSprite(b, s('damage'), 1, s('no'));
        G.gLastHitTime = the.milliSeconds;
      }
      // Pass the robot actually hit: in a 4-way battle sp2 is the AI's target, not
      // always the robot this one just collided with.
      sendSprite(a, s('hit'), sp(b, 'dx'), sp(b, 'dy'), sp(b, 'angle'), sp(b, 'speed'), b);
      sendSprite(b, s('hit'), dxA, dyA, angleA, speedA, a);
    }
    // A robot on the pit or on a floor hole tips into it. In a 4-way battle all four
    // robots are simulated here, so every one of them can fall; in a match the
    // opponent falls on its own page and only tells this one (subject 'tip').
    const pitting = G.gBattle4 === 1 ? BATTLE_SPRITES : [this.playerSp, ...(botMatch() ? [this.opponentSp] : [])];
    for (const robotSp of pitting) {
      if (sp(robotSp, 'state') !== s('move')) continue;
      const hole = floorHoleAt(robotSp);
      if (!intersects(robotSp, 6) && !hole) continue;
      if (hole) sendSprite(robotSp, s('tip'), hole.h, hole.v);
      else sendSprite(robotSp, s('tip'));
      // Only this page's own robot is reported to the other player.
      if (robotSp === this.playerSp && !botMatch()) {
        const tipMsg = propList(s('sp'), robotSp);
        if (hole) {
          tipMsg.addProp(s('h'), hole.h);
          tipMsg.addProp(s('v'), hole.v);
        }
        send('tip', tipMsg, 'upd', 0);
      }
    }
  }

  ping() {
    mu().sendNetMessage(propList(s('recipients'), G.gOpponent, s('subject'), 'p2p_ping', s('upd'), 1));
    // Quirk: the original stamps the ping in seconds since midnight but times the pong
    // in milliseconds, so the measured delay always comes out at the 300 ms cap (see
    // #Received). The port times it in milliseconds unless ?quirks=ping (enhancements.ts).
    G.gpingtime = arenaFixes.pingDelay ? the.milliSeconds : this.pSeconds;
  }

  ShowOverlay(txt: string, f1?: LValue, f2?: LValue) {
    void f1;
    void f2;
    const w = world();
    const sign = member('skylt' + txt);
    let t1 = w.texture('Rough');
    if (t1 === undefined) {
      t1 = w.newTexture('Rough', s('fromCastMember'), sign);
    }
    this.pt = point(sign.width, sign.height);
    t1.quality = s('high');
    t1.renderFormat = s('rgba8888');
    const centered = ['3', '2', '1', 'rage', 'vic', 'def', 'tie', 'wo'].includes(txt);
    const center = point(374, 200);
    const loc = centered ? center : sub(center, div(this.pt, 2)) as LPoint;
    camera1().addOverlay(t1, loc, 0);
    const signOverlay = overlay('Rough');
    if (centered) signOverlay.regPoint = point(sign.width / 2, sign.height / 2);
    this.overlayCentered = centered;
    signOverlay.blend = 100;
    signOverlay.scale = 0.001;
    return undefined;
  }

  hideOverlay() {
    camera1().removeOverlay(theOVerlay('Rough')!);
    world().deleteTexture('Rough');
  }

  CheckPing() {
    if (this.pSeconds > n(G.gLastReceivedTime) + 20) {
      this.noConnection();
    }
  }

  /**
   * The port's fix (arenaFixes.awayLoss, enhancements.ts): no frame for the opponent's
   * 20 s of silence means the browser froze the page (in the background), and the
   * opponent has taken the round as a walkover. Once the round can be given up (not
   * while a result is being shown or sent), give it up.
   */
  checkAway() {
    const now = the.milliSeconds;
    if (now - this.pLastFrame >= SILENCE_MS && this.state !== s('gameover')) this.pAway = true;
    this.pLastFrame = now;
    if (this.pAway && this.canGiveUp()) this.awayLost();
  }

  /** Whether the round is on (or about to be, or between rounds): what a walkover ends. */
  canGiveUp() {
    const st = this.state;
    return !!st && !['init', 'showResult', 'scaleText', 'doneScale', 'sendResult', 'waitNet', 'done', 'gameover', 'gorevenge', 'godraw', 'problem'].includes(st.name);
  }

  /** arenaFixes.awayLoss: the page was away too long, or lost its connection away: give the round up as SURRENDER does. */
  awayLost() {
    this.pAway = false;
    sendSprite(211, s('addChatLine'), 'Robot Rage:' + TAB + 'You were away too long and lost the connection: the round goes to ' + lingoString(G.gOpponent) + '.');
    this.hideOverlay();
    this.walkover();
  }

  /**
   * The match connection reported a problem (ArenaMessageHandler). The original asks
   * the server whether it can still be reached (noConnection) and, if so, takes the
   * round. With arenaFixes.awayLoss, its own connection gone while the page was in the
   * background (or just back from it), before any word that the opponent left, means
   * the relay saw this player leave: the round is given up instead.
   */
  connectionLost(own: boolean) {
    if (!own) this.pOpponentLeft = true;
    if (arenaFixes.awayLoss && own && !this.pOpponentLeft && pageAway() && this.canGiveUp()) return this.awayLost();
    if (this.state === s('idle') || this.state === s('waitOpponent')) this.noConnection();
  }

  noConnection() {
    const infoList = new LPropList();
    infoList.addProp('action', 'PING');
    this.pnetId = RobotWarsSend(lingoString(dot(G.gVersionList, 'mainasp', 'version')), infoList);
    this.state = s('waitforpong');
  }

  /**
   * A practice match's frames for its spectators: the relay copies what this page sends
   * (director/multiuser.publishPractice) to every watch socket. The player and the bot go
   * in their own '!' message, each with the sprite it belongs to (`sp`), because one
   * page sends both sides.
   */
  private publishFrame() {
    if (G.gPublishMatch !== 1 || !G.gBotMatch) return;
    const m = G.muInstance;
    if (!m || !m.connected) return;
    for (const n0 of [this.playerSp, this.opponentSp]) {
      const ds = sp(n0, 'damageStatus');
      if (!ds) continue;
      m.sendNetMessage(
        new LList(),
        '!',
        propList(
          s('x'), sp(n0, 'x'), s('y'), sp(n0, 'y'), s('dx'), sp(n0, 'dx'), s('dy'), sp(n0, 'dy'), s('angle'), sp(n0, 'angle'),
          s('speed'), sp(n0, 'speed'), s('keymap'), lingoString(sp(n0, 'keymap')), s('ds'), ds, s('SL'), 0, s('sp'), n0,
        ),
      );
    }
  }

  /** The countdown's numbers grow, turn and fade in over a second (t ms). */
  private growOverlay(t: number) {
    overlay('rough').blend = t / 10.0;
    overlay('rough').rotation = t * 0.36;
    overlay('rough').scale = t / 1000.0;
  }

  /** The "!" message: the player's robot's position, keys and damage. */
  private sendPosition(keymap: string) {
    if (botMatch()) return;
    const ps = this.playerSp;
    send(
      '!',
      propList(
        s('x'), sp(ps, 'x'), s('y'), sp(ps, 'y'), s('dx'), sp(ps, 'dx'), s('dy'), sp(ps, 'dy'), s('angle'), sp(ps, 'angle'), s('speed'), sp(ps, 'speed'),
        s('keymap'), keymap, s('ds'), sp(ps, 'damageStatus'), s('SL'), 0, s('sp'), ps,
      ),
      'udp',
      G.gUseUDP,
    );
  }

  prepareFrame() {
    if (!botMatch()) {
      if (arenaFixes.awayLoss) this.checkAway();
      mu().checkNetMessages(20);
    }
    this.pCounter = add(this.pCounter, 1);
    this.checkTempo();
    // arenaFixes.batteryTie: both robots' bits set, however often either was counted.
    if (arenaFixes.batteryTie ? n(G.gBatt) === 3 : eq(G.gBatt, 2)) {
      G.gMatchResult = s('tie');
      this.makeTie();
      G.gBatt = 0;
    }
    const st = this.state;
    if (st === s('init')) {
      this.pCounter = 0;
      this.pCounterTime = the.milliSeconds;
      this.updateBattery();
      this.state = s('sendready');
      G.gCamera = new CameraScript();
      the.actorList.push(G.gCamera);
      this.pstartTime = the.milliSeconds;
      G.gLastReceivedTime = this.pSeconds;
      // A spectator's arena has no robot of its own to ready, and no countdown:
      // it follows the two robots of the match it watches (battle4.ts, watch mode).
      if (G.gWatchMatch === 1) this.state = s('idle');
    } else if (st === s('sendready')) {
      const ps = this.playerSp;
      if (botMatch()) {
        G.gOpponentReady = 1;
        if (G.gPublishMatch === 1) {
          const ps = this.playerSp;
          const os = this.opponentSp;
          send(
            'ready',
            propList(s('x'), sp(ps, 'x'), s('y'), sp(ps, 'y'), s('dx'), sp(ps, 'dx'), s('dy'), sp(ps, 'dy'), s('angle'), sp(ps, 'angle'), s('speed'), sp(ps, 'speed'), s('keymap'), lingoString(sp(ps, 'keymap')), s('sp'), ps),
            'upd',
            0,
          );
          send(
            'ready',
            propList(s('x'), sp(os, 'x'), s('y'), sp(os, 'y'), s('dx'), sp(os, 'dx'), s('dy'), sp(os, 'dy'), s('angle'), sp(os, 'angle'), s('speed'), sp(os, 'speed'), s('keymap'), lingoString(sp(os, 'keymap')), s('sp'), os),
            'upd',
            0,
          );
        }
      } else {
        send(
          'ready',
          propList(
            s('x'), sp(ps, 'x'), s('y'), sp(ps, 'y'), s('dx'), sp(ps, 'dx'), s('dy'), sp(ps, 'dy'), s('angle'), sp(ps, 'angle'), s('speed'), sp(ps, 'speed'),
            s('keymap'), this.getKeyMap(), s('ip'), G.gMyIP,
          ),
          'udp',
          G.gUseUDP,
        );
      }
      this.state = s('waitOpponent');
    } else if (st === s('waitOpponent')) {
      if (botMatch() || n(G.gOpponentReady)) {
        this.state = s('ping');
      } else {
        if (this.pSend === 0) {
          this.ShowOverlay('wait', 100);
          overlay('rough').blend = 100;
          overlay('rough').loc = point(234, 130);
          overlay('rough').scale = 1;
          this.pSend = 1;
        }
        if (this.pSeconds > n(G.gLastReceivedTime) + 20) {
          this.noConnection();
        } else {
          this.state = s('sendready');
        }
      }
    } else if (st === s('ping')) {
      G.gRev = undefined;
      G.gTimeDiff = undefined;
      if (!botMatch()) this.ping();
      this.pstartTime = the.milliSeconds;
      this.state = s('three');
    } else if (st === s('three')) {
      this.hideOverlay();
      this.ShowOverlay('3', 100);
      this.state = s('wait3');
      this.pstartTime = the.milliSeconds;
    } else if (st === s('wait3')) {
      let t = the.milliSeconds - this.pstartTime;
      if (t >= 1000) {
        this.state = s('two');
        playsound('blipp1', 255);
        t = 1000;
      }
      this.growOverlay(t);
    } else if (st === s('two')) {
      this.hideOverlay();
      this.ShowOverlay('2', 100);
      this.state = s('wait2');
      this.pstartTime = the.milliSeconds;
    } else if (st === s('wait2')) {
      let t = the.milliSeconds - this.pstartTime;
      if (t >= 1000) {
        this.state = s('one');
        playsound('blipp1', 255);
        t = 1000;
      }
      this.growOverlay(t);
    } else if (st === s('one')) {
      this.hideOverlay();
      this.ShowOverlay('1', 100);
      this.pstartTime = the.milliSeconds;
      this.state = s('wait1');
    } else if (st === s('wait1')) {
      let t = the.milliSeconds - this.pstartTime;
      if (t >= 1000) {
        this.state = s('Run');
        playsound('blipp1', 255);
        t = 1000;
      }
      this.growOverlay(t);
    } else if (st === s('Run')) {
      this.hideOverlay();
      this.pstartTime = the.milliSeconds;
      this.ShowOverlay('rage', 100);
      this.state = s('initfadeout');
    } else if (st === s('initfadeout')) {
      let t = the.milliSeconds - this.pstartTime;
      if (t >= 1000) {
        playsound('blipp2', 255);
        sprite(204).locV = sprite(204).locV - 100;
        sprite(205).locV = sprite(205).locV - 100;
        sprite(214).locV = sprite(214).locV - 100;
        sprite(215).locV = sprite(215).locV - 100;
        this.pCounter2 = 100;
        this.state = s('fadeOut');
        t = 1000;
      }
      this.growOverlay(t);
    } else if (st === s('fadeOut')) {
      this.checkKeys();
      this.checkCollision();
      this.pCounter2 = this.pCounter2 - 5;
      if (this.pCounter2 > 0) {
        overlay('rough').blend = this.pCounter2;
      } else {
        this.hideOverlay();
        this.state = s('Activate');
      }
    } else if (st === s('Activate')) {
      this.checkKeys();
      this.checkCollision();
      this.hideOverlay();
      if (!botMatch()) this.ping();
      sound(1).setPlayList([]);
      sound(1).queue({ member: member('ambient sound') as SoundMember, loopCount: 9999 });
      sound(1).play();
      sound(1).fadeTo(20, 2000);
      this.pFrameCounter = 0;
      this.pstartTime = the.milliSeconds;
      G.gArenaStartTime = the.milliSeconds;
      G.gLastReceivedTime = this.pSeconds;
      this.state = s('idle');
      this.pCounter = 1;
    } else if (st === s('idle')) {
      if (G.gCustomMap) {
        updateSpikeTrap();
        updateLapRace();
      }
      if (G.gBattle4 === 1) {
        // The battle is on: drive the bots and check for the last survivor.
        G.gBattleStarted = 1;
        updateBattleBots();
        if (battleCheckEnd()) recordBattleOutcome();
        battleClaimReply();
        if (battleReadyToLeave()) {
          sendAllSprites(s('stopshoot'));
          this.state = s('gameover');
        }
      } else if (botMatch()) {
        updateLobbyBot();
        // A practice match publishes both robots for its spectators (see publishFrame).
        if (mod(this.pCounter, 5) === 0) this.publishFrame();
      }
      if (G.gWatchMatch !== 1) {
        // A spectator drives nothing and reports nothing: its robots are the two
        // players' robots, moved by their own messages.
        this.checkKeys();
        this.checkCollision();
        if (!botMatch()) this.CheckPing();
        if (mod(this.pCounter, 15) === 0) {
          if (!botMatch()) this.sendPosition(this.getKeyMap());
          this.updateBattery();
        }
      } else if (mod(this.pCounter, 5) === 0) {
        this.updateBattery();
      }
    } else if (st === s('showResult')) {
      const r = G.gMatchResult;
      if (r === s('walkover')) {
        this.ShowOverlay('wo', 40, 70);
      } else if (r === s('won')) {
        this.ShowOverlay('vic', 40, 70);
      } else if (r === s('lost')) {
        this.ShowOverlay('def', 40, 70);
      } else if (r === s('tie')) {
        this.ShowOverlay('tie', 40, 70);
      } else {
        put('inget bra gMatchResult');
        this.ShowOverlay('tie', 40, 70);
      }
      this.pCounter2 = 0;
      this.overlaySize = 0.0001;
      this.state = s('scaleText');
    } else if (st === s('scaleText')) {
      this.checkCollision();
      if (mod(this.pCounter, 16) === 0) {
        this.sendPosition(this.getKeyMap());
        this.updateBattery();
      }
      this.pCounter2 = this.pCounter2 + 1;
      if (this.pCounter2 > 20) {
        this.pCounter2 = 20;
      }
      this.overlaySize = this.overlaySize + 0.05;
      if (this.overlaySize > 1) {
        this.state = s('doneScale');
        this.overlaySize = 1;
      }
      overlay('rough').blend = this.pCounter2 * 5;
      overlay('rough').rotation = this.pCounter2 * 18;
      if (this.overlayCentered) overlay('rough').loc = point(374, 200);
      else overlay('rough').loc = sub(point(374, 200), mul(div(this.pt, 2), this.overlaySize)) as LPoint;
      overlay('rough').scale = this.overlaySize;
    } else if (st === s('doneScale')) {
      this.pstartTime = the.milliSeconds;
      if (botMatch()) {
        this.endBotRound();
      } else {
        this.state = s('sendResult');
        // The port's fix (arenaFixes.bothReport): the loser reports too, for the server
        // to count only results both players agree on.
        if (G.gMatchResult === s('lost') && !arenaFixes.bothReport) {
          this.state = s('done');
          put('lost, dont send');
        }
        if (!rankatspel()) {
          this.state = s('done');
          put('not ranked, dont send');
        }
        if (this.pPongCount > 150) {
          this.state = s('done');
          put('pong is too high, dont send');
        }
      }
    } else if (st === s('botClaim')) {
      const r = RobotWarsReceive(this.pnetId!);
      if (r !== s('waiting')) {
        // Ranked bots' stats moved on the server; mirror them into the lobby cache.
        if (r instanceof LPropList && G.gBotKey) {
          const bs = r.getaProp(sym('botscore'));
          if (bs !== undefined) {
            updateLobbyBotStats(
              String(G.gBotKey),
              Number(bs) || 0,
              Number(r.getaProp(sym('botwins'))) || 0,
              Number(r.getaProp(sym('botlosses'))) || 0,
              Number(r.getaProp(sym('botdraws'))) || 0,
            );
          }
        }
        this.state = s('gameover');
      }
    } else if (st === s('sendResult')) {
      const infoList = new LPropList();
      if (G.gWinnerID === undefined) {
        G.gWinnerID = 0;
      }
      infoList.addProp('action', 'setrobotscore');
      infoList.addProp(s('user1id'), pget(G.gUserData, 'robotid'));
      infoList.addProp(s('user2id'), pget(G.gopponentdata, 'robotid'));
      infoList.addProp(s('winner'), G.gWinnerID);
      infoList.addProp(s('checksum'), random(2000));
      const asp = lingoString(dot(G.gVersionList, 'mainasp', 'version'));
      if (eq(G.gWinnerID, 0)) {
        // A tie: the host's report only, or both with arenaFixes.bothReport.
        if (eq(pget(G.gUserData, 'server'), 1) || arenaFixes.bothReport) {
          this.pnetId = RobotWarsSend(asp, infoList);
        }
      } else {
        this.pnetId = RobotWarsSend(asp, infoList);
      }
      put('send result,  winner is ' + lingoString(G.gWinnerID));
      G.gWinnerID = undefined;
      this.state = s('waitNet');
    } else if (st === s('waitNet')) {
      const r = RobotWarsReceive(this.pnetId!);
      if (r === s('waiting')) {
        // nothing
      } else if (r === s('error')) {
        this.state = s('done');
      } else {
        this.state = s('done');
      }
    } else if (st === s('done')) {
      if (botMatch()) {
        this.endBotRound();
      } else if (n(G.gWonGames) >= 3 || n(G.gLostGames) >= 3 || G.gMatchResult === s('walkover') || this.norevenge === 1) {
        this.state = s('gameover');
      } else {
        this.showRoundButtons();
      }
    } else if (st === s('wait')) {
      if (this.norevenge === 1) {
        this.goLobby();
      }
      if (!botMatch()) this.CheckPing();
      this.checkCollision();
    } else if (st === s('waitforpong')) {
      this.pPongCount = this.pPongCount + 1;
      if (netDone(this.pnetId)) {
        const err = netError(this.pnetId);
        if (eq(err, 'OK')) {
          G.gWinnerID = pget(G.gUserData, 'robotid');
          G.gWinnerName = pget(G.gUserData, 'robotname');
          sendSprite(0, s('makeWinner'), s('nosmoke'));
          G.gMatchResult = s('walkover');
        }
      }
      if (this.pPongCount > 150) {
        G.gLostGames = n(G.gLostGames) + 1;
        G.gMatchResult = s('walkover');
        this.gameover();
      }
    }
    this.RecycleSprites();
  }

  updateBattery() {
    let ds = sp(this.playerSp, 'damageStatus');
    let h = n(pget(ds, 'energy')) / 2.0;
    sprite(70).height = h;
    sprite(70).locV = 469 + 89 - h;
    sprite(71).locH = (145 * n(pget(ds, 'pansar'))) / 249.0 - 36;
    UpdateBatteryHeight(70, h);
    UpdatePansarWidth(71, (145 * n(pget(ds, 'pansar'))) / 249.0 - 36);
    ds = sp(this.opponentSp, 'damageStatus');
    h = n(pget(ds, 'energy')) / 2.0;
    sprite(80).height = h;
    sprite(80).locV = 469 + 89 - h;
    sprite(81).locH = (145 * n(pget(ds, 'pansar'))) / 249.0 + 421;
    UpdateBatteryHeight(80, h);
    UpdatePansarWidth(81, (145 * n(pget(ds, 'pansar'))) / 249.0 + 421);
  }

  checkTempo() {
    checkTempo(this);
  }

  Resize3DSprite() {
    const w = 0.8 * sprite(21).width;
    const h = 0.8 * sprite(21).height;
    if (w > 300) {
      sprite(21).rect = { left: 375 - w / 2, top: 220 - h / 2, right: 375 + w / 2, bottom: 220 + h / 2 };
      sprite(19).width = sprite(19).width + 1;
    }
  }

  getKeyMap(): string {
    if (sp(211, 'state') === s('hidden')) {
      if (n(pget(sp(this.playerSp, 'damageStatus'), 'energy')) > 0) {
        return keyMap();
      } else {
        return '00000000';
      }
    } else {
      return '00000000';
    }
  }

  getKeyMap2(): string {
    return keyMap2();
  }

  checkKeys() {
    const map = this.getKeyMap();
    if (map !== this.lastMap) {
      this.sendPosition(map);
      sendSprite(this.playerSp, s('keyPressed'), map, G.gDelay);
      this.lastMap = map;
    }
  }

  keyUp() {
    if (sp(211, 'state') === s('hidden') && sp(this.playerSp, 'state') !== s('mini')) {
      const key = the.key;
      if (['0', '1', '2', '3', '4', 'v', 'b'].some((k) => eq(key, k))) {
        if (eq(key, 'v')) {
          if (vapen().getOne(s('v37')) > 0) {
            (G.gCamera as CameraScript).SetView(key);
          }
        } else {
          if (eq(key, 'b')) {
            if (vapen().getOne(s('v23')) > 0) {
              (G.gCamera as CameraScript).SetView(key);
            }
          } else {
            (G.gCamera as CameraScript).SetView(key);
          }
        }
      } else if (eq(key, 'T')) {
        if (eq(G.gCHat, 1)) {
          sendSprite(211, s('ChatLineStart'));
        }
      }
      return passEvent();
    }
  }

  endSprite() {
    for (let i = 30; i <= 50; i++) {
      puppetSprite(i, 0);
    }
    the.actorList = [];
    // A practice match's published frames end with the round: no ghost entry in the
    // lobby's list, and the spectators' connections close (server/relay.mjs). A rematch
    // (state 'gorevenge'/'godraw') keeps the connection alive instead.
    if (G.gPublishMatch === 1 && G.muInstance && this.state !== s('gorevenge') && this.state !== s('godraw')) {
      G.muInstance.breakConnection();
      G.gPublishMatch = 0;
    }
  }

  gameover() {
    if (G.gPublishMatch === 1) send('gameover', propList(s('result'), G.gMatchResult), 'upd', 0);
    sprite(204).locV = sprite(204).locV + 100;
    sprite(205).locV = sprite(205).locV + 100;
    sprite(214).locV = sprite(214).locV + 100;
    sprite(215).locV = sprite(215).locV + 100;
    this.state = s('showResult');
  }

  Received(subject: LValue, content: LValue, ts: LValue) {
    // global gpingtime
    G.gLastReceivedTime = this.pSeconds;
    let lag: LValue;
    if (eq(subject, 'p2p_pong')) {
      const t = the.milliSeconds - n(G.gpingtime);
      if (voidp(G.gTimeDiff)) {
        G.gTimeDiff = the.milliSeconds - n(ts);
      }
      const newDelay = Math.trunc(t / 2);
      G.gDelay = add(mul(0.8, G.gDelay), mul(0.2, newDelay));
      if (n(G.gDelay) > 300) {
        G.gDelay = 300;
      }
      this.pPong = 1;
      return;
    } else if (eq(subject, '!')) {
      if (this.state === s('init')) {
        return;
      }
      lag = the.milliSeconds - n(G.gTimeDiff) - n(ts);
      const newDiff = the.milliSeconds - n(ts);
      G.gTimeDiff = 0.9 * n(G.gTimeDiff) + 0.1 * newDiff;
      sendSprite(this.opponentSp, s('receivedEvent'), pget(content, 'x'), pget(content, 'y'), pget(content, 'dx'), pget(content, 'dy'), pget(content, 'angle'), pget(content, 'speed'), lag);
      sendSprite(this.opponentSp, s('keyEvent'), pget(content, 'keymap'), lag);
      sendSprite(this.opponentSp, s('updateDamage'), pget(content, 'ds'));
    } else if (eq(subject, 'empstate')) {
      sendSprite(this.opponentSp, s('empSync'), pget(content, 'typ'));
    } else if (eq(subject, 'empclear')) {
      sendSprite(this.opponentSp, s('empSyncClear'));
    } else if (eq(subject, 'ready')) {
      G.gOpIP = pget(content, 'ip');
      // lag is still VOID here.
      sendSprite(this.opponentSp, s('receivedEvent'), pget(content, 'x'), pget(content, 'y'), pget(content, 'dx'), pget(content, 'dy'), pget(content, 'angle'), pget(content, 'speed'), lag);
      if (this.state === s('waitOpponent') || (arenaFixes.startSync && this.state === s('sendready'))) {
        if (eq(G.gPlayerNumber, 2)) {
          send('ready ok', propList(s('ip'), G.gMyIP), 'udp', G.gUseUDP);
          G.gOpponentReady = 1;
        }
      }
    } else if (eq(subject, 'ready ok')) {
      G.gOpIP = pget(content, 'ip');
      G.gOpponentReady = 1;
    } else if (eq(subject, 'lost')) {
      put('lost reported from opponent');
      G.gWinnerID = pget(G.gUserData, 'robotid');
      G.gWinnerName = pget(G.gUserData, 'robotname');
      G.gMatchResult = s('nada');
      this.makeWinner(s('smoke'));
      let andra = 10;
      if (eq(pget(content, 'sp'), 10)) {
        andra = 20;
      }
      pset(sp(andra, 'damageStatus'), 'pansar', 0);
      sendSprite(andra, s('updateBattery'));
      const csp = n(pget(content, 'sp'));
      if (sp(csp, 'state') !== s('fall') && sp(csp, 'state') !== s('hopp')) {
        setSp(csp, 'state', s('over'));
      } else {
        setSp(csp, 'prestate', s('over'));
      }
    } else if (eq(subject, 'nobatt')) {
      G.gBatt = arenaFixes.batteryTie ? n(G.gBatt) | 2 : n(G.gBatt) + 1;
      sendSprite(this.opponentSp, s('battery'));
    } else if (eq(subject, 'ConnectionProblem') || eq(subject, 'aborted')) {
      // No case handles #problem: the match just stops updating.
      this.state = s('problem');
    } else if (eq(subject, 'walkover')) {
      G.gWinnerID = pget(G.gUserData, 'robotid');
      G.gWinnerName = pget(G.gUserData, 'robotname');
      this.hideOverlay();
      this.norevenge = 1;
      this.makeWinner(s('nosmoke'));
      G.gMatchResult = s('walkover');
    } else if (eq(subject, 'tip')) {
      const holeH = pget(content, 'h');
      if (voidp(holeH)) sendSprite(this.opponentSp, s('tip'));
      else sendSprite(this.opponentSp, s('tip'), holeH, pget(content, 'v'));
    } else if (eq(subject, 'speaker1') || eq(subject, 'speaker2')) {
      playsound(lingoString(subject), 255);
    } else if (eq(subject, 'norevenge')) {
      this.norevenge = 1;
    } else if (eq(subject, 'fastiklo')) {
      sendSprite(n(pget(content, 'sp')), s('hakafast'));
      sendSprite(10, s('setrob'), pget(content, 'r1pos'), pget(content, 'r1rot'));
      sendSprite(20, s('setrob'), pget(content, 'r2pos'), pget(content, 'r2rot'));
    } else if (eq(subject, 'lossiklo')) {
      sendAllSprites(s('makenormal'));
      sendAllSprites(s('release'));
      sendSprite(10, s('setrob'), pget(content, 'r1pos'), pget(content, 'r1rot'));
      sendSprite(20, s('setrob'), pget(content, 'r2pos'), pget(content, 'r2rot'));
    } else if (eq(subject, 'minigo')) {
      sendSprite(n(pget(content, 'sp')), s('minigo'), content);
    } else if (eq(subject, 'miniboom')) {
      sendSprite(n(pget(content, 'sp')), s('miniboom'), content);
    } else if (eq(subject, 'setmini')) {
      sendSprite(n(pget(content, 'sp')), s('setmini'), content);
    } else if (eq(subject, 'explode')) {
      sendSprite(n(pget(content, 'sp')), s('explode'));
    } else if (eq(subject, 'TIE')) {
      this.makeTie();
    } else if (eq(subject, 'NOTIE')) {
      put(pget(content, 'sp'));
      sendSprite(n(pget(content, 'sp')), s('MakeLoser'));
    }
  }

  removeSprite(n0: number) {
    removeSprite(this, n0);
  }

  createSprite(name: string, V: LValue, a1?: LValue, a2?: LValue, a3?: LValue) {
    createSprite(this, name, V, a1, a2, a3);
  }

  RecycleSprites() {
    RecycleSprites(this);
  }

  createSparkle(V: LValue) {
    createSparkle(this, V);
  }

  exitFrame() {
    if (this.state === s('gameover')) {
      if (botMatch()) {
        clearLobbyBot();
        endLobbyBotMatch();
      }
      sendAllSprites(s('usedoktor'));
      pset(pget(G.gUserData, 'propertyList'), 'saveMap', 0);
      (G.gGameGlobals as LPropList).setaProp(s('reload'), 1);
      sendAllSprites(s('makedoktor'));
      go('save');
    } else {
      if (this.state === s('gorevenge') || this.state === s('godraw')) {
        go('open');
      } else {
        go(the.frame);
      }
    }
  }
}

// ---------------------------------------------------------------- shared with the backyard frame script

const externalParam = (name: string) => externalParamValue(name);
const passEvent = () => pass();

/** gPlayer (gWonGames) - gOpponent (gLostGames), as the chat shows the score. */
const score = () => lingoString(G.gPlayer) + ' (' + lingoString(G.gWonGames) + ') - ' + lingoString(G.gOpponent) + ' (' + lingoString(G.gLostGames) + ')';

const vapen = (): LList => dot(G.gUserData, 'propertyList', 'robotDescription', 'vapen') as LList;

/** The arrows and Z, X, C as eight "0"/"1" characters (keyPressed's TRUE is 1). */
export function keyMap(): string {
  const k = (x: number | string) => (keyPressed(x) ? '1' : '0');
  const boostCode = String(setting('boostKey') || 'Space');
  const boostDown = keyPressed(macCodeForEventCode(boostCode)) || !!(window as any).__rrBoostHeld;
  return '' + k(123) + k(124) + k(126) + k(125) + k('z') + k('x') + k('c') + (boostDown ? '1' : '0');
}

export function keyMap2(): string {
  const k = (x: string) => (keyPressed(x) ? '1' : '0');
  return '' + k('h') + k('k') + k('u') + k('n') + k('m') + k(',') + k('.') + '0';
}

interface TempoState {
  pCounter: LValue;
  pSeconds: number;
  pwait: number;
  pTime: number;
}

/**
 * checkTempo: once a second, how long that second really took (in 30ths). Over 500,
 * the clock was tampered with (a speed hack): a #speedgear strike on the robot, and the
 * frame waits that long every frame until the next check.
 */
export function checkTempo(me: TempoState) {
  if (mod(me.pCounter, 5) === 0) {
    const tSeconds = the.systemDate.seconds;
    if (tSeconds > me.pSeconds) {
      me.pSeconds = tSeconds;
      me.pwait = Math.trunc((the.milliSeconds - me.pTime) / 30);
      me.pTime = the.milliSeconds;
      const tabSwitch = takeTabSwitch();
      if (me.pwait > 500 && !(arenaFixes.tabSwitch && tabSwitch)) {
        const pl = pget(G.gUserData, 'propertyList') as LPropList;
        if (voidp(pl.getaProp(s('hacker')))) {
          pl.setaProp(s('speedgear'), 1);
        } else {
          pl.setaProp(s('speedgear'), add(pl.getaProp(s('speedgear')), 1));
        }
        sendSprite(1, s('makedoktor'));
      } else {
        me.pwait = 0;
      }
    }
  }
  if (me.pwait > 0) {
    const time3 = the.milliSeconds + me.pwait;
    while (the.milliSeconds <= time3) {
      // busy wait, as the original
    }
  }
}

/**
 * The channels createSprite and createSparkle lend out. The original has 100-130 (31);
 * with arenaFixes.spritePool there are more, so two players' floor traps (already 50 nails)
 * do not fill the pool and stop every other effect. Channels 209-220 are the score's.
 */
export function arenaSpritePool(): number[] {
  const out: number[] = [];
  for (let i = 100; i <= 130; i++) out.push(i);
  if (!arenaFixes.spritePool) return out;
  // Keep the pool large enough for two players' floor traps (50 nails) plus a
  // modest number of effects, but small enough to avoid the lag the full
  // 100-208 + 221-400 range caused. Channels 209-220 stay reserved for the score.
  for (let i = 131; i <= 170; i++) out.push(i);
  for (let i = 221; i <= 240; i++) out.push(i);
  return out;
}

interface SpritePool {
  freeSpriteList: LList;
  removeSpriteList: LList;
}

export function removeSprite(me: SpritePool, n0: number) {
  me.removeSpriteList.add(n0);
}

/** A free sprite (100-130, or arenaSpritePool with the fix) for a shot or mine: its member, matte ink, and its "<name> behavior". */
export function createSprite(me: SpritePool, name: string, V: LValue, a1?: LValue, a2?: LValue, a3?: LValue) {
  if (me.freeSpriteList.count === 0) {
    return;
  }
  const n0 = n(me.freeSpriteList.getAt(1));
  me.freeSpriteList.deleteAt(1);
  const spr = sprite(n0);
  spr.locV = -1000;
  spr.puppet = true;
  spr.member = member(name);
  spr.ink = 8;
  spr.blend = 100;
  spr.loc = VectorToPoint(V as never);
  spr.locZ = 20;
  const Cls = script(name + ' ' + 'behavior');
  spr.scriptInstanceList = Cls ? [new Cls(n0, name, V, a1, a2, a3)] : [];
  spr.foreColor = 255;
  spr.backColor = 0;
}

export function RecycleSprites(me: SpritePool) {
  while (me.removeSpriteList.count > 0) {
    const n0 = n(me.removeSpriteList.getAt(1));
    sprite(n0).scriptInstanceList = [];
    // member(0, 0): no member.
    sprite(n0).member = null;
    puppetSprite(n0, 0);
    me.removeSpriteList.deleteAt(1);
    me.freeSpriteList.add(n0);
  }
}

export function createSparkle(me: SpritePool, V: LValue) {
  if (me.freeSpriteList.count === 0) {
    return;
  }
  const n0 = n(me.freeSpriteList.getAt(1));
  me.freeSpriteList.deleteAt(1);
  const spr = sprite(n0);
  spr.puppet = true;
  spr.member = member('sparkle texture');
  spr.loc = VectorToPoint(V as never);
  const Cls = script('sparkle behavior');
  spr.scriptInstanceList = Cls ? [new Cls(n0, V)] : [];
}
