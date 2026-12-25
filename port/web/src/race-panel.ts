// Racing mode panel: the hourly racetrack in rotation, hourly top 10 per league,
// all-time race and lap boards, and the RACE button (with the robot chooser).
import type { Player } from './director';
import { onTouchMode } from './mobile';
import { changeSetting, savedSetting } from './settings';
import { getHourlyRace, getLapTimes, getMyRobots, getRaceTimes, getPendingRaceCredits, claimPendingRaceCredits, getRacingGarage, getRaceLobby, enterRaceLobby, joinRaceLobby, leaveRaceLobby, getRaceLobbyRoom, engineLeague, engineAllowedInLeague, RACE_LEAGUE_RANK, RACE_LEAGUES, racetrackNames, type HourlyRace, type LapEntry, type RaceLeague, type RacingGarageData, type RaceLobbyRoom } from './mapdata';
import { openRacingGarage } from './racing-garage';
import { sym } from './lingo/values';

const CSS = `
#race-link { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
html.in-arena #race-link { display: none; }
html.touch #race-link { display: flex; width: 34px; height: 34px; border-radius: 8px; box-sizing: border-box; align-items: center; justify-content: center;
  background: rgba(0, 20, 30, 0.45); border: 2px solid rgba(0, 255, 255, 0.35); color: rgba(130, 255, 255, 0.85); box-shadow: 0 0 12px rgba(0, 255, 255, 0.2); }
html.touch.in-arena #race-link { display: none; }
#racing { width: min(820px, calc(100vw - 24px)); max-height: calc(100dvh - 20px); box-sizing: border-box; padding: 18px 22px 20px; overflow-y: auto; outline: none;
  background:
    radial-gradient(circle at 12% 0%, rgba(0, 240, 255, 0.16), transparent 36%),
    radial-gradient(circle at 88% 100%, rgba(255, 0, 180, 0.13), transparent 38%),
    repeating-linear-gradient(0deg, rgba(0, 255, 255, 0.035) 0 1px, transparent 1px 4px),
    linear-gradient(145deg, #05080f 0%, #0a1020 48%, #070a14 100%);
  color: #d8f6ff; border: 1px solid rgba(0, 255, 255, 0.55);
  clip-path: polygon(0 14px, 14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px));
  box-shadow: 0 0 0 1px rgba(0, 255, 255, 0.12), 0 0 34px rgba(0, 220, 255, 0.35), inset 0 0 70px rgba(0, 180, 255, 0.08);
  font: 13px/1.45 'Segoe UI', sans-serif; touch-action: pan-y; user-select: none; -webkit-user-select: none; }
#racing::backdrop { background: radial-gradient(circle at center, rgba(0, 40, 60, 0.55), rgba(0, 0, 0, 0.85)); backdrop-filter: blur(2px); }
#racing header { display: flex; align-items: center; gap: 12px; padding-bottom: 10px; border-bottom: 1px solid rgba(0, 255, 255, 0.25); }
#racing h2 { margin: 0; flex: 1; font: 900 22px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.16em; text-transform: uppercase;
  background: linear-gradient(90deg, #ffffff 0%, #6ffcff 45%, #ff4ad8 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 8px rgba(0, 255, 255, 0.55)) drop-shadow(0 0 18px rgba(255, 60, 220, 0.25)); }
#racing .done { padding: 5px 14px; background: rgba(0, 255, 255, 0.08); color: #aff; border: 1px solid rgba(0, 255, 255, 0.45); border-radius: 3px; font: 600 12px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer; transition: all 0.18s ease; }
#racing .done:hover { color: #061018; background: #6ffcff; border-color: #6ffcff; box-shadow: 0 0 16px rgba(0, 255, 255, 0.65); }
#racing .track-line { margin: 12px 0 2px; color: #ffe66d; font: 700 15px/1.35 ui-monospace, Consolas, monospace; letter-spacing: 0.03em; text-shadow: 0 0 10px rgba(255, 220, 60, 0.45); }
#racing .track-line::before { content: '\\25B8 '; color: #00f0ff; }
#racing .hint { color: #7f9fb0; font-size: 12px; margin: 4px 0 12px; }
#racing .leagues { display: flex; gap: 8px; margin: 10px 0 12px; flex-wrap: wrap; }
#racing .league { padding: 7px 18px; border: 1px solid rgba(0, 255, 255, 0.32); border-radius: 2px; background: rgba(0, 30, 45, 0.55); color: #9fe9f5; cursor: pointer;
  font: 700 12px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.12em; text-transform: uppercase; transition: all 0.18s ease;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
#racing .league:hover { border-color: #6ffcff; color: #fff; box-shadow: 0 0 14px rgba(0, 255, 255, 0.3); }
#racing .league.on { background: linear-gradient(135deg, #ffe45c, #ffb300); color: #1a1200; border-color: #fff3a0; font-weight: 900; box-shadow: 0 0 18px rgba(255, 210, 60, 0.65); }
#racing select { padding: 6px 10px; background: rgba(0, 30, 45, 0.85); color: #d8f6ff; border: 1px solid rgba(0, 255, 255, 0.4); border-radius: 2px; font: 600 13px/1.3 ui-monospace, Consolas, monospace; }
#racing .start-row { display: flex; align-items: center; gap: 14px; margin: 12px 0 4px; flex-wrap: wrap; }
#racing .start { padding: 10px 34px; background: linear-gradient(135deg, #ffe45c 0%, #ffb300 55%, #ff5a00 100%); color: #140e00; border: 0; border-radius: 2px;
  font: 900 16px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.2em; text-transform: uppercase; cursor: pointer;
  clip-path: polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%);
  box-shadow: 0 0 18px rgba(255, 190, 30, 0.55), 0 0 38px rgba(255, 90, 0, 0.25); transition: transform 0.15s ease, box-shadow 0.15s ease;
  animation: raceStartPulse 2s ease-in-out infinite; }
#racing .start:hover { transform: translateY(-1px) scale(1.03); box-shadow: 0 0 26px rgba(255, 220, 80, 0.85), 0 0 52px rgba(255, 90, 0, 0.4); }
#racing .start:active { transform: translateY(1px) scale(0.98); }
@keyframes raceStartPulse { 0%, 100% { box-shadow: 0 0 18px rgba(255, 190, 30, 0.55), 0 0 38px rgba(255, 90, 0, 0.25); } 50% { box-shadow: 0 0 26px rgba(255, 220, 80, 0.9), 0 0 54px rgba(255, 90, 0, 0.45); } }
#racing .boards { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-top: 14px; }
#racing .board { position: relative; background: linear-gradient(160deg, rgba(4, 26, 40, 0.88), rgba(4, 12, 22, 0.92)); border: 1px solid rgba(0, 255, 255, 0.28); border-radius: 3px; padding: 10px 12px 12px; min-height: 100px;
  box-shadow: inset 0 0 26px rgba(0, 255, 255, 0.05), 0 8px 20px rgba(0, 0, 0, 0.35); clip-path: polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px)); }
#racing .board::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 2px; background: linear-gradient(90deg, #00f0ff, #ff4ad8 70%, transparent); opacity: 0.85; }
#racing .board h3 { margin: 0 0 4px; font: 800 11px/1.3 ui-monospace, Consolas, monospace; letter-spacing: 0.12em; text-transform: uppercase; color: #ffe66d; text-shadow: 0 0 8px rgba(255, 220, 60, 0.35); }
#racing .board .sub { color: #49cfe0; font: 11px/1.4 ui-monospace, Consolas, monospace; letter-spacing: 0.04em; margin-bottom: 6px; }
#racing .board .row { font: 12px/1.65 ui-monospace, Consolas, monospace; color: #d8f6ff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-bottom: 1px solid rgba(0, 255, 255, 0.08); padding: 1px 0; }
#racing .board .row:last-child { border-bottom: 0; }
#racing .board .row:hover { color: #fff; text-shadow: 0 0 8px rgba(0, 255, 255, 0.6); }
#racing .board .empty { color: #6c8796; font-size: 12px; font-style: italic; }
#racing::-webkit-scrollbar { width: 8px; }
#racing::-webkit-scrollbar-track { background: rgba(0, 255, 255, 0.04); }
#racing::-webkit-scrollbar-thumb { background: linear-gradient(#00f0ff, #ff4ad8); border-radius: 4px; }
#racing .pending { margin: 12px 0 4px; padding: 10px 12px; border: 1px solid rgba(255, 220, 60, 0.4); border-radius: 3px; background: rgba(40, 30, 0, 0.35); }
#racing .pending h3 { margin: 0 0 6px; font: 800 11px/1.3 ui-monospace, Consolas, monospace; letter-spacing: 0.12em; text-transform: uppercase; color: #ffe66d; }
#racing .pending .prow { display: flex; align-items: center; gap: 10px; margin: 4px 0; font: 12px/1.5 ui-monospace, Consolas, monospace; }
#racing .pending .pname { flex: 1; }
#racing .pending .pamt { color: #ffe66d; font-weight: 700; }
#racing .pending .claim { padding: 4px 12px; border: 1px solid rgba(255, 220, 60, 0.6); border-radius: 2px; background: rgba(255, 220, 60, 0.15); color: #ffe66d; cursor: pointer; font: 700 11px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.08em; text-transform: uppercase; }
#racing .pending .claim:hover { background: #ffe66d; color: #1a1200; }
#racing .pending .claim:disabled { opacity: 0.5; cursor: default; }
#racing .pending .empty { color: #6c8796; font-size: 12px; font-style: italic; }
#racing .lobby { margin: 12px 0 4px; padding: 10px 12px; border: 1px solid rgba(0, 255, 255, 0.3); border-radius: 3px; background: rgba(0, 20, 30, 0.35); }
#racing .lobby h3 { margin: 0 0 6px; font: 800 11px/1.3 ui-monospace, Consolas, monospace; letter-spacing: 0.12em; text-transform: uppercase; color: #ffe66d; }
#racing .lobby .room { display: flex; align-items: center; gap: 10px; margin: 4px 0; font: 12px/1.5 ui-monospace, Consolas, monospace; }
#racing .lobby .rinfo { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#racing .lobby .rjoin { padding: 4px 12px; border: 1px solid rgba(255, 220, 60, 0.6); border-radius: 2px; background: rgba(255, 220, 60, 0.15); color: #ffe66d; cursor: pointer; font: 700 11px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.08em; text-transform: uppercase; }
#racing .lobby .rjoin:hover { background: #ffe66d; color: #1a1200; }
#racing .lobby .empty { color: #6c8796; font-size: 12px; font-style: italic; }
.race-waiting { position: fixed; inset: 0; z-index: 10005; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at center, rgba(0, 40, 60, 0.65), rgba(0, 0, 0, 0.9)); backdrop-filter: blur(3px); }
.race-waiting-box { width: min(460px, calc(100vw - 32px)); box-sizing: border-box; padding: 22px 26px; color: #d8f6ff; font: 13px/1.5 'Segoe UI', sans-serif; background: linear-gradient(145deg, #05080f, #0a1020 48%, #070a14); border: 1px solid rgba(0, 255, 255, 0.55); box-shadow: 0 0 34px rgba(0, 220, 255, 0.35); }
.race-waiting-box h3 { margin: 0 0 8px; font: 900 18px/1.1 ui-monospace, Consolas, monospace; letter-spacing: 0.14em; text-transform: uppercase; color: #ffe66d; }
.race-waiting-box .track { color: #9fe9f5; margin-bottom: 10px; }
.race-waiting-box .count { font: 900 42px/1 ui-monospace, Consolas, monospace; color: #6ffcff; text-align: center; margin: 14px 0; text-shadow: 0 0 14px rgba(0, 255, 255, 0.55); }
.race-waiting-box .players { margin: 10px 0; padding: 8px 10px; border: 1px solid rgba(0, 255, 255, 0.25); background: rgba(0, 20, 30, 0.45); font: 12px/1.6 ui-monospace, Consolas, monospace; }
.race-waiting-box .prize { color: #7f9fb0; font-size: 12px; margin: 8px 0 12px; }
.race-waiting-box .row { display: flex; justify-content: flex-end; }
.race-waiting-box button { padding: 7px 18px; border: 1px solid rgba(0, 255, 255, 0.45); border-radius: 2px; background: rgba(0, 255, 255, 0.08); color: #aff; cursor: pointer; font: 700 12px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.1em; text-transform: uppercase; }
.race-waiting-box button:hover { background: #6ffcff; color: #061018; }
.race-chooser { position: fixed; inset: 0; z-index: 10005; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at center, rgba(0, 40, 60, 0.6), rgba(0, 0, 0, 0.88)); backdrop-filter: blur(3px); }
.race-chooser-box { width: min(430px, calc(100vw - 32px)); box-sizing: border-box; padding: 20px 24px 22px; color: #d8f6ff;
  background:
    radial-gradient(circle at 12% 0%, rgba(0, 240, 255, 0.16), transparent 38%),
    radial-gradient(circle at 88% 100%, rgba(255, 0, 180, 0.13), transparent 40%),
    repeating-linear-gradient(0deg, rgba(0, 255, 255, 0.035) 0 1px, transparent 1px 4px),
    linear-gradient(145deg, #05080f 0%, #0a1020 48%, #070a14 100%);
  border: 1px solid rgba(0, 255, 255, 0.55);
  clip-path: polygon(0 14px, 14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px));
  box-shadow: 0 0 0 1px rgba(0, 255, 255, 0.12), 0 0 34px rgba(0, 220, 255, 0.35), inset 0 0 70px rgba(0, 180, 255, 0.08);
  font: 13px/1.45 'Segoe UI', sans-serif; }
.race-chooser-box h3 { margin: 0 0 6px; font: 900 18px/1.1 ui-monospace, Consolas, monospace; letter-spacing: 0.14em; text-transform: uppercase;
  background: linear-gradient(90deg, #ffffff 0%, #6ffcff 45%, #ff4ad8 100%); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 0 8px rgba(0, 255, 255, 0.5)) drop-shadow(0 0 16px rgba(255, 60, 220, 0.22)); }
.race-chooser-box p { margin: 0 0 12px; color: #7f9fb0; font-size: 12px; }
.race-select { position: relative; width: 100%; }
.race-select-button { display: flex; align-items: center; justify-content: space-between; width: 100%; box-sizing: border-box; padding: 8px 10px; background: rgba(0, 30, 45, 0.85); color: #d8f6ff; border: 1px solid rgba(0, 255, 255, 0.4); border-radius: 2px; font: 600 13px/1.3 ui-monospace, Consolas, monospace; text-align: left; cursor: pointer; }
.race-select-button:hover, .race-select.open .race-select-button { border-color: #6ffcff; box-shadow: 0 0 14px rgba(0, 255, 255, 0.35); }
.race-select-arrow { color: #6ffcff; font-size: 11px; margin-left: 8px; transition: transform 0.18s ease; }
.race-select.open .race-select-arrow { transform: rotate(180deg); }
.race-select-menu { display: none; margin-top: 6px; max-height: 190px; overflow-y: auto; background: rgba(3, 18, 28, 0.97); border: 1px solid rgba(0, 255, 255, 0.35); border-radius: 2px; box-shadow: inset 0 0 22px rgba(0, 255, 255, 0.05), 0 8px 22px rgba(0, 0, 0, 0.45); width: 100%; box-sizing: border-box; }
.race-select-button > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.race-select-option { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.race-select.open .race-select-menu { display: block; }
.race-select-option { display: block; width: 100%; box-sizing: border-box; padding: 8px 10px; background: none; border: 0; border-bottom: 1px solid rgba(0, 255, 255, 0.08); color: #bfeef8; font: 600 13px/1.3 ui-monospace, Consolas, monospace; text-align: left; cursor: pointer; }
.race-select-option:last-child { border-bottom: 0; }
.race-select-option:hover { background: rgba(0, 255, 255, 0.12); color: #fff; text-shadow: 0 0 8px rgba(0, 255, 255, 0.55); }
.race-select-option.on { background: linear-gradient(135deg, #ffe45c, #ffb300); color: #1a1200; font-weight: 900; }
.race-chooser-row { display: flex; gap: 10px; justify-content: flex-end; margin-top: 16px; }
.race-chooser-row button { padding: 7px 18px; border-radius: 2px; font: 700 12px/1 ui-monospace, Consolas, monospace; letter-spacing: 0.1em; text-transform: uppercase; cursor: pointer; transition: all 0.18s ease; }
.race-chooser-cancel { background: rgba(0, 255, 255, 0.08); color: #aff; border: 1px solid rgba(0, 255, 255, 0.45); }
.race-chooser-cancel:hover { background: #6ffcff; color: #061018; box-shadow: 0 0 14px rgba(0, 255, 255, 0.6); }
.race-chooser-go { background: linear-gradient(135deg, #ffe45c 0%, #ffb300 55%, #ff5a00 100%); color: #140e00; border: 0; box-shadow: 0 0 16px rgba(255, 190, 30, 0.55); }
.race-chooser-go:hover { transform: translateY(-1px); box-shadow: 0 0 24px rgba(255, 220, 80, 0.85), 0 0 44px rgba(255, 90, 0, 0.35); }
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
  let selectedTrack = '';
  let seq = 0;
  let timer: number | undefined;
  let lobbyRefreshAt = 0;
  let waitingClose: (() => void) | undefined;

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
    hint.textContent = `The track changes every hour. The top 10 race times each hour win 100, 90, ..., 10 credits for every league. Only total race time counts, not lap time. Each robot gets 20 free races per day; after that, each race costs 10 credits. Public races pay 10 credits per opponent: 1st gets 10 per opponent, 2nd gets 10 per opponent behind 1st, and so on.`;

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

    const trackRow = document.createElement('div');
    trackRow.className = 'start-row';
    const trackLabel = document.createElement('span');
    trackLabel.className = 'hint';
    trackLabel.textContent = 'Track:';
    const trackWrap = document.createElement('div');
    trackWrap.className = 'race-select';
    const trackButton = document.createElement('button');
    trackButton.type = 'button';
    trackButton.className = 'race-select-button';
    const trackButtonLabel = document.createElement('span');
    trackButtonLabel.textContent = selectedTrack || racetrackNames()[0] || 'track';
    const trackArrow = document.createElement('span');
    trackArrow.className = 'race-select-arrow';
    trackArrow.textContent = '\u25BE';
    trackButton.append(trackButtonLabel, trackArrow);
    const trackMenu = document.createElement('div');
    trackMenu.className = 'race-select-menu';
    const closeTrackMenu = () => trackWrap.classList.remove('open');
    const setTrack = (name: string) => {
      selectedTrack = name;
      trackButtonLabel.textContent = name;
      for (const el of trackMenu.children) el.classList.toggle('on', (el as HTMLElement).dataset.value === name);
    };
    for (const name of racetrackNames()) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'race-select-option';
      opt.dataset.value = name;
      opt.textContent = name;
      if (name === (selectedTrack || racetrackNames()[0])) opt.classList.add('on');
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        setTrack(name);
        closeTrackMenu();
        void loadRecords();
      });
      trackMenu.append(opt);
    }
    trackButton.addEventListener('click', (e) => {
      e.stopPropagation();
      trackWrap.classList.toggle('open');
    });
    trackWrap.addEventListener('click', (e) => { if (!trackWrap.contains(e.target as Node)) closeTrackMenu(); });
    trackWrap.append(trackButton, trackMenu);
    trackRow.append(trackLabel, trackWrap);

    const startRow = document.createElement('div');
    startRow.className = 'start-row';
    const garageBtn = document.createElement('button');
    garageBtn.type = 'button';
    garageBtn.className = 'done';
    garageBtn.textContent = 'Garage';
    garageBtn.addEventListener('click', () => openRacingGarage());
    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'start';
    startBtn.textContent = 'RACE';
    startBtn.addEventListener('click', () => void startRace());
    const startHint = document.createElement('span');
    startHint.className = 'hint';
    startHint.textContent = 'Hourly track starts a public race queue. Other tracks can be practice or public.';
    startRow.append(garageBtn, startBtn, startHint);

    const pendingBox = document.createElement('div');
    pendingBox.className = 'pending';
    pendingBox.id = 'race-pending';
    const limitsBox = document.createElement('div');
    limitsBox.className = 'pending';
    limitsBox.id = 'race-limits';
    const lobbyBox = document.createElement('div');
    lobbyBox.className = 'lobby';
    lobbyBox.id = 'race-lobby';
    const boards = document.createElement('div');
    boards.className = 'boards';
    boards.id = 'race-boards';
    dialog.replaceChildren(header, trackLine, hint, leagues, trackRow, startRow, lobbyBox, pendingBox, limitsBox, boards);
  };

  const loadRecords = async () => {
    const my = seq;
    const trackName = selectedTrack || info?.currentTrack || info?.track || racetrackNames()[0] || 'track';
    selectedTrack = trackName;
    const btnLabel = dialog.querySelector('.race-select-button span') as HTMLElement | null;
    if (btnLabel) btnLabel.textContent = trackName;
    for (const el of dialog.querySelectorAll('.race-select-option')) el.classList.toggle('on', (el as HTMLElement).dataset.value === trackName);
    const [races, laps] = await Promise.all([getRaceTimes(trackName, league), getLapTimes(trackName, league)]);
    if (my !== seq) return;
    const boards = dialog.querySelector('#race-boards');
    if (!boards) return;
    const hourlyTrack = (info?.currentTrack || info?.track || '').toLowerCase();
    const list: HTMLElement[] = [];
    if (trackName.toLowerCase() === hourlyTrack) {
      list.push(board('Hourly top 10', `${trackName} (${league})`, info?.entries || [], 'No race times yet this hour.'));
    }
    list.push(board('All-time race times', `${trackName} (${league})`, races, 'No race times yet.'));
    list.push(board('All-time laps', `${trackName} (${league})`, laps, 'No lap times yet.'));
    boards.replaceChildren(...list);
  };

  const loadPending = async () => {
    const box = dialog.querySelector('#race-pending');
    if (!box) return;
    const sid = sessionId();
    const rows = sid ? await getPendingRaceCredits(sid) : [];
    const h = document.createElement('h3');
    h.textContent = 'Pending race credits';
    const total = rows.reduce((s, r) => s + (r.pending || 0), 0);
    const sub = document.createElement('div');
    sub.className = 'empty';
    if (!sid) sub.textContent = 'Log in to view and claim pending credits.';
    else if (!rows.length || total <= 0) sub.textContent = 'No pending credits.';
    else sub.textContent = `${total} credits waiting to be claimed.`;
    const children: HTMLElement[] = [h];
    if (sid && rows.length && total > 0) {
      for (const r of rows) {
        if (!r.pending || r.pending <= 0) continue;
        const row = document.createElement('div');
        row.className = 'prow';
        const name = document.createElement('span');
        name.className = 'pname';
        name.textContent = r.robotname || `Robot ${r.robotid}`;
        const amt = document.createElement('span');
        amt.className = 'pamt';
        amt.textContent = `${r.pending} credits`;
        const claim = document.createElement('button');
        claim.type = 'button';
        claim.className = 'claim';
        claim.textContent = 'Claim';
        claim.addEventListener('click', async () => {
          claim.disabled = true;
          claim.textContent = '…';
          const res = await claimPendingRaceCredits(r.robotid, sid);
          if (res && res.amount > 0) {
            claim.textContent = `+${res.amount}`;
            await loadPending();
          } else {
            claim.textContent = 'Claim';
            claim.disabled = false;
            if (res && res.pending <= 0) await loadPending();
          }
        });
        row.append(name, amt, claim);
        children.push(row);
      }
    } else {
      children.push(sub);
    }
    box.replaceChildren(...children);
  };

  const loadLimits = async () => {
    const box = dialog.querySelector('#race-limits');
    if (!box) return;
    const sid = sessionId();
    const h = document.createElement('h3');
    h.textContent = 'Daily races';
    const children: HTMLElement[] = [h];
    if (!sid) {
      const sub = document.createElement('div'); sub.className = 'empty'; sub.textContent = 'Log in to see free races remaining.'; children.push(sub);
    } else {
      const garageRes = await getRacingGarage(sid);
      if (garageRes.ok) {
        for (const r of garageRes.data.robots) {
          const row = document.createElement('div');
          row.className = 'prow';
          const name = document.createElement('span'); name.className = 'pname'; name.textContent = r.robotname || `Robot ${r.robotid}`;
          const amt = document.createElement('span'); amt.className = 'pamt'; amt.textContent = `${r.freeRacesRemaining ?? 20} free races left today`;
          row.append(name, amt);
          children.push(row);
        }
        if (!garageRes.data.robots.length) {
          const sub = document.createElement('div'); sub.className = 'empty'; sub.textContent = 'No robots.'; children.push(sub);
        }
      } else {
        const sub = document.createElement('div'); sub.className = 'empty'; sub.textContent = 'Could not load race limits.'; children.push(sub);
      }
    }
    box.replaceChildren(...children);
  };

  const loadLobby = async () => {
    const box = dialog.querySelector('#race-lobby');
    if (!box) return;
    const rooms = await getRaceLobby();
    lobbyRefreshAt = Date.now();
    const h = document.createElement('h3');
    h.textContent = 'Racing lobby — open public races';
    const children: HTMLElement[] = [h];
    if (!rooms.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No open races. Pick a track and press RACE to open one.';
      children.push(empty);
    } else {
      for (const room of rooms) {
        const row = document.createElement('div');
        row.className = 'room';
        const infoEl = document.createElement('span');
        infoEl.className = 'rinfo';
        const wait = Math.max(0, Math.ceil(((room.waitUntil || room.startAt) - Date.now()) / 1000));
        const names = room.players.map((p) => p.name).join(', ');
        infoEl.textContent = `${room.track} · ${room.league} · ${room.playerCount} player${room.playerCount === 1 ? '' : 's'} · starts in ${wait}s${names ? ' · ' + names : ''}`;
        const join = document.createElement('button');
        join.type = 'button';
        join.className = 'rjoin';
        join.textContent = 'Join';
        join.addEventListener('click', () => void startRace({ track: room.track, league: room.league, room: room.id }));
        row.append(infoEl, join);
        children.push(row);
      }
    }
    box.replaceChildren(...children);
  };

  const load = async () => {
    const my = ++seq;
    const got = await getHourlyRace(league);
    if (my !== seq) return;
    info = got;
    if (!selectedTrack) selectedTrack = got?.currentTrack || got?.track || racetrackNames()[0] || 'track';
    render();
    await Promise.all([loadRecords(), loadPending(), loadLobby(), loadLimits()]);
  };

  const showWaiting = (initial: RaceLobbyRoom, sid: string, robotId: string, setupSlot: number) => {
    if (waitingClose) waitingClose();
    let room = initial;
    let closed = false;
    let navigating = false;
    let lastPoll = 0;
    let clockOffset = initial.now - Date.now();
    const overlay = document.createElement('div');
    overlay.className = 'race-waiting';
    const box = document.createElement('div');
    box.className = 'race-waiting-box';
    const title = document.createElement('h3');
    title.textContent = 'Race lobby';
    const trackEl = document.createElement('div');
    trackEl.className = 'track';
    const countEl = document.createElement('div');
    countEl.className = 'count';
    const playersEl = document.createElement('div');
    playersEl.className = 'players';
    const prizeEl = document.createElement('div');
    prizeEl.className = 'prize';
    prizeEl.textContent = 'Public race: 1st gets 10 credits per opponent, 2nd gets 10 credits per opponent behind 1st, and so on. Credits are paid when all players finish.';
    const row = document.createElement('div');
    row.className = 'row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Leave queue';
    row.append(cancel);
    box.append(title, trackEl, countEl, playersEl, prizeEl, row);
    overlay.append(box);
    document.body.append(overlay);
    const render = () => {
      trackEl.textContent = `${room.track} · ${room.league} · ${room.playerCount} player${room.playerCount === 1 ? '' : 's'}`;
      if (room.status === 'waiting') {
        const waitUntil = room.waitUntil || room.startAt;
        const left = Math.max(0, Math.ceil((waitUntil - (Date.now() + clockOffset)) / 1000));
        countEl.textContent = left > 0 ? `Starts in ${left}s` : 'Loading…';
      } else if (room.status === 'loading') {
        countEl.textContent = 'Loading map…';
      } else {
        countEl.textContent = 'GO!';
      }
      const loaded = room.players.filter((p) => p.loaded).length;
      const names = room.players.map((p) => `${p.name}${room.status !== 'waiting' ? (p.loaded ? ' ✓' : ' …') : ''}`);
      playersEl.textContent = names.length ? names.join(', ') + (room.status !== 'waiting' ? ` · ${loaded}/${room.playerCount} loaded` : '') : 'Waiting for players…';
    };
    const stop = () => {
      if (closed) return;
      closed = true;
      clearInterval(tick);
      overlay.remove();
      if (waitingClose === stop) waitingClose = undefined;
    };
    const leave = async () => {
      if (navigating) return;
      stop();
      if (sid && robotId) await leaveRaceLobby(sid, Number(robotId), room.id);
    };
    const go = () => {
      if (navigating || closed) return;
      navigating = true;
      stop();
      const p = new URLSearchParams();
      p.set('map', room.track);
      p.set('mode', 'race');
      p.set('rl', room.league);
      p.set('room', room.id);
      p.set('start', String(room.startAt));
      p.set('offset', String(clockOffset));
      try { sessionStorage.removeItem('rr_race_session'); sessionStorage.removeItem('rr_race_robotid'); } catch { /* ignore */ }
      if (robotId) {
        try {
          sessionStorage.setItem('rr_race_session', sid);
          sessionStorage.setItem('rr_race_robotid', robotId);
        } catch { /* ignore */ }
        if (setupSlot > 0) p.set('rs', String(setupSlot));
      } else {
        p.set('parts', 'r1,h2,ma1,b1,v6');
        p.set('pos', 'f');
      }
      location.href = `index?${p.toString()}`;
    };
    const tick = window.setInterval(async () => {
      if (closed) return;
      if (room.status !== 'waiting') { go(); return; }
      render();
      if (Date.now() - lastPoll < 1000) return;
      lastPoll = Date.now();
      const next = await getRaceLobbyRoom(room.id);
      if (closed) return;
      if (!next) {
        stop();
        window.alert('The race room closed.');
        return;
      }
      clockOffset = next.now - Date.now();
      room = next;
      if (room.status !== 'waiting') { go(); return; }
      render();
    }, 250);
    cancel.addEventListener('click', () => void leave());
    waitingClose = stop;
    render();
    if (room.status !== 'waiting') go();
  };

  const startRace = async (opts: { track?: string; league?: RaceLeague; room?: string } = {}) => {
    const raceLeague = opts.league ?? league;
    if (!opts.track) {
      if (!info) info = await getHourlyRace(league);
      if (!selectedTrack) selectedTrack = info?.currentTrack || info?.track || racetrackNames()[0] || 'track';
    }
    const track = opts.track || selectedTrack || info?.currentTrack || info?.track || racetrackFallback();
    if (!track) return;
    changeSetting('gameMode', 'race');
    changeSetting('raceTrack', track);
    const sid = sessionId();
    const [robots, garageRes] = await Promise.all([
      sid ? getMyRobots(sid) : Promise.resolve([]),
      sid ? getRacingGarage(sid) : Promise.resolve(null),
    ]);
    const garage: RacingGarageData | null = garageRes && garageRes.ok ? garageRes.data : null;
    const hourlyTrack = (info?.currentTrack || info?.track || '').toLowerCase();
    const hourlyRace = !opts.room && track.toLowerCase() === hourlyTrack;
    let raceType: 'practice' | 'public' = opts.room || hourlyRace ? 'public' : 'practice';
    try { dialog.close(); } catch { /* ignore */ }

    const overlay = document.createElement('div');
    overlay.className = 'race-chooser';
    const box = document.createElement('div');
    box.className = 'race-chooser-box';
    const t = document.createElement('h3');
    t.textContent = 'Choose a robot';
    const h = document.createElement('p');
    h.textContent = robots.length
      ? 'Pick one of your robots to race with.'
      : 'You are not logged in, so the test robot is used. Log in to race with your own robot.';
    const typeRow = document.createElement('div');
    typeRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap;';
    const typeLabel = document.createElement('span');
    typeLabel.textContent = opts.room ? 'Open race:' : hourlyRace ? 'Hourly race:' : 'Race type:';
    typeLabel.style.cssText = 'color:#7f9fb0;font-size:12px;';
    typeRow.append(typeLabel);
    if (opts.room || hourlyRace) {
      const note = document.createElement('span');
      note.style.cssText = 'color:#ffe66d;font-size:12px;';
      note.textContent = opts.room ? `public race on ${track} (${raceLeague})` : 'public queue with a 60 second countdown';
      typeRow.append(note);
    } else {
      const typeBtnStyle = 'padding:5px 12px;border:1px solid rgba(0,255,255,0.4);border-radius:2px;font:700 11px ui-monospace,Consolas,monospace;letter-spacing:0.08em;text-transform:uppercase;cursor:pointer;';
      const practiceBtn = document.createElement('button');
      practiceBtn.type = 'button';
      practiceBtn.textContent = 'Practice';
      practiceBtn.style.cssText = typeBtnStyle;
      const publicBtn = document.createElement('button');
      publicBtn.type = 'button';
      publicBtn.textContent = 'Public race';
      publicBtn.style.cssText = typeBtnStyle;
      const updateType = () => {
        for (const [btn, val] of [[practiceBtn, 'practice'], [publicBtn, 'public']] as const) {
          const on = raceType === val;
          btn.style.background = on ? 'linear-gradient(135deg,#ffe45c,#ffb300)' : 'rgba(0,30,45,0.7)';
          btn.style.color = on ? '#1a1200' : '#9fe9f5';
          btn.style.borderColor = on ? '#fff3a0' : 'rgba(0,255,255,0.4)';
        }
      };
      practiceBtn.addEventListener('click', () => { raceType = 'practice'; updateType(); });
      publicBtn.addEventListener('click', () => { raceType = 'public'; updateType(); });
      updateType();
      typeRow.append(practiceBtn, publicBtn);
    }
    const choices = [{ value: '', label: 'Test robot (Crusher)' }, ...robots.map((r) => {
      const g = garage?.robots?.find((x) => x.robotid === r.robotid);
      return { value: String(r.robotid), label: `${r.robotname} (${g?.freeRacesRemaining ?? 20} free races left)` };
    })];
    const presetId = ((): string => { try { return localStorage.getItem('rr-race-preset-robot.' + raceLeague) || ''; } catch { return ''; } })();
    let robotId = choices.some((c) => c.value === presetId) ? presetId : '';
    let setupSlot = 0;
    const setupRow = document.createElement('div');
    setupRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:10px;';
    const setupLabel = document.createElement('span');
    setupLabel.textContent = 'Setup:';
    setupLabel.style.cssText = 'color:#7f9fb0;font-size:12px;';
    const setupWrap = document.createElement('div');
    setupWrap.className = 'race-select';
    setupWrap.style.cssText = 'flex:1;min-width:0;';
    const setupButton = document.createElement('button');
    setupButton.type = 'button';
    setupButton.className = 'race-select-button';
    const setupButtonLabel = document.createElement('span');
    const setupArrow = document.createElement('span');
    setupArrow.className = 'race-select-arrow';
    setupArrow.textContent = '\u25BE';
    setupButton.append(setupButtonLabel, setupArrow);
    const setupMenu = document.createElement('div');
    setupMenu.className = 'race-select-menu';
    setupWrap.append(setupButton, setupMenu);
    setupRow.append(setupLabel, setupWrap);
    let goButton: HTMLButtonElement | null = null;
    const refreshSetupOptions = () => {
      setupMenu.replaceChildren();
      const g = robotId ? garage?.robots.find((r) => String(r.robotid) === robotId) : undefined;
      const slots = g?.setups?.[raceLeague] || [];
      // Regular Garage setup is only usable when its engine fits the selected league.
      const regularAllowed = !g || engineAllowedInLeague(g.regular.motor, raceLeague);
      const saved: { slot: number; name: string }[] = [];
      const options: { value: string; label: string; disabled: boolean }[] = [];
      options.push({ value: '0', label: 'Regular Garage setup' + (regularAllowed ? '' : ' (engine too low)'), disabled: !regularAllowed });
      slots.forEach((s, i) => {
        if (!s) return;
        if (RACE_LEAGUE_RANK[engineLeague(s.motor)] > RACE_LEAGUE_RANK[raceLeague]) return;
        saved.push({ slot: i + 1, name: s.name });
        options.push({ value: String(i + 1), label: `Setup ${i + 1}: ${s.name}`, disabled: false });
      });
      // Prefer a valid saved setup; otherwise regular if allowed; otherwise none.
      if (saved.length) {
        setupSlot = saved[0].slot;
      } else if (regularAllowed) {
        setupSlot = 0;
      } else {
        setupSlot = -1;
      }
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'race-select-option';
        btn.dataset.value = opt.value;
        btn.textContent = opt.label;
        if (opt.disabled) { btn.disabled = true; btn.style.opacity = '0.45'; btn.style.cursor = 'not-allowed'; }
        if (opt.value === String(Math.max(0, setupSlot))) btn.classList.add('on');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (opt.disabled) return;
          setupSlot = Number(opt.value) || 0;
          setupButtonLabel.textContent = opt.label;
          for (const el of setupMenu.children) el.classList.toggle('on', (el as HTMLElement).dataset.value === opt.value);
          setupWrap.classList.remove('open');
        });
        setupMenu.append(btn);
      }
      const currentOpt = options.find((o) => o.value === String(Math.max(0, setupSlot)));
      setupButtonLabel.textContent = currentOpt?.label ?? (regularAllowed ? 'Regular Garage setup' : 'No setup available');
      setupButton.disabled = !regularAllowed && saved.length === 0;
      setupWrap.classList.toggle('disabled', setupButton.disabled);
      if (goButton) goButton.disabled = setupSlot < 0;
    };
    setupButton.addEventListener('click', (e) => {
      e.stopPropagation();
      if (setupButton.disabled) return;
      setupWrap.classList.toggle('open');
    });
    const dropdown = document.createElement('div');
    dropdown.className = 'race-select';
    const picker = document.createElement('button');
    picker.type = 'button';
    picker.className = 'race-select-button';
    const pickerLabel = document.createElement('span');
    const pickerArrow = document.createElement('span');
    pickerArrow.className = 'race-select-arrow';
    pickerArrow.textContent = '\u25BE';
    picker.append(pickerLabel, pickerArrow);
    const menu = document.createElement('div');
    menu.className = 'race-select-menu';
    const closeMenu = () => dropdown.classList.remove('open');
    const showChoice = () => {
      pickerLabel.textContent = choices.find((c) => c.value === robotId)?.label ?? choices[0].label;
      for (const el of menu.children) el.classList.toggle('on', (el as HTMLElement).dataset.value === robotId);
    };
    for (const c of choices) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'race-select-option';
      opt.dataset.value = c.value;
      opt.textContent = c.label;
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        robotId = c.value;
        showChoice();
        refreshSetupOptions();
        closeMenu();
      });
      menu.append(opt);
    }
    picker.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('open');
    });
    box.addEventListener('click', (e) => { if (!dropdown.contains(e.target as Node)) closeMenu(); if (!setupWrap.contains(e.target as Node)) setupWrap.classList.remove('open'); });
    dropdown.append(picker, menu);
    showChoice();
    refreshSetupOptions();
    const remember = document.createElement('label');
    remember.style.cssText = 'display:flex;align-items:center;gap:6px;margin:10px 0 0;color:#7f9fb0;font-size:12px;';
    const rememberCb = document.createElement('input');
    rememberCb.type = 'checkbox';
    remember.append(rememberCb, document.createTextNode(`Remember this robot for ${raceLeague} races`));
    const row = document.createElement('div');
    row.className = 'race-chooser-row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'race-chooser-cancel';
    cancel.textContent = 'Cancel';
    const go = document.createElement('button');
    goButton = go;
    go.type = 'button';
    refreshSetupOptions();
    go.className = 'race-chooser-go';
    go.textContent = 'Start';
    cancel.addEventListener('click', () => overlay.remove());
    go.addEventListener('click', async () => {
      if (setupSlot < 0) return;
      if (raceType === 'public' && (!sid || !robotId)) {
        window.alert('Log in and choose one of your robots to enter a public race.');
        return;
      }
      go.disabled = true;
      const p = new URLSearchParams();
      p.set('map', track);
      p.set('mode', 'race');
      try { sessionStorage.removeItem('rr_race_session'); sessionStorage.removeItem('rr_race_robotid'); } catch { /* ignore */ }
      p.set('rl', raceLeague);
      if (robotId) {
        try {
          sessionStorage.setItem('rr_race_session', sid);
          sessionStorage.setItem('rr_race_robotid', robotId);
          if (rememberCb.checked) localStorage.setItem('rr-race-preset-robot.' + raceLeague, robotId);
        } catch { /* ignore */ }
        if (setupSlot > 0) {
          p.set('rs', String(setupSlot));
        }
      } else {
        p.set('parts', 'r1,h2,ma1,b1,v6');
        p.set('pos', 'f');
      }
      if (raceType === 'practice') {
        p.set('practice', '1');
        overlay.remove();
        location.href = `index?${p.toString()}`;
        return;
      }
      const roomRes = opts.room
        ? await joinRaceLobby(sid, Number(robotId), opts.room, setupSlot)
        : await enterRaceLobby(sid, Number(robotId), track, raceLeague, setupSlot);
      if (!roomRes.ok) {
        window.alert(roomRes.error || 'Could not enter the race.');
        go.disabled = false;
        return;
      }
      overlay.remove();
      showWaiting(roomRes.room, sid, robotId, setupSlot);
    });
    row.append(cancel, go);
    box.append(t, h, typeRow, dropdown, setupRow, remember, row);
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
    try { (window as any).__closePostRace?.(); } catch { /* ignore */ }
    render();
    dialog.showModal();
    dialog.scrollTop = 0;
    dialog.focus();
    void load();
    if (timer !== undefined) clearInterval(timer);
    timer = window.setInterval(() => {
      const line = dialog.querySelector('#race-track-line');
      if (line && info) line.textContent = `Hourly track: ${info.currentTrack || info.track} · new track in ${formatLeft(info.endsAt - Date.now())}`;
      if (dialog.open && Date.now() - lobbyRefreshAt > 3000) void loadLobby();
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
  (window as any).__openRacing = open;
}
