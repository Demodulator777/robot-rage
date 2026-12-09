// arena104 behavior 10 "fire behavior", on the fire pit's sprite: the robot behavior's
// initFire / stopFire switch the pit between smoke and flames (InitFirePit made both).

import { world } from './weapon-util';

// global world

export class FireBehavior {
  sp: number | undefined = undefined;
  x: unknown = undefined;
  y: unknown = undefined;
  z: unknown = undefined;
  m: unknown = undefined;
  col: unknown = undefined;
  pstartTime: unknown = undefined;
  state: unknown = undefined;

  initFire() {
    const fire = world().modelResource('pitfire');
    const smoke = world().modelResource('pitsmoke');
    // A custom map without a fire pit (or a world rebuilt after the pit was removed) has
    // no pit resources: the robot behavior still broadcasts initFire/stopFire, so ignore.
    if (!fire?.emitter || !smoke?.emitter) return;
    if (Number(fire.emitter.loop) === 0) {
      fire.emitter.loop = 1;
      fire.blendRange.start = 100;
      fire.emitter.numParticles = 50;
      smoke.emitter.loop = 0;
    }
  }

  stopFire() {
    const fire = world().modelResource('pitfire');
    const smoke = world().modelResource('pitsmoke');
    if (!fire?.emitter || !smoke?.emitter) return;
    if (Number(smoke.emitter.loop) === 0) {
      smoke.emitter.loop = 1;
      smoke.emitter.numParticles = 50;
      fire.emitter.loop = 0;
    }
  }
}
