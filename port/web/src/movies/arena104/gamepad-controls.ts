// Wheel and gamepad support for the arena's controls. Polls connected controllers
// (Gamepad API, which is how most steering wheels show up too) and presses the
// game's keys through Player.virtualKey, so the arena reads them exactly as the
// keyboard's. Active whenever a match or Training is being played, like the touch
// controls; releases everything when the match ends or the controller disconnects.

import { STAGE_H, bootHooks, type Player, G } from '../../director';
import { sym, type LSymbol } from '../../lingo';
import { onSettingChange, setting } from '../../settings';
import { MainFramescript } from './s002-main-framescript';
import { BackyardFramescript } from './s004-backyard-framescript';
import { raceFinished } from '../../custommap';

void STAGE_H;

const MATCH_STATES = ['three', 'wait3', 'two', 'wait2', 'one', 'wait1', 'run', 'initfadeout', 'fadeOut', 'activate', 'idle'].map(sym);
const TRAINING_STATES = ['init', 'init2', 'idle'].map(sym);

function playing(p: Player): boolean {
  if (p.movie?.name !== 'arena104') return false;
  const fs = p.frameScript;
  const states = fs instanceof MainFramescript ? MATCH_STATES : fs instanceof BackyardFramescript ? TRAINING_STATES : null;
  if (!states || !states.includes((fs as { state: LSymbol }).state)) return false;
  try { return p.sprite(211).getProp('state') === sym('hidden'); } catch { return true; }
}

class GamepadControls {
  private readonly p: Player;
  private readonly held = new Set<string>();
  private rest: (number | null)[] | null = null;
  private shown = false;
  private raf = 0;
  private readonly raceMode = new URLSearchParams(location.search).get('mode') === 'race';

  constructor(p: Player) {
    this.p = p;
    const loop = () => { this.update(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
    addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => this.releaseAll());
    window.addEventListener('gamepaddisconnected', () => this.releaseAll());
    window.addEventListener('gamepadconnected', () => { this.rest = null; });
    onSettingChange('gamepad', () => { if (setting('gamepad') === 'off') this.releaseAll(); });
  }

  private set(key: string, down: boolean) {
    if (down === this.held.has(key)) return;
    if (down) this.held.add(key); else this.held.delete(key);
    this.p.virtualKey(key, down);
  }

  private releaseAll() {
    for (const k of [...this.held]) this.set(k, false);
    this.rest = null;
    G.rrAnalogSteer = 0;
  }

  private update() {
    if (setting('gamepad') === 'off') { G.rrAnalogSteer = 0; if (this.shown) { this.shown = false; this.releaseAll(); } return; }
    if (this.raceMode && raceFinished()) {
      G.rrAnalogSteer = 0;
      if (this.shown) { this.shown = false; this.releaseAll(); }
      return;
    }
    const show = playing(this.p);
    if (show !== this.shown) {
      this.shown = show;
      if (!show) this.releaseAll();
    }
    if (!show) { G.rrAnalogSteer = 0; return; }
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) as Gamepad[] : [];
    if (!pads.length) { this.releaseAll(); return; }
    const gp = pads[0];
    const axes = gp.axes;
    const buttons = gp.buttons;
    // Keep a slot per axis. Capture every axis while not playing (menus/training),
    // where pedals are released. During play, capture an axis only when its value
    // sits at a plausible released position (near -1, 0 or 1), so a pedal held
    // during the race countdown is not mistaken for the rest position.
    if (!this.rest || this.rest.length !== axes.length) this.rest = axes.map(() => null);
    if (!show) {
      this.rest = axes.map((a) => (typeof a === 'number' ? a : null));
    } else {
      this.rest = this.rest.map((r, i) => {
        if (r !== null) return r;
        const v = axes[i];
        if (typeof v !== 'number') return null;
        if (Math.abs(v) < 0.1 || Math.abs(v - 1) < 0.1 || Math.abs(v + 1) < 0.1) return v;
        return null;
      });
    }
    const dz = 0.22;
    const rest = this.rest;

    const steerAxis = Math.max(0, Math.min(axes.length - 1, Number(setting('gamepadSteerAxis')) || 0));
    const invertSteer = setting('gamepadInvertSteer');
    const invertThrottle = setting('gamepadInvertThrottle');
    const invertBrake = setting('gamepadInvertBrake');
    const throttleAxisSetting = String(setting('gamepadThrottleAxis') ?? 'auto');
    const brakeAxisSetting = String(setting('gamepadBrakeAxis') ?? 'auto');

    // Steering + D-pad.
    let steerVal = axes[steerAxis] ?? 0;
    if (invertSteer) steerVal = -steerVal;
    const steerLeft = steerVal < -dz || !!buttons[14]?.pressed;
    const steerRight = steerVal > dz || !!buttons[15]?.pressed;
    this.set('ArrowLeft', steerLeft);
    this.set('ArrowRight', steerRight);
    // Analog steering for the arena's turn logic (real wheel angle).
    if (show && pads.length) {
      const a = Math.abs(steerVal) > 0.05 ? steerVal : 0;
      G.rrAnalogSteer = a;
    } else {
      G.rrAnalogSteer = 0;
    }

    let throttle = false;
    let brake = false;

    // D-pad up/down.
    if (!!buttons[12]?.pressed) throttle = true;
    if (!!buttons[13]?.pressed) brake = true;

    // Triggers (common on gamepads).
    if ((buttons[7]?.value ?? 0) > 0.35) throttle = true;
    if ((buttons[6]?.value ?? 0) > 0.35) brake = true;

    // Helper to read a pedal axis as pressed.
    const pedalPressed = (axis: number, invert: boolean): boolean => {
      const v = axes[axis] ?? 0;
      const r = rest?.[axis];
      if (r === null || r === undefined) {
        // Rest unknown (e.g. pedal held during capture): fall back to an
        // absolute threshold, which works for pedals resting at 0 or -1.
        return invert ? v < -0.35 : v > 0.35;
      }
      const delta = invert ? r - v : v - r;
      return delta > 0.35;
    };

    // Resolve throttle axis.
    if (throttleAxisSetting === 'auto') {
      // Auto-detect: if steering isn't axis 1, treat axis 1 as a stick (up/down).
      if (steerAxis !== 1 && axes.length > 1) {
        const v = axes[1] ?? 0;
        const r = rest?.[1] ?? 0;
        // Only treat as stick if rest is near centre.
        if (Math.abs(r) < 0.35) {
          if (v < -dz) throttle = true;
          if (v > dz) brake = true;
        }
      }
      // Pedals: axes 2..n, classify by index heuristic, excluding steering.
      for (let i = 2; i < axes.length; i++) {
        if (i === steerAxis) continue;
        const r = rest?.[i];
        if (r === null || r === undefined) continue;
        const v = axes[i] ?? 0;
        if (Math.abs(v - r) <= 0.35) continue;
        if (i === 2 || i === 3 || i === 5) throttle = true;
        else if (i === 4) brake = true;
        else if (v - r < 0) throttle = true;
        else brake = true;
      }
    } else if (throttleAxisSetting !== 'none') {
      const tAxis = Number(throttleAxisSetting);
      if (!Number.isNaN(tAxis) && tAxis >= 0 && tAxis < axes.length && tAxis !== steerAxis) {
        if (pedalPressed(tAxis, invertThrottle)) throttle = true;
      }
    }

    // Resolve brake axis.
    if (brakeAxisSetting !== 'auto' && brakeAxisSetting !== 'none') {
      const bAxis = Number(brakeAxisSetting);
      if (!Number.isNaN(bAxis) && bAxis >= 0 && bAxis < axes.length && bAxis !== steerAxis) {
        if (pedalPressed(bAxis, invertBrake)) brake = true;
      }
    }

    // Race-mode face buttons.
    if (this.raceMode) {
      if (buttons[0]?.pressed) throttle = true;
      if (buttons[1]?.pressed) brake = true;
    }

    this.set('ArrowUp', throttle);
    this.set('ArrowDown', brake);

    // Weapons (battle mode): face buttons.
    if (!this.raceMode) {
      this.set('KeyZ', !!buttons[0]?.pressed);
      this.set('KeyX', !!buttons[1]?.pressed);
      this.set('KeyC', !!buttons[2]?.pressed);
    }

    // Boost.
    const boostKey = String(setting('boostKey') || 'Space');
    const boost = !!(buttons[5]?.pressed || buttons[3]?.pressed || (buttons[7]?.value ?? 0) > 0.9);
    this.set(boostKey, boost);
  }
}

bootHooks.push((p) => {
  if (setting('gamepad') === 'off') return;
  try { new GamepadControls(p); } catch { /* ignore */ }
});
