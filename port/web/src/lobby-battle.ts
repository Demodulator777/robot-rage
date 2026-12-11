// A "4 Way Battle" button over the lobby. It starts the player and three AI robots
// from the lobby list in the arena (lobby060_ s030 StartBattle4). The button is only
// shown while the lobby is waiting, so it never covers the arena or the garage.

import type { Player } from './director';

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
].join(';');

export function installBattle4Button(player: Player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'battle4';
  button.textContent = '4 WAY BATTLE';
  button.title = 'Four robots: you and three AI robots from the lobby.';
  button.style.cssText = CSS;
  button.addEventListener('click', () => {
    const frame = (player.globals as { gFrame?: { StartBattle4?: () => void } }).gFrame;
    if (frame?.StartBattle4) frame.StartBattle4();
    else alert('Wait for the lobby to finish loading.');
  });
  document.body.append(button);

  const tick = () => {
    const movie = String(player.movie?.name ?? '');
    const frame = (player.globals as { gFrame?: { pState?: { name?: string } } }).gFrame;
    const waiting = String(frame?.pState ?? '') === '#waiting';
    button.style.display = movie === 'lobby060_' && waiting ? 'block' : 'none';
  };
  window.setInterval(tick, 500);
  tick();
}
