// game.html's Settings dialog: the player's own settings (settings.ts), the switches that
// change only this browser's game (the direct connection aside, which says so). It opens from a small "Settings" link beside Privacy,
// in the black bars beside (or under) the 4:3 stage, never over the game: the link is
// hidden when the window has no bars, and in the arena (the widescreen view and the touch
// controls use the bars there). While the dialog is open the game gets no keys.
// In touch mode (mobile.ts) the bars hold only a small dim gear for it: the credit and
// Privacy move into the dialog's foot, as text in a phone's bars distracted from the game.
// Privacy opens there in a panel over the game, not as a page: an installed app has no
// browser to go back from it in, and the phone's back gesture closes the panel or the
// dialog (a history entry each) instead of leaving the game, which would close the app.

import type { Player } from './director';
import { onTouchMode, touchMode } from './mobile';
import { anySettingChanged, changeSetting, resetSettings, savedSetting, setByAddress, setting, type SettingKey } from './settings';
import { getLapTimes, getRaceTimes, getMyRobots, racetrackNames, RACE_LEAGUES, type LapEntry, type RaceLeague } from './mapdata';
import { isPaintshop, uploadPaintshopImage } from './paintshop-upload';
import { sym } from './lingo/values';

interface Row {
  key: SettingKey;
  label: string;
  hint: string;
  /** A choice of values instead of a checkbox. */
  options?: [string, string][];
}

const SECTIONS: [string, Row[]][] = [
  [
    'Display',
    [
      { key: 'wide', label: 'Widescreen arena', hint: "The 3D view fills the window's width. L switches it in the arena." },
      { key: 'smooth', label: 'Smooth 3D motion', hint: "Draws the arena at your screen's refresh rate." },
      { key: 'flame', label: 'Flames stream forward', hint: 'The flames go where the robot faces. Looks only: hits are the same.' },
    ],
  ],
  ['Sound', [{ key: 'ambient', label: 'Wind in matches', hint: "The original's ambient wind loop." }]],
  [
    'Game mode',
    [
      {
        key: 'gameMode',
        label: 'Game mode',
        hint: 'Battle: normal matches, where racetracks stay out of the PvP map rotation. Racing: test a racetrack against the lap timer.',
        options: [
          ['battle', 'Battle'],
          ['race', 'Racing (time attack)'],
        ],
      },
    ],
  ],
  [
    'Matches',
    [
      {
        key: 'direct',
        label: 'Direct connection to opponents',
        hint: 'Off: matches go through the server, so opponents never see your IP address, but both of you get a little more lag.',
      },
    ],
  ],
  ['Training', [{ key: 'respawn', label: 'Restart after a crash', hint: 'Three seconds after a fall or losing all armour.' }]],
  ['Login', [{ key: 'keepLogin', label: 'Stay logged in', hint: "Turning it off forgets this browser's login." }]],
  [
    'Controls',
    [
      {
        key: 'touch',
        label: 'Touch controls',
        hint: 'Auto: on a touch screen. From the next page load.',
        options: [
          ['auto', 'Auto'],
          ['on', 'Always'],
          ['off', 'Never'],
        ],
      },
    ],
  ],
];

const CSS = `
#settings-link { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
html.in-arena #settings-link { display: none; }
#settings { width: min(720px, calc(100vw - 32px)); max-height: calc(100dvh - 24px); box-sizing: border-box; padding: 14px 20px 12px; overflow-y: auto; outline: none;
  background: #141414; color: #ddd; border: 1px solid #3a3a3a; border-radius: 6px; font: 13px/1.3 sans-serif; touch-action: pan-y; user-select: none; -webkit-user-select: none; }
#settings::backdrop { background: rgba(0, 0, 0, 0.6); }
#settings header { display: flex; align-items: center; gap: 12px; }
#settings h2 { margin: 0; font-size: 16px; color: #fff; flex: 1; }
#settings .note { margin: 2px 0 0; color: #888; font-size: 12px; }
#settings .cols { columns: 2 280px; column-gap: 32px; }
#settings section { break-inside: avoid; padding-top: 10px; }
#settings h3 { margin: 0 0 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8a8a8a; }
#settings label { display: grid; grid-template-columns: auto 1fr; column-gap: 9px; align-items: start; padding: 4px 0; cursor: pointer; }
#settings label.choice { grid-template-columns: 1fr auto; }
#settings input[type=checkbox] { margin: 2px 0 0; accent-color: #c33; }
#settings select { background: #222; color: #ddd; border: 1px solid #444; border-radius: 3px; font: inherit; padding: 1px 4px; }
#settings .hint { grid-column: 1 / -1; color: #888; font-size: 12px; }
#settings label:has(input[type=checkbox]) .hint { grid-column: 2; }
#settings label.fixed { cursor: default; opacity: 0.55; }
#settings .done, #settings .reset { padding: 4px 14px; background: #2a2a2a; color: #eee; border: 1px solid #555; border-radius: 4px; font: inherit; cursor: pointer; }
#settings .reset { background: none; border-color: #3a3a3a; color: #aaa; }
#settings .done:hover, #settings .reset:hover:enabled { color: #fff; }
#settings .reset:disabled { opacity: 0.4; cursor: default; }
#settings .foot { margin: 12px 0 0; padding-top: 8px; border-top: 1px solid #2a2a2a; color: #777; font-size: 12px; }
#settings .foot a { color: #aaa; }
#privacy-view { width: min(760px, calc(100vw - 24px)); height: calc(100dvh - 24px); box-sizing: border-box; padding: 0; outline: none;
  background: #111; border: 1px solid #3a3a3a; border-radius: 6px; font: 13px/1.3 sans-serif; }
#privacy-view[open] { display: flex; flex-direction: column; }
#privacy-view::backdrop { background: rgba(0, 0, 0, 0.6); }
#privacy-view header { display: flex; justify-content: flex-end; padding: 8px 10px; border-bottom: 1px solid #2a2a2a; }
#privacy-view .done { padding: 4px 14px; background: #2a2a2a; color: #eee; border: 1px solid #555; border-radius: 4px; font: inherit; }
#privacy-view iframe { flex: 1; width: 100%; border: 0; }
html.touch #credit, html.touch #privacy { display: none; }
/* In touch mode: a button like mobile.ts's full screen one, beside the stage's top right corner as that is beside its top left. */
html.touch #links { left: var(--beside-right); top: var(--beside-top); right: auto; bottom: auto; }
html.touch #settings-link { display: flex; width: 34px; height: 34px; border-radius: 8px; box-sizing: border-box; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.35); border: 2px solid rgba(255, 255, 255, 0.25); color: rgba(255, 255, 255, 0.55); }
html.touch.in-arena #settings-link { display: none; }
`;

/** A control changed: save it, and let the reset button know there's something to reset. */
function changed(k: SettingKey, v: boolean | string) {
  changeSetting(k, v as never);
  const reset = document.querySelector<HTMLButtonElement>('#settings .reset');
  if (reset) reset.disabled = !anySettingChanged();
}

// Touch mode's back gesture (see the top): the open dialogs with a history entry, newest last.
const backStack: HTMLDialogElement[] = [];
let ownBacks = 0;

/** showModal, and in touch mode a history entry that the back gesture takes to close it. */
function showModal(d: HTMLDialogElement) {
  d.showModal();
  if (!touchMode()) return;
  history.pushState(null, '');
  backStack.push(d);
}

/** Closed by a button or Escape: take its history entry back off. */
function closedSelf(d: HTMLDialogElement) {
  const i = backStack.lastIndexOf(d);
  if (i < 0) return;
  backStack.splice(i, 1);
  ownBacks++;
  history.back();
}

addEventListener('popstate', () => {
  if (ownBacks) ownBacks--;
  else backStack.pop()?.close();
});

let privacyView: HTMLDialogElement | null = null;

/** The privacy page in a panel over the game (touch mode). */
function openPrivacy() {
  if (!privacyView) {
    const d = (privacyView = document.createElement('dialog'));
    d.id = 'privacy-view';
    d.setAttribute('aria-label', 'Privacy');
    const header = document.createElement('header');
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'done';
    done.textContent = 'Done';
    done.addEventListener('click', () => d.close());
    header.append(done);
    const frame = document.createElement('iframe');
    frame.title = 'Privacy';
    frame.src = '/privacy.html';
    d.append(header, frame);
    d.addEventListener('close', () => closedSelf(d));
    document.body.append(d);
  }
  showModal(privacyView);
}

function row(r: Row): HTMLLabelElement {
  const label = document.createElement('label');
  const fixed = setByAddress(r.key);
  const name = document.createElement('span');
  name.textContent = r.label;
  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.textContent = fixed ? `${r.hint} Set by this page's address.` : r.hint;
  let input: HTMLInputElement | HTMLSelectElement;
  if (r.options) {
    label.className = 'choice';
    const select = document.createElement('select');
    for (const [v, text] of r.options) select.add(new Option(text, v));
    select.value = String(fixed ? setting(r.key) : savedSetting(r.key));
    select.addEventListener('change', () => changed(r.key, select.value));
    input = select;
    label.append(name, select, hint);
  } else {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !!setting(r.key);
    box.addEventListener('change', () => changed(r.key, box.checked));
    input = box;
    label.append(box, name, hint);
  }
  input.name = r.key;
  input.disabled = fixed;
  if (fixed) label.classList.add('fixed');
  return label;
}

export function installSettings(player: Player) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const dialog = document.createElement('dialog');
  dialog.id = 'settings';
  dialog.setAttribute('aria-labelledby', 'settings-title');
  dialog.tabIndex = -1;
  document.body.append(dialog);

  const render = () => {
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.id = 'settings-title';
    title.textContent = 'Settings';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'reset';
    reset.textContent = 'Reset to defaults';
    reset.disabled = !anySettingChanged();
    reset.addEventListener('click', () => {
      resetSettings();
      render();
      dialog.focus();
    });
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'done';
    done.textContent = 'Done';
    done.addEventListener('click', () => dialog.close());
    header.append(title, reset, done);
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'For this browser only.';
    const cols = document.createElement('div');
    cols.className = 'cols';
    for (const [heading, rows] of SECTIONS) {
      const section = document.createElement('section');
      const h = document.createElement('h3');
      h.textContent = heading;
      section.append(h, ...rows.map(row));
      cols.append(section);
    }
    dialog.replaceChildren(header, note, cols);

    // Racing: pick which racetrack to test, start it, and see its all-time top 10.
    const raceSection = document.createElement('section');
    raceSection.style.paddingTop = '10px';
    const raceHeading = document.createElement('h3');
    raceHeading.textContent = 'Racing';
    raceHeading.style.cssText = 'margin: 0 0 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8a8a8a;';
    const raceHint = document.createElement('p');
    raceHint.className = 'hint';
    raceHint.style.cssText = 'margin: 0 0 6px;';
    raceHint.textContent = 'Choose a track to test. Racetracks are not used in the PvP map rotation. Each track keeps its own all-time top 10 lap times.';
    const tracks = racetrackNames();
    let savedTrack = String(savedSetting('raceTrack') || '');
    if (!tracks.some((n) => n.toLowerCase() === savedTrack.toLowerCase())) savedTrack = tracks[0];
    const trackSelect = document.createElement('select');
    trackSelect.style.cssText = 'background:#222;color:#ddd;border:1px solid #444;border-radius:3px;font:inherit;padding:1px 4px;max-width:220px;';
    for (const n of tracks) trackSelect.add(new Option(n, n));
    trackSelect.value = savedTrack;
    const leagueSelect = document.createElement('select');
    leagueSelect.style.cssText = 'background:#222;color:#ddd;border:1px solid #444;border-radius:3px;font:inherit;padding:1px 4px;';
    for (const n of RACE_LEAGUES) leagueSelect.add(new Option(n, n));
    leagueSelect.value = 'Beginner';
    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'done';
    startBtn.textContent = 'RACE';
    startBtn.style.cssText = 'background:#000;color:#ff0;border:2px solid #ff0;border-radius:4px;padding:6px 18px;font-weight:900;cursor:pointer;';
    const raceRow = document.createElement('div');
    raceRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;';
    raceRow.append(trackSelect, leagueSelect, startBtn);
    const board = document.createElement('div');
    board.style.cssText = 'margin-top:8px;color:#ddd;font:12px/1.45 ui-monospace,Consolas,monospace;';
    const raceBoard = document.createElement('div');
    raceBoard.style.cssText = 'margin-top:8px;color:#ddd;font:12px/1.45 ui-monospace,Consolas,monospace;';
    const formatLap = (timeMs: number) => {
      const total = Math.max(0, Math.round(timeMs));
      const m = Math.floor(total / 60000);
      const s = Math.floor((total % 60000) / 1000);
      const ms = total % 1000;
      return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    };
    let boardSeq = 0;
    const showBoard = (list: LapEntry[]) => {
      board.replaceChildren();
      const title = document.createElement('div');
      title.style.color = '#ffd24a';
      title.textContent = `Top 10 laps — ${trackSelect.value} (${leagueSelect.value})`;
      board.append(title);
      if (!list.length) {
        const empty = document.createElement('div');
        empty.style.color = '#888';
        empty.textContent = 'No lap times yet.';
        board.append(empty);
        return;
      }
      list.slice(0, 10).forEach((e, i) => {
        const row = document.createElement('div');
        row.textContent = `${String(i + 1).padStart(2, ' ')}. ${formatLap(e.time)}${e.name ? '  ' + e.name : ''}`;
        board.append(row);
      });
    };
    const loadBoard = async () => {
      const seq = ++boardSeq;
      board.textContent = 'Loading top 10…';
      const list = await getLapTimes(trackSelect.value, leagueSelect.value as RaceLeague);
      if (seq === boardSeq) showBoard(list);
    };
    let raceBoardSeq = 0;
    const showRaceBoard = (list: LapEntry[]) => {
      raceBoard.replaceChildren();
      const title = document.createElement('div');
      title.style.color = '#ffd24a';
      title.textContent = `Top 10 race times — ${trackSelect.value} (${leagueSelect.value})`;
      raceBoard.append(title);
      if (!list.length) {
        const empty = document.createElement('div');
        empty.style.color = '#888';
        empty.textContent = 'No race times yet.';
        raceBoard.append(empty);
        return;
      }
      list.slice(0, 10).forEach((e, i) => {
        const row = document.createElement('div');
        row.textContent = `${String(i + 1).padStart(2, ' ')}. ${formatLap(e.time)}${e.name ? '  ' + e.name : ''}`;
        raceBoard.append(row);
      });
    };
    const loadRaceBoard = async () => {
      const seq = ++raceBoardSeq;
      raceBoard.textContent = 'Loading top 10…';
      const list = await getRaceTimes(trackSelect.value, leagueSelect.value as RaceLeague);
      if (seq === raceBoardSeq) showRaceBoard(list);
    };
    trackSelect.addEventListener('change', () => {
      changed('raceTrack', trackSelect.value);
      void loadBoard();
      void loadRaceBoard();
    });
    leagueSelect.addEventListener('change', () => {
      void loadBoard();
      void loadRaceBoard();
    });
    startBtn.addEventListener('click', async () => {
      changed('gameMode', 'race');
      changed('raceTrack', trackSelect.value);
      const track = trackSelect.value;
      const g = player.globals as any;
      let sid = '';
      try { sid = String(g?.gLobby?.getaProp?.(sym('session')) ?? ''); } catch { sid = ''; }
      const robots = sid ? await getMyRobots(sid) : [];

      try { dialog.close(); } catch { /* ignore */ }
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:10000;';
      const box = document.createElement('div');
      box.style.cssText = 'background:#000;border:2px solid #ff0;border-radius:6px;padding:16px;min-width:280px;max-width:90vw;color:#ff0;';
      const title = document.createElement('h3');
      title.textContent = 'Choose a robot';
      title.style.margin = '0 0 8px';
      const hint = document.createElement('p');
      hint.style.cssText = 'margin:0 0 10px;color:#888;font-size:12px;';
      hint.textContent = robots.length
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
      cancel.className = 'done';
      cancel.textContent = 'Cancel';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'done';
      go.textContent = 'Start';
      go.style.background = '#c33';
      cancel.addEventListener('click', () => overlay.remove());
      go.addEventListener('click', () => {
        const p = new URLSearchParams();
        p.set('map', track);
        const robotId = select.value;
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
      box.append(title, hint, select, row);
      overlay.append(box);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
      document.body.append(overlay);
    });
    raceSection.append(raceHeading, raceHint, raceRow, board, raceBoard);
    dialog.append(raceSection);
    void loadBoard();
    void loadRaceBoard();

    // Free credits: queue 10,000 credits for the robot that is selected or loaded.
    const credits = document.createElement('section');
    credits.style.paddingTop = '10px';
    const creditsHeading = document.createElement('h3');
    creditsHeading.textContent = 'Credits';
    creditsHeading.style.cssText = 'margin: 0 0 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8a8a8a;';
    const claimBtn = document.createElement('button');
    claimBtn.type = 'button';
    claimBtn.className = 'done';
    claimBtn.textContent = 'Claim 10,000 free credits';
    claimBtn.style.marginTop = '4px';
    claimBtn.addEventListener('click', async () => {
      claimBtn.disabled = true;
      try {
        const g = player.globals as any;
        let sid = '';
        try { sid = String(g?.gLobby?.getaProp?.(sym('session')) ?? ''); } catch { sid = ''; }
        let robotid = 0;
        try {
          const gg = g?.gGameGlobals;
          if (gg) robotid = Number(gg.getaProp?.(sym('userID')) ?? 0);
        } catch { robotid = 0; }
        if (!robotid) {
          try {
            const selectedId = Number(g?.gLobby?.getaProp?.(sym('selectedid')) ?? 0);
            const list = g?.myList;
            if (selectedId > 0 && list?.getAt) {
              const entry = list.getAt(selectedId);
              if (entry) robotid = Number(entry.getaProp?.(sym('robotid')) ?? 0);
            }
          } catch { robotid = 0; }
        }
        if (!sid || !robotid) {
          alert('No robot is selected. Open the robot list or a robot first.');
          return;
        }
        const body = new URLSearchParams({ action: 'claimfreecredits', sessionid: sid, robotid: String(robotid) });
        const res = await fetch('/api/main.asp', { method: 'POST', body });
        const text = await res.text();
        const err = Number((text.match(/#err:\s*(-?\d+)/) || [])[1] ?? NaN);
        const amount = Number((text.match(/#amount:\s*(-?\d+)/) || [])[1] ?? 0);
        const already = /#claimed:\s*1/.test(text);
        if (err !== 0) alert('Could not claim credits.');
        else if (already || amount === 0) alert('Free credits already claimed for this robot.');
        else alert('Claimed 10,000 credits. They appear when the robot is loaded.');
      } catch (e) {
        alert('Could not claim credits: ' + (e as Error).message);
      } finally {
        claimBtn.disabled = false;
      }
    });
    const claimHint = document.createElement('span');
    claimHint.className = 'hint';
    claimHint.textContent = 'Adds 10,000 credits to the selected robot, once.';
    const claimLabel = document.createElement('label');
    claimLabel.append(claimBtn, claimHint);
    credits.append(creditsHeading, claimLabel);
    dialog.append(credits);

    // Paintshop image upload: moved here from a floating button over the stage.
    if (isPaintshop()) {
      const imgSection = document.createElement('section');
      imgSection.style.paddingTop = '10px';
      const imgHeading = document.createElement('h3');
      imgHeading.textContent = 'Image';
      imgHeading.style.cssText = 'margin: 0 0 2px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #8a8a8a;';
      const targetSelect = document.createElement('select');
      targetSelect.style.cssText = 'background:#222;color:#ddd;border:1px solid #444;border-radius:3px;font:inherit;padding:1px 4px;';
      const optChassis = document.createElement('option'); optChassis.value = 'chassis'; optChassis.textContent = 'Chassis';
      const optTower = document.createElement('option'); optTower.value = 'tower'; optTower.textContent = 'Tower';
      targetSelect.append(optChassis, optTower);
      const uploadBtn = document.createElement('button');
      uploadBtn.type = 'button';
      uploadBtn.className = 'done';
      uploadBtn.textContent = 'Upload image';
      uploadBtn.style.marginLeft = '8px';
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.style.display = 'none';
      uploadBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files?.[0];
        fileInput.value = '';
        if (!f) return;
        const target = (targetSelect.value === 'tower' ? 'tower' : 'chassis') as 'chassis' | 'tower';
        await uploadPaintshopImage(f, target);
      });
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = 'Convert an image to the paintshop map for the chassis or tower.';
      const label = document.createElement('label');
      label.style.display = 'flex';
      label.style.alignItems = 'center';
      label.style.gap = '8px';
      label.append(targetSelect, uploadBtn, hint);
      imgSection.append(imgHeading, label, fileInput);
      dialog.append(imgSection);
    }

    if (touchMode()) {
      const foot = document.createElement('p');
      foot.className = 'foot';
      const privacy = document.createElement('a');
      privacy.href = '/privacy.html';
      privacy.target = '_blank';
      privacy.rel = 'noopener';
      privacy.textContent = 'Privacy';
      privacy.addEventListener('click', (e) => {
        e.preventDefault();
        openPrivacy();
      });
      foot.append(privacy, ' · Unofficial fan server');
      dialog.append(foot);
    }
  };
  const open = () => {
    render();
    showModal(dialog);
    // Open at the top with no control picked out (Tab reaches them).
    dialog.scrollTop = 0;
    dialog.focus();
  };
  // A click on the backdrop closes it.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    }
  });
  // The keyboard back to the game, not left on the link (Enter would open it again).
  dialog.addEventListener('close', () => {
    closedSelf(dialog);
    player.canvas.focus();
  });
  // No key reaches the game (window listeners) while it's open; the dialog's own keys still work.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    addEventListener(type, (e) => {
      if (dialog.open) e.stopPropagation();
    }, true);
  }

  const link = document.createElement('button');
  link.type = 'button';
  link.id = 'settings-link';
  link.textContent = 'Settings';
  link.addEventListener('click', open);
  const privacy = document.getElementById('privacy');
  privacy?.parentElement?.insertBefore(link, privacy);
  onTouchMode(() => {
    link.setAttribute('aria-label', 'Settings');
    link.innerHTML = '<svg viewBox="0 0 24 24" width="70%" height="70%"><path fill="currentColor" fill-rule="evenodd" d="M19.64 9.64 L22.29 9.91 L22.29 14.09 L19.64 14.36 L19.08 15.73 L20.75 17.80 L17.80 20.75 L15.73 19.08 L14.36 19.64 L14.09 22.29 L9.91 22.29 L9.64 19.64 L8.27 19.08 L6.20 20.75 L3.25 17.80 L4.92 15.73 L4.36 14.36 L1.71 14.09 L1.71 9.91 L4.36 9.64 L4.92 8.27 L3.25 6.20 L6.20 3.25 L8.27 4.92 L9.64 4.36 L9.91 1.71 L14.09 1.71 L14.36 4.36 L15.73 4.92 L17.80 3.25 L20.75 6.20 L19.08 8.27Z M15.6 12a3.6 3.6 0 1 0-7.2 0a3.6 3.6 0 1 0 7.2 0Z"/></svg>';
  });
}
