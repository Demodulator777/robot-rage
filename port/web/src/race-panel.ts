// Racing mode panel: the hourly racetrack in rotation, hourly top 10 per league,
// all-time race and lap boards, and the RACE button (with the robot chooser).
import type { Player } from './director';
import { onTouchMode } from './mobile';
import { changeSetting, savedSetting } from './settings';
import { getHourlyRace, getLapTimes, getMyRobots, getRaceTimes, RACE_LEAGUES, type HourlyRace, type LapEntry, type RaceLeague } from './mapdata';
import { sym } from './lingo/values';

const CSS = `
#race-link { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
html.in-arena #race-link { display: none; }
html.touch #race-link { display: flex; width: 34px; height: 34px; border-radius: 8px; box-sizing: border-box; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.35); border: 2px solid rgba(255, 255, 255, 0.25); color: rgba(255, 255, 255, 0.55); }
html.touch.in-arena #race-link { display: none; }
#racing { width: min(760px, calc(100vw - 32px)); max-height: calc(100dvh - 24px); box-sizing: border-box; padding: 14px 20px 16px; overflow-y: auto; outline: none;
  background: #141414; color: #ddd; border: 1px solid #3a3a3a; border-radius: 6px; font: 13px/1.4 sans-serif; touch-action: pan-y; user-select: none; -webkit-user-select: none; }
#racing::backdrop { background: rgba(0, 0, 0, 0.6); }
#racing header { display: flex; align-items: center; gap: 12px; }
#racing h2 { margin: 0; font-size: 18px; color: #fff; flex: 1; }
#racing .done { padding: 4px 14px; background: #2a2a2a; color: #eee; border: 1px solid #555; border-radius: 4px; font: inherit; cursor: pointer; }
#racing .done:hover { color: #fff; }
#racing .track-line { margin: 8px 0 2px; color: #ffd24a; font-weight: 600; }
#racing .hint { color: #999; font-size: 12px; margin: 2px 0 10px; }
#racing .leagues { display: flex; gap: 8px; margin: 8px 0 10px; flex-wrap: wrap; }
#racing .league { padding: 5px 14px; border-radius: 4px; border: 1px solid #444; background: #222; color: #ccc; cursor: pointer; font: inherit; }
#racing .league.on { background: #ffd24a; color: #111; border-color: #ffd24a; font-weight: 700; }
#racing .start-row { display: flex; align-items: center; gap: 12px; margin: 10px 0 4px; flex-wrap: wrap; }
#racing .start { background: #000; color: #ff0; border: 2px solid #ff0; border-radius: 4px; padding: 7px 22px; font-weight: 900; cursor: pointer; font-size: 14px; }
#racing .boards { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-top: 12px; }
#racing .board { background: #1a1a1a; border: 1px solid #2e2e2e; border-radius: 5px; padding: 8px 10px; min-height: 90px; }
#racing .board h3 { margin: 0 0 4px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffd24a; }
#racing .board .row { font: 12px/1.5 ui-monospace, Consolas, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#racing .board .empty { color: #888; font-size: 12px; }
#racing .board .sub { color: #888; font-size: 11px; margin-bottom: 4px; }
`;

function formatTime(timeMs: number): string {
  const total = Math.max(0, Math.round(timeMs));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const ms = total % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function board(title: string, sub: string, list: LapEntry[], emptyText: string): HTMLElement {
  const box = document.createElement('section');
  box.className = 'board';
  const h = document.createElement('h3');
  h.textContent = title;
  box.append(h);
  if (sub) {
    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = sub;
    box.append(s);
  }
  if (!list.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = emptyText;
    box.append(e);
    return box;
  }
  list.slice(0, 10).forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.textContent = `${String(i + 1).padStart(2, ' ')}. ${formatTime(entry.time)}${entry.name ? '  ' + entry.name : ''}`;
    box.append(row);
  });
  return box;
}

export function installRacing(player: Player) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const dialog = document.createElement('dialog');
  dialog.id = 'racing';
  dialog.setAttribute('aria-label', 'Racing');
  dialog.tabIndex = -1;
  document.body.append(dialog);

  let league: RaceLeague = 'Beginner';
  let info: HourlyRace | null = null;
  let seq = 0;
  let timer: number | undefined;

  const sessionId = (): string => {
    try {
      const g = player.globals as any;
      return String(g?.gLobby?.getaProp?.(sym('session')) ?? '');
    } catch {
      return '';
    }
  };

  const render = () => {
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.textContent = 'Racing';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'done';
    close.textContent = 'Close';
    close.addEventListener('click', () => dialog.close());
    header.append(title, close);

    const trackLine = document.createElement('div');
    trackLine.className = 'track-line';
    trackLine.id = 'race-track-line';
    const left = info ? formatLeft(info.endsAt - Date.now()) : '-';
    trackLine.textContent = `Hourly track: ${info?.currentTrack || info?.track || '…'} · new track in ${left}`;
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = `The track changes every hour. The fastest race time each hour wins ${info?.prize ?? 100} credits for every league. Only total race time counts, not lap time. Log in and race with your robot to win credits.`;

    const leagues = document.createElement('div');
    leagues.className = 'leagues';
    for (const n of RACE_LEAGUES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'league' + (n === league ? ' on' : '');
      b.textContent = n;
      b.addEventListener('click', () => {
        league = n;
        render();
        void load();
      });
      leagues.append(b);
    }

    const startRow = document.createElement('div');
    startRow.className = 'start-row';
    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'start';
    startBtn.textContent = 'RACE';
    startBtn.addEventListener('click', () => void startRace());
    const startHint = document.createElement('span');
    startHint.className = 'hint';
    startHint.textContent = 'Racetracks are not used in the PvP map rotation.';
    startRow.append(startBtn, startHint);

    const boards = document.createElement('div');
    boards.className = 'boards';
    boards.id = 'race-boards';
    boards.append(board('Hourly top 10', `${info?.track || '…'} (${league})`, info?.entries || [], 'No race times yet this hour.'));
    dialog.replaceChildren(header, trackLine, hint, leagues, startRow, boards);
  };

  const load = async () => {
    const my = ++seq;
    const got = await getHourlyRace(league);
    if (my !== seq) return;
    info = got;
    render();
    if (!got) return;
    const [races, laps] = await Promise.all([getRaceTimes(got.track, league), getLapTimes(got.track, league)]);
    if (my !== seq) return;
    const boards = dialog.querySelector('#race-boards');
    if (boards) {
      boards.replaceChildren(
        board('Hourly top 10', `${got.track} (${league})`, got.entries, 'No race times yet this hour.'),
        board('All-time race times', `${got.track} (${league})`, races, 'No race times yet.'),
        board('All-time laps', `${got.track} (${league})`, laps, 'No lap times yet.'),
      );
    }
  };

  const startRace = async () => {
    if (!info) info = await getHourlyRace(league);
    const track = info?.currentTrack || info?.track || racetrackFallback();
    if (!track) return;
    changeSetting('gameMode', 'race');
    changeSetting('raceTrack', track);
    const sid = sessionId();
    const robots = sid ? await getMyRobots(sid) : [];
    try { dialog.close(); } catch { /* ignore */ }

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:10000;';
    const box = document.createElement('div');
    box.style.cssText = 'background:#000;border:2px solid #ff0;border-radius:6px;padding:16px;min-width:280px;max-width:90vw;color:#ff0;';
    const t = document.createElement('h3');
    t.textContent = 'Choose a robot';
    t.style.margin = '0 0 8px';
    const h = document.createElement('p');
    h.style.cssText = 'margin:0 0 10px;color:#888;font-size:12px;';
    h.textContent = robots.length
      ? 'Pick one of your robots to race with.'
      : 'You are not logged in, so the test robot is used. Log in to race with your own robot.';
    const select = document.createElement('select');
    select.style.cssText = 'width:100%;background:#222;color:#ddd;border:1px solid #444;border-radius:3px;font:inherit;padding:4px;';
    const testOpt = document.createElement('option');
    testOpt.value = '';
    testOpt.textContent = 'Test robot (Crusher)';
    select.append(testOpt);
    for (const r of robots) {
      const opt = document.createElement('option');
      opt.value = String(r.robotid);
      opt.textContent = r.robotname;
      select.append(opt);
    }
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px;';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'padding:4px 14px;background:#2a2a2a;color:#eee;border:1px solid #555;border-radius:4px;font:inherit;cursor:pointer;';
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Start';
    go.style.cssText = 'padding:4px 14px;background:#c33;color:#fff;border:1px solid #555;border-radius:4px;font:inherit;cursor:pointer;';
    cancel.addEventListener('click', () => overlay.remove());
    go.addEventListener('click', () => {
      const p = new URLSearchParams();
      p.set('map', track);
      p.set('mode', 'race');
      const robotId = select.value;
      try { sessionStorage.removeItem('rr_race_session'); sessionStorage.removeItem('rr_race_robotid'); } catch { /* ignore */ }
      if (robotId) {
        try {
          sessionStorage.setItem('rr_race_session', sid);
          sessionStorage.setItem('rr_race_robotid', robotId);
        } catch { /* ignore */ }
      } else {
        p.set('parts', 'r1,h2,ma1,b1,v6');
        p.set('pos', 'f');
      }
      overlay.remove();
      location.href = `index?${p.toString()}`;
    });
    row.append(cancel, go);
    box.append(t, h, select, row);
    overlay.append(box);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.append(overlay);
  };

  const racetrackFallback = () => {
    const names = info?.tracks?.length ? info.tracks : [];
    if (names.length) return names[0];
    try {
      return String(savedSetting('raceTrack') || 'track');
    } catch {
      return 'track';
    }
  };

  const open = () => {
    render();
    dialog.showModal();
    dialog.scrollTop = 0;
    dialog.focus();
    void load();
    if (timer !== undefined) clearInterval(timer);
    timer = window.setInterval(() => {
      const line = dialog.querySelector('#race-track-line');
      if (line && info) line.textContent = `Hourly track: ${info.currentTrack || info.track} · new track in ${formatLeft(info.endsAt - Date.now())}`;
    }, 1000);
  };

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    if (timer !== undefined) { clearInterval(timer); timer = undefined; }
    player.canvas.focus();
  });
  for (const type of ['keydown', 'keyup', 'keypress']) {
    addEventListener(type, (e) => {
      if (dialog.open) e.stopPropagation();
    }, true);
  }

  const link = document.createElement('button');
  link.type = 'button';
  link.id = 'race-link';
  link.textContent = 'Racing';
  link.addEventListener('click', open);
  const privacy = document.getElementById('privacy');
  privacy?.parentElement?.insertBefore(link, privacy);
  onTouchMode(() => {
    link.setAttribute('aria-label', 'Racing');
    link.innerHTML = '<svg viewBox="0 0 24 24" width="70%" height="70%"><path fill="currentColor" d="M5 2h2v20H5zM8 4h11l-2 3 2 3H8z"/></svg>';
  });
}
