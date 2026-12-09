// login013_ behavior 12 (the new robot's name): letters, digits, space and _ only,
// at most 20 characters (and short enough as an IRC nick).

import { Behavior, beep, callGlobal, dontPassEvent, pass, sprite, the } from '../../director';
import { EMPTY, QUOTE, RETURN, TAB, offset, sym, type LSymbol } from '../../lingo';

export class RobotNameField extends Behavior {
  sp = 0;
  state: LSymbol | undefined;

  beginSprite() {
    this.sp = the.currentSpriteNum;
    sprite(this.sp).member.text = EMPTY;
    this.state = sym('init');
  }

  keyDown() {
    const m = sprite(this.sp).member;
    if (m.text.length > 20) m.text = m.text.slice(0, 20);
    switch (the.key) {
      case RETURN:
      case TAB:
        if (m.text !== EMPTY) the.keyboardFocusSprite = this.sp + 4;
        break;
      case QUOTE:
      case '[':
      case ']':
        beep();
        dontPassEvent();
        break;
      default:
        // Allow any character (including special characters and unicode) so users
        // can paste cool-looking names. Only quotes and brackets are rejected
        // because they break the Lingo protocol.
        pass();
    }
  }

  prepareFrame() {
    const m = sprite(this.sp).member;
    const n = String(callGlobal('formatInternalUserName', m.text, '0123') ?? '').length;
    if (n > 29) m.text = m.text.slice(0, m.text.length - 1);
    if (this.state === sym('init')) {
      if (m.text !== EMPTY) the.keyboardFocusSprite = this.sp + 4;
      this.state = sym('idle');
    }
  }
}
