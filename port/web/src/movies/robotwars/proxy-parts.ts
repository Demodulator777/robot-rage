// The port's seven extra weapons have no models in the original robot members, so
// they are built from boxes, as the Anti-Grav Pods are. Each one is a small
// cyberpunk accessory mounted on the robot: a tower array, a rear module or a gun.
// InstallByggPart and InstallStorePart call this when a part's model name starts
// with "proxy_", so the workshop preview, the garage and the arena all show it.

import { rgb, sym, vector, type LColor } from '../../lingo';
import type { Group3D, Shockwave3dMember, Shader } from '../../director/s3d';

export type ProxyMount = 'f' | 'b' | 't' | 'preview';

/** The part's model name ("proxy_arclance") to its shape. */
export const PROXY_PARTS: Record<string, string> = {
  proxy_arclance: 'arclance',
  proxy_ghost: 'ghost',
  proxy_ionlance: 'ionlance',
  proxy_fracture: 'fracture',
  proxy_nanocloud: 'nanocloud',
  proxy_phasestep: 'phasestep',
  proxy_empslug: 'empslug',
};

interface Box {
  n: string;
  size: [number, number, number];
  pos: [number, number, number];
  rot?: [number, number, number];
  sh: Shader;
}

export function BuildWeaponProxy(
  dstMember: Shockwave3dMember,
  botGroup: Group3D,
  modelName: string,
  suffix: string | number,
  mount: ProxyMount,
) {
  const key = PROXY_PARTS[modelName];
  if (!key) return;
  const s = String(suffix ?? '');
  const gName = 'proxy' + key + s;
  if (dstMember.group(gName) !== undefined) return;

  const shader = (name: string, ambient: LColor, diffuse: LColor, specular: LColor, emissive?: LColor) => {
    let sh = dstMember.shader(name);
    if (!sh) {
      sh = dstMember.newShader(name, sym('standard'));
      sh.ambient = ambient;
      sh.diffuse = diffuse;
      sh.specular = specular;
      if (emissive) sh.emissive = emissive;
      sh.renderStyle = sym('fill');
    }
    return sh;
  };
  const hull = shader('proxyhull' + s, rgb(26, 30, 40), rgb(70, 78, 92), rgb(150, 160, 180));
  const dark = shader('proxydark' + s, rgb(8, 10, 14), rgb(28, 32, 40), rgb(80, 90, 110));
  const trim = shader('proxytrim' + s, rgb(34, 44, 58), rgb(90, 104, 122), rgb(185, 200, 220));
  const purple = shader('proxypurple' + s, rgb(60, 0, 90), rgb(170, 60, 255), rgb(240, 200, 255), rgb(120, 20, 200));
  const cyan = shader('proxycyan' + s, rgb(0, 60, 80), rgb(40, 200, 255), rgb(220, 255, 255), rgb(0, 140, 200));
  const white = shader('proxywhite' + s, rgb(180, 240, 255), rgb(235, 255, 255), rgb(255, 255, 255), rgb(160, 245, 255));
  const green = shader('proxygreen' + s, rgb(0, 70, 40), rgb(60, 240, 140), rgb(220, 255, 230), rgb(0, 160, 90));
  const red = shader('proxyred' + s, rgb(90, 10, 10), rgb(240, 60, 60), rgb(255, 220, 220), rgb(180, 20, 20));
  const yellow = shader('proxyyellow' + s, rgb(80, 60, 0), rgb(220, 190, 60), rgb(255, 250, 210), rgb(150, 110, 0));

  const spots: Record<ProxyMount, [number, number, number]> = {
    f: [0, 35, 120],
    b: [0, 35, -120],
    t: [0, 130, 0],
    preview: [0, 0, 0],
  };
  // The proxies are modelled upward from their base, but the store preview's camera
  // looks at the origin. Drop each preview by half its height so it sits centred instead
  // of hanging above the middle of the preview window.
  const previewDrop: Record<string, number> = {
    arclance: 36,
    ghost: 30,
    ionlance: 4,
    fracture: 0,
    nanocloud: 18,
    phasestep: 22,
    empslug: 4,
  };
  const g = dstMember.newGroup(gName);
  g.transform.position = mount === 'preview' ? vector(0, -previewDrop[key], 0) : vector(...spots[mount]);
  if (mount === 'b') g.transform.rotation = vector(0, 180, 0);

  const box = (b: Box) => {
    const resName = 'proxysrc' + key + s + b.n;
    let res = dstMember.modelResource(resName);
    if (!res) {
      res = dstMember.newModelResource(resName, sym('box'));
      res.width = b.size[0];
      res.height = b.size[1];
      res.length = b.size[2];
    }
    const name = 'proxy' + key + b.n + s;
    let m = dstMember.model(name);
    if (!m) m = dstMember.newModel(name, res);
    m.transform.position = vector(...b.pos);
    m.transform.rotation = vector(...(b.rot ?? [0, 0, 0]));
    m.shaderList[1] = b.sh;
    if (m.parent !== g) g.addChild(m, sym('preserveParent'));
  };

  /** A cylinder or sphere primitive, rebuilt from its resource on every install. */
  const prim = (
    kind: 'cylinder' | 'sphere',
    name: string,
    pos: [number, number, number],
    rot: [number, number, number],
    sh: Shader,
    setup: (res: { topRadius: number; bottomRadius: number; height: number; radius: number }) => void,
  ) => {
    const resName = 'proxysrc' + key + s + name;
    let res = dstMember.modelResource(resName);
    if (!res) res = dstMember.newModelResource(resName, sym(kind));
    setup(res as unknown as { topRadius: number; bottomRadius: number; height: number; radius: number });
    const modelName = 'proxy' + key + name + s;
    let m = dstMember.model(modelName);
    if (!m) m = dstMember.newModel(modelName, res);
    m.transform.position = vector(...pos);
    m.transform.rotation = vector(...rot);
    m.shaderList[1] = sh;
    if (m.parent !== g) g.addChild(m, sym('preserveParent'));
  };
  const cyl = (
    name: string,
    top: number,
    bottom: number,
    height: number,
    pos: [number, number, number],
    rot: [number, number, number],
    sh: Shader,
  ) => prim('cylinder', name, pos, rot, sh, (res) => {
    res.topRadius = top;
    res.bottomRadius = bottom;
    res.height = height;
  });
  const ball = (name: string, radius: number, pos: [number, number, number], sh: Shader) =>
    prim('sphere', name, pos, [0, 0, 0], sh, (res) => {
      res.radius = radius;
    });

  switch (key) {
    case 'arclance':
      // A tower harpoon: a machined base and drum, a vertical cable spool ringed with
      // violet coils, and two swept prongs around a forward cable emitter.
      cyl('base', 36, 38, 6, [0, 3, 0], [0, 0, 0], dark);
      cyl('baserim', 30, 32, 4, [0, 8, 0], [0, 0, 0], trim);
      cyl('drum', 23, 26, 18, [0, 19, 0], [0, 0, 0], hull);
      box({ n: 'braceL', size: [6, 22, 8], pos: [-20, 14, -8], rot: [0, 0, 22], sh: trim });
      box({ n: 'braceR', size: [6, 22, 8], pos: [20, 14, -8], rot: [0, 0, -22], sh: trim });
      cyl('spool', 15, 15, 24, [0, 40, 0], [0, 0, 0], dark);
      cyl('coilA', 18, 18, 4, [0, 29, 0], [0, 0, 0], purple);
      cyl('coilB', 18, 18, 4, [0, 51, 0], [0, 0, 0], purple);
      cyl('coilC', 16, 16, 3, [0, 37, 0], [0, 0, 0], cyan);
      cyl('reel', 9, 9, 9, [0, 36, -13], [90, 0, 0], cyan);
      box({ n: 'prongL', size: [6, 30, 8], pos: [-24, 54, 7], rot: [0, 0, 17], sh: hull });
      box({ n: 'prongR', size: [6, 30, 8], pos: [24, 54, 7], rot: [0, 0, -17], sh: hull });
      box({ n: 'prongTipL', size: [5, 7, 15], pos: [-28, 66, 12], rot: [0, 0, 22], sh: cyan });
      box({ n: 'prongTipR', size: [5, 7, 15], pos: [28, 66, 12], rot: [0, 0, -22], sh: cyan });
      box({ n: 'bar', size: [56, 5, 7], pos: [0, 70, 7], sh: trim });
      cyl('nozzle', 5, 8, 24, [0, 60, 17], [90, 0, 0], purple);
      cyl('nozzlelip', 9, 9, 4, [0, 60, 29], [90, 0, 0], dark);
      ball('tip', 5, [0, 60, 32], cyan);
      ball('warning', 4, [0, 73, 7], red);
      break;
    case 'ghost':
      // A rear projector: an angled housing with a large cyan emitter lens, a hood over
      // it, side vents and a small antenna.
      box({ n: 'bracket', size: [46, 7, 30], pos: [0, 1, -3], sh: dark });
      box({ n: 'housing', size: [46, 34, 24], pos: [0, 20, 0], rot: [-14, 0, 0], sh: hull });
      box({ n: 'hood', size: [50, 5, 24], pos: [0, 38, -3], rot: [-18, 0, 0], sh: trim });
      box({ n: 'jaw', size: [38, 8, 10], pos: [0, 6, 12], rot: [10, 0, 0], sh: dark });
      cyl('lensrim', 20, 22, 6, [0, 20, 15], [90, 0, 0], dark);
      cyl('lens', 15, 17, 7, [0, 20, 18], [90, 0, 0], cyan);
      cyl('lenscore', 7, 9, 9, [0, 20, 21], [90, 0, 0], white);
      box({ n: 'ventL1', size: [3, 4, 16], pos: [-24, 11, -4], sh: trim });
      box({ n: 'ventL2', size: [3, 4, 16], pos: [-24, 18, -4], sh: trim });
      box({ n: 'ventR1', size: [3, 4, 16], pos: [24, 11, -4], sh: trim });
      box({ n: 'ventR2', size: [3, 4, 16], pos: [24, 18, -4], sh: trim });
      cyl('antenna', 1.5, 1.5, 26, [-19, 46, -9], [0, 0, 0], dark);
      ball('antennatip', 3, [-19, 60, -9], red);
      ball('status', 3, [18, 8, 14], cyan);
      break;
    case 'ionlance':
      // A slender precision lance: a compact receiver on a gimbal, one long tapered
      // barrel, a bright ion rail and a glowing spike tip. Points forward (+Z).
      box({ n: 'mount', size: [30, 12, 24], pos: [0, 0, -44], sh: dark });
      cyl('gimbal', 10, 10, 8, [0, 3, -30], [0, 0, 0], trim);
      box({ n: 'armL', size: [5, 10, 22], pos: [-12, 2, -36], sh: hull });
      box({ n: 'armR', size: [5, 10, 22], pos: [12, 2, -36], sh: hull });
      cyl('receiver', 9, 11, 34, [0, 6, -12], [90, 0, 0], hull);
      cyl('receiverring', 12, 12, 3, [0, 6, -1], [90, 0, 0], purple);
      cyl('barrel', 4.5, 6, 88, [0, 6, 47], [90, 0, 0], hull);
      cyl('barreltip', 3, 4.5, 30, [0, 6, 92], [90, 0, 0], trim);
      cyl('coil1', 7, 7, 2.5, [0, 6, 22], [90, 0, 0], cyan);
      cyl('coil2', 7, 7, 2.5, [0, 6, 44], [90, 0, 0], cyan);
      cyl('coil3', 6.5, 6.5, 2.5, [0, 6, 66], [90, 0, 0], cyan);
      cyl('coil4', 6, 6, 2.5, [0, 6, 84], [90, 0, 0], white);
      box({ n: 'rail', size: [3, 3, 96], pos: [0, 11, 48], sh: cyan });
      box({ n: 'railcore', size: [1.5, 1.5, 88], pos: [0, 13, 48], sh: white });
      box({ n: 'finL', size: [3, 9, 24], pos: [-10, 4, 96], rot: [0, 0, 16], sh: cyan });
      box({ n: 'finR', size: [3, 9, 24], pos: [10, 4, 96], rot: [0, 0, -16], sh: cyan });
      box({ n: 'ventL', size: [2.5, 5, 24], pos: [-9, 6, 36], sh: cyan });
      box({ n: 'ventR', size: [2.5, 5, 24], pos: [9, 6, 36], sh: cyan });
      cyl('cell', 5, 5, 22, [0, -8, -12], [90, 0, 0], cyan);
      cyl('tipcone', 0, 6, 24, [0, 6, 118], [90, 0, 0], cyan);
      ball('tip', 3.5, [0, 6, 131], white);
      ball('status', 2.5, [0, 17, -12], red);
      break;
    case 'fracture':
      // A rear ward: a dark plate with a glowing shard core and six angled shard cells.
      cyl('plate', 28, 28, 9, [0, 0, 0], [90, 0, 0], dark);
      cyl('rim', 24, 24, 4, [0, 0, 5], [90, 0, 0], trim);
      ball('core', 10, [0, 0, 8], yellow);
      box({ n: 'cellT', size: [36, 5, 6], pos: [0, 15, 6], rot: [0, 0, 10], sh: hull });
      box({ n: 'cellB', size: [36, 5, 6], pos: [0, -15, 6], rot: [0, 0, -10], sh: hull });
      box({ n: 'cellL', size: [5, 24, 6], pos: [-18, 0, 6], rot: [0, 0, -18], sh: hull });
      box({ n: 'cellR', size: [5, 24, 6], pos: [18, 0, 6], rot: [0, 0, 18], sh: hull });
      box({ n: 'shardTL', size: [12, 4, 5], pos: [-13, 12, 8], rot: [0, 0, 38], sh: yellow });
      box({ n: 'shardBR', size: [12, 4, 5], pos: [13, -12, 8], rot: [0, 0, 38], sh: yellow });
      break;
    case 'nanocloud':
      // A tower emitter array: a machined base, four arms and green nozzle pods.
      cyl('base', 25, 27, 7, [0, 3, 0], [0, 0, 0], dark);
      cyl('stem', 9, 12, 24, [0, 17, 0], [0, 0, 0], hull);
      cyl('ring', 18, 18, 4, [0, 30, 0], [0, 0, 0], green);
      ball('core', 8, [0, 28, 0], green);
      box({ n: 'armN', size: [6, 5, 30], pos: [0, 29, -20], sh: hull });
      box({ n: 'armS', size: [6, 5, 30], pos: [0, 29, 20], sh: hull });
      box({ n: 'armW', size: [30, 5, 6], pos: [-20, 29, 0], sh: hull });
      box({ n: 'armE', size: [30, 5, 6], pos: [20, 29, 0], sh: hull });
      cyl('nozN', 5, 7, 12, [0, 27, -34], [90, 0, 0], green);
      cyl('nozS', 5, 7, 12, [0, 27, 34], [90, 0, 0], green);
      cyl('nozW', 5, 7, 12, [-34, 27, 0], [0, 0, 90], green);
      cyl('nozE', 5, 7, 12, [34, 27, 0], [0, 0, 90], green);
      break;
    case 'phasestep':
      // A tower spine: a machined base, swept phase fins and a violet core ring.
      cyl('base', 21, 23, 7, [0, 3, 0], [0, 0, 0], dark);
      box({ n: 'spine', size: [12, 34, 40], pos: [0, 21, 0], sh: hull });
      box({ n: 'finL', size: [4, 24, 30], pos: [-13, 28, 4], rot: [0, 0, 15], sh: cyan });
      box({ n: 'finR', size: [4, 24, 30], pos: [13, 28, 4], rot: [0, 0, -15], sh: cyan });
      cyl('ring', 12, 12, 4, [0, 39, 2], [0, 0, 0], purple);
      ball('core', 6, [0, 39, 3], white);
      break;
    case 'empslug':
      // A sticky EMP canister: a rounded drum with dark bands and a blinking red lamp.
      box({ n: 'mount', size: [26, 16, 18], pos: [0, 0, -7], sh: dark });
      cyl('drum', 9, 10, 42, [0, 3, 21], [90, 0, 0], yellow);
      cyl('band1', 11, 11, 3, [0, 3, 11], [90, 0, 0], dark);
      cyl('band2', 11, 11, 3, [0, 3, 31], [90, 0, 0], dark);
      ball('cap', 7, [0, 3, 44], hull);
      ball('lamp', 3, [0, 14, 12], red);
      box({ n: 'padT', size: [10, 3, 8], pos: [0, 11, 21], sh: hull });
      box({ n: 'padB', size: [10, 3, 8], pos: [0, -5, 21], sh: hull });
      break;
  }

  if (botGroup && g.parent !== botGroup) botGroup.addChild(g, sym('preserveParent'));
}
