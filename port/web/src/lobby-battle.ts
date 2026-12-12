// A "4 Way Battle" button over the lobby. It starts the player and three AI robots
// from the lobby list in the arena (lobby060_ s030 StartBattle4). The button is only
// shown while the lobby is waiting, so it never covers the arena or the garage.
//
// A countdown is shown on the button after a battle starts, so players know when
// they can play again (one 4-way battle per robot per 10 minutes for the prize).

import type { Player } from './director';
import { LOBBY_BOTS } from './lobbybots';

const COOLDOWN_MS = 10 * 60_000;
const COOLDOWN_KEY = 'robotrage.battle4.cooldownUntil';

const CSS = [
  'position:fixed',
  'left:8px',
  'top:8px',
  'z-index:10',
  'display:none',
  'padding:6px 10px',
  'font:bold 12px sans-serif',
  'letter-spacing:0.04em',
  'color:#ffcc00',
  'background:#1b1b1b',
  'border:1px solid #ffcc00',
  'border-radius:4px',
  'cursor:pointer',
  'min-width:120px',
  'text-align:center',
].join(';');

function cooldownUntil(): number {
  try {
    const raw = localStorage.getItem(COOLDOWN_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}
function setCooldown() {
  try { localStorage.setItem(COOLDOWN_KEY, String(Date.now() + COOLDOWN_MS)); } catch { /* ignore */ }
}
function fmt(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ':' + String(r).padStart(2, '0');
}

export function installBattle4Button(player: Player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'battle4';
  button.textContent = '4 WAY BATTLE';
  button.title = 'Four robots: you and three AI robots from the lobby.';
  button.style.cssText = CSS;
  button.addEventListener('click', () => {
    if (Date.now() < cooldownUntil()) return;
    const free = LOBBY_BOTS.filter((b) => !b.inMatch).length;
    if (free < 3) return;
    const frame = (player.globals as { gFrame?: { StartBattle4?: () => void } }).gFrame;
    if (frame?.StartBattle4) {
      frame.StartBattle4();
      setCooldown();
    } else {
      alert('Wait for the lobby to finish loading.');
    }
  });
  document.body.append(button);

  const tick = () => {
    const movie = String(player.movie?.name ?? '');
    const frame = (player.globals as { gFrame?: { pState?: { name?: string } } }).gFrame;
    const waiting = String(frame?.pState ?? '') === '#waiting';
    const until = cooldownUntil();
    const remaining = until - Date.now();
    const inCooldown = remaining > 0;
    if (inCooldown) {
      button.disabled = true;
      button.style.cursor = 'not-allowed';
      button.style.opacity = '0.7';
      button.textContent = '4 WAY BATTLE (' + fmt(remaining) + ')';
    } else {
      button.disabled = false;
      button.style.cursor = 'pointer';
      button.style.opacity = '1';
      button.textContent = '4 WAY BATTLE';
    }
    // Show the button while the lobby is waiting, or while a cooldown is running
    // so the countdown stays visible.
    button.style.display = (movie === 'lobby060_' && (waiting || inCooldown)) ? 'block' : 'none';
  };
  window.setInterval(tick, 500);
  tick();
}