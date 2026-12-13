// arena104 behavior 179 "snurra" (sprite 2 on frame 9, before every round): builds both
// robots and the world, then circles the camera half way round the arena before the
// round starts.

import { G, go, put, the } from '../../director';
import { vector, type Shockwave3dMember } from '../../director/s3d';
import { add } from '../../lingo';
import { BuildRobots } from '../robotwars/s006-3d-scripts';
import { BuildWorld } from './s006-arena-3d';
import { n } from './util';
import { buildBattleBots, buildLobbyBot } from '../../houserobot';

// global world

const world = (): Shockwave3dMember => G.world;

export class Snurra {
  pDeg: number | undefined = undefined;

  beginSprite() {
    // A robot with a bad setup (an unsaved card from the server) must not stop the
    // world from being built: otherwise the arena stays on this frame's black
    // loading view. Build the world and the camera whatever the robots did.
    try {
      BuildRobots();
      if (G.gBattle4 === 1) buildBattleBots();
      else if (G.gBotMatch === 1) buildLobbyBot();
    } catch (err) {
      put('robot build failed: ' + String(err));
    }
    put('done building robots');
    BuildWorld();
    put('done building world');
    const grp = world().newGroup('camgroup');
    world().camera(1).parent = grp;
    world().camera(1).worldPosition = vector(12000, 6000, -12000);
    world().camera(1).pointAt(vector(0, 0, 0));
    world().camera(1).hither = 30;
  }

  exitFrame() {
    const camgroup = world().group('camgroup');
    if (!camgroup) {
      // The world build did not make the camera group: go on instead of throwing
      // here every frame and leaving the arena on its black loading view.
      world().camera(1).hither = 1;
      go(the.frame + 1);
      return;
    }
    camgroup.rotate(0, 1, 0);
    this.pDeg = n(add(this.pDeg, 2));
    if (this.pDeg > 180) {
      camgroup.transform.rotation = vector(0, 0, 0);
      world().camera(1).hither = 1;
      go(the.frame + 1);
    }
    go(the.frame);
  }
}
