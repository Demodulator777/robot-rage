// arena104 behavior 13, the frame script of frame 1, where a match enters the arena:
// the round count starts over and InitMultiUser takes over the lobby's connection.

import { G, sendSprite, the } from '../../director';
import { sym } from '../../lingo';
import { installCustomMap2D } from '../../custommap';
import { InitMultiUser } from './s008-multiuser-scripts';

export class Script13 {
  exitFrame() {
    // global gTimeDiff, gPlayerNumber, gpingtime, gWonGames, gLostGames, gMatchscore
    G.gMatchscore = 0;
    sendSprite(1, sym('usedoktor'));
    G.gpingtime = the.milliSeconds;
    // A local 4-way battle has no opponent connection: the frame script drives it alone.
    if (G.gBattle4 !== 1) InitMultiUser();
    // ?map= installs before playback in main.ts. A match entered from the lobby arrives
    // here instead, after the arena's sprites and casts exist and before round 1 starts.
    if (G.gCustomMap) installCustomMap2D();
    G.gWonGames = 0;
    G.gLostGames = 0;
    G.gTimeDiff = undefined;
  }
}
