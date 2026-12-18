// robotwars movie script 6 "3D scripts": the shared 3D code. Building a robot's 3D
// model from its parts (BuildRobot, InstallByggPart), the robot paint-map shaders
// (updateRobotTexture, CreateShader), the follow camera's spring (SpringDamp) and a
// few model helpers. Called from the garage, the lobby and the arena.

import { G, member, put, the } from '../../director';
import { DImage, rectOf } from '../../director/image';
import { toDColor } from '../../director/sprite';
import { member3d, vector, type Group3D, type Model, type Node3D, type Shockwave3dMember } from '../../director/s3d';
import { LColor, LList, LPropList, LVector, add, contains, div, listp, mul, rgb, sub, sym, symbol, voidp, type LValue } from '../../lingo';
import { callMovie, eq, getaPropOf } from './util';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BuildWeaponProxy, PROXY_PARTS, ensureProxyLights } from './proxy-parts';
import { applyWeaponOverrides, loadWeaponOverrides } from '../../weapon-textures';

// global gUserData, gopponentdata, world, gRobot1, gRobot2, gPlayerNumber

const prop = (l: LValue, name: string): LValue => (l instanceof LPropList ? l.getaProp(sym(name)) : (l as Record<string, LValue> | undefined)?.[name]);
const list = (v: LValue): LList => (v instanceof LList ? v : new LList());

export function CreateShader(name: string, world: Shockwave3dMember, m: Model, c: LColor, pImage?: DImage | 0) {
  const tshader = world.shader(name);
  if (!tshader) {
    const tnewshader = world.newShader(name, sym('standard'));
    tnewshader.ambient = c;
    tnewshader.diffuse = rgb(100, 50, 0);
    tnewshader.renderStyle = sym('fill');
    tnewshader.specular = rgb(150, 100, 0);
    m.shaderList[1] = tnewshader;
  } else {
    m.shaderList[1] = tshader;
  }
  if (voidp(pImage)) {
    pImage = new DImage(4, 4, 32);
    pImage.fill(rectOf(0, 0, 4, 4), toDColor(c));
  }
  const ttexturename = 'tTexture' + name;
  let ttexture = world.texture(ttexturename);
  if (!ttexture) {
    ttexture = world.newTexture(ttexturename, sym('fromImageObject'), pImage as DImage);
    m.shaderList[1].texture = ttexture;
    m.shaderList[1].textureMode = sym('none');
    m.shaderList[1].textureMode = sym('wrapPlanar');
  } else {
    m.shaderList[1].texture = ttexture;
  }
  pImage = 0;
}

export function SpringDamp(currPos: LVector, trgPos: LVector, prevTrgPos: LVector, deltaTime: number, springConst: number, dampConst: number, springLen: number): LVector {
  let Disp = sub(currPos, trgPos) as LVector;
  const velocity = mul(sub(prevTrgPos, trgPos), deltaTime) as LVector;
  let forceMag: number;
  if (Disp.length() === 0) {
    forceMag = 10000.0;
  } else {
    forceMag = springConst * (springLen - Disp.length()) + dampConst * (Disp.dot(velocity) / Disp.length());
  }
  Disp.normalize();
  Disp = mul(Disp, forceMag * deltaTime) as LVector;
  return add(currPos, Disp) as LVector;
}

export function monteringsplats(rd: LPropList, e: LValue): LValue {
  let plats = 0;
  plats = list(prop(rd, 'vapen')).getOne(e);
  // A weapon script can run before its robot's data is set (a slot about to
  // start): there is no mount then, and getAt(0) would be a script error.
  if (!plats) return 0;
  return list(prop(rd, 'wpnPos')).getAt(plats);
}

export function resetrwcast() {
  // rgb("0x888888") is hex grey: Director reads the 0x form like "#".
  member('map1a').image.fill(member('map1a').image.rect, toDColor(rgb('0x888888')));
  member('map1b').image.fill(member('map1b').image.rect, toDColor(rgb('0x888888')));
  member('map2a').image.fill(member('map2a').image.rect, toDColor(rgb('0x888888')));
  member('map2b').image.fill(member('map2b').image.rect, toDColor(rgb('0x888888')));
  member3d('robot1', 2).resetWorld();
  member3d('robot2', 2).resetWorld();
  member3d('robot3', 2).resetWorld();
}

/** `case rd.ram[1] of #r1: member("robot1")...`: VOID when no case matches. */
function chassisMember(rd: LValue): Shockwave3dMember | undefined {
  const ram = list(prop(rd, 'ram')).getAt(1);
  if (eq(ram, sym('r1'))) return member3d('robot1');
  if (eq(ram, sym('r2'))) return member3d('robot2');
  if (eq(ram, sym('r3'))) return member3d('robot3');
  return undefined;
}

/** A soft round glow: a texture needs an image, and the game has no spark for this. */
function glowImage(): DImage {
  const n = 32;
  const im = new DImage(n, n, 32);
  im.useAlpha = true;
  const c = (n - 1) / 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.min(1, Math.hypot(x - c, y - c) / c);
      const i = (y * n + x) * 4;
      im.data[i] = 150;
      im.data[i + 1] = 240;
      im.data[i + 2] = 255;
      im.data[i + 3] = Math.round(255 * (1 - d) * (1 - d));
    }
  }
  im.touch();
  return im;
}

/**
 * Floaters (h6): four hover pods where the wheels would be, held above the ground by
 * a glowing ring and a stream of glowing dust. They are primitives, as the original
 * robot members have no model for them.
 */
export function InstallFloaters(dstMember: Shockwave3dMember, botGroup: Group3D, suffix?: string | number) {
  const s = suffix === undefined || eq(suffix, '') ? '' : String(suffix);
  const shader = (name: string, ambient: LColor, diffuse: LColor, specular: LColor) => {
    let sh = dstMember.shader(name);
    if (!sh) {
      sh = dstMember.newShader(name, sym('standard'));
      sh.ambient = ambient;
      sh.diffuse = diffuse;
      sh.specular = specular;
      sh.renderStyle = sym('fill');
    }
    return sh;
  };
  // Dark chrome body with thin cyan trim: cyberpunk, and it reads against the arena.
  const hull = shader('floaterhull' + s, rgb(34, 46, 62), rgb(96, 118, 145), rgb(160, 180, 205));
  const skirt = shader('floaterskirt' + s, rgb(6, 8, 12), rgb(20, 26, 34), rgb(90, 100, 115));
  const trim = shader('floatertrim' + s, rgb(24, 44, 60), rgb(70, 100, 125), rgb(180, 215, 235));
  const glow = shader('floatershader' + s, rgb(0, 140, 200), rgb(0, 200, 255), rgb(190, 255, 255));
  const core = shader('floatercore' + s, rgb(210, 255, 255), rgb(255, 255, 255), rgb(255, 255, 255));
  const glass = shader('floaterglass' + s, rgb(40, 120, 150), rgb(120, 235, 255), rgb(230, 255, 255));
  glass.transparent = true;
  glass.blend = 48;
  glass.shininess = 60;
  // y = 30: the pods sit at the wheels; their rings and cores hang below, just clear of the ground.
  const spots: [number, number, number][] = [
    [-112, 30, -66],
    [112, 30, -66],
    [-112, 30, 92],
    [112, 30, 92],
  ];

  const addFloaterDust = (group: Group3D, index: number) => {
    const dustResName = 'floaterdust' + s + (index + 1);
    let pr = dstMember.modelResource(dustResName);
    if (!pr) pr = dstMember.newModelResource(dustResName, sym('particle'));
    let tex = dstMember.texture('floaterglow' + s);
    if (!tex) tex = dstMember.newTexture('floaterglow' + s, sym('fromImageObject'), glowImage());
    pr.texture = tex;
    pr.lifeTime = 900;
    pr.colorRange.start = rgb(140, 235, 255);
    pr.colorRange.end = rgb(0, 80, 150);
    pr.tweenMode = sym('age');
    pr.sizeRange.start = 22;
    pr.sizeRange.end = 3;
    pr.blendRange.start = 90;
    pr.blendRange.end = 0;
    pr.emitter.mode = sym('stream');
    pr.emitter.loop = true;
    pr.emitter.direction = vector(0, -1, 0);
    pr.emitter.region = new LList([vector(0, 0, 0)]);
    pr.emitter.distribution = sym('gaussian');
    pr.emitter.angle = 22;
    pr.emitter.path = new LList([]);
    pr.emitter.pathStrength = 0;
    pr.emitter.minSpeed = 60;
    pr.emitter.maxSpeed = 160;
    pr.emitter.numParticles = 34;
    pr.drag = 5;
    pr.gravity = vector(0, -30, 0);
    const dustName = 'floater' + (index + 1) + 'dust' + s;
    let dust = dstMember.model(dustName);
    if (!dust) dust = dstMember.newModel(dustName, pr);
    dust.transform.position = vector(0, -22, 0);
    if (dust.parent !== group) group.addChild(dust, sym('preserveParent'));
  };

  spots.forEach(([x, y, z], i) => {
    const gName = 'floater' + (i + 1) + s;
    if (dstMember.group(gName) !== undefined) return;
    const g = dstMember.newGroup(gName);
    g.transform.position = vector(x, y, z);

    const buildFallback = () => {
      if (g.deleted || !dstMember.groups.includes(g)) return;
      const box = (
        name: string,
        size: [number, number, number],
        pos: [number, number, number],
        rot: [number, number, number],
        sh: typeof hull,
      ) => {
        const resName = 'floatersrc' + s + i + name;
        let res = dstMember.modelResource(resName);
        if (!res) res = dstMember.newModelResource(resName, sym('box'));
        res.width = size[0];
        res.height = size[1];
        res.length = size[2];
        const modelName = 'floater' + (i + 1) + name + s;
        let m = dstMember.model(modelName);
        if (!m) m = dstMember.newModel(modelName, res);
        m.transform.position = vector(...pos);
        m.transform.rotation = vector(...rot);
        m.shaderList[1] = sh;
        if (m.parent !== g) g.addChild(m, sym('preserveParent'));
      };
      box('body', [42, 14, 58], [0, 0, 0], [0, 0, 0], hull);
      box('skirt', [34, 8, 46], [0, -10, 0], [0, 0, 0], skirt);
      box('plate', [28, 5, 40], [0, 9, 0], [0, 0, 0], trim);
      box('railTL', [2.5, 2.5, 54], [-20.5, 5.5, 0], [0, 0, 0], glow);
      box('railTR', [2.5, 2.5, 54], [20.5, 5.5, 0], [0, 0, 0], glow);
      box('railBL', [2.5, 2.5, 54], [-20.5, -5.5, 0], [0, 0, 0], glow);
      box('railBR', [2.5, 2.5, 54], [20.5, -5.5, 0], [0, 0, 0], glow);
      box('bar', [24, 2.5, 2.5], [0, 1, -29], [0, 0, 0], glow);
      box('finL', [5, 9, 18], [-15, 2, 29], [0, 28, 0], trim);
      box('finR', [5, 9, 18], [15, 2, 29], [0, -28, 0], trim);
      const domeResName = 'floatersrc' + s + i + 'dome';
      let domeRes = dstMember.modelResource(domeResName);
      if (!domeRes) domeRes = dstMember.newModelResource(domeResName, sym('sphere'));
      domeRes.radius = 11;
      const domeName = 'floater' + (i + 1) + 'dome' + s;
      let dome = dstMember.model(domeName);
      if (!dome) dome = dstMember.newModel(domeName, domeRes);
      dome.transform.position = vector(0, 9, 3);
      dome.shaderList[1] = glass;
      if (dome.parent !== g) g.addChild(dome, sym('preserveParent'));
      const dot = (name: string, pos: [number, number, number], sh: typeof glow) => {
        const resName = 'floatersrc' + s + i + name;
        let dr = dstMember.modelResource(resName);
        if (!dr) dr = dstMember.newModelResource(resName, sym('sphere'));
        dr.radius = 2.5;
        const dn = 'floater' + (i + 1) + name + s;
        let dm = dstMember.model(dn);
        if (!dm) dm = dstMember.newModel(dn, dr);
        dm.transform.position = vector(...pos);
        dm.shaderList[1] = sh;
        if (dm.parent !== g) g.addChild(dm, sym('preserveParent'));
      };
      dot('dotF', [0, 6, -30], glow);
      dot('dotB', [0, 6, 30], glow);
      const ringResName = 'floatersrc' + s + i + 'ring';
      let ringRes = dstMember.modelResource(ringResName);
      if (!ringRes) ringRes = dstMember.newModelResource(ringResName, sym('cylinder'));
      ringRes.topRadius = 21;
      ringRes.bottomRadius = 24;
      ringRes.height = 5;
      const ringName = 'floater' + (i + 1) + 'ring' + s;
      let ring = dstMember.model(ringName);
      if (!ring) ring = dstMember.newModel(ringName, ringRes);
      ring.transform.position = vector(0, -15, 0);
      ring.shaderList[1] = glow;
      if (ring.parent !== g) g.addChild(ring, sym('preserveParent'));
      const ringRes2Name = 'floatersrc' + s + i + 'ring2';
      let ring2 = dstMember.modelResource(ringRes2Name);
      if (!ring2) ring2 = dstMember.newModelResource(ringRes2Name, sym('cylinder'));
      ring2.topRadius = 14;
      ring2.bottomRadius = 16;
      ring2.height = 3;
      const ring2Name = 'floater' + (i + 1) + 'ring2' + s;
      let ring2m = dstMember.model(ring2Name);
      if (!ring2m) ring2m = dstMember.newModel(ring2Name, ring2);
      ring2m.transform.position = vector(0, -10, 0);
      ring2m.shaderList[1] = trim;
      if (ring2m.parent !== g) g.addChild(ring2m, sym('preserveParent'));
      const coreResName = 'floatersrc' + s + i + 'core';
      let coreRes = dstMember.modelResource(coreResName);
      if (!coreRes) coreRes = dstMember.newModelResource(coreResName, sym('sphere'));
      coreRes.radius = 8;
      const ballName = 'floater' + (i + 1) + 'core' + s;
      let ball = dstMember.model(ballName);
      if (!ball) ball = dstMember.newModel(ballName, coreRes);
      ball.transform.position = vector(0, -17, 0);
      ball.shaderList[1] = core;
      if (ball.parent !== g) g.addChild(ball, sym('preserveParent'));
      const throatRes = 'floatersrc' + s + i + 'throat';
      let throat = dstMember.modelResource(throatRes);
      if (!throat) throat = dstMember.newModelResource(throatRes, sym('cylinder'));
      throat.topRadius = 10;
      throat.bottomRadius = 7;
      throat.height = 5;
      const throatName = 'floater' + (i + 1) + 'throat' + s;
      let throatM = dstMember.model(throatName);
      if (!throatM) throatM = dstMember.newModel(throatName, throat);
      throatM.transform.position = vector(0, -22, 0);
      throatM.shaderList[1] = skirt;
      if (throatM.parent !== g) g.addChild(throatM, sym('preserveParent'));
      const jetRes = 'floatersrc' + s + i + 'jet';
      let jet = dstMember.modelResource(jetRes);
      if (!jet) jet = dstMember.newModelResource(jetRes, sym('cylinder'));
      jet.topRadius = 5;
      jet.bottomRadius = 2;
      jet.height = 4;
      const jetName = 'floater' + (i + 1) + 'jet' + s;
      let jetM = dstMember.model(jetName);
      if (!jetM) jetM = dstMember.newModel(jetName, jet);
      jetM.transform.position = vector(0, -25, 0);
      jetM.shaderList[1] = glow;
      if (jetM.parent !== g) g.addChild(jetM, sym('preserveParent'));
      addFloaterDust(g, i);
    };

    const syncFloater = floaterResolved.has('floater') ? floaterResolved.get('floater') : undefined;
    if (syncFloater !== undefined) {
      if (!(g.deleted || !dstMember.groups.includes(g))) {
        if (!syncFloater) {
          buildFallback();
        } else {
          ensureProxyLights(dstMember);
          g.obj.add(syncFloater.clone(true));
          addFloaterDust(g, i);
        }
      }
    } else {
      void loadFloaterTemplate()
        .then((template) => {
          if (g.deleted || !dstMember.groups.includes(g)) return;
          if (!template) {
            buildFallback();
            return;
          }
          ensureProxyLights(dstMember);
          g.obj.add(template.clone(true));
          addFloaterDust(g, i);
        })
        .catch(() => buildFallback());
    }

    if (g.parent !== botGroup) botGroup.addChild(g, sym('preserveParent'));
  });
}

const floaterResolved = new Map<string, THREE.Group | null>();
const floaterInflight = new Map<string, Promise<THREE.Group | null>>();
const floaterGltfLoader = new GLTFLoader();
function loadFloaterTemplate(): Promise<THREE.Group | null> {
  if (floaterResolved.has('floater')) return Promise.resolve(floaterResolved.get('floater') ?? null);
  const cached = floaterInflight.get('floater');
  if (cached) return cached;
  const promise = new Promise<THREE.Group | null>((resolve) => {
    floaterGltfLoader.load(
      `/weapon-models/floater.glb`,
      (gltf) => {
        const remove: THREE.Object3D[] = [];
        gltf.scene.traverse((o) => {
          const obj = o as THREE.Object3D & { isLight?: boolean; isCamera?: boolean };
          if (obj.isLight || obj.isCamera) remove.push(o);
        });
        for (const o of remove) o.removeFromParent();
        void loadWeaponOverrides()
          .then((overrides) => {
            try { applyWeaponOverrides(gltf.scene, 'floater', overrides); } catch { /* keep the model as loaded */ }
            resolve(gltf.scene);
          })
          .catch(() => resolve(gltf.scene));
      },
      undefined,
      () => resolve(null),
    );
  }).then((scene) => {
    if (scene) floaterResolved.set('floater', scene);
    else floaterResolved.delete('floater');
    floaterInflight.delete('floater');
    return scene;
  });
  floaterInflight.set('floater', promise);
  return promise;
}

// srcMember is unused: the chassis member comes from the robot's frame.
export function BuildRobot(groupName: string, robotlist: LPropList, dstMember: Shockwave3dMember, srcMember?: Shockwave3dMember): Group3D {
  void srcMember;
  // global gPartDescription, gUserData
  let suffix: string;
  if (eq(groupName, 'robot2')) {
    suffix = '2';
  } else if (eq(groupName, 'robot3')) {
    // The custom map's second house robot (houserobot.ts): its own copy of the parts.
    suffix = '3';
  } else if (eq(groupName, 'robot4')) {
    // The 4-way battle's third bot (houserobot.ts): its own copy of the parts.
    suffix = '4';
  } else {
    suffix = '1';
  }
  put('Build Robot' + suffix);
  let botGroup!: Group3D;
  if (!voidp(groupName)) {
    botGroup = dstMember.newGroup(groupName);
  }
  // `if not voidp("rotGRP" & suffix)`: always true.
  const rotgroup = dstMember.newGroup('rotGRP' + suffix);
  const dumrsrc = dstMember.newModelResource('dumbox' + suffix, sym('box'));
  const dummy = dstMember.newModel('dummy' + suffix, dumrsrc);
  dummy.parent = botGroup;
  dummy.transform.scale = vector(5.5, 1.8, 6);
  dummy.transform.position = vector(0, 60, 0);
  dummy.visibility = sym('none');
  let srcRobot: Shockwave3dMember | undefined;
  for (const p of robotlist) {
    // Quirk: skips any entry equal to the wpnPos list (an empty wpnPos also skips
    // the other empty lists, which have nothing to install anyway).
    if (eq(prop(robotlist, 'wpnPos'), p)) {
      continue;
    }
    srcRobot = chassisMember(robotlist) ?? srcRobot;
    const rd = robotlist;
    if (listp(p)) {
      for (const e of p as LList) {
        put(e);
        const part = (G.gPartDescription as LPropList).getProp(e);
        const plats = list(prop(rd, 'vapen')).getOne(e);
        if (plats > 0) {
          InstallByggPart(botGroup, srcRobot!, dstMember, part, suffix, list(prop(rd, 'wpnPos')).getAt(plats));
          continue;
        }
        InstallByggPart(botGroup, srcRobot!, dstMember, part, suffix);
      }
      continue;
    }
    const part = (G.gPartDescription as LPropList).getProp(p);
    const plats = list(prop(rd, 'vapen')).getOne(p);
    if (plats > 0) {
      InstallByggPart(botGroup, srcRobot!, dstMember, part, suffix, list(prop(rd, 'wpnPos')).getAt(plats));
      continue;
    }
    InstallByggPart(botGroup, srcRobot!, dstMember, part, suffix);
  }
  rotgroup.addChild(dstMember.group(groupName), sym('preserveParent'));
  for (let i = dstMember.model.count; i >= 1; i--) {
    if (dstMember.model(i).parent === undefined) {
      dstMember.deleteModel(i);
    }
  }
  return botGroup;
}

export function BuildRobots() {
  // global gPlog
  G.gPlog = new LList();
  const rd1 = prop(prop(G.gUserData, 'propertyList'), 'robotDescription') as LPropList;
  let srcRobot = chassisMember(rd1);
  G.gRobot1 = BuildRobot('robot1', rd1, G.world, srcRobot);
  (G.gRobot1 as Group3D).scale(2.0);
  if (eq(G.gPlayerNumber, 1)) {
    callMovie('initWeapons', G.gRobot1, rd1, 1, 10);
    callMovie('initWheels', G.gRobot1, rd1, 1, 10);
  } else {
    callMovie('initWeapons', G.gRobot1, rd1, 1, 20);
    callMovie('initWheels', G.gRobot1, rd1, 1, 20);
  }
  put('done with robot 1');
  const rd2 = prop(prop(G.gopponentdata, 'propertyList'), 'robotDescription') as LPropList;
  srcRobot = chassisMember(rd2);
  G.gRobot2 = BuildRobot('robot2', rd2, G.world, srcRobot);
  (G.gRobot2 as Group3D).scale(2.0);
  if (eq(G.gPlayerNumber, 1)) {
    callMovie('initWeapons', G.gRobot2, rd2, 2, 20);
    callMovie('initWheels', G.gRobot2, rd2, 2, 20);
  } else {
    callMovie('initWeapons', G.gRobot2, rd2, 2, 10);
    callMovie('initWheels', G.gRobot2, rd2, 2, 10);
  }
  put('done building');
}

export function updateRobotTexture(m: Shockwave3dMember, robot: Node3D, name: string, rd: LPropList, n: number, rnum: number, im?: DImage) {
  // global gUserData, gPartDescription
  if (eq(prop(rd, 'ram'), new LList())) {
    return;
  }
  let tshader = m.shader(name);
  if (!tshader) {
    tshader = m.newShader(name, sym('standard'));
    tshader.ambient = rgb(0, 0, 0);
    tshader.diffuse = rgb(100, 50, 0);
    tshader.renderStyle = sym('fill');
    tshader.specular = rgb(150, 100, 0);
  }
  let modelpartname = '';
  switch (n) {
    case 1: {
      const ramName = list(prop(rd, 'ram')).getAt(1);
      modelpartname = String(list(prop((G.gPartDescription as LPropList).getProp(symbol(ramName)), 'model')).getAt(1));
      break;
    }
    case 2: {
      if (eq(getaPropOf(rd, sym('torn')), new LList())) {
        return;
      }
      const tornName = list(prop(rd, 'torn')).getAt(1);
      modelpartname = String(list(prop((G.gPartDescription as LPropList).getProp(symbol(tornName)), 'model')).getAt(1));
      break;
    }
  }
  let modelpart: Model;
  if (contains(the.movieName, 'arena') || contains(the.movieName, 'lobby')) {
    if (rnum === 1 || rnum === 2 || rnum === 3 || rnum === 4) {
      modelpartname = modelpartname + String(rnum);
    }
    modelpart = robot.child(modelpartname) as Model;
  } else {
    modelpart = member3d('robot').model(modelpartname + '1');
  }
  if (!modelpart) {
    put('updateRobotTexture: no part ' + modelpartname + ' in ' + robot.name);
    return;
  }
  modelpart.shaderList = tshader;
  let ttexture = m.texture(name);
  if (ttexture !== undefined) {
    m.deleteTexture(name);
  }
  if (im === undefined) {
    im = member(name).image as DImage;
  }
  ttexture = m.newTexture(name, sym('fromImageObject'), im);
  // The paint map is updated on every hit: generating mipmaps for it on the GPU
  // stalled the frame. Use a plain linear filter instead.
  ttexture.three.generateMipmaps = false;
  ttexture.three.minFilter = THREE.LinearFilter;
  ttexture.three.needsUpdate = true;
  modelpart.shaderList[1].texture = ttexture;
  modelpart.shaderList[1].textureMode = sym('none');
}

export function InstallByggPart(botGroup: Group3D, srcMember: Shockwave3dMember, dstMember: Shockwave3dMember, part: LValue, suffix?: string | number, u?: LValue) {
  if (eq(suffix, '') || suffix === undefined) {
    suffix = 1;
  }
  if (getaPropOf(part, sym('model')) === undefined) {
    // no models
  } else {
    for (const v of list(prop(part, 'model'))) {
      const name = String(v);
      if (contains(name, 'floater') && srcMember.model(name) === undefined) {
        InstallFloaters(dstMember, botGroup, suffix);
        continue;
      }
      // The port's extra weapons have no model in the robot members: build a proxy.
      if (PROXY_PARTS[name]) {
        BuildWeaponProxy(dstMember, botGroup, name, suffix, eq(u, sym('b')) ? 'b' : eq(u, sym('t')) ? 't' : 'f');
        continue;
      }
      if (srcMember.model(name) === undefined) {
        put('No model or group for this part: ' + name);
        continue;
      }
      if (dstMember.model(name + suffix) !== undefined) {
        put('Model name exists already: ' + name + suffix);
        continue;
      }
      if (eq(u, sym('b'))) {
        if (dstMember.model(name) === undefined) {
          dstMember.cloneModelFromCastmember(name, name, srcMember);
        }
        dstMember.model(name).cloneDeep(name + suffix);
        dstMember.deleteModel(name);
        const made = dstMember.model(name + suffix);
        if (made === undefined) {
          put('Model clone failed: ' + name + suffix);
          continue;
        }
        made.transform = srcMember.model(name).getWorldTransform();
        made.worldPosition = srcMember.model(name).worldPosition;
        made.rotate(vector(0, 180, 0), sym('parent'));
        if (eq(prop(part, 'namn'), 'mini-gun')) {
          for (let i = 1; i <= dstMember.model(name + suffix).child.count; i++) {
            if (contains(dstMember.model(name + suffix).child(i).name, 'flame')) {
              (dstMember.model(name + suffix).child(i) as Model).visibility = sym('none');
            }
          }
        }
        botGroup.addChild(dstMember.model(name + suffix), sym('preserveParent'));
      } else {
        if (dstMember.model(name) === undefined) {
          dstMember.cloneModelFromCastmember(name, name, srcMember);
        }
        dstMember.model(name).cloneDeep(name + suffix);
        dstMember.deleteModel(name);
        const made = dstMember.model(name + suffix);
        if (made === undefined) {
          put('Model clone failed: ' + name + suffix);
          continue;
        }
        made.transform = srcMember.model(name).getWorldTransform();
        made.worldPosition = srcMember.model(name).worldPosition;
        made.rotate(vector(0, 0, 0), sym('parent'));
        if (contains(name, 'hjul')) {
          dstMember.model(name + suffix).shaderList.specular = rgb(0, 0, 0);
        }
        if (eq(prop(part, 'namn'), 'mini-gun')) {
          for (let i = 1; i <= dstMember.model(name + suffix).child.count; i++) {
            if (contains(dstMember.model(name + suffix).child(i).name, 'flame')) {
              (dstMember.model(name + suffix).child(i) as Model).visibility = sym('none');
            }
          }
        }
        if (contains(the.movieName, 'arena')) {
          if (contains(name, 'torn')) {
            const dumrsrc = dstMember.newModelResource('tornbox' + suffix, sym('box'));
            const dummy = dstMember.newModel('tornbox' + suffix, dumrsrc);
            dummy.parent = botGroup;
            dummy.transform.scale = vector(3, 3, 3);
            dummy.transform.position = vector(0, 90, -30);
            dummy.visibility = sym('none');
          }
          if (contains(name, 'laserkanon')) {
            // The arena's shared laser model may be absent from a match world.
            const base = dstMember.model('laserray');
            const ray = base ? (base.cloneDeep('laserray' + suffix) as Model | undefined) : undefined;
            if (ray) {
              ray.shader.texture!.renderFormat = sym('rgba8888');
              ray.parent = dstMember.model(name + suffix);
              ray.transform.rotation = vector(0, -90, 0);
              ray.transform.position = vector(-200, 0, 0);
              ray.transform.scale.x = 10;
              ray.transform.scale.y = 10;
            }
          }
        }
        botGroup.addChild(dstMember.model(name + suffix), sym('preserveParent'));
      }
    }
  }
}

export function UnInstallPart(dstMember: Shockwave3dMember, part: LValue) {
  if (getaPropOf(part, sym('model')) === undefined) {
    return;
  }
  // The proxy weapons are groups, not models, so delete those instead.
  const proxyModels: string[] = [];
  for (const m of list(prop(part, 'model'))) {
    const key = PROXY_PARTS[String(m)];
    if (key) proxyModels.push(key);
  }
  if (proxyModels.length > 0) {
    for (const key of proxyModels) {
      for (let i = dstMember.group.count; i >= 1; i--) {
        if (dstMember.group[i].name.startsWith('proxy' + key)) dstMember.deleteGroup(dstMember.group[i]);
      }
      for (let i = dstMember.model.count; i >= 1; i--) {
        if (dstMember.model[i].name.startsWith('proxy' + key)) dstMember.deleteModel(i);
      }
      for (let i = dstMember.modelResource.count; i >= 1; i--) {
        if (dstMember.modelResource[i].name.startsWith('proxysrc' + key)) dstMember.deleteModelResource(i);
      }
    }
    return;
  }
  // Floaters are built as groups, not models, so delete those instead.
  if (eq(prop(part, 'namn'), 'Anti-Grav Pods')) {
    for (let i = 1; i <= 4; i++) {
      const g = dstMember.group('floater' + i + '1');
      if (g) dstMember.deleteGroup(g);
    }
    // delete leftover child models and resources so re-equipping rebuilds cleanly
    for (let i = dstMember.model.count; i >= 1; i--) {
      if (dstMember.model[i].name.toLowerCase().startsWith('floater')) dstMember.deleteModel(i);
    }
    for (let i = dstMember.modelResource.count; i >= 1; i--) {
      const n = dstMember.modelResource[i].name.toLowerCase();
      if (n.startsWith('floatersrc') || n.startsWith('floaterdust')) dstMember.deleteModelResource(i);
    }
    return;
  }
  for (const name of list(prop(part, 'model'))) {
    dstMember.deleteModel(String(name) + '1');
  }
}

export function showRobotInfo(bot: string) {
  for (let i = 1; i <= member3d(bot).model.count; i++) {
    put(member3d(bot).model(i).name);
  }
}

export function showRobotGroupInfo(bot: string) {
  put(member3d(bot).group.count);
  for (let i = 1; i <= member3d(bot).group.count; i++) {
    put(member3d(bot).group(i).name);
  }
}

export function GetMassPoint(m: Model): LVector {
  m.addModifier(sym('meshDeform'));
  let V = vector(0, 0, 0);
  let n = 0;
  const meshes = m.meshDeform!.mesh;
  for (let k = 1; k <= meshes.count; k++) {
    for (let i = 1; i <= meshes(k).vertexList.count; i++) {
      V = add(V, meshes(k).vertexList.getAt(i)) as LVector;
      n = n + 1;
    }
  }
  m.removeModifier(sym('meshDeform'));
  if (n === 0) {
    return V;
  }
  return div(V, n) as LVector;
}

export function GetMiddlePoint(m: Model): LVector {
  return m.boundingSphere.getAt(1) as LVector;
}

export function preloadFloaterModel() {
  void loadFloaterTemplate();
}

// Warm the cache as soon as this module loads.
void loadFloaterTemplate();
