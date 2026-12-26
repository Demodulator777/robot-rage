// A robot: its 3D model, assembled from parts as the shared cast's BuildRobot does,
// and its driving, translated from the arena's "robot behavior". The behavior runs
// once per 20 fps game tick, exactly as the original's prepareFrame did.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadWeaponOverrides, applyWeaponOverrides } from './weapon-textures';
import { intersects, MapSprite } from './collision';
import { currentMap } from './custommap';
const query = new URLSearchParams(location.search);
import { FENCE_OFFSET, FENCE_WIDTH, insideRotatedRect } from './mapdata';
import { LightRig, makeDirectorMaterial } from './director/s3d/material';
import { parts } from './parts';
import { setting } from './settings';
import type { W3dMember } from './director/s3d/w3d';

// Bonuses from the racing shop parts installed in the selected racing setup.
let racePartBonuses = { grip: 0, turn: 0, speed: 0 };

export function setRacePartBonuses(b: { grip?: number; turn?: number; speed?: number } | null | undefined) {
  racePartBonuses = { grip: Number(b?.grip) || 0, turn: Number(b?.turn) || 0, speed: Number(b?.speed) || 0 };
}

// Racing wings/bargeboards equipped for the current race (shop part ids, or null/empty when none).
let raceWings: { frontWing?: string; rearWing?: string; bargeboard?: string } | null = null;

export function setRaceWings(w: { frontWing?: string; rearWing?: string; bargeboard?: string } | null) {
  raceWings = w && (w.frontWing || w.rearWing || w.bargeboard) ? w : null;
}

export function getRaceWings() {
  return raceWings;
}

// Racing chassis GLB equipped for the current race (shop part id, or null/empty when none).
let raceChassis: string | null = null;

export function setRaceChassis(w: string | null | undefined) {
  raceChassis = w && String(w).trim() ? String(w).trim() : null;
}

export function getRaceChassis() {
  return raceChassis;
}

const WING_FILES: Record<string, string> = {
  frontWing: 'frontwing.glb',
  rearWing: 'rearwing.glb',
  bargeboard: 'bargeboards.glb',
};

const wingTemplates = new Map<string, Promise<THREE.Group | null>>();
const wingLoader = new GLTFLoader();

function loadWingTemplate(file: string): Promise<THREE.Group | null> {
  if (wingTemplates.has(file)) return wingTemplates.get(file)!;
  const p = new Promise<THREE.Group | null>((resolve) => {
    wingLoader.load(
      `/weapon-models/${file}`,
      (gltf) => {
        // The arena renders Director materials with its own lighting uniforms; three.js
        // lights are not present, so a MeshStandardMaterial (the GLB default) stays
        // black. Use an unlit material so the edited textures always show.
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const replaced = mats.map((m) => {
            const mat = m as THREE.MeshStandardMaterial | undefined;
            const basic = new THREE.MeshBasicMaterial({ color: mat?.color?.clone?.() ?? 0xffffff, map: mat?.map ?? null });
            basic.name = mat?.name ?? '';
            basic.side = mat?.side ?? THREE.FrontSide;
            basic.transparent = mat?.transparent ?? false;
            basic.opacity = mat?.opacity ?? 1;
            basic.needsUpdate = true;
            return basic;
          });
          mesh.material = Array.isArray(mesh.material) ? replaced : replaced[0];
        });
        resolve(gltf.scene);
      },
      undefined,
      () => resolve(null),
    );
  });
  wingTemplates.set(file, p);
  return p;
}

/** Attach the equipped racing wings (GLBs) to a robot group. Racing mode only. */
export async function attachRacingWings(robotGroup: any) {
  const wings = raceWings;
  if (!wings) return;
  const obj = (robotGroup && (robotGroup.obj ?? robotGroup)) as THREE.Object3D | undefined;
  if (!obj) return;
  for (const slot of ['frontWing', 'rearWing', 'bargeboard'] as const) {
    if (!wings[slot]) continue;
    const file = WING_FILES[slot];
    // Remove any previously attached copies for this slot (including mirrored bargeboard).
    for (let i = obj.children.length - 1; i >= 0; i--) {
      const c = obj.children[i];
      if (c.name === `rr_${slot}` || c.name.startsWith(`rr_${slot}_`)) obj.remove(c);
    }
    const template = await loadWingTemplate(file);
    if (!template) continue;
    const key = file.replace('.glb', '');
    const ov = await loadWeaponOverrides().catch(() => ({} as any));
    const clone = template.clone(true);
    clone.name = `rr_${slot}`;
    try { applyWeaponOverrides(clone, key, ov); } catch { /* ignore */ }
    obj.add(clone);
    // Mirror one bargeboard to the other side so the GLB only stores a single side.
    if (slot === 'bargeboard') {
      const clone2 = template.clone(true);
      clone2.name = `rr_${slot}_mirror`;
      try { applyWeaponOverrides(clone2, key, ov); } catch { /* ignore */ }
      const mirror = new THREE.Group();
      mirror.name = `rr_${slot}_mirrored`;
      mirror.scale.x = -1;
      mirror.add(clone2);
      obj.add(mirror);
    }
  }
}

const CHASSIS_FILE = 'racingchassi.glb';
const chassisTemplates = new Map<string, Promise<THREE.Group | null>>();
const chassisLoader = new GLTFLoader();

function loadChassisTemplate(): Promise<THREE.Group | null> {
  if (chassisTemplates.has(CHASSIS_FILE)) return chassisTemplates.get(CHASSIS_FILE)!;
  const p = new Promise<THREE.Group | null>((resolve) => {
    chassisLoader.load(
      `/weapon-models/${CHASSIS_FILE}`,
      (gltf) => {
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const replaced = mats.map((m) => {
            const mat = m as THREE.MeshStandardMaterial | undefined;
            const basic = new THREE.MeshBasicMaterial({ color: mat?.color?.clone?.() ?? 0xffffff, map: mat?.map ?? null });
            basic.name = mat?.name ?? '';
            basic.side = mat?.side ?? THREE.FrontSide;
            basic.transparent = mat?.transparent ?? false;
            basic.opacity = mat?.opacity ?? 1;
            basic.needsUpdate = true;
            return basic;
          });
          mesh.material = Array.isArray(mesh.material) ? replaced : replaced[0];
        });
        resolve(gltf.scene);
      },
      undefined,
      () => resolve(null),
    );
  });
  chassisTemplates.set(CHASSIS_FILE, p);
  return p;
}

/** Attach the equipped racing chassis (GLB) to a robot group. Racing mode only. */
export async function attachRacingChassis(robotGroup: any) {
  if (!raceChassis) return;
  const obj = (robotGroup && (robotGroup.obj ?? robotGroup)) as THREE.Object3D | undefined;
  if (!obj) return;
  for (let i = obj.children.length - 1; i >= 0; i--) {
    const c = obj.children[i];
    if (c.name === 'rr_racingChassis' || c.name.startsWith('rr_racingChassis_')) obj.remove(c);
  }
  const template = await loadChassisTemplate();
  if (!template) return;
  // Visually hide the robot's original chassis ("Ram ...") so it does not overlap
  // the racing chassis GLB that replaces it.
  for (const c of obj.children) {
    const nm = String(c?.name ?? '').toLowerCase();
    if (nm.startsWith('ram')) {
      c.visible = false;
    }
  }
  const ov = await loadWeaponOverrides().catch(() => ({} as any));
  const clone = template.clone(true);
  clone.name = 'rr_racingChassis';
  try { applyWeaponOverrides(clone, 'racingchassi', ov); } catch { /* ignore */ }
  obj.add(clone);
}

/** A robot's parts, as in the game's robotDescription property list. */
export interface RobotDescription {
  ram: string[];
  torn: string[];
  hjul: string[];
  motor: string[];
  batteri: string[];
  vapen: string[];
  wpnPos: string[];
  special: string[];
  ammunition: string[];
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Director's transform.rotation = vector(rx, ry, rz): R = Rz * Ry * Rx, in degrees. */
export function directorEuler(rx: number, ry: number, rz: number): THREE.Euler {
  return new THREE.Euler(rad(rx), rad(ry), rad(rz), 'ZYX');
}

export interface RobotModel {
  /** "rotGRP": placed in the world and turned to the robot's heading. */
  rotGroup: THREE.Group;
  /** "robot1": the parts, scaled 2x, tilted when the robot jumps or tips. */
  botGroup: THREE.Group;
  /** Installed models by lower-case name with the robot's suffix ("litethjulhf1"). */
  models: Map<string, THREE.Group>;
}

/** A floater hover pod: dark chrome body, glowing rails and ring, dust falling below. */
function floaterPod(): THREE.Group {
  const g = new THREE.Group();
  // Flat colours: the demo's world lighting leaves metal surfaces black, as in the game's
  // dark arena. The game itself shades the same shapes with its own shaders.
  const metal = new THREE.MeshBasicMaterial({ color: 0x3d4f66 });
  const dark = new THREE.MeshBasicMaterial({ color: 0x1b2430 });
  const trim = new THREE.MeshBasicMaterial({ color: 0x5d7691 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x2ff0ff });
  const hot = new THREE.MeshBasicMaterial({ color: 0xdaffff });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rad(rx), rad(ry), 0);
    g.add(m);
  };
  // Faceted body: a metal shell over a dark skirt, with a raised plated top.
  add(new THREE.BoxGeometry(42, 14, 58), metal, 0, 0, 0);
  add(new THREE.BoxGeometry(34, 8, 46), dark, 0, -10, 0);
  add(new THREE.BoxGeometry(28, 5, 40), trim, 0, 9, 0);
  // Thin light strips along the top and bottom edges (not slabs).
  for (const y of [5.5, -5.5]) {
    add(new THREE.BoxGeometry(2.5, 2.5, 54), glow, -20.5, y, 0);
    add(new THREE.BoxGeometry(2.5, 2.5, 54), glow, 20.5, y, 0);
  }
  // A bright bar at the front and two swept fins at the back.
  add(new THREE.BoxGeometry(24, 2.5, 2.5), glow, 0, 1, -29);
  add(new THREE.BoxGeometry(5, 9, 18), trim, -15, 2, 29, 0, 28);
  add(new THREE.BoxGeometry(5, 9, 18), trim, 15, 2, 29, 0, -28);
  add(new THREE.CylinderGeometry(21, 24, 5, 20), glow, 0, -15, 0);
  add(new THREE.SphereGeometry(8, 16, 12), hot, 0, -17, 0);

  // Falling dust: points moved in the shader, so the pod holds itself up.
  const n = 34;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 16;
    pos.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      attribute float aSeed;
      uniform float uTime;
      varying float vA;
      void main() {
        float t = fract(uTime * 0.6 + aSeed);
        vec3 p = position;
        p.y -= 38.0 * t;
        p.x += sin((uTime + aSeed * 6.0) * 2.0) * 3.0;
        p.z += cos((uTime + aSeed * 5.0) * 1.7) * 3.0;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (20.0 * (1.0 - t) + 2.0) * (280.0 / max(1.0, -mv.z));
        gl_Position = projectionMatrix * mv;
        vA = 1.0 - t;
      }`,
    fragmentShader: `
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(0.55, 0.92, 1.0, vA * vA * (1.0 - d * 2.0));
      }`,
  });
  const dust = new THREE.Points(geo, mat);
  dust.position.y = -22;
  dust.frustumCulled = false;
  dust.onBeforeRender = () => {
    mat.uniforms.uTime.value = performance.now() / 1000;
  };
  g.add(dust);
  return g;
}

/** BuildRobot: clone each part's models from the chassis member into a group. */
export function buildRobot(src: W3dMember, rd: RobotDescription, suffix: string): RobotModel {
  const botGroup = new THREE.Group();
  botGroup.name = `robot${suffix}`;
  const rotGroup = new THREE.Group();
  rotGroup.name = `rotGRP${suffix}`;
  rotGroup.add(botGroup);
  const models = new Map<string, THREE.Group>();

  const install = (partId: string, u?: string) => {
    const part = parts[partId];
    for (const name of part?.model ?? []) {
      const node = src.node(name);
      // Floaters have no model in the robot members: four hover pods instead.
      if (!node && name.startsWith('floater')) {
        const i = Number(name.slice(-1)) || 1;
        const key = `${name}${suffix}`.toLowerCase();
        if (!models.has(key)) {
          const g = floaterPod();
          g.name = `${name}${suffix}`;
          const spots: [number, number, number][] = [[-112, 30, -66], [112, 30, -66], [-112, 30, 92], [112, 30, 92]];
          const [x, y, z] = spots[(i - 1) % 4];
          g.position.set(x, y, z);
          botGroup.add(g);
          models.set(key, g);
        }
        continue;
      }
      if (!node || models.has(`${name}${suffix}`.toLowerCase())) continue;
      const g = src.build(node.name);
      g.name = `${node.name}${suffix}`;
      const m = src.worldMatrix(node.name);
      // Weapons mounted at the back are turned round in the parent's space.
      if (u === 'b') m.premultiply(new THREE.Matrix4().makeRotationY(Math.PI));
      m.decompose(g.position, g.quaternion, g.scale);
      if (part.namn === 'mini-gun') {
        for (const c of g.children) if (c.name.toLowerCase().includes('flame')) c.visible = false;
      }
      botGroup.add(g);
      models.set(g.name.toLowerCase(), g);
    }
  };

  for (const [key, list] of Object.entries(rd) as [keyof RobotDescription, string[]][]) {
    if (key === 'wpnPos') continue;
    for (const e of list) {
      const plats = rd.vapen.indexOf(e);
      install(e, plats >= 0 ? rd.wpnPos[plats] : undefined);
    }
  }
  botGroup.scale.setScalar(2);
  return { rotGroup, botGroup, models };
}

/** The wheel behaviors ("wheel h1".."wheel h5"): grip, turning, and which models spin. */
export class Wheels {
  readonly turnRadius: number;
  readonly slip: number;
  private readonly spin: THREE.Group[] = [];

  constructor(rd: RobotDescription, model: RobotModel, suffix: string) {
    const id = rd.hjul[0];
    const table: Record<string, [number, number, number]> = {
      // turnRadius, slip, models spun
      h1: [5.8, 0.95, 0], // h1 spins its wheels only on frame 10 (matches), never in Training
      h2: [2.5, 0.9, 4],
      h3: [1.5, 0.5, 6],
      h4: [3.6, 0.93, 4],
      h5: [3.4, 0.8, 6],
      h6: [1.8, 0, 0],
    };
    const [turnRadius, slip, n] = table[id] ?? [2.5, 0.9, 0];
    this.turnRadius = turnRadius;
    this.slip = slip;
    const list = (parts[id]?.model ?? [])
      .map((m) => model.models.get(`${m}${suffix}`.toLowerCase()))
      .filter((g): g is THREE.Group => !!g);
    this.spin = list.slice(0, n);
  }

  /** exitFrame: roll the wheels by the robot's speed. */
  exitFrame(speed: number, dx: number, dy: number) {
    const k = 2 * speed + 0.5 * Math.abs(dx) + 0.5 * Math.abs(dy);
    for (const g of this.spin) g.rotateX(rad(k));
  }
}

export interface MapSprites {
  robot: MapSprite;
  /** Collision maps, one per direction: 15 (-x), 16 (+x), 17 (-y), 18 (+y). */
  walls: [MapSprite, MapSprite, MapSprite, MapSprite];
  /** Fence lines 25 (-x) and 26 (+x). */
  fences: [MapSprite, MapSprite];
  firepit: MapSprite;
  pit: MapSprite;
}

/**
 * The arena's floor for this map: a robot that leaves it falls. custommap.ts sets it from
 * the map (the arena's own floor, or the area the map extends it to).
 */
let fallBounds = { left: 820, top: -200, right: 1580, bottom: 600 };
/** The map's floor rects (rotatable floor pieces): a robot off all of them falls. */
let fallFloor: { left: number; top: number; right: number; bottom: number; rotation?: number }[] | null = null;

export function setFallBounds(rect: { left: number; top: number; right: number; bottom: number }) {
  fallBounds = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

export function setFallFloor(rects: { left: number; top: number; right: number; bottom: number; rotation?: number }[] | null) {
  fallFloor = rects ? rects.map((r) => ({ ...r })) : null;
}

/** The floor the current map's robots may drive on; extended maps move it outward. */
export function getFallBounds() {
  return fallBounds;
}

/** Whether a map point is on the drivable floor (base rect plus floor pieces). */
export function isOnMapFloor(h: number, v: number): boolean {
  if (fallFloor) return fallFloor.some((r) => insideRotatedRect(r, h, v));
  return !(h < fallBounds.left || h > fallBounds.right || v < fallBounds.top || v > fallBounds.bottom);
}

export type RobotState = 'init' | 'move' | 'battery' | 'broken' | 'stop' | 'tip' | 'fall';

export interface RobotEvents {
  sound(name: string, volume: number): void;
  fire(on: boolean): void;
  gameOver(): void;
}

/** A pose snapshot for drawing between ticks. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  angle: number;
  anglex: number;
  anglez: number;
}

/** The arena's "robot behavior", for the player's robot in Training (sprite 10). */
export class RobotBehavior {
  state: RobotState = 'init';
  x = 0;
  y = 0;
  z = 0;
  dx = 0;
  dy = 0;
  dz = 0;
  dt = 2;
  speed = 0;
  angle = 0;
  anglex = 0;
  anglez = 0;
  dangle = 0;
  torque = 0;
  fart = 0;
  grav = 0.5;
  dir = 1;
  lastx = 0;
  lasty = 0;
  lastangle = 0;
  wasTouching: boolean[] = [false, false, false, false];
  acceleration = 0.6;
  slip = 0.9;
  friction = 0.95;
  turnRadius = 2.5;
  battkonst = 1;
  motorkonst = 0;
  vikt = 0;
  energy = 100;
  pansar = 0;
  maxPansar = 0;
  keymap = '00000000';
  lastKeymap = '00000000';
  private keyQueue: { keymap: string; time: number }[] = [];
  private pFireTime = 0;
  private pFire = 0;
  counter = 0;

  constructor(
    readonly rd: RobotDescription,
    pansar: number,
    readonly sprites: MapSprites,
    readonly wheels: Wheels,
    readonly events: RobotEvents,
    readonly now: () => number,
  ) {
    this.pansar = pansar;
    this.maxPansar = pansar;
  }

  pose(): Pose {
    return { x: this.x, y: this.y, z: this.z, angle: this.angle, anglex: this.anglex, anglez: this.anglez };
  }

  initRobot() {
    this.z = -530;
    this.dx = this.dy = this.dz = 0;
    this.dt = 2;
    this.speed = 0;
    this.fart = 0;
    this.anglex = 0;
    this.anglez = 0;
    this.acceleration = 0.6;
    this.slip = this.wheels.slip;
    this.friction = 0.95;
    this.turnRadius = this.wheels.turnRadius;
    this.dangle = 0;
    this.torque = 0;
    this.counter = 0;
    this.pFireTime = this.now();
    this.keymap = '00000000';
    this.lastKeymap = this.keymap;
    // Sprite 10 is robot 1, starting in the +x/+y corner facing -y.
    this.x = 1200;
    this.y = 1200;
    this.angle = 270;
    this.energy = 100;
    this.vikt = usedWeight(this.rd, this.maxPansar);
    const kw = maxSpeed(this.vikt, this.rd.motor[0]);
    this.friction = (0.935 + 0.09 * kw) * this.friction;
    let battpart = 0;
    for (const b of this.rd.batteri) battpart += b === 'b1' ? 2 : b === 'b2' ? 4 : b === 'b3' ? 8 : 0;
    this.battkonst = 5.0 / battpart;
    const ram = this.rd.ram[0];
    this.battkonst *= ram === 'r1' ? 0.7 : ram === 'r2' ? 1.2 : ram === 'r3' ? 1.7 : 1;
    this.motorkonst = 0.001 * (parts[this.rd.motor[0]]?.kwh ?? 0);
    // Race part bonuses apply only in an actual race, not in Training or other maps.
    const inRace = query.get('mode') === 'race' || (setting('gameMode') === 'race' && !!currentMap()?.racetrack);
    if (inRace) {
      this.friction *= 1 + 0.02 * racePartBonuses.grip;
      this.motorkonst *= 1 + 0.05 * racePartBonuses.speed;
    }
    this.keyQueue = [];
    this.state = 'move';
  }

  spendEnergy(amount: number) {
    this.energy -= amount * this.battkonst;
    if (this.energy < 0) {
      this.energy = 0;
      this.state = 'battery';
    }
  }

  /** The frame script hands over the keys whenever they change. */
  keyPressed(map: string, tdelay = 0) {
    if (this.state === 'move' || this.state === 'battery') {
      this.keyQueue.push({ keymap: map, time: this.now() + tdelay });
    }
  }

  private checkKeyQueue() {
    if (this.keyQueue.length > 0 && this.now() > this.keyQueue[0].time) {
      const q = this.keyQueue.shift()!;
      this.lastKeymap = this.keymap;
      this.keymap = q.keymap;
    }
  }

  private bounce(axis: 'x' | 'y', sign: number, k: number, speedK: number, other: number) {
    // Back to the last position, bounce off, and pick up a spin from the speed.
    console.log('bounce', axis, this.wasTouching, this.dx, this.dy);
    if (axis === 'x') this.dx = sign * 0.8 * Math.abs(this.dx);
    else this.dy = sign * 0.8 * Math.abs(this.dy);
    this.x = this.lastx;
    this.y = this.lasty;
    this.angle = this.lastangle;
    this.torque = 0.1 * Math.abs(this.speed) * (2 - 4 * other);
    this.speed = speedK * this.speed;
    return k;
  }

  handleMove() {
    const sp = this.sprites.robot;
    const ht = 1;
    let krock = 0;
    if (this.state !== 'fall' && this.state !== 'stop') {
      if (!isOnMapFloor(sp.locH, sp.locV)) {
        this.fall();
      }
    }
    const [w15, w16, w17, w18] = this.sprites.walls;
    const [f25, f26] = this.sprites.fences;
    if (krock === 0 && intersects(sp, f25) && this.dx < 0) krock = this.bounce('x', 1, 2, -0.5, +(this.dy > 0));
    if (krock === 0 && intersects(sp, f26) && this.dx > 0) krock = this.bounce('x', -1, 2, -0.5, +(this.dy < 0));
    if (krock === 0 && !this.wasTouching[0] && intersects(sp, w15) && this.dx < 0) krock = this.bounce('x', 1, 1, -0.6, +(this.dy > 0));
    if (krock === 0 && !this.wasTouching[1] && intersects(sp, w16) && this.dx > 0) krock = this.bounce('x', -1, 1, -0.6, +(this.dy < 0));
    if (krock === 0 && !this.wasTouching[2] && intersects(sp, w17) && this.dy < 0) krock = this.bounce('y', 1, 1, -0.6, +(this.dx < 0));
    if (krock === 0 && !this.wasTouching[3] && intersects(sp, w18) && this.dy > 0) krock = this.bounce('y', -1, 1, -0.6, +(this.dx > 0));

    // Rotated fences are not represented by the vertical fence bitmaps, so test them
    // directly here. Non-rotated fences keep using the bitmaps above.
    const cmap = currentMap();
    if (cmap?.fences?.length) {
      const r = 16.5;
      const dH = this.dx * 0.25;
      const dV = this.dy * 0.25;
      for (const f of cmap.fences) {
        if (!f.rotation) continue;
        const rad = (f.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const cx = f.h;
        const cy = (f.top + f.bottom) / 2;
        const halfLen = (f.bottom - f.top) / 2;
        const width = f.width ?? FENCE_OFFSET * 2;
        for (const side of [-1, 1]) {
          const off = side * width / 2;
          const ax = cx + (off * cos - (-halfLen) * sin);
          const ay = cy + (off * sin + (-halfLen) * cos);
          const bx = cx + (off * cos - halfLen * sin);
          const by = cy + (off * sin + halfLen * cos);
          const nx = side * cos;
          const ny = side * sin;
          const pxv = sp.locH - ax;
          const pyv = sp.locV - ay;
          const dxs = bx - ax;
          const dys = by - ay;
          const segLenSq = dxs * dxs + dys * dys;
          let t = segLenSq > 0 ? (pxv * dxs + pyv * dys) / segLenSq : 0;
          t = Math.max(0, Math.min(1, t));
          const closestX = ax + t * dxs;
          const closestY = ay + t * dys;
          const dist = Math.hypot(sp.locH - closestX, sp.locV - closestY);
          if (dist > r + FENCE_WIDTH / 2) continue;
          const signedDist = (sp.locH - cx) * nx + (sp.locV - cy) * ny - off;
          const velDot = dH * nx + dV * ny;
          if (signedDist * velDot >= 0) continue;
          this.x = this.lastx;
          this.y = this.lasty;
          const dot = dH * nx + dV * ny;
          const newDH = dH - 2 * dot * nx;
          const newDV = dV - 2 * dot * ny;
          this.dx = newDH * 4;
          this.dy = newDV * 4;
          this.speed *= -0.5;
          krock = 2;
        }
      }
    }
    if (krock === 1) this.events.sound('regular_krock', 255);
    if (krock === 2) this.events.sound('fence_krock', 255);

    this.x += this.dx;
    this.y += this.dy;
    this.z += this.dz;
    if (this.z < -530) {
      this.z = -530;
      this.dz = 0;
    }
    if (this.state !== 'battery') {
      const k = this.keymap;
      if (k[0] === '1') {
        this.dangle -= (this.turnRadius * this.dt) / 6;
        if (this.dangle < -this.turnRadius * this.dt) this.dangle = -this.turnRadius * this.dt;
        this.angle += ht * this.dangle * (1.0 + Math.abs(this.speed) / 20);
        this.speed = 0.96 * (this.speed + 0.2);
      }
      if (k[1] === '1') {
        this.dangle += (this.turnRadius * this.dt) / 6;
        if (this.dangle > this.turnRadius * this.dt) this.dangle = this.turnRadius * this.dt;
        this.angle += ht * this.dangle * (1.0 + Math.abs(this.speed) / 20);
        this.speed = 0.96 * (this.speed + 0.2);
      }
      this.dangle *= 0.7;
      this.angle += this.torque;
      this.torque *= 0.94;
      if (k[2] === '1') {
        this.speed += this.acceleration * this.dt;
        this.spendEnergy(this.motorkonst * this.battkonst);
      }
      if (k[3] === '1') {
        this.speed -= this.acceleration * this.dt;
        this.spendEnergy(this.motorkonst * this.battkonst);
      }
    }
    if (this.angle < 0) this.angle += 360;
    if (this.angle > 360) this.angle -= 360;
    this.dx = this.slip * this.dx + (1 - this.slip) * this.speed * Math.cos(rad(this.angle));
    this.dy = this.slip * this.dy + (1 - this.slip) * this.speed * Math.sin(rad(this.angle));
    this.fart = Math.sqrt(this.dx * this.dx + this.dy * this.dy);
    this.speed *= this.friction;
    // VectorToPoint: the hidden map is a quarter of the world's scale.
    sp.setLoc(1200 + 0.25 * this.x, 200 + 0.25 * this.y);
    sp.rotation = this.angle;

    const pit = this.sprites.firepit;
    if (intersects(sp, pit)) {
      if (this.now() > this.pFireTime + 550) {
        this.pFire = 1;
        this.events.sound('flamethrow', 50 + 1 + Math.floor(Math.random() * 155));
        this.events.fire(true);
        if (Math.abs(sp.locH - pit.locH) + Math.abs(sp.locV - pit.locV) < 40) this.damage(7);
        this.pFireTime = this.now();
      }
    } else if (this.pFire === 1) {
      this.events.fire(false);
      this.pFire = 0;
    }
    if (this.anglex !== 0) this.anglex = 0;
    if (this.anglez !== 0) this.anglez = 0;
  }

  damage(amount: number) {
    this.pansar = Math.max(0, this.pansar - amount);
    if (this.pansar <= 0) {
      this.makeLoser();
      this.state = 'broken';
    }
  }

  tip() {
    const pit = this.sprites.pit;
    this.dx = 0.45 * (pit.locH - this.sprites.robot.locH);
    this.dy = 0.45 * (pit.locV - this.sprites.robot.locV);
    this.dz = 0;
    this.state = 'tip';
  }

  fall() {
    this.state = 'fall';
    this.grav = 0.5;
    this.dir = this.dx > 0 ? 1 : -1;
    this.sprites.robot.locV = -1000;
  }

  private handleTip() {
    this.x += this.dx * this.dt;
    this.y += this.dy * this.dt;
    this.dx *= 0.8;
    this.dy *= 0.8;
    this.z += this.dz * this.dt;
    this.anglex += 5.0;
    this.dz -= 1.5;
    if (this.dz < -30) {
      this.dz = 0;
      this.makeLoser();
      this.state = 'stop';
    }
  }

  private handleFall() {
    this.x += this.dx * this.dt;
    this.y += this.dy * this.dt;
    this.dx *= 0.95;
    this.dy *= 0.95;
    this.dx += this.dir / 10.0;
    this.z += this.dz * this.dt;
    this.anglex += 5.0;
    this.grav *= 1.02;
    this.dz -= this.grav;
    this.sprites.robot.locV = -1000;
    if (this.z < -70000) {
      this.makeLoser();
      this.events.sound('krasch11', 255);
      this.state = 'stop';
    }
  }

  private makeLoser() {
    this.events.gameOver();
  }

  /** prepareFrame: one game tick. */
  prepareFrame() {
    this.counter++;
    const sp = this.sprites.robot;
    const [w15, w16, w17, w18] = this.sprites.walls;
    const touching = [w15, w16, w17, w18].some((w) => intersects(sp, w));
    if (!touching) {
      this.lastx = this.x;
      this.lasty = this.y;
      this.lastangle = this.angle;
    }
    this.wasTouching = [w15, w16, w17, w18].map((w) => intersects(sp, w));
    switch (this.state) {
      case 'init':
        this.initRobot();
        break;
      case 'move':
      case 'battery':
        this.checkKeyQueue();
        this.handleMove();
        break;
      case 'broken':
        this.checkKeyQueue();
        this.keymap = '00000000';
        this.handleMove();
        break;
      case 'tip':
        this.handleTip();
        break;
      case 'fall':
        this.handleFall();
        break;
      case 'stop':
        break;
    }
  }
}

/** calculateUsedWeight2: every part's weight plus the armour. */
export function usedWeight(rd: RobotDescription, pansar: number): number {
  let w = 0;
  for (const [key, list] of Object.entries(rd)) {
    if (key === 'wpnPos') continue;
    for (const p of list as string[]) w += parts[p]?.vikt ?? 0;
  }
  return w + pansar / 1.5;
}

/** calculateMaxSpeed: how much of its top speed the engine keeps at this weight. */
export function maxSpeed(vikt: number, motor: string): number {
  const k = { ma1: 1.5, ma2: 1.0, ma3: 0.5, mb1: 0.25, mb2: 0.2, mb3: 0.1 }[motor] ?? 1;
  return Math.min(1, Math.max(0, 1.0 - (k * vikt) / 150.0));
}

/** UpdateRobot: place the 3D model from a pose. */
export function placeRobot(model: RobotModel, p: Pose) {
  model.rotGroup.position.set(p.x * 5, p.z, p.y * 5);
  model.botGroup.rotation.copy(directorEuler(p.anglex, 0, p.anglez));
  model.rotGroup.rotation.copy(directorEuler(0, -p.angle + 90, 0));
}

/**
 * updateRobotTexture: give the chassis (n = 1, map A) or tower (n = 2, map B) a new
 * shader carrying the robot's paint map. The shader is #standard with ambient black,
 * diffuse rgb(100, 50, 0), specular rgb(150, 100, 0) and Director's default
 * shininess of 30; the texture uses the mesh's own UVs.
 */
export function applyPaintMap(model: RobotModel, rd: RobotDescription, n: 1 | 2, suffix: string, map: THREE.Texture, rig: LightRig) {
  const partId = n === 1 ? rd.ram[0] : rd.torn[0];
  const modelName = parts[partId]?.model?.[0];
  const g = modelName && model.models.get(`${modelName}${suffix}`.toLowerCase());
  if (!g) return;
  const material = makeDirectorMaterial(rig, {
    diffuse: [100 / 255, 50 / 255, 0],
    ambient: [0, 0, 0],
    emissive: [0, 0, 0],
    specular: [150 / 255, 100 / 255, 0],
    shininess: 30,
    opacity: 1,
    layers: [{ texture: map, blendFunc: 2, blendSrc: 1, blendConst: 0.5, mode: 0, uvSet: 0, transform: new THREE.Matrix4() }],
    side: THREE.FrontSide,
  });
  for (const c of g.children) if (c instanceof THREE.Mesh) c.material = material;
}
