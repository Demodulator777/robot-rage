// arena104 parent script 7 "camera script": the arena camera, made by the frame
// scripts (new(script("camera script"))) and stepped through the actorList. Views 1-3
// follow behind the player's robot on a spring (SpringDamp), 4 stands still, "v" is the
// spy camera from above (v37), "b" looks backwards from the robot (v23), "mini" rides
// the mini car.

import { G, keyPressed, member, sendAllSprites } from '../../director';
import { transform, vector, type Camera3D, type Group3D, type Node3D, type Vector } from '../../director/s3d';
import { PI, add, duplicate, point, rgb, sym, type LSymbol, type LValue } from '../../lingo';
import { playsound } from '../robotwars/s030-soundscript';
import { SpringDamp } from '../robotwars/s006-3d-scripts';
import { theOVerlay } from './s006-arena-3d';
import { battleAlive, battleWatchSprite } from '../../battle4';
import { eq, member3dOf, n, robotGroupForSprite, sp, world } from './util';

// global world, gRobot1, gRobot2, gPlayerNumber, gGamePlace, pLastcam, pNowCam

const s = (name: string) => sym(name);

/** Spectator orbit: where it looks on the robot, and how far it may zoom. */
const LOOK_HEIGHT = 250;
const SPEC_MIN_DIST = 300;
const SPEC_MAX_DIST = 4000;
const SPEC_MIN_PITCH = 0.05;
const SPEC_MAX_PITCH = 1.4;

export class CameraScript {
  camera: Camera3D;
  state: LSymbol;
  camdist: number;
  camheight: number;
  pointheight: number;
  currPos: LValue = undefined;
  trgPos: Vector;
  prevTrgPos: Vector | undefined = undefined;
  fow: number = undefined as unknown as number;
  z: number;
  camgrp: Group3D;
  pHigh: number;
  pmove: number;
  pready: number;
  // Spectator camera: when the player is out, the camera orbits and zooms freely
  // (like the map builder's 3D preview) instead of following one robot.
  spectating = false;
  specYaw = 0;
  specPitch = 0.45;
  specDist = 900;
  specDragging = false;
  specLastX = 0;
  specLastY = 0;
  specStage: HTMLElement | null = null;

  constructor() {
    this.camera = world().camera(1);
    this.camera.fieldOfView = 60;
    this.camera.colorBuffer.clearValue = rgb(0, 0, 0);
    this.camera.projection = s('perspective');
    this.state = s('init');
    this.z = 0;
    this.camgrp = world().newGroup('camgrp');
    this.camera.parent = this.camgrp;
    const TRN = transform();
    this.camera.transform = TRN;
    this.camdist = 500;
    this.camheight = 200;
    this.pointheight = 400;
    const group = this.watchGroup();
    const alpha = ((180 + n(sp(this.watchSprite(), 'angle'))) * PI) / 180;
    // A robot that failed to build has no group: keep the camera in the arena instead
    // of throwing and leaving the viewer with no picture.
    this.trgPos = group
      ? (add(group.worldPosition, vector(this.camdist * Math.cos(alpha), this.z + this.camheight, this.camdist * Math.sin(alpha))) as Vector)
      : (vector(0, this.z + this.camheight, -this.camdist) as Vector);
    if (this.trgPos.y < this.z) {
      this.trgPos.y = this.z;
    }
    this.camgrp.worldPosition = this.trgPos;
    if (group) this.camgrp.pointAt(add(group.worldPosition, vector(0, this.pointheight, 0)) as Vector, vector(0, 1, 0));
    this.prevTrgPos = duplicate(this.trgPos);
    this.state = s('follow');
    this.pHigh = 60;
    this.pmove = 0;
    this.pready = 1;
    let theTexture = member3dOf(1, 1).texture('spycam');
    if (theTexture === undefined) {
      theTexture = member3dOf(1, 1).newTexture('spycam', s('fromCastMember'), memberNamed('spycam'));
      theTexture.renderFormat = s('rgba8888');
      this.camera.addOverlay(theTexture, pt(0, 0), 0);
      this.camera.overlay(theOVerlay('spycam')!).blend = 0.0;
    }
    theTexture = member3dOf(1, 1).texture('BACKCAM');
    if (theTexture === undefined) {
      theTexture = member3dOf(1, 1).newTexture('BACKCAM', s('fromCastMember'), memberNamed('BACKCAM'));
      theTexture.renderFormat = s('rgba8888');
      this.camera.addOverlay(theTexture, pt(0, 0), 0);
      this.camera.overlay(theOVerlay('BACKCAM')!).blend = 0.0;
    }
    G.pLastcam = 1;
    G.pNowCam = 1;
  }

  SetView(nv: LValue, par?: Node3D) {
    if (this.state === s('init')) {
      return;
    }
    if (this.state === s('back')) {
      this.camera.transform.rotation = vector(0, 0, 0);
      const OV = 'back';
      // theOVerlay("back") finds the BACKCAM overlay (names are matched by `contains`).
      this.camera.overlay(theOVerlay(OV)!).blend = 0;
      world().group('camgrp').transform.position = vector(0, 150, -200);
      world().group('camgrp').transform.rotation = vector(0, 0, 0);
      world().group('world').addChild(world().group('camgrp'), s('preserveWorld'));
      world().group('camgrp').transform.scale = vector(1, 1, 1);
      sendAllSprites('gofront');
    } else {
      if (this.state === s('top')) {
        // A clear-view (0) press is handled on its own below: keep the overlay
        // as it is while switching to another view.
        if (!eq(nv, '0')) this.camera.overlay(theOVerlay('spycam')!).blend = 0;
      }
    }
    // In spy cam view, 0 toggles between the clear view and the initial spy view;
    // it does not leave spy cam.
    if (this.state === s('top') && eq(nv, '0')) {
      const overlay = this.camera.overlay(theOVerlay('spycam')!);
      if (G.pNowCam === '0' || overlay.blend === 0) {
        overlay.blend = 100;
        G.pNowCam = 'v';
      } else {
        overlay.blend = 0;
        G.pNowCam = '0';
      }
      return;
    }
    if (this.state === s('mini')) {
      if (eq(nv, 'minioff')) {
        this.camera.overlay(theOVerlay('mini')!).blend = 0;
        nv = G.pLastcam;
      } else {
        return;
      }
    }
    if (eq(nv, G.pNowCam)) {
      nv = G.pLastcam;
    } else {
      if (eq(nv, 1) || eq(nv, 2) || eq(nv, 3) || eq(nv, 4) || eq(nv, '4')) {
        G.pLastcam = nv;
      }
    }
    G.pNowCam = nv;
    if (eq(nv, 1)) {
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.camheight = 200;
      this.camdist = 500;
      this.pointheight = 400;
      this.prevTrgPos = undefined;
      this.state = s('follow');
      this.camera.transform.rotation = vector(0, 0, 0);
    } else if (eq(nv, 2)) {
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.camheight = 300;
      this.camdist = 1000;
      this.pointheight = 300;
      this.prevTrgPos = undefined;
      this.state = s('follow');
    } else if (eq(nv, 3)) {
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.camheight = 400;
      this.camdist = 1500;
      this.pointheight = 200;
      this.prevTrgPos = undefined;
      this.state = s('follow');
    } else if (eq(nv, 4) || eq(nv, '4')) {
      // A camera rigidly attached to the robot: no spring, so the robot never drives
      // out of view at high speed, and the view looks forward along the track.
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.camheight = -100;
      this.camdist = 50;
      this.pointheight = 450;
      this.prevTrgPos = undefined;
      this.state = s('attached');
      this.camera.transform.rotation = vector(0, 0, 0);
      this.camera.overlay(theOVerlay('spycam')!).blend = 0;
      this.camera.overlay(theOVerlay('back')!).blend = 0;
    } else if (eq(nv, 'v')) {
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.prevTrgPos = undefined;
      this.state = s('top');
      this.camera.overlay(theOVerlay('spycam')!).blend = 100;
      world().group('camgrp').parent = world().group('world');
      world().group('camgrp').transform.position = this.watchGroup()?.worldPosition ?? vector(0, 0, 0);
      world().group('camgrp').transform.rotation = vector(-90, 0, 0);
      world().group('camgrp').transform.scale = vector(1, 1, 1);
    } else if (eq(nv, 'b')) {
      this.fow = 80.0;
      this.camera.fieldOfView = this.fow;
      this.prevTrgPos = undefined;
      this.state = s('back');
      this.camera.transform.rotation = vector(0, 180, 0);
      this.camera.overlay(theOVerlay('back')!).blend = 100;
      world().group('camgrp').parent = this.watchGroup();
      world().group('camgrp').transform.position = vector(0, 150, 0);
      world().group('camgrp').transform.rotation = vector(0, 180, 0);
      world().group('camgrp').transform.scale = vector(1, 1, 1);
    } else if (eq(nv, 'front')) {
      this.fow = 60.0;
      this.camera.fieldOfView = this.fow;
      this.camheight = 200;
      this.camdist = 500;
      this.pointheight = 400;
      this.prevTrgPos = undefined;
      this.state = s('follow');
    } else if (eq(nv, 'mini')) {
      this.fow = 90.0;
      this.camera.fieldOfView = this.fow;
      this.prevTrgPos = undefined;
      this.state = s('mini');
      this.camera.transform.rotation = vector(0, 0, 0);
      const nr = theOVerlay('mini');
      void nr;
      this.camera.overlay(theOVerlay('mini')!).blend = 100;
      world().group('camgrp').parent = par;
      world().group('camgrp').transform.position = vector(0, 0, 10);
      world().group('camgrp').transform.rotation = vector(0, 0, 0);
      world().group('camgrp').transform.scale = vector(1, 1, 1);
    }
  }

  /** The sprite and 3D group the camera follows: the player, or a robot still fighting once the player is out. */
  private watchSprite(): number {
    // A spectator of a match watches robot 1 or robot 2, whichever it switched to.
    if (G.gWatchMatch === 1) return Number(G.gWatchRobot) === 20 ? 20 : 10;
    return G.gBattle4 === 1 && G.gBattleSpectate === 1 ? battleWatchSprite() : n(G.gPlayerNumber) * 10;
  }

  private watchGroup(): Group3D | undefined {
    // Follow the group the watched sprite is actually driving. In a match that is
    // gRobot1 or gRobot2 depending on which page is player 1; reading pRobot keeps the
    // camera right even if the player number changes during the P2P hand-off.
    const watched = this.watchSprite();
    const driving = sp(watched, 'pRobot') as Group3D | undefined;
    return driving ?? robotGroupForSprite(watched);
  }

  /** Follow that robot: the camera group springs towards a point behind it and looks at it. */
  private follow() {
    const group = this.watchGroup();
    if (!group) return;
    const alpha = ((180 + n(sp(this.watchSprite(), 'angle'))) * PI) / 180;
    this.trgPos = add(group.worldPosition, vector(this.camdist * Math.cos(alpha), this.z + this.camheight, this.camdist * Math.sin(alpha))) as Vector;
    if (this.trgPos.y < this.z) {
      this.trgPos.y = this.z;
    }
    if (this.prevTrgPos === undefined) {
      this.camgrp.worldPosition = this.trgPos;
    } else {
      this.camgrp.worldPosition = SpringDamp(this.camgrp.worldPosition, this.trgPos, this.prevTrgPos, 1.0, 0.15, 0.15, 1.1);
    }
    this.camgrp.pointAt(add(group.worldPosition, vector(0, this.pointheight, 0)) as Vector, vector(0, 1, 0));
    this.prevTrgPos = duplicate(this.trgPos);
  }

  // -------------------------------------------------------------- spectator camera

  /** Take the camera off the spring and let the viewer orbit it. */
  private startSpectate() {
    this.spectating = true;
    this.state = s('spectate');
    this.camgrp.parent = world().group('world');
    this.camgrp.transform.scale = vector(1, 1, 1);
    this.camgrp.transform.rotation = vector(0, 0, 0);
    // Start from where the spring left it, so the picture does not jump.
    const group = this.watchGroup();
    if (!group) return;
    const target = add(group.worldPosition, vector(0, LOOK_HEIGHT, 0)) as Vector;
    const p = this.camgrp.worldPosition;
    const dx = p.x - target.x;
    const dy = p.y - target.y;
    const dz = p.z - target.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 1) {
      this.specDist = Math.max(SPEC_MIN_DIST, Math.min(2500, d));
      this.specPitch = Math.max(0.2, Math.min(1.0, Math.asin(dy / d)));
      this.specYaw = Math.atan2(dz, dx);
    }
    this.bindSpectateInput();
  }

  private stopSpectate() {
    this.spectating = false;
    this.specDragging = false;
    this.state = s('follow');
    this.prevTrgPos = undefined;
  }

  /** Orbit around the watched robot and zoom; C switches to the next living robot. */
  private spectateStep() {
    const group = this.watchGroup();
    if (!group) return;
    const target = add(group.worldPosition, vector(0, LOOK_HEIGHT, 0)) as Vector;
    const cp = Math.cos(this.specPitch);
    const offset = vector(Math.cos(this.specYaw) * cp * this.specDist, Math.sin(this.specPitch) * this.specDist, Math.sin(this.specYaw) * cp * this.specDist);
    this.camgrp.worldPosition = add(target, offset) as Vector;
    this.camgrp.pointAt(target, vector(0, 1, 0));
  }

  private cycleSpectate() {
    if (G.gWatchMatch === 1) {
      // A watched match: switch between its two robots.
      G.gWatchRobot = Number(G.gWatchRobot) === 20 ? 10 : 20;
      return;
    }
    const alive = battleAlive().filter((n) => n !== 10);
    if (alive.length < 2) return;
    const i = alive.indexOf(Number(G.gSpectateTarget));
    G.gSpectateTarget = alive[(i + 1) % alive.length];
  }

  private specDown = (e: PointerEvent) => {
    if (!this.spectating || e.button !== 0) return;
    this.specDragging = true;
    this.specLastX = e.clientX;
    this.specLastY = e.clientY;
  };

  private specMove = (e: PointerEvent) => {
    if (!this.spectating || !this.specDragging) return;
    const dx = e.clientX - this.specLastX;
    const dy = e.clientY - this.specLastY;
    this.specLastX = e.clientX;
    this.specLastY = e.clientY;
    this.specYaw -= dx * 0.008;
    this.specPitch = Math.max(SPEC_MIN_PITCH, Math.min(SPEC_MAX_PITCH, this.specPitch + dy * 0.005));
  };

  private specUp = () => {
    this.specDragging = false;
  };

  private specWheel = (e: WheelEvent) => {
    if (!this.spectating) return;
    e.preventDefault();
    this.specDist = Math.max(SPEC_MIN_DIST, Math.min(SPEC_MAX_DIST, this.specDist * Math.exp(e.deltaY * 0.001)));
  };

  private specKey = (e: KeyboardEvent) => {
    if (!this.spectating || e.repeat) return;
    if (e.key.toLowerCase() === 'c') this.cycleSpectate();
  };

  private bindSpectateInput() {
    if (this.specStage || typeof document === 'undefined') return;
    const stage = document.getElementById('stage');
    if (!stage) return;
    this.specStage = stage;
    stage.addEventListener('pointerdown', this.specDown);
    window.addEventListener('pointermove', this.specMove);
    window.addEventListener('pointerup', this.specUp);
    window.addEventListener('keydown', this.specKey);
    stage.addEventListener('wheel', this.specWheel, { passive: false });
  }

  endSprite() {
    if (this.specStage) {
      this.specStage.removeEventListener('pointerdown', this.specDown);
      window.removeEventListener('pointermove', this.specMove);
      window.removeEventListener('pointerup', this.specUp);
      window.removeEventListener('keydown', this.specKey);
      this.specStage.removeEventListener('wheel', this.specWheel);
      this.specStage = null;
    }
  }

  stepFrame() {
    // Once the player is out, the camera is the spectator's: orbit, zoom and
    // switch robots instead of following the player's own robot.
    if ((G.gBattle4 === 1 && G.gBattleSpectate === 1) || G.gWatchMatch === 1) {
      if (!this.spectating) this.startSpectate();
      this.spectateStep();
      return;
    }
    if (this.spectating) this.stopSpectate();
    // The #init case of the first `case` repeats #follow's code, for a state the
    // camera only has inside new().
    if (this.state === s('init')) {
      this.follow();
    }
    if (this.state === s('follow')) {
      this.follow();
    } else if (this.state === s('attached')) {
      // Rigidly attached to the robot: no spring lag, so the robot stays in view.
      // The camera sits just behind the robot and looks forward along the track.
      const group = this.watchGroup();
      if (group) {
        const alpha = ((180 + n(sp(this.watchSprite(), 'angle'))) * PI) / 180;
        const cos = Math.cos(alpha);
        const sin = Math.sin(alpha);
        this.trgPos = add(group.worldPosition, vector(this.camdist * cos, this.z + this.camheight, this.camdist * sin)) as Vector;
        if (this.trgPos.y < this.z) this.trgPos.y = this.z;
        this.camgrp.worldPosition = this.trgPos;
        const look = add(group.worldPosition, vector(-cos * 100, this.z + this.pointheight, -sin * 100)) as Vector;
        this.camgrp.pointAt(look, vector(0, 1, 0));
        this.prevTrgPos = duplicate(this.trgPos);
      }
    } else if (this.state === s('top')) {
      // A position held in a variable is a copy in Adobe's player; the port's is bound, and
      // writing to it put the robot itself in the sky (docs/port-issues.md #95).
      this.trgPos = duplicate(this.watchGroup()?.worldPosition ?? vector(0, 0, 0));
      this.trgPos.y = 10000;
      let tSound: number;
      if (keyPressed('n')) {
        this.pmove = this.pmove - 0.1;
        tSound = 1;
      } else {
        if (keyPressed('m')) {
          this.pmove = this.pmove + 0.1;
          tSound = 2;
        } else {
          tSound = 0;
          this.pready = 1;
        }
      }
      if (tSound > 0 && this.pready === 1) {
        playsound('zoom' + tSound, 255);
        this.pready = 0;
      }
      if (this.pmove > 2) {
        this.pmove = 2;
      }
      if (this.pmove < -2) {
        this.pmove = -2;
      }
      this.pHigh = this.pHigh + this.pmove;
      this.pmove = this.pmove * 0.9;
      if (this.pHigh > 100) {
        this.pHigh = 100;
        this.pmove = 0;
      }
      if (this.pHigh < 10) {
        this.pHigh = 10;
        this.pmove = 0;
      }
      this.camera.fieldOfView = this.pHigh;
      this.camgrp.worldPosition = this.trgPos;
    } else if (this.state === s('back')) {
      // nothing
    }
  }
}

// ---------------------------------------------------------------- helpers

const pt = (h: number, v: number) => point(h, v);
const memberNamed = (name: string) => member(name);
