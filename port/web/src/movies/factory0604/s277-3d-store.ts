// factory0604 movie script 277 "3d store": the Buy/Sell preview's 3D, copying a part's
// models from the parts member ("tumbitar") into the preview member and centring the
// robot group on them. Also a debugging recolour of the texter cast and a table of
// weapon mass points (unused).

import { member } from '../../director';
import { vector, type Group3D, type Shockwave3dMember } from '../../director/s3d';
import { LList, LPropList, add, div, lingoString, neg, propList, sym, type LValue, type LVector } from '../../lingo';
import { castLib } from '../../director';
import { put } from '../../director';
import { InstallFloaters } from '../robotwars/s006-3d-scripts';
import { BuildWeaponProxy, PROXY_PARTS, type ProxyMount } from '../robotwars/proxy-parts';
import { propOf } from './util';

export function InstallStorePart(botGroup: Group3D, srcMember: Shockwave3dMember, dstMember: Shockwave3dMember, part: LValue) {
  if (propOf(part, 'model') === undefined) return;
  let adjustV: LVector = vector(0, 0, 0);
  const models = propOf(part, 'model') as LList;
  for (const m of models) {
    let name = lingoString(m);
    // Wheels: every pass takes the first wheel model (the others are mirrored copies).
    if (propOf(part, 'typ') === sym('hjul')) name = lingoString(models.getAt(1));
    // Floaters have no model in the robot members: build their boxes in the preview.
    if (PROXY_PARTS[name]) {
      // The Buy/Sell preview's camera looks at the origin, so centre the part there
      // instead of mounting it at its real tower/front/rear spot. A tower part at
      // y=130 sat above the preview window; the front/rear ones sat far to one side.
      BuildWeaponProxy(dstMember, botGroup, name, '', 'preview' as ProxyMount);
      return;
    }
    if (propOf(part, 'namn') === 'Anti-Grav Pods') {
      InstallFloaters(dstMember, botGroup);
      botGroup.worldPosition = vector(0, -12, -13);
      return;
    }
    if (srcMember.model(name) === undefined) {
      put('No model or group for this part: ' + name);
      continue;
    }
    if (dstMember.model(name) !== undefined) {
      put('Model name exists already: ' + name);
      continue;
    }
    dstMember.cloneModelFromCastmember(name, name, srcMember);
    dstMember.model(name).worldPosition = srcMember.model(name).worldPosition;
    dstMember.model(name).transform = srcMember.model(name).getWorldTransform();
    botGroup.addChild(dstMember.model(name), sym('preserveParent'));
    adjustV = add(adjustV, srcMember.model(name).worldPosition) as LVector;
  }
  adjustV = div(adjustV, models.count + 0.0001) as LVector;
  botGroup.worldPosition = neg(adjustV) as LVector;
}

export function UnInstallStorePart(dstMember: Shockwave3dMember, part: LValue) {
  if (propOf(part, 'model') === undefined) return;
  // The proxy weapons are groups, not models, so delete those instead.
  const proxyKeys: string[] = [];
  for (const m of propOf(part, 'model') as LList) {
    const key = PROXY_PARTS[lingoString(m)];
    if (key) proxyKeys.push(key);
  }
  if (proxyKeys.length > 0) {
    for (const key of proxyKeys) {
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
  if (propOf(part, 'namn') === 'Anti-Grav Pods') {
    for (let i = 1; i <= 4; i++) {
      const g = dstMember.group('floater' + i);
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
  for (const name of propOf(part, 'model') as LList) dstMember.deleteModel(lingoString(name));
}

export function setcolors() {
  const texter = castLib('texter');
  for (let i = 1; i <= texter.memberCount; i++) {
    const m = member(i, 'texter');
    if ('backColor' in m) (m as { backColor: unknown }).backColor = 249;
  }
}

export function createMassPointList(): LPropList {
  const tList = new LPropList();
  const entry = (n: number, x: number, y: number, z: number) => propList(sym('modelnum'), n, sym('vectorPos'), vector(x, y, z));
  tList.addProp(sym('v2'), entry(1, 0.0611, -0.1005, 59.3431));
  tList.addProp(sym('v3'), entry(2, -54.3917, -3.9363, -0.1791));
  tList.addProp(sym('v4'), entry(2, 0, 0, 0));
  tList.addProp(sym('v5'), entry(1, 0, 0, 0));
  tList.addProp(sym('v6'), entry(1, 0, 0, 0));
  tList.addProp(sym('v7'), entry(3, 0, 0, 0));
  tList.addProp(sym('v8'), entry(1, 0, 0, 0));
  tList.addProp(sym('v9'), entry(2, 0, 0, 0));
  tList.addProp(sym('v10'), entry(1, 0, 0, 0));
  tList.addProp(sym('v11'), entry(2, 0, 0, 0));
  tList.addProp(sym('v12'), entry(4, 0, 0, 0));
  return tList;
}
