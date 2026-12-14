// arena104 parent script 24 "wheel h6" (the port's Floaters): the robot hovers on four
// boxes. They do not roll, they grip fully (no slide), and they accelerate hard and stop
// the moment the throttle is released.

import type { Group3D, Model } from '../../director/s3d';
import type { LList } from '../../lingo';

export class WheelH6 {
  robot: Group3D;
  rsp: number;
  modelList: Model[] = [];
  turnRadius: number;
  slip: number;
  acceleration: number;
  floater: number;

  constructor(robot0: Group3D, rsp0: number, _L: LList, _rn: number) {
    this.robot = robot0;
    this.rsp = rsp0;
    this.turnRadius = 1.8;
    this.slip = 0;
    this.acceleration = 2.4;
    this.floater = 1;
  }

  exitFrame() {
    // The boxes do not spin.
  }
}
