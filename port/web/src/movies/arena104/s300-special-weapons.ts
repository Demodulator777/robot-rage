// The port's seven extra weapons, built from scratch on the arena's weapon API:
// a constructor (sp, robotNumber, robotSprite, weaponNumber), fire(button) and
// prepareFrame(). Each one is a "vapen vNN" behavior like the original weapons, and
// its 3D accessory is a proxy built by robotwars/proxy-parts.ts.
//
// The robot exposes what they need as sprite properties: pRobot (the 3D group),
// angle, damageStatus (energy/pansar) and the state.

import { member, sendSprite, the } from '../../director';
import { DImage } from '../../director/image';
import { Group3D, Model, ModelResource, Node3D, type Shader } from '../../director/s3d';
import * as THREE from 'three';
import { LList, LPropList, lingoEquals, lingoString, num, rgb, sym, vector, type LSymbol, type LValue, type LVector } from '../../lingo';
import { playsound } from '../robotwars/s030-soundscript';
import { detectFirePoints, savedFirePoints } from '../../weapon-textures';
import { robotSuffix, sp, world } from './weapon-util';

const ROBOTS = [10, 20, 30, 90];
const DEG = Math.PI / 180;
/** Ion Lance beam and its lingering particles: the particles last 2 s after the beam is gone. */
const ION_LANCE_BEAM_MS = 160;
const ION_LANCE_PARTICLE_MS = ION_LANCE_BEAM_MS + 2000;
/** While the beam is on, drop a new trail wave when the beam has swung or moved. */
const ION_LANCE_TRAIL_INTERVAL_MS = 32;
const ION_LANCE_TRAIL_SHIFT = 10;
const ION_LANCE_TRAIL_MAX_WAVES = 5;
let ionParticleSeq = 0;
/** Nano-Regen Cloud size: a tall, wide nanobot rain reaching down to the floor. */
const NANO_CLOUD_TOP = 850;
const NANO_CLOUD_RADIUS = 760;

const now = () => the.milliSeconds;
const dead = (s: number) => {
  const st = sp(s, 'state');
  return st === sym('broken') || st === sym('over') || st === sym('stop') || st === sym('fall');
};
const posOf = (s: number): LVector | undefined => {
  const g = sp(s, 'pRobot') as Group3D | undefined;
  return g ? g.worldPosition : undefined;
};
const robotList = (self: number) => ROBOTS.filter((s) => s !== self && posOf(s) !== undefined && !dead(s));

/** The weapon model's saved fire points in world space, or undefined when it has none. */
function weaponFirePoints(key: string, suffix: string): LVector[] | undefined {
  const fps = savedFirePoints(key);
  if (!fps?.length) return undefined;
  const g = world().group('proxy' + key + suffix);
  if (!g) return undefined;
  let root: THREE.Object3D | undefined;
  g.obj.traverse((o: any) => {
    if (!root && o.userData && o.userData.rrWeaponRoot) root = o as THREE.Object3D;
  });
  if (!root) return undefined;
  const rootObj = root;
  rootObj.updateWorldMatrix(true, false);
  return fps.map((fp) => {
    const v = new THREE.Vector3(fp.x, fp.y, fp.z).applyMatrix4(rootObj.matrixWorld);
    return vector(v.x, v.y, v.z);
  });
}

/** The weapon model's saved fire point in world space, or undefined when it has none. */
function weaponFirePoint(key: string, suffix: string): LVector | undefined {
  return weaponFirePoints(key, suffix)?.[0];
}

/** Own damageStatus's pansar. */
const pansarOf = (s: number): number => {
  const ds = sp(s, 'damageStatus') as LPropList | undefined;
  return ds ? num(ds.getaProp(sym('pansar'))) : 0;
};

function heading(s: number): [number, number, number] {
  const a = num(sp(s, 'angle'));
  return [Math.cos(a * DEG), Math.sin(a * DEG), a];
}

/**
 * True when this weapon sits in the robot's rear mount. The build stores the chosen
 * platform in robotRD.vapen (part ids) + robotRD.wpnPos; initWeapons passes the 1-based
 * place among the robot's mounted parts as the weapon number, skipping #v37 (Spy Cam)
 * and #v23 (Rear-View Camera) because they have no model. wpnPos is indexed like vapen,
 * so walk vapen the same way instead of indexing it with the weapon number: a camera
 * ahead of the weapon would otherwise shift the lookup and make a rear mount read front.
 */
function firesBackward(robotSp: number, weaponNumber: number): boolean {
  const rd = sp(robotSp, 'robotRD') as LPropList | undefined;
  if (!rd) return false;
  const vapen = rd.getaProp(sym('vapen')) as LList | undefined;
  const wpnPos = rd.getaProp(sym('wpnPos')) as LList | undefined;
  if (!vapen || !wpnPos) return false;
  let place = 0;
  for (let i = 1; i <= vapen.count; i++) {
    const part = vapen.getAt(i);
    if (lingoEquals(part, sym('v37')) || lingoEquals(part, sym('v23'))) continue;
    place += 1;
    if (place === weaponNumber) return lingoEquals(wpnPos.getAt(i), sym('b'));
  }
  return false;
}

/** A simple emissive shader under the world. */
function glowShader(name: string, c: [number, number, number], blend = 100): Shader | undefined {
  const w = world();
  let sh = w.shader(name);
  if (!sh) {
    sh = w.newShader(name, sym('standard'));
    sh.emissive = rgb(...c);
    sh.diffuse = rgb(...c);
    sh.ambient = rgb(0, 0, 0);
    sh.specular = rgb(0, 0, 0);
    sh.renderStyle = sym('fill');
  }
  sh.blend = blend;
  return sh;
}

/** Draw the model after the arena floor so transparent floor textures don't hide it.
 * Particles use renderOrder 10, floor uses ~-10; 20 puts the beam on top while keeping depthTest=true
 * so robot bodies still occlude the beam. */
function renderAfterFloor(m: Model) {
  m.sync();
  m.obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.renderOrder = 20;
  });
}

/** The translucent cyan material shared by every model of a Ghost decoy. */
function holoShader(name: string): Shader {
  const w = world();
  let sh = w.shader(name);
  if (!sh) {
    sh = w.newShader(name, sym('standard'));
    sh.ambient = rgb(0, 45, 65);
    sh.diffuse = rgb(40, 185, 225);
    sh.emissive = rgb(30, 205, 255);
    sh.specular = rgb(0, 0, 0);
    sh.renderStyle = sym('fill');
    sh.texture = undefined;
    sh.textureMode = sym('none');
  }
  sh.transparent = true;
  sh.blend = 52;
  return sh;
}

function boxModel(name: string, size: [number, number, number], sh: Shader): Model {
  const w = world();
  let res = w.modelResource('res' + name);
  if (!res) {
    res = w.newModelResource('res' + name, sym('box'));
    res.width = size[0];
    res.height = size[1];
    res.length = size[2];
  }
  const m = w.newModel(name, res);
  m.shaderList[1] = sh;
  m.parent = w.group('world');
  return m;
}

function sphereModel(name: string, radius: number, sh: Shader): Model {
  const w = world();
  let res = w.modelResource('res' + name);
  if (!res) {
    res = w.newModelResource('res' + name, sym('sphere'));
    res.radius = radius;
  }
  const m = w.newModel(name, res);
  m.shaderList[1] = sh;
  m.parent = w.group('world');
  return m;
}

/** A soft round white glow for the Arc Tether's yellow-white sparks (the floater dust's
 * image, without its cyan tint: the particle colour range does the tinting). */
function sparkGlow(): DImage {
  const n = 32;
  const im = new DImage(n, n, 32);
  im.useAlpha = true;
  const c = (n - 1) / 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.min(1, Math.hypot(x - c, y - c) / c);
      const i = (y * n + x) * 4;
      im.data[i] = 255;
      im.data[i + 1] = 255;
      im.data[i + 2] = 245;
      im.data[i + 3] = Math.round(255 * (1 - d) * (1 - d));
    }
  }
  im.touch();
  return im;
}

/** One reusable 6x6x100 box for the Arc Tether's lightning segments. */
function boltModel(name: string, sh: Shader): Model {
  const w = world();
  let res = w.modelResource('resarctetherbolt');
  if (!res) {
    res = w.newModelResource('resarctetherbolt', sym('box'));
    res.width = 6;
    res.height = 6;
    res.length = 100;
  }
  const m = w.newModel(name, res);
  m.shaderList[1] = sh;
  m.parent = w.group('world');
  return m;
}

/** Stable per-frame flicker in [-1, 1]; the bolt changes shape ~18 times a second. */
function boltNoise(step: number, i: number, k: number): number {
  const s = Math.sin(step * 57.31 + i * 13.77 + k * 7.13) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Places a box segment between two world points with its local z running a -> b. */
function placeBolt(m: Model, a: LVector, b: LVector, thick: number) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.max(1, Math.hypot(dx, dy, dz));
  m.worldPosition = vector((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.transform.rotation = vector(
    -Math.asin(Math.max(-1, Math.min(1, dy / len))) / DEG,
    Math.atan2(dx, dz) / DEG,
    0,
  );
  m.transform.scale = vector(thick, thick, (len * 1.16) / 100);
}

/** Writes the player's own counter; the opponent's is not shown. */
function showAmmo(robotNumber: number, weaponNumber: number, left: number) {
  if (robotNumber !== 1) return;
  try {
    member('weapon' + weaponNumber + ' num').text = lingoString(left);
  } catch {
    /* the counter is cosmetic */
  }
}

/** 1. Arc Tether: a tower harpoon that drains the target's battery for 4 s. */
export class VapenV40 {
  robotNumber: number;
  robotSp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 3;
  state: LSymbol = sym('idle');
  bolts: Model[] = [];
  field?: Model;
  sparks: Model[] = [];
  sparkRes: ModelResource[] = [];
  victim = 20;
  pEnd = 0;
  pStart = 0;
  pZap = 0;
  drained = 0;
  restored = 0;

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  target(): number | undefined {
    const p = posOf(this.robotSp);
    if (!p) return undefined;
    const [fx, fy] = heading(this.robotSp);
    let best: number | undefined;
    let bestD = 1800;
    for (const s of robotList(this.robotSp)) {
      const q = posOf(s)!;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < bestD && (dx * fx + dz * fy) / Math.max(1, d) > -0.35) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  /** The model's fire point, the harpoon emitter model, or the chassis as a fallback. */
  tip(s: number, fallback: LVector): LVector {
    const suffix = robotSuffix(s);
    const fp = weaponFirePoint('arclance', suffix);
    if (fp) return fp;
    const proxy = world().model('proxyarclancetip' + suffix);
    return proxy ? proxy.worldPosition : fallback;
  }

  clearBolt() {
    for (const m of this.bolts) if (world().model(m.name)) world().deleteModel(m.name);
    this.bolts = [];
    if (this.field && world().model(this.field.name)) world().deleteModel(this.field.name);
    this.field = undefined;
    for (const m of this.sparks) if (world().model(m.name)) world().deleteModel(m.name);
    this.sparks = [];
    for (const r of this.sparkRes) world().deleteModelResource(r.name);
    this.sparkRes = [];
  }

  ensureBolt() {
    if (this.bolts.length) return;
    const arc = glowShader('arctether' + this.sp, [255, 205, 80], 86);
    const core = glowShader('arctethercore' + this.sp, [255, 255, 245], 98);
    if (!arc || !core) return;
    // Ten jagged gold-white segments with a white-hot core through each, then twenty-four
    // short crackle segments that crawl over the victim so the hit reads as a shock.
    for (let i = 0; i < 10; i++) this.bolts.push(boltModel('arctetherbolt' + this.sp + '_' + i, arc));
    for (let i = 0; i < 10; i++) this.bolts.push(boltModel('arctethercorebolt' + this.sp + '_' + i, core));
    for (let i = 0; i < 24; i++) this.bolts.push(boltModel('arctethercrackle' + this.sp + '_' + i, i % 4 === 0 ? core : arc));
    const glow = glowShader('arctetherfield' + this.sp, [255, 185, 55], 20);
    if (glow) {
      glow.transparent = true;
      this.field = sphereModel('arctetherfield' + this.sp, 1, glow);
    }
    // Nine soft particle emitters ride the arc and the victim: the floater pods' dust
    // look, tinted white-hot to amber, so the sparks read as electricity, not blood.
    const texName = 'arctetherglow' + this.sp;
    let tex = world().texture(texName);
    if (!tex) tex = world().newTexture(texName, sym('fromImageObject'), sparkGlow());
    if (tex) {
      for (let i = 0; i < 9; i++) {
        const resName = 'resarctetherspark' + this.sp + '_' + i;
        let res = world().modelResource(resName);
        if (!res) res = world().newModelResource(resName, sym('particle'));
        res.texture = tex;
        res.lifeTime = 620;
        res.colorRange.start = rgb(255, 255, 240);
        res.colorRange.end = rgb(255, 176, 32);
        res.tweenMode = sym('age');
        res.sizeRange.start = 18;
        res.sizeRange.end = 2.5;
        res.blendRange.start = 100;
        res.blendRange.end = 0;
        res.emitter.mode = sym('stream');
        res.emitter.loop = true;
        res.emitter.direction = vector(0, 1, 0);
        res.emitter.angle = 180;
        res.emitter.region = new LList([vector(0, 0, 0)]);
        res.emitter.distribution = sym('gaussian');
        res.emitter.path = new LList([]);
        res.emitter.pathStrength = 0;
        res.emitter.minSpeed = 25;
        res.emitter.maxSpeed = 120;
        res.emitter.numParticles = 14;
        res.drag = 4;
        res.gravity = vector(0, -30, 0);
        const m = world().newModel('arctetherspark' + this.sp + '_' + i, res);
        m.parent = world().group('world');
        this.sparks.push(m);
        this.sparkRes.push(res);
      }
    }
  }

  renderBolt() {
    const p = posOf(this.robotSp);
    const q = posOf(this.victim);
    if (!p || !q) return;
    const from = this.tip(this.robotSp, vector(p.x, p.y + 210, p.z));
    const to = vector(q.x, q.y + 95, q.z);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.max(1, Math.hypot(dx, dy, dz));
    const ax = dx / len;
    const ay = dy / len;
    const az = dz / len;
    // Two perpendiculars so the zigzag spreads sideways instead of shortening the span.
    const flat = Math.hypot(ax, az) || 1;
    const px = -az / flat;
    const pz = ax / flat;
    const sx = (ay * pz) / 1;
    const sy = -(az * az + ax * ax) / flat;
    const sz = (-ay * px) / 1;
    const step = Math.floor(now() / 55);
    const amp = Math.min(135, len * 0.14);
    const N = 10;
    const pts: LVector[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const env = Math.sin(Math.PI * t);
      const j1 = boltNoise(step, i, 1) * amp * env;
      const j2 = boltNoise(step, i, 2) * amp * env;
      pts.push(vector(
        from.x + dx * t + px * j1 + sx * j2,
        from.y + dy * t + sy * j2,
        from.z + dz * t + pz * j1 + sz * j2,
      ));
    }
    for (let i = 0; i < N; i++) {
      placeBolt(this.bolts[i], pts[i], pts[i + 1], 1.0 + Math.abs(boltNoise(step, i, 3)) * 0.7);
      placeBolt(this.bolts[10 + i], pts[i], pts[i + 1], 0.36);
    }
    // Crackle arcs on the victim's torso; shorter, restless, all around the body.
    for (let c = 0; c < 6; c++) {
      const a0 = boltNoise(step, c, 11) * Math.PI;
      const a1 = a0 + Math.PI * (0.55 + Math.abs(boltNoise(step, c, 12)) * 0.6);
      const ra = 95 + Math.abs(boltNoise(step, c, 13)) * 70;
      const rb = 95 + Math.abs(boltNoise(step, c, 14)) * 70;
      const a = vector(to.x + Math.cos(a0) * ra, to.y + boltNoise(step, c, 15) * 65, to.z + Math.sin(a0) * ra);
      const b = vector(to.x + Math.cos(a1) * rb, to.y + boltNoise(step, c, 16) * 65, to.z + Math.sin(a1) * rb);
      const base = 20 + c * 4;
      let prev = a;
      for (let i = 1; i <= 4; i++) {
        const t = i / 4;
        const env = Math.sin(Math.PI * t);
        const next = i === 4
          ? b
          : vector(
              a.x + (b.x - a.x) * t + boltNoise(step, c, 17 + i) * 22 * env,
              a.y + (b.y - a.y) * t + boltNoise(step, c, 21 + i) * 22 * env,
              a.z + (b.z - a.z) * t + boltNoise(step, c, 25 + i) * 22 * env,
            );
        placeBolt(this.bolts[base + i - 1], prev, next, 1.3);
        prev = next;
      }
    }
    if (this.field) {
      this.field.worldPosition = vector(to.x, to.y, to.z);
      const s = 140 + Math.sin(now() * 0.018) * 16 + boltNoise(step, 0, 31) * 7;
      this.field.transform.scale = vector(s, s, s);
    }
    // Yellow-white sparks stream from six points along the zigzag and three around the
    // victim. The emitter region is a world point because these models sit at the origin.
    for (let i = 0; i < this.sparkRes.length; i++) {
      let at: LVector;
      if (i < 6) {
        const f = ((i + 0.3) / 6) * N;
        const seg = Math.min(N - 1, Math.floor(f));
        const t = f - seg;
        const a = pts[seg];
        const b = pts[seg + 1];
        at = vector(
          a.x + (b.x - a.x) * t,
          a.y + (b.y - a.y) * t + 8,
          a.z + (b.z - a.z) * t,
        );
      } else {
        const c = i - 6;
        const ang = c * ((Math.PI * 2) / 3) + now() * 0.0013;
        const r = 85 + Math.abs(boltNoise(step, c, 53)) * 55;
        at = vector(
          to.x + Math.cos(ang) * r,
          to.y + boltNoise(step, c, 54) * 50,
          to.z + Math.sin(ang) * r,
        );
      }
      this.sparkRes[i].emitter.region = new LList([at]);
    }
    if (now() >= this.pZap) {
      this.pZap = now() + 520;
      playsound('laserhit', 70);
    }
  }

  fire(buttondown: LValue) {
    if (!buttondown || this.state !== sym('idle')) return;
    if (this.amLeft <= 0) {
      playsound('noammo', 255);
      return;
    }
    const t = this.target();
    if (t === undefined) {
      playsound('noammo', 255);
      return;
    }
    this.victim = t;
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    this.state = sym('tether');
    this.pEnd = now() + 4000;
    this.pStart = now();
    this.drained = 0;
    this.restored = 0;
    this.ensureBolt();
    this.pZap = 0;
    playsound('emp_sound', 255);
  }

  prepareFrame() {
    if (this.state !== sym('tether')) return;
    const p = posOf(this.robotSp);
    const q = posOf(this.victim);
    const far = !p || !q || p.distanceTo(q) > 2200 || dead(this.victim) || now() > this.pEnd;
    if (far) {
      this.clearBolt();
      this.state = sym('idle');
      return;
    }
    this.ensureBolt();
    this.renderBolt();
    // A full four-second tether moves at most 500 energy out and 250 back: three
    // charges can take 1500, not a whole pair of nuclear batteries.
    const elapsed = Math.min(4000, now() - this.pStart) / 4000;
    const drain = elapsed * 500;
    const restore = elapsed * 250;
    if (drain > this.drained) {
      sendSprite(this.victim, 'drainBattery', drain - this.drained);
      this.drained = drain;
    }
    if (restore > this.restored) {
      sendSprite(this.robotSp, 'rechargeBattery', restore - this.restored);
      this.restored = restore;
    }
  }
}

/** 2. Ghost Protocol: a rear projector that clones the robot as a flickering decoy. */
export class VapenV41 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  decoy?: Group3D;
  home?: LVector;
  baseRot?: LVector;
  models: Model[] = [];
  shards: { m: Model; v: LVector; pEnd: number }[] = [];
  pStart = 0;
  pEnd = 0;
  pNext = 0;
  pGlitch = 0;
  pLast = 0;
  deploys = 0;
  shardSeq = 0;

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
  }

  fire(buttondown: LValue) {
    if (!buttondown || now() < this.pNext || this.decoy) return;
    const p = posOf(this.robotSp);
    const rg = sp(this.robotSp, 'pRobot') as Group3D | undefined;
    if (!p || !rg) return;
    this.pNext = now() + 10000;
    const sh = holoShader('ghostholo' + this.sp);
    // A real copy of the robot, not an abstract block: clone its whole part tree, then
    // put it in the world at the deploy point and give every mesh the holo material.
    const decoy = rg.clone('ghostdecoy' + this.sp + '_' + ++this.deploys) as Group3D;
    decoy.addToWorld();
    this.models = [];
    for (const n of decoy.descendants()) {
      if (n instanceof Model) {
        // The robot carries an invisible "dummy" box above the chassis. Cloning the
        // whole tree brings it along; forcing every model visible made that helper a
        // big rectangle floating over the decoy. Keep invisible helpers invisible.
        if (n.name.startsWith('dummy') || lingoEquals(n.visibility, sym('none'))) {
          n.visibility = sym('none');
          continue;
        }
        n.shaderList = sh;
        n.visibility = sym('front');
        this.models.push(n);
      }
    }
    this.decoy = decoy;
    this.home = vector(p.x, p.y, p.z);
    decoy.worldPosition = this.home;
    const r = decoy.transform.rotation;
    this.baseRot = vector(r.x, r.y, r.z);
    this.pStart = now();
    this.pEnd = now() + 8000;
    this.pGlitch = now();
    this.pLast = now();
    playsound('emp_sound', 255);
  }

  private clearDecoy() {
    const d = this.decoy;
    if (d) {
      const w = world();
      for (const n of [...d.descendants()].reverse()) {
        if (n instanceof Model) w.deleteModel(n);
        else if (n instanceof Group3D) w.deleteGroup(n);
      }
      if (w.group(d.name)) w.deleteGroup(d);
    }
    this.decoy = undefined;
    this.home = undefined;
    this.baseRot = undefined;
    this.models = [];
  }

  private shatter(at: LVector) {
    const sh = glowShader('ghostshard' + this.sp, [90, 235, 255], 72);
    if (!sh) return;
    this.shardSeq += 1;
    for (let i = 0; i < 11; i++) {
      const size = 5 + Math.random() * 10;
      const m = boxModel('ghostshard' + this.sp + '_' + this.shardSeq + '_' + i, [size, size * 0.35, size], sh);
      m.worldPosition = vector(at.x + (Math.random() - 0.5) * 70, at.y + 20 + Math.random() * 110, at.z + (Math.random() - 0.5) * 70);
      m.transform.rotation = vector(Math.random() * 180, Math.random() * 180, Math.random() * 180);
      this.shards.push({
        m,
        v: vector((Math.random() - 0.5) * 240, 80 + Math.random() * 180, (Math.random() - 0.5) * 240),
        pEnd: now() + 500 + Math.random() * 450,
      });
    }
  }

  prepareFrame() {
    const dt = Math.min(0.1, Math.max(0.001, (now() - this.pLast) / 1000));
    this.pLast = now();
    // Shattered-glass burst: cyan shards fly out and fall under gravity.
    for (const s of this.shards) {
      const q = s.m.worldPosition;
      s.m.worldPosition = vector(q.x + s.v.x * dt, q.y + s.v.y * dt, q.z + s.v.z * dt);
      s.v = vector(s.v.x, s.v.y - 520 * dt, s.v.z);
      s.m.transform.preRotate(160 * dt, 90 * dt, 0);
    }
    this.shards = this.shards.filter((s) => {
      if (now() < s.pEnd) return true;
      if (world().model(s.m.name)) world().deleteModel(s.m);
      return false;
    });

    const d = this.decoy;
    if (!d || !this.home || !this.baseRot) return;
    const t = (now() - this.pStart) / 1000;
    // A small evasive strafe, not a static block: the copy slides and bobs.
    d.worldPosition = vector(
      this.home.x + Math.sin(t * 2.1) * 82 + Math.sin(t * 5.7) * 16,
      this.home.y + Math.sin(t * 6.3) * 3,
      this.home.z + Math.cos(t * 1.7) * 52,
    );
    d.transform.rotation = vector(this.baseRot.x, this.baseRot.y + Math.sin(t * 1.3) * 12, this.baseRot.z);
    const sh = world().shader('ghostholo' + this.sp);
    if (sh) sh.blend = 30 + 28 * Math.abs(Math.sin(t * 12)) + (Math.random() < 0.12 ? 22 : 0);
    if (now() >= this.pGlitch) {
      this.pGlitch = now() + 90 + Math.random() * 150;
      for (const m of this.models) m.visibility = Math.random() < 0.07 ? sym('none') : sym('front');
    }
    const near = robotList(this.robotSp).some((s) => {
      const q = posOf(s);
      return !!q && q.distanceTo(d.worldPosition) < 170;
    });
    if (near || now() > this.pEnd) {
      const at = d.worldPosition;
      sendSprite(0, 'createSparkle', at);
      sendSprite(0, 'createSparkle', at);
      this.shatter(at);
      this.clearDecoy();
    }
  }
}

type IonBeamShot = {
  follow?: Node3D;
  /** Beam start and direction in the chassis-follow node's space, so turning sweeps it. */
  muzzlesLocal: THREE.Vector3[];
  dirLocal: THREE.Vector3;
  initialMuzzles: LVector[];
  initialFx: number;
  initialFy: number;
  beamLen: number;
  waves: number;
  lastWave: number;
  lastMuzzles: LVector[];
  lastFx: number;
  lastFy: number;
};

/** 3. Ion Lance: a hitscan piercer that hits a second robot for half damage. */
export class VapenV42 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 20;
  pNext = 0;
  beamParts: Model[] = [];
  pBeamEnd = 0;
  beamShot?: IonBeamShot;
  particleBatches: { models: Model[]; resNames: string[]; pEnd: number }[] = [];

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  /** World positions of every barrel tip in the proxy model (3 for the edited GLB). */
  private tipMuzzles(fx: number, fy: number): LVector[] {
    const suffix = robotSuffix(this.robotSp);
    const saved = weaponFirePoints('ionlance', suffix);
    if (saved?.length) return saved;
    const out: LVector[] = [];
    const g = world().group('proxyionlance' + suffix);
    if (g) {
      let root: THREE.Object3D | undefined;
      g.obj.traverse((o: any) => {
        if (!root && o.userData && o.userData.rrWeaponRoot) root = o as THREE.Object3D;
      });
      if (root) {
        // The current model has no "tip" meshes, so detect the front of each barrel.
        const tips = detectFirePoints(root);
        root.updateWorldMatrix(true, false);
        for (const tip of tips) {
          const v = new THREE.Vector3(tip.x, tip.y, tip.z).applyMatrix4(root.matrixWorld);
          out.push(vector(v.x, v.y, v.z));
        }
      }
      if (out.length === 0) {
        g.obj.updateMatrixWorld(true);
        g.obj.traverse((o: any) => {
          if (o instanceof THREE.Mesh && typeof o.name === 'string') {
            const n = o.name.toLowerCase();
            if (n.startsWith('tip') && !n.includes('cone')) {
              const v = new THREE.Vector3();
              o.getWorldPosition(v);
              out.push(vector(v.x + fx * 6, v.y, v.z + fy * 6));
            }
          }
        });
      }
    }
    if (out.length === 0) {
      const tip = world().model('proxyionlancetip' + suffix) as Model | undefined;
      if (tip) {
        out.push(vector(tip.worldPosition.x + fx * 6, tip.worldPosition.y, tip.worldPosition.z + fy * 6));
      }
    }
    if (out.length === 0) {
      const p = posOf(this.robotSp);
      if (p) out.push(vector(p.x + fx * 250, p.y + 82, p.z + fy * 250));
    }
    return out;
  }

  fire(buttondown: LValue) {
    if (!buttondown || now() < this.pNext) return;
    if (this.amLeft <= 0) {
      playsound('noammo', 255);
      return;
    }
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    this.pNext = now() + 1500;
    const p = posOf(this.robotSp);
    if (!p) return;
    const [hx, hy] = heading(this.robotSp);
    const back = firesBackward(this.robotSp, this.weaponNumber);
    const fx = back ? -hx : hx;
    const fy = back ? -hy : hy;
    // The edited GLB has three barrels (three "tip" meshes). Collect every tip so
    // the lance fires from all of them and covers a wider area. Fall back to the
    // single chassis-based beam when no tips are found (GLB not loaded yet, or the
    // primitive fallback model).
    const muzzles = this.tipMuzzles(fx, fy);
    const hits: { s: number; t: number }[] = [];
    for (const s of robotList(this.robotSp)) {
      const q = posOf(s)!;
      let bestT = Infinity;
      let hit = false;
      for (const mz of muzzles) {
        const rx = q.x - mz.x;
        const rz = q.z - mz.z;
        const t = rx * fx + rz * fy;
        const perp = Math.abs(rx * fy - rz * fx);
        if (t > 0 && t < 2500 && perp < 140) {
          hit = true;
        }
        if (t < bestT) bestT = t;
      }
      if (hit) hits.push({ s, t: bestT });
    }
    hits.sort((a, b) => a.t - b.t);
    hits.slice(0, 2).forEach((h, i) => {
      sendSprite(h.s, 'damage', i === 0 ? 12 : 6, sym('splitter'));
      sendSprite(0, 'createSparkle', posOf(h.s) ?? p);
    });
    const maxHitT = hits.length ? Math.max(...hits.map((h) => h.t)) : 2500;
    const minStart = Math.min(...muzzles.map((mz) => Math.max(0, (mz.x - p.x) * fx + (mz.z - p.z) * fy)));
    const beamLen = Math.max(40, Math.min(2500, maxHitT - minStart + 150));
    // A white ion core inside a wider translucent cyan sheath, with a muzzle bloom.
    // The beam follows the chassis for its short life, so a turn keeps it on the lance.
    const core = glowShader('ionlancecore' + this.sp, [225, 255, 255], 95);
    const sheath = glowShader('ionlancesheath' + this.sp, [70, 225, 255], 34);
    const yaw = Math.atan2(fx, fy) / DEG;
    const chassis = sp(this.robotSp, 'pRobot') as Group3D | undefined;
    const follow = chassis?.parent;
    for (const mz of muzzles) {
      const mid = vector(mz.x + (fx * beamLen) / 2, mz.y, mz.z + (fy * beamLen) / 2);
      if (core) {
        const m = boxModel('ionlancecorebeam' + this.sp + '_' + muzzles.indexOf(mz), [3, 3, beamLen], core);
        m.worldPosition = mid;
        m.transform.rotation = vector(0, yaw, 0);
        if (follow) follow.addChild(m);
        renderAfterFloor(m);
        this.beamParts.push(m);
      }
      if (sheath) {
        const m = boxModel('ionlancesheathbeam' + this.sp + '_' + muzzles.indexOf(mz), [16, 16, beamLen], sheath);
        m.worldPosition = mid;
        m.transform.rotation = vector(0, yaw, 0);
        if (follow) follow.addChild(m);
        renderAfterFloor(m);
        this.beamParts.push(m);
        const flash = sphereModel('ionlancemuzzle' + this.sp + '_' + muzzles.indexOf(mz), 15, sheath);
        flash.worldPosition = mz;
        if (follow) follow.addChild(flash);
        renderAfterFloor(flash);
        this.beamParts.push(flash);
      }
    }
    const last = hits.length ? posOf(hits[hits.length - 1].s) : undefined;
    if (last && sheath) {
      const impact = sphereModel('ionlanceimpact' + this.sp, 12, core ?? sheath);
      impact.worldPosition = last;
      if (follow) follow.addChild(impact);
      renderAfterFloor(impact);
      this.beamParts.push(impact);
    }
    const started = now();
    this.pBeamEnd = started + ION_LANCE_BEAM_MS;
    this.spawnBeamParticles(muzzles, beamLen, fx, fy, ION_LANCE_PARTICLE_MS);
    // Remember where the beam sits on the chassis, so while the beam is on we can
    // follow a turn or move and drop trail waves along its swept path.
    if (follow) follow.obj.updateWorldMatrix(true, false);
    const inv = follow ? new THREE.Matrix4().copy(follow.obj.matrixWorld).invert() : undefined;
    const muzzlesLocal = muzzles.map((mz) =>
      inv ? new THREE.Vector3(mz.x, mz.y, mz.z).applyMatrix4(inv) : new THREE.Vector3(mz.x, mz.y, mz.z),
    );
    const dirLocal = inv
      ? new THREE.Vector3(fx, 0, fy).transformDirection(inv)
      : new THREE.Vector3(fx, 0, fy);
    this.beamShot = {
      follow,
      muzzlesLocal,
      dirLocal,
      initialMuzzles: muzzles.map((mz) => vector(mz.x, mz.y, mz.z)),
      initialFx: fx,
      initialFy: fy,
      beamLen,
      waves: 1,
      lastWave: started,
      lastMuzzles: muzzles.map((mz) => vector(mz.x, mz.y, mz.z)),
      lastFx: fx,
      lastFy: fy,
    };
    playsound('laserhit', 255);
  }

  /** Where the beam is right now in the world as the chassis follows its turns. */
  private currentBeam(shot: IonBeamShot): { muzzles: LVector[]; fx: number; fy: number } | undefined {
    if (!shot.follow) {
      return { muzzles: shot.initialMuzzles, fx: shot.initialFx, fy: shot.initialFy };
    }
    shot.follow.obj.updateWorldMatrix(true, false);
    const m = shot.follow.obj.matrixWorld;
    const muzzles = shot.muzzlesLocal.map((p) => {
      const v = p.clone().applyMatrix4(m);
      return vector(v.x, v.y, v.z);
    });
    const d = shot.dirLocal.clone().transformDirection(m);
    const flat = Math.hypot(d.x, d.z);
    if (!(flat > 1e-6)) return undefined;
    return { muzzles, fx: d.x / flat, fy: d.z / flat };
  }

  /**
   * Ion motes along the whole beam: one burst emitter every stretch of beam, fixed in
   * the world where the beam was at that moment. Turning while the beam is on spawns
   * extra waves sideways and leaves the older particles behind, and once the beam is
   * off no more waves are born, so turning no longer drags the lingering cloud around.
   */
  private spawnBeamParticles(
    muzzles: LVector[],
    beamLen: number,
    fx: number,
    fy: number,
    lifeMs: number,
  ) {
    const texName = 'ionlanceglow' + this.sp;
    let tex = world().texture(texName);
    if (!tex) tex = world().newTexture(texName, sym('fromImageObject'), sparkGlow());
    if (!tex) return;
    const seq = ++ionParticleSeq;
    const perBeam = Math.max(3, Math.min(12, Math.ceil(beamLen / 120)));
    const px = -fy;
    const pz = fx;
    const models: Model[] = [];
    const resNames: string[] = [];
    for (let b = 0; b < muzzles.length; b++) {
      const mz = muzzles[b];
      for (let i = 0; i < perBeam; i++) {
        const t = (i + 0.5) / perBeam;
        const side = (Math.random() - 0.5) * 10;
        const at = vector(
          mz.x + fx * beamLen * t + px * side,
          mz.y + (Math.random() - 0.5) * 8,
          mz.z + fy * beamLen * t + pz * side,
        );
        const resName = `resionlanceparticle${this.sp}_${seq}_${b}_${i}`;
        const res = world().newModelResource(resName, sym('particle'));
        res.texture = tex;
        res.lifeTime = lifeMs;
        res.tweenMode = sym('age');
        res.colorRange.start = rgb(235, 255, 255);
        res.colorRange.end = rgb(50, 195, 255);
        res.sizeRange.start = 18;
        res.sizeRange.end = 1.5;
        res.blendRange.start = 90;
        res.blendRange.end = 0;
        res.emitter.mode = sym('burst');
        res.emitter.loop = false;
        res.emitter.direction = vector(0, 1, 0);
        res.emitter.angle = 180;
        res.emitter.distribution = sym('gaussian');
        res.emitter.path = new LList([]);
        res.emitter.pathStrength = 0;
        res.emitter.minSpeed = 18;
        res.emitter.maxSpeed = 90;
        res.emitter.numParticles = 4;
        res.drag = 6;
        res.gravity = vector(0, -18, 0);
        const m = world().newModel(`ionlanceparticle${this.sp}_${seq}_${b}_${i}`, res);
        m.worldPosition = at;
        models.push(m);
        resNames.push(resName);
      }
    }
    if (models.length) {
      this.particleBatches.push({
        models,
        resNames,
        pEnd: now() + lifeMs + 60,
      });
    }
  }

  prepareFrame() {
    const t = now();
    if (this.beamParts.length > 0 && t > this.pBeamEnd) {
      for (const m of this.beamParts) if (world().model(m.name)) world().deleteModel(m);
      this.beamParts = [];
    }
    // Keep the beam above floor textures even if a model rebuild reset its render order.
    for (const m of this.beamParts) {
      if (!world().model(m.name)) continue;
      m.sync();
      m.obj.traverse((o: any) => {
        if (o?.isMesh) o.renderOrder = 20;
      });
    }
    if (this.beamShot) {
      if (t > this.pBeamEnd) {
        this.beamShot = undefined;
      } else {
        const shot = this.beamShot;
        if (shot.waves < ION_LANCE_TRAIL_MAX_WAVES && t - shot.lastWave >= ION_LANCE_TRAIL_INTERVAL_MS) {
          const cur = this.currentBeam(shot);
          if (cur) {
            let shifted = cur.fx * shot.lastFx + cur.fy * shot.lastFy < 0.999;
            if (!shifted) {
              for (let i = 0; i < cur.muzzles.length; i++) {
                const a = cur.muzzles[i];
                const b = shot.lastMuzzles[i];
                if (!b || Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > ION_LANCE_TRAIL_SHIFT) {
                  shifted = true;
                  break;
                }
              }
            }
            if (shifted) {
              const life = Math.max(2000, this.pBeamEnd - t + 2000);
              this.spawnBeamParticles(cur.muzzles, shot.beamLen, cur.fx, cur.fy, life);
              shot.waves += 1;
              shot.lastWave = t;
              shot.lastMuzzles = cur.muzzles.map((a) => vector(a.x, a.y, a.z));
              shot.lastFx = cur.fx;
              shot.lastFy = cur.fy;
            }
          }
        }
      }
    }
    if (this.particleBatches.length > 0) {
      this.particleBatches = this.particleBatches.filter((batch) => {
        if (t <= batch.pEnd) return true;
        for (const m of batch.models) if (world().model(m.name)) world().deleteModel(m);
        for (const name of batch.resNames) if (world().modelResource(name)) world().deleteModelResource(name);
        return false;
      });
    }
  }
}

const SHIELD_DURATION = 20000;
// Starts 50% bigger than before so the shield still covers the robot at the
// smallest wave (70% of this radius).
const SHIELD_RADIUS = 660;
const SHIELD_CENTER_Y = 150;
const SHIELD_BLAST = 1050;
const SHIELD_DAMAGE = 45;
const SHIELD_WAVE_MS = 5000;
const SHIELD_SHRINK = 0.1;

type ShieldPoint = [number, number, number];

/** The 90 edges of a truncated icosahedron: hexagons joined into a sphere. */
function fractureShieldEdges(): [ShieldPoint, ShieldPoint][] {
  const phi = (1 + Math.sqrt(5)) / 2;
  const raw: ShieldPoint[] = [];
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      raw.push([0, a, b * phi], [a, b * phi, 0], [b * phi, 0, a]);
    }
  }
  const verts = raw.map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l] as ShieldPoint;
  });
  const dist = (p: ShieldPoint, q: ShieldPoint) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  let edgeLen = Infinity;
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) edgeLen = Math.min(edgeLen, dist(verts[i], verts[j]));
  }
  const adj: number[][] = verts.map(() => []);
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      if (Math.abs(dist(verts[i], verts[j]) - edgeLen) < 1e-6) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }
  const has = (a: number, b: number) => adj[a].includes(b);
  const keyOf = (v: number, u: number) => v * verts.length + u;
  const points = new Map<number, ShieldPoint>();
  const pointOf = (v: number, u: number): number => {
    const key = keyOf(v, u);
    if (!points.has(key)) {
      const p = [0, 1, 2].map((k) => (2 * verts[v][k] + verts[u][k]) / 3) as ShieldPoint;
      const l = Math.hypot(p[0], p[1], p[2]);
      points.set(key, [p[0] / l, p[1] / l, p[2] / l]);
    }
    return key;
  };
  const seen = new Set<string>();
  const edges: [ShieldPoint, ShieldPoint][] = [];
  const addEdge = (a: number, b: number) => {
    const key = a < b ? a + ':' + b : b + ':' + a;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([points.get(a)!, points.get(b)!]);
  };
  for (let a = 0; a < verts.length; a++) {
    for (let b = a + 1; b < verts.length; b++) {
      for (let c = b + 1; c < verts.length; c++) {
        if (!has(a, b) || !has(b, c) || !has(a, c)) continue;
        const seq = [pointOf(a, b), pointOf(b, a), pointOf(b, c), pointOf(c, b), pointOf(c, a), pointOf(a, c)];
        for (let i = 0; i < 6; i++) addEdge(seq[i], seq[(i + 1) % 6]);
      }
    }
  }
  return edges;
}

const SHIELD_EDGES = fractureShieldEdges();

/** 4. Fracture Ward: a one-charge control shield and blast. */
export class VapenV43 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 1;
  shield?: Group3D;
  field?: Model;
  shieldParts: Model[] = [];
  pStart = 0;
  pEnd = 0;

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  fire(buttondown: LValue) {
    if (!buttondown) return;
    if (this.amLeft <= 0) {
      playsound('noammo', 255);
      return;
    }
    const me = posOf(this.robotSp);
    if (!me) return;
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    const t = now();
    this.pStart = t;
    this.pEnd = t + SHIELD_DURATION;
    this.raiseShield(me);
    sendSprite(this.robotSp, 'ward', SHIELD_DURATION);

    // Blast the nearest enemy in range: 75 damage and a push away from us.
    let enemy: number | undefined;
    let best = SHIELD_BLAST;
    for (const s of robotList(this.robotSp)) {
      const q = posOf(s);
      if (!q) continue;
      const d = Math.hypot(q.x - me.x, q.z - me.z);
      if (d <= best) {
        best = d;
        enemy = s;
      }
    }
    if (enemy !== undefined) {
      const suffix = robotSuffix(this.robotSp);
      const core = world().model('proxyfracturecore' + suffix) ?? world().model('proxyfractureplate' + suffix);
      if (core) sendSprite(enemy, 'hopp', core.name, 55);
      sendSprite(enemy, 'damage', SHIELD_DAMAGE, sym('splitter'));
      const q = posOf(enemy);
      if (q) sendSprite(0, 'createSparkle', q);
    }
    sendSprite(0, 'createSparkle', me);
    sendSprite(0, 'createSparkle', me);
    playsound('hit_33', 255);
  }

  private raiseShield(me: LVector) {
    this.clearShield();
    const w = world();
    const line = glowShader('fracturewardhex' + this.sp, [90, 245, 255], 85);
    const shell = glowShader('fracturewardfield' + this.sp, [40, 210, 240], 14);
    if (!line) return;
    const g = w.newGroup('fractureshield' + this.sp);
    this.shield = g;
    const resName = 'resfracturewardhex' + this.sp;
    let res = w.modelResource(resName);
    if (!res) {
      res = w.newModelResource(resName, sym('box'));
      res.width = 8;
      res.height = 8;
      res.length = 100;
    }
    for (let i = 0; i < SHIELD_EDGES.length; i++) {
      const [a, b] = SHIELD_EDGES[i];
      const ax = a[0] * SHIELD_RADIUS;
      const ay = a[1] * SHIELD_RADIUS;
      const az = a[2] * SHIELD_RADIUS;
      const bx = b[0] * SHIELD_RADIUS;
      const by = b[1] * SHIELD_RADIUS;
      const bz = b[2] * SHIELD_RADIUS;
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.max(1, Math.hypot(dx, dy, dz));
      const name = 'fracturehex' + this.sp + '_' + i;
      if (w.model(name)) w.deleteModel(name);
      const m = w.newModel(name, res);
      m.shaderList[1] = line;
      m.transform.position = vector((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      m.transform.rotation = vector(
        -Math.asin(Math.max(-1, Math.min(1, dy / len))) / DEG,
        Math.atan2(dx, dz) / DEG,
        0,
      );
      m.transform.scale = vector(1, 1, (len * 1.08) / 100);
      m.parent = g;
      this.shieldParts.push(m);
    }
    if (shell) {
      const field = sphereModel('fracturefield' + this.sp, SHIELD_RADIUS * 0.97, shell);
      field.transform.position = vector(0, 0, 0);
      field.parent = g;
      this.field = field;
    }
    g.worldPosition = vector(me.x, me.y + SHIELD_CENTER_Y, me.z);
  }

  private clearShield() {
    const w = world();
    for (const m of this.shieldParts) if (w.model(m.name)) w.deleteModel(m.name);
    this.shieldParts = [];
    if (this.field && w.model(this.field.name)) w.deleteModel(this.field.name);
    this.field = undefined;
    if (this.shield && w.group(this.shield.name)) w.deleteGroup(this.shield);
    this.shield = undefined;
  }

  prepareFrame() {
    if (!this.shield) return;
    const p = posOf(this.robotSp);
    if (!p || now() >= this.pEnd || dead(this.robotSp)) {
      this.clearShield();
      return;
    }
    const t = (now() - this.pStart) / 1000;
    const wave = Math.min(3, Math.floor((now() - this.pStart) / SHIELD_WAVE_MS));
    const scale = 1 - SHIELD_SHRINK * wave;
    this.shield.worldPosition = vector(p.x, p.y + SHIELD_CENTER_Y, p.z);
    this.shield.transform.rotation = vector(0, t * 22, 0);
    this.shield.transform.scale = vector(scale, scale, scale);
    const sh = world().shader('fracturewardhex' + this.sp);
    if (sh) sh.blend = 72 + 18 * Math.abs(Math.sin(t * 5.5));
    const fsh = world().shader('fracturewardfield' + this.sp);
    if (fsh) fsh.blend = 12 + 6 * Math.abs(Math.sin(t * 3.2));
  }

  endSprite() {
    this.clearShield();
  }
}

/**
 * 5. Nano-Regen Cloud: a stationary nanobot rain that heals armour inside its radius
 * for 10 s. The cloud is many small particles that fall from above the robot to the
 * floor and loop, not one big blob. Healing checks the flat distance, so standing
 * under the cloud is in range even though the particles start high above.
 */
export class VapenV44 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 5;
  parts: Model[] = [];
  fall: { x: number; z: number; y: number; v: number; ph: number; size: number }[] = [];
  center?: LVector;
  pEnd = 0;
  pHeal = 0;
  pStart = 0;
  pLast = 0;

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  fire(buttondown: LValue) {
    if (!buttondown || this.center || this.amLeft <= 0) return;
    const p = posOf(this.robotSp);
    if (!p) return;
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    const sh = glowShader('nanocloud' + this.sp, [80, 255, 160], 70);
    if (!sh) return;
    // The robot group's y is the arena floor, not 0; anchor the cloud to it so the
    // nanobots rain all the way down to the ground.
    this.center = vector(p.x, p.y, p.z);
    this.parts = [];
    this.fall = [];
    const count = 120;
    const top = NANO_CLOUD_TOP;
    const radius = NANO_CLOUD_RADIUS;
    for (let i = 0; i < count; i++) {
      const size = i % 3 === 0 ? 14 : i % 3 === 1 ? 10 : 6;
      const m = boxModel('nanopart' + this.sp + '_' + i, [size, size, size], sh);
      // Golden-angle disk and height spread fills a cloud three times the old size,
      // from the floor up high above the robot.
      const a = i * 2.399963;
      const r = 20 + Math.sqrt((i + 0.5) / count) * radius;
      this.parts.push(m);
      this.fall.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        y: 4 + ((i * 0.618034) % 1) * (top - 4),
        v: 130 + (i % 6) * 40,
        ph: i * 1.7,
        size,
      });
    }
    this.pStart = now();
    this.pEnd = now() + 10000;
    this.pHeal = now();
    this.pLast = now();
    playsound('emp_sound', 255);
  }

  private clear() {
    for (const m of this.parts) if (world().model(m.name)) world().deleteModel(m.name);
    this.parts = [];
    this.fall = [];
    this.center = undefined;
  }

  prepareFrame() {
    const c = this.center;
    if (!c) return;
    if (now() > this.pEnd) {
      this.clear();
      return;
    }
    const t = (now() - this.pStart) / 1000;
    // Seconds since the last frame, kept short so a hitch cannot drop every particle.
    const dt = Math.min(0.1, Math.max(0.001, (now() - this.pLast) / 1000));
    this.pLast = now();
    for (let i = 0; i < this.parts.length; i++) {
      const d = this.fall[i];
      d.y -= d.v * dt;
      if (d.y < 2) {
        // Back to the top of the cloud, at a new spot across the whole disk.
        d.y = NANO_CLOUD_TOP - 45 + Math.random() * 40;
        const a = Math.random() * Math.PI * 2;
        const r = 20 + Math.sqrt(Math.random()) * NANO_CLOUD_RADIUS;
        d.x = Math.cos(a) * r;
        d.z = Math.sin(a) * r;
      }
      const sway = 10 + d.size;
      this.parts[i].worldPosition = vector(
        c.x + d.x + Math.sin(t * 2.2 + d.ph) * sway,
        c.y + d.y,
        c.z + d.z + Math.cos(t * 1.9 + d.ph) * sway,
      );
    }
    if (now() >= this.pHeal) {
      this.pHeal = now() + 2000;
      for (const s of ROBOTS) {
        const q = posOf(s);
        // Flat distance: the cloud is tall, so its height must not count.
        if (q && !dead(s) && Math.hypot(q.x - c.x, q.z - c.z) < 300) {
          sendSprite(s, 'repair', 10);
          sendSprite(0, 'createSparkle', q);
        }
      }
    }
  }
}

/** 6. Phase Step: five 0.3 s invulnerable blinks two robot lengths forward. */
export class VapenV45 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 5;

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  fire(buttondown: LValue) {
    if (!buttondown) return;
    if (this.amLeft <= 0) {
      playsound('noammo', 255);
      return;
    }
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    const p = posOf(this.robotSp);
    if (p) {
      sendSprite(0, 'createSparkle', p);
      sendSprite(0, 'createSparkle', p);
    }
    sendSprite(this.robotSp, 'phaseStep', 300);
    playsound('emp_sound', 255);
  }

  prepareFrame() {
    /* one instantaneous blink */
  }
}

/** 7. Sticky EMP Slug: a slow adhesive round that stuns on contact or as a trap. */
export class VapenV46 {
  robotNumber: number;
  robotSp: number;
  robot2Sp: number;
  weaponNumber: number;
  sp: number;
  amLeft = 3;
  state: LSymbol = sym('idle');
  slug?: Model;
  dirX = 0;
  dirZ = 0;
  travelled = 0;
  slugY = 0;
  pDet = 0;
  targetSp?: number;
  effects: { target: number; pRelease: number }[] = [];

  constructor(sp0: number, rn: number, rsp: number, n: number) {
    this.sp = sp0;
    this.robotNumber = rn;
    this.robotSp = rsp;
    this.robot2Sp = rsp === 10 ? 20 : 10;
    this.weaponNumber = n;
    showAmmo(rn, n, this.amLeft);
  }

  fire(buttondown: LValue) {
    if (!buttondown) return;
    // A second press while a slug is in the air, stuck or waiting as a trap
    // detonates it at once; the weapon is then free to fire another.
    if (this.state !== sym('idle')) {
      this.detonate();
      return;
    }
    if (this.amLeft <= 0) {
      playsound('noammo', 255);
      return;
    }
    const p = posOf(this.robotSp);
    if (!p) return;
    this.amLeft -= 1;
    showAmmo(this.robotNumber, this.weaponNumber, this.amLeft);
    const [hx, hy] = heading(this.robotSp);
    const back = firesBackward(this.robotSp, this.weaponNumber);
    const fx = back ? -hx : hx;
    const fy = back ? -hy : hy;
    this.dirX = fx;
    this.dirZ = fy;
    this.travelled = 0;
    this.targetSp = undefined;
    // The robot group sits at floor height; travel at body height, not at y = 40
    // far above the arena floor. The model's fire point, when set, starts the slug.
    const fp = weaponFirePoint('empslug', robotSuffix(this.robotSp));
    this.slugY = fp ? fp.y : p.y + 60;
    const sh = glowShader('empslug' + this.sp, [230, 190, 40], 100);
    if (!sh) return;
    this.slug = boxModel('empslug' + this.sp, [16, 16, 26], sh);
    this.slug.worldPosition = fp ? vector(fp.x, fp.y, fp.z) : vector(p.x + fx * 130, this.slugY, p.z + fy * 130);
    this.slug.transform.rotation = vector(0, Math.atan2(fx, fy) / DEG, 0);
    this.state = sym('fly');
    playsound('placenail', 255);
  }

  private flatDist(a: LVector, b: LVector): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  /** Nearest live enemy within radius of a world point (flat distance). */
  private enemyNear(at: LVector, radius: number): number | undefined {
    let best: number | undefined;
    let bestDist = radius;
    for (const s of robotList(this.robotSp)) {
      const q = posOf(s);
      if (!q) continue;
      const d = this.flatDist(q, at);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  private applyEmp(target: number) {
    // A slug scrambles the target's controls and disables its weapons together.
    sendSprite(target, 'emp', sym('scr'));
    const release = now() + 3000 + Math.random() * 2000;
    const active = this.effects.find((e) => e.target === target);
    if (active) active.pRelease = release;
    else this.effects.push({ target, pRelease: release });
  }

  private burst(at: LVector) {
    sendSprite(0, 'createSparkle', at);
    sendSprite(0, 'createSparkle', at);
    playsound('emp_sound', 255);
  }

  /** Detonate the live slug, wherever it is, and apply the EMP to a robot inside the blast. */
  private detonate() {
    const m = this.slug;
    if (!m) {
      this.state = sym('idle');
      return;
    }
    const at = m.worldPosition;
    this.burst(at);
    const target = this.enemyNear(at, 420);
    if (target !== undefined) this.applyEmp(target);
    if (world().model(m.name)) world().deleteModel(m.name);
    this.slug = undefined;
    this.targetSp = undefined;
    this.state = sym('idle');
  }

  prepareFrame() {
    // End each 3-5 s stun a little after it was applied.
    if (this.effects.length) {
      for (const e of this.effects) if (now() >= e.pRelease) sendSprite(e.target, 'noemp');
      this.effects = this.effects.filter((e) => now() < e.pRelease);
    }
    const m = this.slug;
    if (!m) return;
    const p = m.worldPosition;
    if (this.state === sym('fly')) {
      const step = 16;
      const nx = p.x + this.dirX * step;
      const nz = p.z + this.dirZ * step;
      m.worldPosition = vector(nx, this.slugY, nz);
      this.travelled += step;
      const at = vector(nx, this.slugY, nz);
      const hit = this.enemyNear(at, 360);
      if (hit !== undefined) {
        this.targetSp = hit;
        this.state = sym('stuck');
        this.pDet = now() + 1500;
      } else if (this.travelled > 2400) {
        this.state = sym('trap');
      }
    } else if (this.state === sym('trap')) {
      const near = this.enemyNear(p, 420);
      if (near !== undefined) {
        this.targetSp = near;
        this.detonate();
      }
    } else if (this.state === sym('stuck')) {
      if (this.targetSp !== undefined) {
        const q = posOf(this.targetSp);
        if (q) m.worldPosition = vector(q.x, this.slugY, q.z);
      }
      if (now() >= this.pDet) this.detonate();
    }
  }
}

