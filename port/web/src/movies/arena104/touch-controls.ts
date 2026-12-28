// The port's touch controls for the arena (phones and tablets; src/mobile.ts says when a
// page is in touch mode, ?touch=1 and ?touch=0 force it). Only while a match or Training
// is being played, from the countdown on, and not while the chat line is open:
//
// - a stick at the bottom left for the arrows (up drives forward, down back, left and
//   right turn; diagonals press two);
// - a button for each of the robot's weapons at the bottom right, showing just its key
//   (the panel names the weapons): Z, X and C fire the first, second and third weapon
//   (initWeapons numbers them as the control panel lists them, "(Z) Flamethrower"). A
//   quick tap fires once, so tapping again and again fires quickly; a finger left on a
//   button for a moment locks the weapon on, and letting go leaves it on until the
//   button is tapped once more. A passive part (the plough, the spikes), which has no
//   key, gets no button;
// - a camera button at the 3D view's top right (just above it when held upright), which
//   steps through the views 1, 2 and 3 as the keys do.
//
// They press the keys through Player.virtualKey, so the arena reads them exactly as the
// keyboard's (keyMap, the frame script's keyUp). On a phone they sit on the strips of
// panel art beside the control panel, reaching up into the 3D view's lower corners;
// where those strips are too narrow (a tablet), just above the panel. Never over the
// panel's buttons (surrender, chat, the doors) or the middle of the view.

import { STAGE_H, bootHooks, type Player } from '../../director';
import { sym, type LSymbol } from '../../lingo';
import { onTouchMode, safeInsets } from '../../mobile';
import { setting } from '../../settings';
import { MainFramescript } from './s002-main-framescript';
import { raceFinished } from '../../custommap';
import { BackyardFramescript } from './s004-backyard-framescript';
import { PANEL_TOP } from './enhancements';

/** The frame scripts' states in which the robot is driven (and the countdown before). */
const MATCH_STATES = ['three', 'wait3', 'two', 'wait2', 'one', 'wait1', 'run', 'initfadeout', 'fadeOut', 'activate', 'idle'].map(sym);
const TRAINING_STATES = ['init', 'init2', 'idle'].map(sym);

/** How long a finger rests on a fire button before it locks the weapon on. */
const HOLD_MS = 300;
/**
 * The shortest a tap keeps its key down. The game reads the keys once a frame (keyMap in
 * the frame script), so a press shorter than a frame or two would never be seen: each tap
 * would fire nothing.
 */
const TAP_MS = 90;

/** A match or Training is being played: the controls are up. */
function playing(p: Player): boolean {
  if (p.movie?.name !== 'arena104') return false;
  const fs = p.frameScript;
  const states = fs instanceof MainFramescript ? MATCH_STATES : fs instanceof BackyardFramescript ? TRAINING_STATES : null;
  if (!states || !states.includes((fs as { state: LSymbol }).state)) return false;
  // The chat line (sprite 211) takes the keys while it's open.
  return p.sprite(211).getProp('state') === sym('hidden');
}

/** Weapon slot n's key and name from the control panel's text ("(Z)\tName"; no key for a passive part). */
function weaponOf(p: Player, n: number): string {
  const text = String((p.member(`weapon${n} text`) as { text?: string } | undefined)?.text ?? '');
  return text.startsWith('(') ? text.split('\t').slice(1).join(' ').trim() || '?' : '';
}

const CSS = `
#touch-controls { position: fixed; inset: 0; z-index: 2; pointer-events: none; display: none; touch-action: none; user-select: none; -webkit-user-select: none; font-family: sans-serif; }
#touch-controls.up { display: block; }
#touch-controls > div { position: absolute; pointer-events: auto; box-sizing: border-box; border-radius: 50%; touch-action: none; }
#touch-controls .stick { background: rgba(0, 0, 0, 0.22); border: 2px solid rgba(255, 255, 255, 0.35); }
#touch-controls .knob { position: absolute; left: 50%; top: 50%; width: 42%; height: 42%; margin: -21% 0 0 -21%; border-radius: 50%;
  background: rgba(255, 255, 255, 0.30); border: 2px solid rgba(255, 255, 255, 0.55); box-sizing: border-box; }
#touch-controls .arrow { position: absolute; width: 0; height: 0; border: 7px solid transparent; opacity: 0.55; }
#touch-controls .fire, #touch-controls .cam { background: rgba(0, 0, 0, 0.28); text-shadow: 0 1px 2px #000; border: 2px solid rgba(255, 255, 255, 0.40); color: rgba(255, 255, 255, 0.85);
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; overflow: hidden; }
#touch-controls .fire.down, #touch-controls .cam.down { background: rgba(255, 220, 60, 0.40); border-color: rgba(255, 230, 120, 0.85); }
#touch-controls .fire.locked { background: rgba(255, 190, 40, 0.55); border-color: rgba(255, 240, 150, 0.95); box-shadow: 0 0 0 3px rgba(255, 220, 60, 0.35); }
#touch-controls .fire.locked::after { content: ''; position: absolute; width: 22%; height: 22%; border-radius: 50%; background: rgba(255, 240, 150, 0.9); }
#touch-controls .fire b { font-size: 1.7em; line-height: 1; }
#touch-controls .boost { background: linear-gradient(145deg, rgba(5,10,20,0.9), rgba(8,20,35,0.9)); border: 2px solid rgba(0,255,255,0.55); color: #d8f6ff; font: 700 15px/1.2 ui-monospace,Consolas,monospace; letter-spacing: 0.04em; text-transform: uppercase;
  display: flex; align-items: center; justify-content: center; touch-action: none; clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
  box-shadow: 0 0 20px rgba(0,220,255,0.35), inset 0 0 30px rgba(0,180,255,0.08); text-shadow: 0 0 8px rgba(0,255,255,0.45); }
#touch-controls .boost.down { background: linear-gradient(145deg, rgba(40,25,5,0.9), rgba(60,35,8,0.9)); border-color: rgba(255,220,60,0.85); color: #fff3a0; box-shadow: 0 0 24px rgba(255,220,60,0.85), inset 0 0 20px rgba(255,180,40,0.25); }
`;

class TouchControls {
  private readonly root = document.createElement('div');
  private readonly stick = document.createElement('div');
  private readonly knob = document.createElement('div');
  private readonly fires: HTMLDivElement[] = [];
  private readonly cam = document.createElement('div');
  private readonly spyCam = document.createElement('div');
  private readonly rearCam = document.createElement('div');
  private readonly spyPlus = document.createElement('div');
  private readonly spyMinus = document.createElement('div');
  private readonly spyClear = document.createElement('div');
  private readonly rearStatic = document.createElement('div');
  private readonly raceLeft = document.createElement('div');
  private readonly raceRight = document.createElement('div');
  private readonly raceBrake = document.createElement('div');
  private readonly boostBtn = document.createElement('div');
  private readonly raceMode = new URLSearchParams(location.search).get('mode') === 'race';
  /** The keys these controls hold down. */
  private readonly held = new Set<string>();
  /** The weapons a finger left on their button has locked on. */
  private readonly locked = new Set<string>();
  /** The fire buttons a finger is on: its element and when the finger got there. */
  private readonly presses = new Map<string, { el: HTMLDivElement; time: number; stop: boolean }>();
  /** Keys lifted by a tap that wait TAP_MS from the press before they go up. */
  private readonly releases = new Map<string, number>();
  private stickPointers = new Map<number, { clientX: number; clientY: number }>();
  private shown = false;
  private labels = '';
  private size = '';

  constructor(private readonly p: Player) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.root.id = 'touch-controls';
    if (this.raceMode) {
      this.raceLeft.className = 'race-zone';
      this.raceRight.className = 'race-zone';
      this.raceBrake.className = 'race-zone';
      this.raceLeft.style.cssText = 'position:absolute;left:0;top:0;width:42%;height:100%;pointer-events:auto;';
      this.raceRight.style.cssText = 'position:absolute;right:0;top:0;width:42%;height:100%;pointer-events:auto;';
      this.raceBrake.style.cssText = 'position:absolute;left:30%;bottom:0;width:40%;height:32%;pointer-events:auto;';
      this.bindRaceZone(this.raceLeft, 'ArrowLeft');
      this.bindRaceZone(this.raceRight, 'ArrowRight');
      this.bindRaceBrake(this.raceBrake);
      this.root.append(this.raceLeft, this.raceRight, this.raceBrake);
    } else {
      this.stick.className = 'stick';
    this.knob.className = 'knob';
    this.stick.append(this.knob);
    for (const [side, edge] of [['top', 'bottom'], ['bottom', 'top'], ['left', 'right'], ['right', 'left']]) {
      const a = document.createElement('div');
      a.className = 'arrow';
      Object.assign(a.style, { [side]: '5%', [edge === 'bottom' || edge === 'top' ? 'left' : 'top']: 'calc(50% - 7px)', [`border-${edge}-color`]: '#fff' });
      this.stick.append(a);
    }
    this.root.append(this.stick);
    for (const key of ['KeyZ', 'KeyX', 'KeyC']) {
      const b = document.createElement('div');
      b.className = 'fire';
      b.dataset.key = key;
      this.bindFire(b, key);
      this.fires.push(b);
      this.root.append(b);
    }

    this.spyCam.className = 'cam';
    this.spyCam.textContent = 'V';
    this.hold(this.spyCam, () => {}, () => this.toggleSpy());
    this.root.append(this.spyCam);
    this.rearCam.className = 'cam';
    this.rearCam.textContent = 'B';
    this.hold(this.rearCam, () => {}, () => this.toggleRear());
    this.root.append(this.rearCam);
    // Zoom buttons hold their key while the finger stays, so zoom keeps going.
    for (const [el, label, code] of [
      [this.spyPlus, '+', 'KeyN'],
      [this.spyMinus, '-', 'KeyM'],
    ] as [HTMLDivElement, string, string][]) {
      el.className = 'cam';
      el.textContent = label;
      this.hold(el, () => { this.cancelRelease(code); this.set(code, true); }, () => this.release(code, TAP_MS));
      this.root.append(el);
    }
    for (const [el, label, fn] of [
      [this.spyClear, '0', () => this.pressKey('Digit0')],
      [this.rearStatic, '0', () => this.pressKey('Digit0')],
    ] as [HTMLDivElement, string, () => void][]) {
      el.className = 'cam';
      el.textContent = label;
      this.hold(el, () => {}, fn);
      this.root.append(el);
    }
    this.bindStick();
    }
    this.cam.className = 'cam';
    this.cam.innerHTML = '<svg viewBox="0 0 24 24" width="55%" height="55%"><path fill="currentColor" d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>';
    this.hold(this.cam, () => {}, () => this.nextCamera());
    this.root.append(this.cam);
    this.boostBtn.className = 'boost';
    this.boostBtn.textContent = 'BOOST';
    const boostKey = () => String(setting('boostKey') || 'Space');
    let bid: number | null = null;
    this.boostBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (bid !== null) return;
      bid = e.pointerId;
      try { this.boostBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.boostBtn.classList.add('down');
      this.cancelRelease(boostKey());
      this.p.virtualKey(boostKey(), true);
    });
    const bend = (e: PointerEvent) => {
      e.stopPropagation();
      if (e.pointerId !== bid) return;
      bid = null;
      this.boostBtn.classList.remove('down');
      if (this.shown) this.p.virtualKey(boostKey(), false);
    };
    this.boostBtn.addEventListener('pointerup', bend);
    this.boostBtn.addEventListener('pointercancel', bend);
    this.root.append(this.boostBtn);
    if (this.raceMode) this.boostBtn.style.display = 'none';
    document.body.append(this.root);
    addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => this.releaseAll());
    const loop = () => {
      this.update();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Press or release a key, once. */
  private set(key: string, down: boolean) {
    if (down === this.held.has(key)) return;
    if (down) this.held.add(key);
    else this.held.delete(key);
    this.p.virtualKey(key, down);
  }

  private releaseAll() {
    for (const id of this.releases.values()) clearTimeout(id);
    this.releases.clear();
    for (const k of [...this.held]) this.set(k, false);
    this.stickPointers.clear();
    this.knob.style.transform = '';
    this.presses.clear();
    this.locked.clear();
    for (const b of this.fires) b.classList.remove('down', 'locked');
    this.cam.classList.remove('down');
  }

  /** A button held by one finger at a time: `down` on touch, `up` when it lifts (or is cancelled). */
  private hold(el: HTMLDivElement, down: () => void, up: () => void) {
    let id: number | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      el.setPointerCapture(e.pointerId);
      el.classList.add('down');
      down();
    });
    const end = (e: PointerEvent) => {
      // Kept from the window's pointerup, where the stage would take it for its own.
      e.stopPropagation();
      if (e.pointerId !== id) return;
      id = null;
      el.classList.remove('down');
      if (this.shown) up();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /**
   * A fire button: a quick tap presses the key and lets it go, so it fires once. A finger
   * left on the button for HOLD_MS locks the key down, and lifting the finger keeps it
   * down: the weapon goes on firing, as the old double tap did. One tap on a locked button
   * stops it (a finger held there again keeps the lock).
   */
  private bindFire(el: HTMLDivElement, key: string) {
    let id: number | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      el.setPointerCapture(e.pointerId);
      el.classList.add('down');
      // A new press takes the key over from the tap before it, which may still be waiting
      // to lift it.
      this.cancelRelease(key);
      // On a locked button the finger only stops the lock when it lifts again soon.
      const stop = this.locked.has(key);
      if (!stop) this.set(key, true);
      this.presses.set(key, { el, time: performance.now(), stop });
    });
    const end = (e: PointerEvent) => {
      // Kept from the window's pointerup, where the stage would take it for its own.
      e.stopPropagation();
      if (e.pointerId !== id) return;
      id = null;
      el.classList.remove('down');
      const press = this.presses.get(key);
      this.presses.delete(key);
      if (!this.shown || !press) return;
      if (press.stop) this.unlock(key);
      else if (!this.locked.has(key)) this.release(key, Math.max(0, TAP_MS - (performance.now() - press.time)));
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** Let a key go after `after` ms (0 at once). */
  private release(key: string, after: number) {
    this.cancelRelease(key);
    // Nothing in the game needs the key up in the same frame as the press.
    if (after <= 0) return this.set(key, false);
    this.releases.set(key, window.setTimeout(() => {
      this.releases.delete(key);
      this.set(key, false);
    }, after));
  }

  private cancelRelease(key: string) {
    const id = this.releases.get(key);
    if (id === undefined) return;
    clearTimeout(id);
    this.releases.delete(key);
  }

  /** Stop a locked weapon and let its button go. */
  private unlock(key: string) {
    this.locked.delete(key);
    this.release(key, 0);
    for (const b of this.fires) if (b.dataset.key === key) b.classList.remove('locked');
  }

  private bindStick() {
    const el = this.stick;
    const recompute = () => {
      const r = el.getBoundingClientRect();
      const R = r.width / 2;
      const T = Math.sin(Math.PI / 8);
      let sx = 0;
      let sy = 0;
      let count = 0;
      let kx = 0;
      let ky = 0;
      for (const pt of this.stickPointers.values()) {
        let dx = (pt.clientX - r.left - R) / R;
        let dy = (pt.clientY - r.top - R) / R;
        const len = Math.hypot(dx, dy);
        if (len <= 0.22) continue;
        const ux = dx / len;
        const uy = dy / len;
        sx += ux;
        sy += uy;
        count++;
        kx += Math.max(-1, Math.min(1, dx));
        ky += Math.max(-1, Math.min(1, dy));
      }
      let ux = 0;
      let uy = 0;
      if (count > 0) {
        const len = Math.hypot(sx, sy);
        if (len > 0) {
          ux = sx / len;
          uy = sy / len;
        }
      }
      this.set('ArrowUp', uy < -T);
      this.set('ArrowDown', uy > T);
      this.set('ArrowLeft', ux < -T);
      this.set('ArrowRight', ux > T);
      if (count > 0) {
        let dx = ux;
        let dy = uy;
        if (Math.hypot(dx, dy) > 0.6) {
          const l = Math.hypot(dx, dy);
          dx *= 0.6 / l;
          dy *= 0.6 / l;
        }
        this.knob.style.transform = `translate(${dx * R}px, ${dy * R}px)`;
      } else {
        this.knob.style.transform = '';
      }
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.stickPointers.has(e.pointerId)) return;
      this.stickPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      recompute();
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.stickPointers.has(e.pointerId)) return;
      this.stickPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      recompute();
    });
    const end = (e: PointerEvent) => {
      e.stopPropagation();
      if (!this.stickPointers.has(e.pointerId)) return;
      this.stickPointers.delete(e.pointerId);
      if (this.stickPointers.size === 0) {
        for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) this.set(k, false);
        this.knob.style.transform = '';
      } else {
        recompute();
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private bindRaceZone(el: HTMLDivElement, key: string) {
    let id: number | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.cancelRelease(key);
      this.set(key, true);
    });
    const end = (e: PointerEvent) => {
      e.stopPropagation();
      if (e.pointerId !== id) return;
      id = null;
      this.release(key, 0);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private bindRaceBrake(el: HTMLDivElement) {
    let id: number | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.set('ArrowUp', false);
      this.set('ArrowDown', true);
    });
    const end = (e: PointerEvent) => {
      e.stopPropagation();
      if (e.pointerId !== id) return;
      id = null;
      this.set('ArrowDown', false);
      this.set('ArrowUp', true);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** The camera key after the current view's (1, 2, 3, then 1 again), pressed and released. */
  private nextCamera() {
    const now = Number(this.p.globals.pNowCam) || 0;
    const key = `Digit${(now % 4) + 1}`;
    this.p.virtualKey(key, true);
    this.p.virtualKey(key, false);
  }

  /** Toggle the spy camera view (V). */
  private toggleSpy() {
    this.p.virtualKey('KeyV', true);
    this.p.virtualKey('KeyV', false);
  }

  /** Toggle the rear view camera (B). */
  private toggleRear() {
    this.p.virtualKey('KeyB', true);
    this.p.virtualKey('KeyB', false);
  }

  /** Press a key briefly so the game reads it, then release it. */
  private pressKey(code: string) {
    this.p.virtualKey(code, true);
    window.setTimeout(() => this.p.virtualKey(code, false), TAP_MS);
  }

  /** Whether a robot part id is mounted on either robot. */
  private hasPart(part: string): boolean {
    for (const n of [10, 20]) {
      const s = this.p.sprite(n);
      const rd = s ? s.getProp('robotRD') : undefined;
      if (!rd) continue;
      const vapen = (rd as { getaProp?: (k: unknown) => unknown }).getaProp?.(sym('vapen'));
      if (vapen && typeof (vapen as { count?: number }).count === 'number') {
        for (let i = 1; i <= (vapen as { count: number }).count; i++) {
          const v = (vapen as { getAt: (i: number) => unknown }).getAt(i);
          if (String(v).includes(part)) return true;
        }
      }
      if (String(rd).includes(part)) return true;
    }
    return false;
  }

  /** Whether the player's robot has the Spy Cam part mounted. */
  private hasSpyCam(): boolean {
    return this.hasPart('v37');
  }

  /** Whether the player's robot has the Rear View Camera part mounted. */
  private hasRearCam(): boolean {
    return this.hasPart('v23');
  }

  private update() {
    if (this.raceMode && raceFinished()) {
      if (this.shown) { this.shown = false; this.root.classList.remove('up'); this.releaseAll(); }
      return;
    }
    const show = playing(this.p);
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle('up', show);
      if (!show) this.releaseAll();
      else if (this.raceMode) this.set('ArrowUp', true);
    }
    if (!show) return;
    // A finger left on a fire button for HOLD_MS locks that weapon on.
    const now = performance.now();
    for (const [key, press] of this.presses) {
      if (now - press.time < HOLD_MS) continue;
      if (press.stop) press.stop = false; // held on a locked button: it stays locked
      else if (!this.locked.has(key)) {
        this.locked.add(key);
        press.el.classList.add('locked');
      }
    }
    // Show the spy camera toggle only when the robot carries the Spy Cam part.
    const spy = this.hasSpyCam();
    const rear = this.hasRearCam();
    const cam = this.p.globals.gCamera as { state?: { name?: string } } | undefined;
    const camState = String(cam?.state?.name ?? '');
    this.spyCam.style.display = spy ? '' : 'none';
    this.rearCam.style.display = rear ? '' : 'none';
    // Extra camera controls only show while that camera view is active.
    // They stay visible after the clear/static (0) button is used.
    this.spyPlus.style.display = spy && camState === 'top' ? '' : 'none';
    this.spyMinus.style.display = spy && camState === 'top' ? '' : 'none';
    this.spyClear.style.display = spy && camState === 'top' ? '' : 'none';
    this.rearStatic.style.display = rear && camState === 'back' ? '' : 'none';
    const labels = [1, 2, 3].map((n) => weaponOf(this.p, n));
    if (labels.join('\n') !== this.labels) {
      this.labels = labels.join('\n');
      labels.forEach((name, i) => {
        const b = this.fires[i];
        if (!b) return; // race mode has no fire buttons
        b.style.display = name ? '' : 'none';
        b.innerHTML = '';
        const key = document.createElement('b');
        key.textContent = 'ZXC'[i];
        b.append(key);
        b.setAttribute('aria-label', name);
        if (!name) this.unlock(b.dataset.key!);
      });
    }
    // The cutout's side changes with no change of size when the phone turns round.
    const i = safeInsets();
    const size = `${innerWidth}x${innerHeight} ${this.p.left} ${this.p.top} ${this.p.scale} ${i.top} ${i.right} ${i.bottom} ${i.left}`;
    if (size !== this.size) {
      this.size = size;
      this.place();
    }
  }

  /** Size and place the controls for the window and the stage's layout. */
  private place() {
    // Race mode's three touch zones are placed by their own CSS percentages.
    if (this.raceMode) {
      const W = innerWidth;
      const H = innerHeight;
      const safe = safeInsets();
      const size = Math.round(Math.max(72, Math.min(132, Math.min(W, H) * 0.16)));
      const x = Math.round((W - size) / 2);
      const y = H - safe.bottom - size - 12;
      const box = (el: HTMLElement, xx: number, yy: number, d: number) =>
        Object.assign(el.style, { left: `${xx}px`, top: `${yy}px`, width: `${d}px`, height: `${d}px`, fontSize: `${Math.round(d * 0.28)}px` });
      box(this.boostBtn, x, y, size);
      // Camera toggle in race mode (phones): step through views 1-4.
      const camSize = Math.round(size * 0.7);
      box(this.cam, safe.left + 12, safe.top + 12, camSize);
      return;
    }
    const p = this.p;
    const W = innerWidth;
    const H = innerHeight;
    const safe = safeInsets(); // a phone's camera cutout, kept clear
    const portrait = H > W;
    const S = Math.round(Math.max(140, Math.min(210, Math.min(W, H) * 0.42))); // the stick
    // In portrait the screen is narrow: keep the ZXC cluster compact so it does not
    // overlap the stick on the left. Landscape keeps the original size.
    const B = Math.round(S * (portrait ? 0.38 : 0.52)); // a fire button
    const m = Math.round(S * (portrait ? 0.05 : 0.08)); // the margin
    const stageBottom = p.top + STAGE_H * p.scale;
    const panelTop = p.top + PANEL_TOP * p.scale;
    // Where the stick and the fire buttons (2.15 buttons high) sit: just under the stage
    // in the black bar there (a phone or tablet held upright), as the camera button sits
    // just over it, else (sideways, on any width) just above the panel.
    const fireH = B * 2.15;
    // Sit on the bottom of the screen (thumbs' reach), above the safe area.
    const stickBottom = H - m - safe.bottom;
    const fireBottom = H - m - safe.bottom;
    const box = (el: HTMLElement, x: number, y: number, d: number) =>
      Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${d}px`, height: `${d}px`, fontSize: `${Math.round(d * 0.26)}px` });
    box(this.stick, m + safe.left, stickBottom - S, S);
    // Z, X and C in one line along the bottom right.
    const right = W - m - safe.right;
    box(this.fires[0], right - B * 3.2, fireBottom - B, B);
    box(this.fires[1], right - B * 2.1, fireBottom - B, B);
    box(this.fires[2], right - B, fireBottom - B, B);
    const boostSize = Math.round(B * 1.3);
    box(this.boostBtn, Math.round((W - boostSize) / 2), fireBottom - boostSize, boostSize);
    // The cameras at the right, above the stage: the main camera, then the spy (V) and
    // rear (B) view toggles when the robot has them.
    const c = Math.round(B * 0.7);
    const camTop = p.top >= c + 2 * m + safe.top ? p.top - m - c : Math.max(safe.top, p.top) + m;
    box(this.cam, right - c, camTop, c);
    box(this.spyCam, right - c * 2.3, camTop, c);
    box(this.rearCam, right - c * 3.6, camTop, c);
    // Spy zoom controls sit under the spy toggle.
    const zTop = camTop + c + m;
    box(this.spyPlus, right - c * 1.1, zTop, c);
    box(this.spyMinus, right - c * 2.3, zTop, c);
    box(this.spyClear, right - c * 3.5, zTop, c);
    // Rear static mode sits under the rear toggle.
    box(this.rearStatic, right - c * 3.6, zTop, c);
  }
}

bootHooks.push((p) => onTouchMode(() => new TouchControls(p)));
