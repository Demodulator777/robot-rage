// The running matches, in a panel on the left of the lobby, and a way to watch one.
//
// The server's relay knows every match connection: a host listening with a player
// connected (server/relay.mjs liveMatches, served at /api/live). The panel lists them
// with their robots' names, and WATCH opens the arena as a spectator: the page builds
// both robots and the relay copies the match's messages to it (index.html?watch=...).
// The match itself never hears of a spectator.

import type { Player } from './director';

interface LiveMatch {
  addr: string;
  host: string;
  players: string[];
  /** A practice match against a bot: no player to connect, the page publishes its frames. */
  practice?: boolean;
  /** The arena the host picked, added to the watch URL as ?map=. */
  map?: string;
}

const REFRESH_MS = 5000;

const panelCss = [
  'position:fixed',
  'left:8px',
  'top:44px',
  'z-index:10',
  'display:none',
  'width:184px',
  'padding:8px',
  'font:12px sans-serif',
  'color:#ddd',
  'background:rgba(16,16,16,0.88)',
  'border:1px solid #555',
  'border-radius:4px',
].join(';');

const rowCss = [
  'display:flex',
  'align-items:center',
  'justify-content:space-between',
  'gap:6px',
  'margin-top:6px',
].join(';');

const watchCss = [
  'padding:2px 6px',
  'font:bold 11px sans-serif',
  'color:#000',
  'background:#ffcc00',
  'border:0',
  'border-radius:3px',
  'cursor:pointer',
].join(';');

/** A spectator page for a match: the arena, with both robots, fed by the relay. */
function watchUrl(match: LiveMatch): string {
  const [p1 = '', p2 = ''] = match.players;
  const q = new URLSearchParams({ watch: match.addr, p1, p2 });
  // A bot has no profile on the server: the spectator builds it from the lobby's list.
  if (match.practice) q.set('practice', '1');
  // The same arena the host is playing; without it the spectator builds the default one.
  if (match.map) q.set('map', match.map);
  return `/index.html?${q}`;
}

export function installLiveMatches(player: Player) {
  const panel = document.createElement('div');
  panel.id = 'live-matches';
  panel.style.cssText = panelCss;
  const title = document.createElement('div');
  title.textContent = 'LIVE MATCHES';
  title.style.cssText = 'font:bold 11px sans-serif;letter-spacing:0.06em;color:#ffcc00;';
  const list = document.createElement('div');
  panel.append(title, list);
  document.body.append(panel);

  let matches: LiveMatch[] = [];
  let fetchedAt = 0;

  const render = () => {
    list.textContent = '';
    if (!matches.length) {
      const none = document.createElement('div');
      none.textContent = 'Nobody is fighting.';
      none.style.cssText = 'margin-top:6px;color:#888;';
      list.append(none);
      return;
    }
    for (const match of matches) {
      const row = document.createElement('div');
      row.style.cssText = rowCss;
      const name = document.createElement('span');
      name.textContent = match.players.join(' vs ');
      name.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'WATCH';
      button.style.cssText = watchCss;
      button.addEventListener('click', () => window.open(watchUrl(match), '_blank', 'noopener'));
      row.append(name, button);
      list.append(row);
    }
  };

  const refresh = async () => {
    try {
      const r = await fetch('/api/live', { cache: 'no-store' });
      const data = (await r.json()) as LiveMatch[];
      matches = Array.isArray(data) ? data.filter((m) => m && m.addr && m.players?.length >= 2) : [];
      fetchedAt = Date.now();
      render();
    } catch {
      // The server is away: keep the last list.
    }
  };

  const tick = () => {
    const inLobby = String(player.movie?.name ?? '') === 'lobby060_';
    panel.style.display = inLobby ? 'block' : 'none';
    if (inLobby && Date.now() - fetchedAt > REFRESH_MS) void refresh();
  };
  window.setInterval(tick, 1000);
  tick();
}
