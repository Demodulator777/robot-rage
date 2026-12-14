// factory0604 behavior 302 "vapendrop": the "Select Category" drop-down. Its text opens
// into the category list (member "vapendropmenu", 15 px lines); choosing one shows its
// first part and goes to its page.
//
// The original score puts this behavior on sprite 59 for frames 101-159, but the Super
// Weapons pages reuse sprite 59 (and 60) for list rows. On those pages the score's copy
// therefore hides behind a row and its clicks land on the wrong thing. The Buy frame
// script installs one puppet copy on fixed channels 380/381 instead; the score copies
// are ignored.

import { Behavior, go, member, puppetSprite, rgbColor, sendSprite, sprite, the } from '../../director';
import { LList, line, point, sym, type LSymbol, type LValue } from '../../lingo';

/** The puppet dropdown and its text. High channels, above every Buy-room sprite. */
export const DROP_SPRITE = 380;
const DROP_TEXT_SPRITE = 381;
/** The category chosen last, kept when a part page swaps the Buy frame script. */
let lastPlace = 'Select Category';

export class Vapendrop extends Behavior {
  sp = 0;
  pState: LSymbol | undefined;
  pPlace: LValue;
  pLineSpace = 0;
  pV = 0;
  pGoList = new LList();
  pItemlist = new LList();
  pname: LValue;
  /** True for the score's copies on sprite 59, which must not touch the reused rows. */
  ignored = false;

  beginSprite() {
    this.sp = this.spriteNum;
    if (this.sp !== DROP_SPRITE) {
      this.ignored = true;
      return;
    }
    this.pPlace = lastPlace;
    sprite(this.sp + 1).member.text = this.pPlace;
    this.pState = sym('up');
    this.pLineSpace = 15;
    this.pV = sprite(this.sp + 1).locV;
    this.pGoList = new LList([104, 111, 117, 124, 128, 152]);
    this.pItemlist = new LList([sym('r1'), sym('h1'), sym('ma1'), sym('b1'), sym('v13'), sym('p1')]);
    // Entering the Buy room starts closed on "Select Category". Opening here would show
    // the menu over the room's top bar before the player has clicked anything.
  }

  mouseLeave() {
    if (this.ignored) return;
    this.pState = sym('up');
    this.setMember();
  }

  mouseUp() {
    if (this.ignored) return;
    // Commit on release, as the original did. If the category were chosen on mouseDown,
    // the frame would change before the pointerup and that release would land on a list
    // row of the new page, opening a second part (Weapons -> Power Axe, etc.).
    if (this.pState === sym('go')) this.choose();
  }

  mouseDown() {
    if (this.ignored) return;
    if (this.pState === sym('up')) {
      this.pState = sym('down');
      this.setMember();
    } else if (this.getline() > 0) {
      this.pState = sym('go');
    }
  }

  mouseUpOutSide() {
    if (this.ignored) return;
    if (this.pState === sym('go') || this.pState === sym('down')) {
      this.pState = sym('up');
      this.setMember();
    }
  }

  /** The highlighted category: label it, show its first part, then go to its page. */
  choose() {
    const nr = this.getline();
    if (nr <= 0 || nr > this.pGoList.count) {
      this.pState = sym('up');
      this.setMember();
      return;
    }
    this.pPlace = line(member('vapendropmenu').text, nr + 1);
    lastPlace = String(this.pPlace);
    this.pname = this.pItemlist.getAt(nr);
    sendSprite(6, 'InitRobot');
    sendSprite(6, 'Show3DPart', this.pname);
    this.pState = sym('up');
    this.setMember();
    go(this.pGoList.getAt(nr) as number);
  }

  // Called without `me` in the original: handlers of the same script.
  setMember() {
    if (this.ignored) return;
    if (this.pState === sym('up')) {
      sprite(this.sp + 1).member.text = this.pPlace;
      sprite(this.sp).member = member('vapendrop1');
    } else {
      sprite(this.sp + 1).member.text = member('vapendropmenu').text;
      sprite(this.sp).member = member('vapendrop2');
    }
  }

  getline() {
    if (this.ignored) return 0;
    return Math.trunc((the.mouseV - this.pV) / this.pLineSpace);
  }
}

/** Put the one working category dropdown on the Buy pages (called by the frame script). */
export function installVapendrop() {
  // The score's copy sits on a channel that is a list row on the Super Weapons pages.
  sprite(59).scriptInstanceList = [];
  // A fresh visit to the Buy room starts from the neutral label. Part pages (205-211)
  // keep the category chosen on the list they came from.
  if (the.frame === 101) lastPlace = 'Select Category';

  const base = sprite(DROP_SPRITE);
  base.puppet = true;
  base.member = member('vapendrop1');
  base.loc = point(50, 213);
  base.locZ = 480;
  base.ink = 0;
  base.blend = 100;
  base.visible = true;

  const text = sprite(DROP_TEXT_SPRITE);
  text.puppet = true;
  text.member = member('vapendroptext');
  text.loc = point(60, 210);
  text.locZ = 481;
  text.ink = 36;
  text.backColor = rgbColor(238, 238, 238);
  text.blend = 100;
  text.visible = true;

  // The score's own dropdown/graphics can sit over the list on some pages (on the Super
  // Weapons pages channel 59 is a blank list row). The puppet replaces it everywhere.
  sprite(59).visible = false;
  sprite(60).visible = false;

  const drop = new Vapendrop();
  drop.spriteNum = DROP_SPRITE;
  base.scriptInstanceList = [drop];
  drop.beginSprite();
}

/** Remove the puppet dropdown when the Buy frame script ends. */
export function removeVapendrop() {
  for (const n of [DROP_SPRITE, DROP_TEXT_SPRITE]) {
    sprite(n).scriptInstanceList = [];
    puppetSprite(n, 0);
    sprite(n).clear();
  }
  // `visible` belongs to the channel, so a Buy page that hid the score copy must put it
  // back for the rooms after it.
  sprite(59).visible = true;
  sprite(60).visible = true;
}
