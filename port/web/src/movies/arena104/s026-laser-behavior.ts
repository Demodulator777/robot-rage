// arena104 behavior 26 "laser behavior": one laser shot (vapen v3). For 1.2 s the beam
// model "laserray<n>" is cast along the robot's heading, stretched to the first thing
// it meets (a barrel, the city, a plane, a robot), with sparks there; the first frame
// it meets the other robot does v3's damage.

import { G, dot, member, put, sendSprite, sprite, the } from '../../director';
import * as THREE from 'three';
import { transform, vector, type Model, type ModelResource } from '../../director/s3d';
import { LList, LPropList, LVector, contains, rgb, sym, type LSymbol, type LValue } from '../../lingo';
import { playsound } from '../robotwars/s030-soundscript';
import { world } from './weapon-util';
import { currentMap } from '../../custommap';
import { GROUND, stageX, stageZ } from '../../mapscene';
import { FENCE_OFFSET, FENCE_WIDTH } from '../../mapdata';

// global world, gRobot1, gRobot2, gPartDescription, gPlayerNumber

export class LaserBehavior {
  sp: number;
  x: number;
  y: number;
  z: number;
  m: Model | undefined = undefined;
  col: LValue = undefined;
  robotSp: number;
  robot2Sp: number | undefined = undefined;
  pr: ModelResource | undefined = undefined;
  parent: LValue = undefined;
  rnum: LValue = undefined;
  pstartTime: number;
  state: LSymbol;
  angle: number | undefined = undefined;
  suffix: string | undefined = undefined;
  pHit: number;

  constructor(sp0: number, _name0: string, v0: LVector, _rnum: number, rsp: number, angle0: number) {
    this.sp = sp0;
    this.robotSp = rsp;
    this.x = v0.x;
    this.y = v0.y;
    this.z = v0.z;
    this.pHit = 0;
    this.pstartTime = the.milliSeconds;
    if (world().model('fire' + this.sp) === undefined) {
      this.m = world().newModel('fire' + this.sp);
      this.m.parent = world().group('world');
      if (rsp === 10) {
        this.robot2Sp = 20;
        this.suffix = '1';
      } else if (rsp === 30) {
        // The custom map's second house robot is robot 2's data on a robot3 group.
        this.robot2Sp = 10;
        this.suffix = '3';
      } else {
        this.robot2Sp = 10;
        this.suffix = '2';
      }
      if (G.gPlayerNumber === 2 && rsp !== 30) {
        if (rsp === 10) {
          this.suffix = '2';
        } else {
          this.suffix = '1';
        }
      }
      this.angle = angle0;
      const pr = (this.pr = world().newModelResource('laserhit' + this.sp, sym('particle')));
      const ttexture = world().texture('laser1');
      if (!ttexture) {
        pr.texture = world().newTexture('laser1', sym('fromImageObject'), member('laser').image);
      } else {
        pr.texture = world().texture('laser1');
      }
      this.m.resource = pr;
      pr.emitter.numParticles = 50;
      pr.lifeTime = 1000;
      pr.colorRange.start = rgb(255, 255, 255);
      pr.colorRange.end = rgb(0, 0, 0);
      pr.tweenMode = sym('age');
      pr.sizeRange.start = 60;
      pr.sizeRange.end = 1;
      pr.blendRange.start = 100;
      pr.blendRange.end = 100;
      pr.emitter.mode = sym('stream');
      pr.emitter.loop = 0;
      pr.emitter.angle = 90;
      pr.emitter.minSpeed = 100.0;
      pr.emitter.maxSpeed = 200.0;
      pr.emitter.distribution = sym('gaussian');
      pr.emitter.path = new LList([]);
      pr.emitter.pathStrength = 0.0;
      pr.drag = 0.0;
      pr.gravity = vector(0.0, -20, 0.0);
      pr.wind = vector(0.0, 0.0, 0.0);
    }
    this.state = sym('explode');
  }

  InitLaser() {}

  prepareFrame() {
    switch (this.state) {
      case sym('explode'): {
        const pr = this.pr;
        if (pr !== undefined) {
          pr.emitter.loop = 1;
          const TRN = transform();
          TRN.rotate(5, 0, 0);
          TRN.rotation.y = 90 - sprite(this.robotSp).rotation;
          const ray = world().model('laserray' + this.suffix);
          const pos = ray.worldPosition;
          ray.visibility = sym('both');
          // Draw the beam after oil slicks and other transparent effects, as the Ion Lance beam does.
          ray.obj.traverse((o) => {
            const mesh = o as { isMesh?: boolean; renderOrder: number };
            if (mesh.isMesh) mesh.renderOrder = 20;
          });
          // Oil puddles are models the ray hits but the laser passes through. A limit of 10
          // models can fill up with puddle pieces and hide the robot or wall behind them.
          const rayDir = new THREE.Vector3(TRN.zAxis.x, TRN.zAxis.y, TRN.zAxis.z).normalize();
          const rayOrigin = new THREE.Vector3(pos.x, pos.y, pos.z);
          const laspos0 = world().model('laserray' + this.suffix).worldPosition;

          let bestDist = Infinity;
          let bestHitpos: LVector | null = null;
          let bestNormal: LVector | undefined;
          let bestIsRobot = false;
          let hitFound = false;

          // 1. Arena models and robot dummy boxes from the Shockwave world.
          const list = world().modelsUnderRay(pos, TRN.zAxis, 64, sym('detailed'));
          for (let i = 1; i <= list.count; i++) {
            const hit = list.getAt(i) as LPropList;
            const model = hit.getaProp(sym('model')) as Model;
            const parentName = model.parent ? model.parent.name : '';
            const accepted =
              !contains(model.name, 'laserkanon' + this.suffix) &&
              !contains(model.name, 'laserray') &&
              (
                (
                  (contains(model.name, 'barrel') || contains(model.name, 'stad') || contains(model.name, 'plan')) &&
                  model.visibility !== sym('none')
                ) ||
                contains(parentName, 'robot') || contains(parentName, '_sphere') || contains(parentName, 'emphit')
              );
            if (!accepted) continue;
            put(model.name);
            const hitpos = hit.getaProp(sym('isectPosition')) as LVector;
            const d = hitpos.distanceTo(laspos0);
            if (d < bestDist) {
              bestDist = d;
              bestHitpos = hitpos;
              bestNormal = hit.getaProp(sym('isectNormal')) as LVector;
              bestIsRobot = contains(parentName, 'robot');
              hitFound = true;
            }
          }

          // 2. Custom map geometry (walls, kerbs, props) in the testmap group.
          const testMapGroup = world().world.obj.getObjectByName('testmap');
          if (testMapGroup) {
            const raycast = new THREE.Raycaster(rayOrigin, rayDir);
            const hits = raycast.intersectObject(testMapGroup, true);
            if (hits.length > 0) {
              const hit = hits[0];
              if (hit.distance < bestDist) {
                bestDist = hit.distance;
                bestHitpos = new LVector(hit.point.x, hit.point.y, hit.point.z);
                if (hit.face) {
                  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
                  bestNormal = new LVector(n.x, n.y, n.z);
                }
                bestIsRobot = false;
                hitFound = true;
              }
            }
          }

          // 3. Map fences (collision-only lines) treated as vertical walls.
          const map = currentMap();
          if (map?.fences?.length) {
            const ray = new THREE.Ray(rayOrigin, rayDir);
            for (const f of map.fences) {
              const width = f.width ?? FENCE_OFFSET * 2;
              const halfLenMap = (f.bottom - f.top) / 2;
              const cyMap = (f.top + f.bottom) / 2;
              const rot = (f.rotation ?? 0) * Math.PI / 180;
              const cos = Math.cos(rot);
              const sin = Math.sin(rot);
              for (const side of [-1, 1]) {
                const off = side * width / 2;
                // line centre in map coords
                const cxMap = f.h + off * cos;
                const cyMap2 = cyMap + off * sin;
                // world coords
                const wx = stageX(cxMap);
                const wz = stageZ(cyMap2);
                const halfW = (FENCE_WIDTH * 20) / 2;
                const halfLen = halfLenMap * 20;
                // OBB in world space, rotated about Y
                const box = new THREE.Box3(
                  new THREE.Vector3(-halfW, 0, -halfLen),
                  new THREE.Vector3(halfW, 200, halfLen),
                );
                const matrix = new THREE.Matrix4();
                matrix.makeRotationY(rot);
                matrix.setPosition(wx, GROUND, wz);
                const inv = matrix.clone().invert();
                const localOrigin = rayOrigin.clone().applyMatrix4(inv);
                const localDir = rayDir.clone().transformDirection(inv);
                const localRay = new THREE.Ray(localOrigin, localDir);
                const localPt = new THREE.Vector3();
                if (!localRay.intersectBox(box, localPt)) continue;
                const pt = localPt.clone().applyMatrix4(matrix);
                if (rayDir.dot(pt.clone().sub(rayOrigin)) <= 0) continue;
                const d = pt.distanceTo(rayOrigin);
                if (d < bestDist) {
                  bestDist = d;
                  bestHitpos = new LVector(pt.x, pt.y, pt.z);
                  bestNormal = new LVector(rayDir.x, 0, rayDir.z);
                  bestIsRobot = false;
                  hitFound = true;
                }
              }
            }
          }

          if (hitFound && bestHitpos) {
            const dist = bestHitpos.distanceTo(laspos0) / 20.0;
            world().model('laserray' + this.suffix).transform.scale.z = dist;
            world().model('laserray' + this.suffix).pointAt(bestHitpos);
            pr.emitter.region = new LList([bestHitpos]);
            if (bestNormal) pr.emitter.direction = bestNormal;
            if (bestIsRobot && this.pHit === 0) {
              playsound('laserhit', 255);
              sendSprite(this.robot2Sp!, 'damage', dot(G.gPartDescription, 'v3', 'skada'), sym('torn'));
              this.pHit = 1;
            }
          } else {
            // No surface found: extend the beam to its full length instead of leaving
            // a stale/shortened beam from a previous frame.
            const end = new LVector(
              laspos0.x + TRN.zAxis.x * 2500,
              laspos0.y + TRN.zAxis.y * 2500,
              laspos0.z + TRN.zAxis.z * 2500,
            );
            world().model('laserray' + this.suffix).transform.scale.z = 125;
            world().model('laserray' + this.suffix).pointAt(end);
          }
        }
        if (the.milliSeconds > this.pstartTime + 1200) {
          world().model('laserray' + this.suffix).visibility = sym('none');
          if (this.pr !== undefined) {
            this.pr.emitter.loop = 0;
          }
        }
        if (the.milliSeconds > this.pstartTime + 2000) {
          this.state = sym('Remove');
        }
        break;
      }
      case sym('Remove'):
        this.pHit = 0;
        if (this.pr !== undefined) {
          this.pr.emitter.loop = 0;
        }
        sendSprite(0, 'removeSprite', this.sp);
        this.state = sym('doneMine');
        if (this.m === undefined) {
          return;
        }
        if (world().model(this.m.name) !== undefined) {
          world().deleteModel(this.m.name);
          world().deleteModelResource('laserhit' + this.sp);
          this.m = undefined;
        }
        break;
    }
  }

  endSprite() {
    if (this.m === undefined) {
      return;
    }
    if (world().model(this.m.name) !== undefined) {
      world().deleteModel(this.m.name);
      world().deleteModelResource('laserhit' + this.sp);
      this.m = undefined;
    }
  }

  doneSprite() {
    this.state = sym('nada');
    if (this.m === undefined) {
      return;
    }
    if (world().model(this.m.name) !== undefined) {
      world().deleteModel(this.m.name);
      world().deleteModelResource('laserhit' + this.sp);
      this.m = undefined;
    }
  }
}
