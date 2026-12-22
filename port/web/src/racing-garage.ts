import type { Player } from './director';
import { sym } from './lingo/values';
import { parts } from './parts';
import { getMyRobots, type RaceLeague, RACE_LEAGUES } from './mapdata';
import { value } from './lingo';

interface RacingSetup {
  ram: string;
  torn: string;
  hjul: string;
  motor: string;
  batteri: string;
  pansar: number;
}

const SETUP_KEY = (rid: string) => 'rr-race-setups.' + rid;

export function getRacingSetup(rid: string, league: RaceLeague): RacingSetup | null {
  const s = loadSetups(rid);
  return s[league] ?? null;
}

function loadSetups(rid: string): Partial<Record<RaceLeague, RacingSetup>> {
  try {
    const raw = localStorage.getItem(SETUP_KEY(rid));
    if (!raw) return {};
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
function saveSetups(rid: string, s: Partial<Record<RaceLeague, RacingSetup>>) {
  try { localStorage.setItem(SETUP_KEY(rid), JSON.stringify(s)); } catch { /* ignore */ }
}

function partsByType(typ: string): string[] {
  return Object.keys(parts).filter((k) => parts[k]?.typ === typ);
}
function fits(partId: string, chassisId: string): boolean {
  const p = parts[partId];
  const mon = p?.monteras;
  if (!Array.isArray(mon)) return true;
  return mon.includes(chassisId);
}

let playerRef: Player | null = null;
let dialog: HTMLDialogElement | null = null;
let robots: { robotid: number; robotname: string }[] = [];
let selectedRobotId = '';
let selectedLeague: RaceLeague = 'Beginner';

function sid(): string {
  try {
    const g = playerRef?.globals as any;
    return String(g?.gLobby?.getaProp?.(sym('session')) ?? '');
  } catch { return ''; }
}

function currentSetupFromRobot(robot: any): RacingSetup {
  try {
    const pl = robot.getaProp(sym('propertyList'));
    const rd = pl.getaProp(sym('robotDescription'));
    const get = (k: string) => {
      const l = rd.getaProp(sym(k));
      return (l && typeof l.getAt === 'function') ? String(l.getAt(1)).replace('#', '') : '';
    };
    return {
      ram: get('ram') || 'r1',
      torn: get('torn') || '',
      hjul: get('hjul') || 'h2',
      motor: get('motor') || 'ma1',
      batteri: get('batteri') || 'b1',
      pansar: Number(pl.getaProp(sym('pansar'))) || 50,
    };
  } catch {
    return { ram: 'r1', torn: '', hjul: 'h2', motor: 'ma1', batteri: 'b1', pansar: 50 };
  }
}

function ensureStyle() {
  if (document.getElementById('rr-rg-style')) return;
  const s = document.createElement('style');
  s.id = 'rr-rg-style';
  s.textContent = `
#racing-garage { width: min(780px, calc(100vw - 24px)); max-height: calc(100dvh - 20px); box-sizing: border-box; padding: 18px 22px 20px; overflow-y: auto; outline: none;
  background: linear-gradient(145deg, #05080f 0%, #0a1020 48%, #070a14 100%); color: #d8f6ff; border: 1px solid rgba(0,255,255,0.55);
  clip-path: polygon(0 14px, 14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px));
  font: 13px/1.45 'Segoe UI', sans-serif; }
#racing-garage header { display:flex; align-items:center; gap:12px; padding-bottom:10px; border-bottom:1px solid rgba(0,255,255,0.25); }
#racing-garage h2 { margin:0; flex:1; font:900 20px/1 ui-monospace,Consolas,monospace; letter-spacing:0.16em; text-transform:uppercase; color:#6ffcff; }
#racing-garage .done { padding:5px 14px; background:rgba(0,255,255,0.08); color:#aff; border:1px solid rgba(0,255,255,0.45); border-radius:3px; cursor:pointer; }
#racing-garage .row { display:flex; align-items:center; gap:10px; margin:8px 0; flex-wrap:wrap; }
#racing-garage label { color:#9fe9f5; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; min-width:90px; }
#racing-garage select { padding:5px 8px; background:rgba(0,30,45,0.85); color:#d8f6ff; border:1px solid rgba(0,255,255,0.4); border-radius:2px; }
#racing-garage .leagues { display:flex; gap:6px; margin:10px 0; }
#racing-garage .league { padding:5px 12px; border:1px solid rgba(0,255,255,0.32); border-radius:2px; background:rgba(0,30,45,0.55); color:#9fe9f5; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; }
#racing-garage .league.on { background:linear-gradient(135deg,#ffe45c,#ffb300); color:#1a1200; }
#racing-garage .btn { padding:6px 14px; border:1px solid rgba(0,255,255,0.45); border-radius:2px; background:rgba(0,255,255,0.08); color:#aff; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; }
#racing-garage .btn:hover { background:#6ffcff; color:#061018; }
#racing-garage .msg { color:#7f9fb0; font-size:12px; margin:8px 0; }
  `;
  document.head.append(s);
}

function render() {
  if (!dialog) return;
  dialog.replaceChildren();
  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.textContent = 'Racing Garage';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'done';
  close.textContent = 'Close';
  close.addEventListener('click', () => dialog?.close());
  header.append(title, close);

  if (!sid()) {
    const m = document.createElement('div');
    m.className = 'msg';
    m.textContent = 'Log in to use the racing garage.';
    dialog.append(header, m);
    return;
  }

  const rRow = document.createElement('div');
  rRow.className = 'row';
  const rLabel = document.createElement('label');
  rLabel.textContent = 'Robot';
  const rSelect = document.createElement('select');
  for (const r of robots) {
    const o = document.createElement('option');
    o.value = String(r.robotid);
    o.textContent = r.robotname;
    rSelect.append(o);
  }
  if (!selectedRobotId && robots[0]) selectedRobotId = String(robots[0].robotid);
  rSelect.value = selectedRobotId;
  rSelect.addEventListener('change', () => { selectedRobotId = rSelect.value; renderEditor(); });
  rRow.append(rLabel, rSelect);

  const lTabs = document.createElement('div');
  lTabs.className = 'leagues';
  for (const lg of RACE_LEAGUES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'league' + (lg === selectedLeague ? ' on' : '');
    b.textContent = lg;
    b.addEventListener('click', () => { selectedLeague = lg; render(); });
    lTabs.append(b);
  }

  const editor = document.createElement('div');
  editor.id = 'rg-editor';

  const btnRow = document.createElement('div');
  btnRow.className = 'row';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn';
  saveBtn.textContent = 'Save setup';
  saveBtn.addEventListener('click', () => saveEditor());
  const loadBtn = document.createElement('button');
  loadBtn.type = 'button';
  loadBtn.className = 'btn';
  loadBtn.textContent = 'Load from robot';
  loadBtn.addEventListener('click', () => loadFromRobot());
  btnRow.append(saveBtn, loadBtn);

  dialog.append(header, rRow, lTabs, editor, btnRow);
  renderEditor();
}

function getEditorValues(): RacingSetup {
  const g = (id: string) => (document.getElementById(id) as HTMLSelectElement)?.value || '';
  return {
    ram: g('rg-ram'),
    torn: g('rg-torn'),
    hjul: g('rg-hjul'),
    motor: g('rg-motor'),
    batteri: g('rg-batteri'),
    pansar: Number((document.getElementById('rg-pansar') as HTMLInputElement)?.value || 50),
  };
}

function renderEditor() {
  const editor = document.getElementById('rg-editor');
  if (!editor) return;
  editor.replaceChildren();
  const setups = selectedRobotId ? loadSetups(selectedRobotId) : {};
  const cur = setups[selectedLeague] || null;

  const chassis = cur?.ram || 'r1';
  const mkSelect = (id: string, label: string, type: string, value: string) => {
    const row = document.createElement('div');
    row.className = 'row';
    const lab = document.createElement('label');
    lab.textContent = label;
    const sel = document.createElement('select');
    sel.id = id;
    const chassisVal = (document.getElementById('rg-ram') as HTMLSelectElement)?.value || chassis;
    for (const pid of partsByType(type)) {
      if (type !== 'ram' && !fits(pid, type === 'ram' ? pid : chassisVal)) continue;
      // filter by selected chassis for non-ram
      if (type !== 'ram') {
        const c = (document.getElementById('rg-ram') as HTMLSelectElement)?.value || chassis;
        if (!fits(pid, c)) continue;
      }
      const o = document.createElement('option');
      o.value = pid;
      o.textContent = `${parts[pid].namn} (${pid})`;
      if (pid === value) o.selected = true;
      sel.append(o);
    }
    row.append(lab, sel);
    editor.append(row);
  };

  mkSelect('rg-ram', 'Chassis', 'ram', cur?.ram || chassis);
  mkSelect('rg-torn', 'Tower', 'torn', cur?.torn || '');
  mkSelect('rg-hjul', 'Wheels', 'hjul', cur?.hjul || 'h2');
  mkSelect('rg-motor', 'Motor', 'motor', cur?.motor || 'ma1');
  mkSelect('rg-batteri', 'Battery', 'batteri', cur?.batteri || 'b1');

  const aRow = document.createElement('div');
  aRow.className = 'row';
  const aLab = document.createElement('label');
  aLab.textContent = 'Armor';
  const aInput = document.createElement('input');
  aInput.type = 'number';
  aInput.id = 'rg-pansar';
  aInput.value = String(cur?.pansar ?? 50);
  aInput.style.cssText = 'padding:5px 8px;background:rgba(0,30,45,0.85);color:#d8f6ff;border:1px solid rgba(0,255,255,0.4);border-radius:2px;';
  aRow.append(aLab, aInput);
  editor.append(aRow);

  const note = document.createElement('div');
  note.className = 'msg';
  note.textContent = cur ? 'Saved setup loaded.' : 'No saved setup for this league yet.';
  editor.append(note);
}

function saveEditor() {
  if (!selectedRobotId) return;
  const setups = loadSetups(selectedRobotId);
  setups[selectedLeague] = getEditorValues();
  saveSetups(selectedRobotId, setups);
  renderEditor();
}

async function loadFromRobot() {
  if (!selectedRobotId || !sid()) return;
  try {
    const body = new URLSearchParams({ action: 'getrobot', sessionid: sid(), robotid: selectedRobotId });
    const r = await fetch('/api/main.asp', { method: 'POST', body });
    const text = await r.text();
    const robot = value(text) as any;
    if (!robot) return;
    const setup = currentSetupFromRobot(robot);
    const setups = loadSetups(selectedRobotId);
    setups[selectedLeague] = setup;
    saveSetups(selectedRobotId, setups);
    renderEditor();
  } catch { /* ignore */ }
}

export function openRacingGarage() {
  if (!dialog) {
    ensureStyle();
    dialog = document.createElement('dialog');
    dialog.id = 'racing-garage';
    document.body.append(dialog);
  }
  render();
  try { dialog.showModal(); } catch { /* ignore */ }
}

export function installRacingGarage(player: Player) {
  playerRef = player;
  const s = sid();
  if (s) {
    getMyRobots(s).then((rs) => {
      robots = rs.map((r: any) => ({ robotid: r.robotid, robotname: r.robotname }));
      if (robots[0] && !selectedRobotId) selectedRobotId = String(robots[0].robotid);
    }).catch(() => {});
  }
  (window as any).__openRacingGarage = openRacingGarage;
}
