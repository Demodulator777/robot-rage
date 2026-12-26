// Custom Garage (Racing Garage): prepares owned robots for the three competitive
// leagues. Every robot has three independent setup slots per league (nine total).
// All setups live on the server (garage/racing endpoints) and are independent of
// the Regular Garage configuration (the robot's actual saved data).
import type { Player } from './director';
import { sym } from './lingo/values';
import { parts } from './parts';
import {
  getRacingGarage,
  saveRacingSetup,
  buyRacingShopItem,
  engineLeague,
  engineAllowedInLeague,
  RACE_LEAGUES,
  type RaceLeague,
  type RaceSetupValues,
  type RacingGarageData,
  type RacingGarageRobot,
  type SavedRaceSetup,
} from './mapdata';

const LEAGUE_LABEL: Record<RaceLeague, string> = {
  Beginner: 'Beginner League',
  Intermediate: 'Intermediate League',
  Advanced: 'Advanced League',
};

const ARMOUR_TABLE: Record<string, [number, number, number, number]> = {
  r1: [83, 126, 146, 166],
  r2: [125, 167, 187, 208],
  r3: [166, 209, 229, 249],
};

function maxArmour(chassis: string, tower: string): number {
  const table = ARMOUR_TABLE[chassis];
  if (!table) return 0;
  const idx = tower === 't1' ? 1 : tower === 't2' ? 2 : tower === 't3' ? 3 : 0;
  return table[idx];
}

function partsByType(typ: string): string[] {
  return Object.keys(parts).filter((k) => parts[k]?.typ === typ);
}

function fits(partId: string, chassisId: string): boolean {
  const mon = parts[partId]?.monteras;
  if (!Array.isArray(mon)) return true;
  return mon.includes(chassisId);
}

function partName(id: string): string {
  if (!id) return 'None';
  return parts[id]?.namn ? `${parts[id].namn}` : id;
}

function emptySetup(robot: RacingGarageRobot | undefined, slot: number, league: RaceLeague): RaceSetupValues {
  const r = robot?.regular;
  // Use an owned engine from the selected league when the robot's regular engine
  // belongs to another league.
  let motor = r?.motor || 'ma1';
  if (!engineAllowedInLeague(motor, league)) {
    const match = (robot?.owned || []).find((id) => parts[id]?.typ === 'motor' && engineAllowedInLeague(id, league));
    if (match) motor = match;
  }
  return {
    name: `Setup ${slot}`,
    ram: r?.ram || 'r1',
    torn: '',
    hjul: r?.hjul || 'h2',
    motor,
    batteri: r?.batteri || 'b1',
    batteri2: r?.batteri2 || '',
    pansar: Number.isFinite(r?.pansar) ? Number(r?.pansar) : 50,
    frontWing: '',
    rearWing: '',
    bargeboard: '',
    racingChassis: '',
  };
}

let playerRef: Player | null = null;
let dialog: HTMLDialogElement | null = null;
let data: RacingGarageData | null = null;
let loading = false;
let errorMsg = '';
let selectedRobotId = '';
let selectedLeague: RaceLeague = 'Beginner';
let selectedSlot = 1;
let editor: RaceSetupValues = emptySetup(undefined, 1, 'Beginner');
let dirty = false;
let message = '';
let messageKind: 'ok' | 'err' = 'ok';
let busy = false;
let loadSeq = 0;
let activeTab: 'setup' | 'shop' | 'preview' = 'setup';

function sid(): string {
  try {
    const g = playerRef?.globals as any;
    const fromLobby = String(g?.gLobby?.getaProp?.(sym('session')) ?? '');
    if (fromLobby) return fromLobby;
  } catch { /* ignore */ }
  try {
    const w = (window as any).__rrRaceIdentity;
    if (w && typeof w.session === 'string' && w.session) return w.session;
  } catch { /* ignore */ }
  try { return sessionStorage.getItem('rr_race_session') || ''; } catch { return ''; }
}

function currentRobot(): RacingGarageRobot | undefined {
  return data?.robots.find((r) => String(r.robotid) === selectedRobotId);
}

let outsideClickInstalled = false;
function installOutsideClick() {
  if (outsideClickInstalled) return;
  outsideClickInstalled = true;
  document.addEventListener('click', (e) => {
    for (const w of document.querySelectorAll('.rg-select.open, .race-select.open')) {
      if (!w.contains(e.target as Node)) w.classList.remove('open');
    }
  });
}

function makeCustomSelect(
  options: { value: string; label: string; disabled?: boolean }[],
  current: string,
  onChange: (v: string) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'rg-select';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'rg-select-button';
  const label = document.createElement('span');
  const arrow = document.createElement('span');
  arrow.className = 'rg-select-arrow';
  arrow.textContent = '\u25BE';
  btn.append(label, arrow);
  const menu = document.createElement('div');
  menu.className = 'rg-select-menu';
  wrap.append(btn, menu);
  const setLabel = (v: string) => {
    const o = options.find((x) => x.value === v);
    label.textContent = o?.label ?? (options[0]?.label ?? '');
  };
  for (const opt of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rg-select-option';
    b.dataset.value = opt.value;
    b.textContent = opt.label;
    if (opt.disabled) { b.disabled = true; b.style.opacity = '0.45'; b.style.cursor = 'not-allowed'; }
    if (opt.value === current) b.classList.add('on');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (opt.disabled) return;
      for (const el of menu.children) el.classList.toggle('on', (el as HTMLElement).dataset.value === opt.value);
      setLabel(opt.value);
      wrap.classList.remove('open');
      onChange(opt.value);
    });
    menu.append(b);
  }
  setLabel(current);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (btn.disabled) return;
    wrap.classList.toggle('open');
  });
  return wrap;
}

function slotSetup(robot: RacingGarageRobot | undefined, league: RaceLeague, slot: number): SavedRaceSetup | null {
  return robot?.setups?.[league]?.[slot - 1] ?? null;
}

function ensureStyle() {
  if (document.getElementById('rr-rg-style')) return;
  const s = document.createElement('style');
  s.id = 'rr-rg-style';
  s.textContent = `
#racing-garage { width: min(920px, calc(100vw - 24px)); max-height: calc(100dvh - 20px); box-sizing: border-box; padding: 18px 22px 20px; overflow-y: auto; outline: none;
  background: linear-gradient(145deg, #05080f 0%, #0a1020 48%, #070a14 100%); color: #d8f6ff; border: 1px solid rgba(0,255,255,0.55);
  clip-path: polygon(0 14px, 14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px));
  font: 13px/1.45 'Segoe UI', sans-serif; }
#racing-garage::backdrop { background: radial-gradient(circle at center, rgba(0, 40, 60, 0.55), rgba(0, 0, 0, 0.85)); backdrop-filter: blur(2px); }
#racing-garage header { display:flex; align-items:center; gap:12px; padding-bottom:10px; border-bottom:1px solid rgba(0,255,255,0.25); }
#racing-garage h2 { margin:0; flex:1; font:900 20px/1 ui-monospace,Consolas,monospace; letter-spacing:0.12em; text-transform:uppercase; color:#6ffcff; }
#racing-garage h3 { margin:14px 0 6px; font:800 11px/1.3 ui-monospace,Consolas,monospace; letter-spacing:0.12em; text-transform:uppercase; color:#ffe66d; }
#racing-garage .done { padding:5px 14px; background:rgba(0,255,255,0.08); color:#aff; border:1px solid rgba(0,255,255,0.45); border-radius:3px; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; letter-spacing:0.08em; text-transform:uppercase; }
#racing-garage .done:hover { background:#6ffcff; color:#061018; }
#racing-garage .credits { padding:5px 12px; border:1px solid rgba(255,220,60,0.55); border-radius:3px; color:#ffe66d; font:800 13px/1 ui-monospace,Consolas,monospace; background:rgba(60,45,0,0.35); white-space:nowrap; }
#racing-garage .note { color:#7f9fb0; font-size:12px; margin:8px 0; }
#racing-garage .subtitle { color:#9fe9f5; font-size:12px; margin:8px 0 4px; }
#racing-garage .row { display:flex; align-items:center; gap:10px; margin:8px 0; flex-wrap:wrap; }
#racing-garage label { color:#9fe9f5; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; min-width:100px; }
#racing-garage select, #racing-garage input[type=text], #racing-garage input[type=number] { padding:5px 8px; background:rgba(0,30,45,0.85); color:#d8f6ff; border:1px solid rgba(0,255,255,0.4); border-radius:2px; font:600 13px/1.3 ui-monospace,Consolas,monospace; }
#racing-garage input[type=text] { flex:1; min-width:160px; }
#racing-garage .robot-select { min-width:220px; }
#racing-garage .rg-select { position:relative; min-width:140px; flex:1; }
#racing-garage .rg-select-button { display:flex; align-items:center; justify-content:space-between; width:100%; box-sizing:border-box; padding:5px 8px; background:rgba(0,30,45,0.85); color:#d8f6ff; border:1px solid rgba(0,255,255,0.4); border-radius:2px; font:600 13px/1.3 ui-monospace,Consolas,monospace; cursor:pointer; }
#racing-garage .rg-select-button:hover, #racing-garage .rg-select.open .rg-select-button { border-color:#6ffcff; box-shadow:0 0 14px rgba(0,255,255,0.35); }
#racing-garage .rg-select-arrow { color:#6ffcff; font-size:11px; margin-left:8px; transition:transform 0.18s ease; }
#racing-garage .rg-select.open .rg-select-arrow { transform:rotate(180deg); }
#racing-garage .rg-select-menu { display:none; position:absolute; left:0; right:0; top:100%; margin-top:4px; max-height:220px; overflow-y:auto; z-index:5; background:rgba(3,18,28,0.98); border:1px solid rgba(0,255,255,0.35); border-radius:2px; box-shadow:inset 0 0 22px rgba(0,255,255,0.05), 0 8px 22px rgba(0,0,0,0.45); }
#racing-garage .rg-select.open .rg-select-menu { display:block; }
#racing-garage .rg-select-option { display:block; width:100%; box-sizing:border-box; padding:6px 8px; background:none; border:0; border-bottom:1px solid rgba(0,255,255,0.08); color:#bfeef8; font:600 12px/1.3 ui-monospace,Consolas,monospace; text-align:left; cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
#racing-garage .rg-select-option:last-child { border-bottom:0; }
#racing-garage .rg-select-option:hover { background:rgba(0,255,255,0.12); color:#fff; text-shadow:0 0 8px rgba(0,255,255,0.55); }
#racing-garage .rg-select-option.on { background:linear-gradient(135deg,#ffe45c,#ffb300); color:#1a1200; font-weight:900; }
#racing-garage .rg-select-button > span:first-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
#racing-garage .robot-box { display:flex; align-items:center; gap:12px; padding:8px 10px; border:1px solid rgba(0,255,255,0.2); border-radius:3px; background:rgba(0,25,40,0.4); }
#racing-garage .robot-box canvas { background:rgba(0,10,18,0.6); border-radius:3px; flex:none; }
#racing-garage .robot-info { flex:1; font-size:12px; color:#bfeef8; }
#racing-garage .robot-info b { color:#fff; font-size:13px; }
#racing-garage .setup-info { color:#ffd866; font:700 12px/1.4 ui-monospace,Consolas,monospace; margin:6px 0; }
#racing-garage .leagues { display:flex; gap:6px; margin:10px 0; flex-wrap:wrap; }
#racing-garage .league, #racing-garage .slot-btn { padding:6px 12px; border:1px solid rgba(0,255,255,0.32); border-radius:2px; background:rgba(0,30,45,0.55); color:#9fe9f5; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; letter-spacing:0.06em; text-transform:uppercase; }
#racing-garage .league.on { background:linear-gradient(135deg,#ffe45c,#ffb300); color:#1a1200; border-color:#fff3a0; }
#racing-garage .slots { display:flex; gap:8px; margin:8px 0 10px; flex-wrap:wrap; }
#racing-garage .slot-btn { text-transform:none; letter-spacing:0.02em; }
#racing-garage .slot-btn.on { background:linear-gradient(135deg,#00e5ff,#0090ff); color:#03131a; border-color:#9ff; }
#racing-garage .slot-btn .slot-num { opacity:0.75; margin-right:4px; }
#racing-garage .slot-btn:disabled { opacity:0.5; cursor:default; }
#racing-garage .btn { padding:6px 14px; border:1px solid rgba(0,255,255,0.45); border-radius:2px; background:rgba(0,255,255,0.08); color:#aff; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; }
#racing-garage .btn:hover { background:#6ffcff; color:#061018; }
#racing-garage .btn.primary { background:linear-gradient(135deg,#ffe45c,#ffb300); color:#1a1200; border-color:#fff3a0; }
#racing-garage .btn:disabled { opacity:0.5; cursor:default; }
#racing-garage .msg { color:#7f9fb0; font-size:12px; margin:8px 0; min-height:16px; }
#racing-garage .msg.ok { color:#8dffb0; }
#racing-garage .msg.err { color:#ff8d8d; }
#racing-garage .editor { padding:10px 12px; border:1px solid rgba(0,255,255,0.22); border-radius:3px; background:rgba(0,18,30,0.45); }
#racing-garage .hint-inline { color:#6c8796; font-size:11px; }
#racing-garage .shop { margin-top:14px; }
#racing-garage .shop-row { display:flex; align-items:center; gap:10px; padding:5px 0; border-bottom:1px solid rgba(0,255,255,0.08); }
#racing-garage .shop-name { flex:1; color:#d8f6ff; }
#racing-garage .shop-desc { color:#7f9fb0; font-size:11px; margin-left:8px; }
#racing-garage .shop-price { color:#ffe66d; font:700 12px/1 ui-monospace,Consolas,monospace; }
#racing-garage .shop-owned { color:#8dffb0; font:700 11px/1 ui-monospace,Consolas,monospace; min-width:60px; text-align:right; }
#racing-garage .shop-row .btn { padding:4px 10px; }
#racing-garage .loading { color:#9fe9f5; padding:16px 0; }
#racing-garage::-webkit-scrollbar { width:8px; }
#racing-garage::-webkit-scrollbar-thumb { background:linear-gradient(#00f0ff,#ff4ad8); border-radius:4px; }
`;
  document.head.append(s);
}

function drawRobotPreview(canvas: HTMLCanvasElement, robot: RacingGarageRobot) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const ram = robot.regular.ram || 'r1';
  const hjul = robot.regular.hjul || 'h2';
  const bodyW = ram === 'r3' ? 76 : ram === 'r2' ? 62 : 48;
  const bodyH = ram === 'r3' ? 34 : ram === 'r2' ? 28 : 22;
  const cx = w / 2;
  const cy = h / 2 + 4;
  // wheels
  const wheelCount = hjul === 'h1' ? 3 : hjul === 'h3' || hjul === 'h5' ? 6 : 4;
  ctx.fillStyle = hjul === 'h6' ? '#7fd7ff' : '#2b3a46';
  ctx.strokeStyle = '#9fe9f5';
  ctx.lineWidth = 1;
  for (let i = 0; i < wheelCount; i++) {
    const side = i < Math.ceil(wheelCount / 2) ? -1 : 1;
    const idx = i % Math.ceil(wheelCount / 2);
    const perSide = Math.ceil(wheelCount / 2);
    const x = cx + side * (bodyW / 2 + 4);
    const y = cy - bodyH / 2 + 4 + (perSide === 1 ? bodyH / 2 - 4 : (idx * (bodyH - 4)) / (perSide - 1));
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  // chassis
  const grad = ctx.createLinearGradient(cx - bodyW / 2, cy - bodyH / 2, cx + bodyW / 2, cy + bodyH / 2);
  grad.addColorStop(0, ram === 'r3' ? '#e58bff' : ram === 'r2' ? '#7fd7ff' : '#8dffb0');
  grad.addColorStop(1, '#0b3a52');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#d8f6ff';
  ctx.beginPath();
  ctx.roundRect(cx - bodyW / 2, cy - bodyH / 2, bodyW, bodyH, 5);
  ctx.fill();
  ctx.stroke();

  // front marker
  ctx.fillStyle = '#00f0ff';
  ctx.fillRect(cx + bodyW / 2 - 4, cy - 3, 4, 6);
}

function renderShop() {
  const box = document.getElementById('rg-shop');
  if (!box || !data) return;
  box.replaceChildren();
  for (const item of data.shop) {
    const row = document.createElement('div');
    row.className = 'shop-row';
    const name = document.createElement('span');
    name.className = 'shop-name';
    name.textContent = item.name;
    const desc = document.createElement('span');
    desc.className = 'shop-desc';
    desc.textContent = item.description;
    name.append(desc);
    const stats = document.createElement('span');
    stats.className = 'shop-desc';
    stats.textContent = `Grip +${item.grip} · Turn +${item.turn} · Speed +${item.speed}`;
    name.append(stats);
    const price = document.createElement('span');
    price.className = 'shop-price';
    price.textContent = `${item.price} cr`;
    const owned = document.createElement('span');
    owned.className = 'shop-owned';
    owned.textContent = `Owned: ${data.inventory[item.id] || 0}`;
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'btn';
    buy.textContent = 'Buy';
    buy.disabled = busy || data.credits < item.price;
    buy.title = data.credits < item.price ? 'Not enough credits' : `Buy for ${item.price} credits`;
    buy.addEventListener('click', async () => {
      if (!data || busy) return;
      const s = sid();
      if (!s) return;
      const itemId = item.id;
      buy.disabled = true;
      buy.textContent = '…';
      const res = await buyRacingShopItem(s, itemId, Number(selectedRobotId));
      if (!res.ok) {
        setMessage(res.error, 'err');
        renderShop();
        return;
      }
      data.credits = res.money;
      const r = data.robots.find((x) => String(x.robotid) === selectedRobotId);
      if (r) r.regular.money = res.money;
      data.inventory[itemId] = res.owned;
      if (!data.inventories) data.inventories = {};
      data.inventories[selectedRobotId] = data.inventory;
      updateBalance();
      setMessage(`Bought ${item.name}. Shared balance: ${res.money} credits.`, 'ok');
      render();
    });
    row.append(name, price, owned, buy);
    box.append(row);
  }
}

function updateBalance() {
  const el = document.getElementById('rg-credits');
  if (el && data) el.textContent = `Credits: ${data.credits}`;
}

function setMessage(text: string, kind: 'ok' | 'err' = 'ok') {
  message = text;
  messageKind = kind;
  const el = document.getElementById('rg-msg');
  if (el) {
    el.textContent = text;
    el.className = 'msg ' + kind;
  }
}

function updateDirtyIndicator() {
  const el = document.getElementById('rg-dirty');
  if (el) el.textContent = dirty ? 'Unsaved changes' : '';
}

function loadSlotToEditor() {
  const robot = currentRobot();
  const saved = slotSetup(robot, selectedLeague, selectedSlot);
  if (saved) {
    editor = {
      name: saved.name || `Setup ${selectedSlot}`,
      ram: saved.ram,
      torn: '',
      hjul: saved.hjul,
      motor: saved.motor,
      batteri: saved.batteri,
      batteri2: saved.batteri2 || '',
      pansar: Number(saved.pansar) || 0,
      frontWing: saved.frontWing || '',
      rearWing: saved.rearWing || '',
      bargeboard: saved.bargeboard || '',
      racingChassis: saved.racingChassis || '',
    };
    for (const f of ['frontWing', 'rearWing', 'bargeboard', 'racingChassis'] as const) {
      const id = editor[f];
      if (id && !(Number(data?.inventory?.[id] || 0) > 0)) editor[f] = '';
    }
  } else {
    editor = emptySetup(robot, selectedSlot, selectedLeague);
  }
  dirty = false;
}

async function loadGarage() {
  const seq = ++loadSeq;
  const s = sid();
  data = null;
  loading = true;
  errorMsg = '';
  message = '';
  dirty = false;
  render();
  if (!s) {
    loading = false;
    errorMsg = 'Log in to use the Racing Garage.';
    render();
    return;
  }
  const res = await getRacingGarage(s);
  if (seq !== loadSeq) return;
  loading = false;
  if (!res.ok) {
    errorMsg = res.error;
    render();
    return;
  }
  data = res.data;
  if (!data.robots.length) {
    selectedRobotId = '';
    render();
    return;
  }
  if (!data.robots.some((r) => String(r.robotid) === selectedRobotId)) selectedRobotId = String(data.robots[0].robotid);
  if (data.inventories) data.inventory = data.inventories[selectedRobotId] || {};
  const r0 = data.robots.find((r) => String(r.robotid) === selectedRobotId);
  data.credits = Number(r0?.regular?.money) || 0;
  if (!data.leagues.includes(selectedLeague)) selectedLeague = data.leagues[0] ?? RACE_LEAGUES[0];
  if (!data.slots.includes(selectedSlot)) selectedSlot = data.slots[0] ?? 1;
  loadSlotToEditor();
  render();
}

function confirmDialog(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;z-index:9999;';
    const box = document.createElement('div');
    box.style.cssText = 'background:#0b1a24;border:1px solid #2a4a5a;border-radius:6px;padding:16px;max-width:360px;color:#d8f6ff;font:13px/1.4 ui-monospace,Consolas,monospace;';
    const p = document.createElement('p');
    p.style.cssText = 'margin:0 0 12px;';
    p.textContent = message;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
    const cancel = document.createElement('button');
    cancel.textContent = 'No';
    cancel.style.cssText = 'padding:6px 12px;background:#1a2a34;color:#d8f6ff;border:1px solid #2a4a5a;border-radius:4px;cursor:pointer;';
    const ok = document.createElement('button');
    ok.textContent = 'Yes';
    ok.style.cssText = 'padding:6px 12px;background:#1f6f8b;color:#fff;border:1px solid #2a4a5a;border-radius:4px;cursor:pointer;';
    row.append(cancel, ok);
    box.append(p, row);
    overlay.append(box);
    const parent = dialog ?? document.body;
    parent.append(overlay);
    const done = (v: boolean) => { overlay.remove(); resolve(v); };
    ok.addEventListener('click', () => done(true));
    cancel.addEventListener('click', () => done(false));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) done(false); });
  });
}

async function guardDirty(): Promise<boolean> {
  if (!dirty) return true;
  return confirmDialog('You have unsaved changes in this setup. Discard them?');
}

async function selectRobot(id: string) {
  if (id === selectedRobotId) return;
  if (!(await guardDirty())) { render(); return; }
  selectedRobotId = id;
  if (data?.inventories) data.inventory = data.inventories[id] ? { ...data.inventories[id] } : {};
  const r = data?.robots.find((x) => String(x.robotid) === id);
  if (data) data.credits = Number(r?.regular?.money) || 0;
  loadSlotToEditor();
  message = '';
  render();
}

async function selectLeague(league: RaceLeague) {
  if (league === selectedLeague) return;
  if (!(await guardDirty())) { render(); return; }
  selectedLeague = league;
  loadSlotToEditor();
  message = '';
  render();
}

async function selectSlot(slot: number) {
  if (slot === selectedSlot) return;
  if (!(await guardDirty())) { render(); return; }
  selectedSlot = slot;
  loadSlotToEditor();
  message = '';
  render();
}

function partSelect(
  label: string,
  field: keyof RaceSetupValues,
  typ: string,
  owned: string[],
  allowNone = false,
  allowed: ((id: string) => boolean) | null = null,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'row';
  const lab = document.createElement('label');
  lab.textContent = label;
  const current = String(editor[field] ?? '');
  const chassis = editor.ram || 'r1';
  const opts: { id: string; owned: boolean; fit: boolean }[] = [];
  if (allowNone) opts.push({ id: '', owned: true, fit: true });
  for (const id of partsByType(typ)) {
    if (parts[id]?.typ === 'paket') continue;
    opts.push({ id, owned: owned.includes(id), fit: fits(id, chassis) });
  }
  if (current && !opts.some((o) => o.id === current)) {
    opts.unshift({ id: current, owned: false, fit: fits(current, chassis) });
  }
  const options: { value: string; label: string; disabled?: boolean }[] = [];
  for (const opt of opts) {
    const leagueOk = !allowed || opt.id === '' || allowed(opt.id);
    if (!opt.owned || !opt.fit || !leagueOk) {
      if (opt.id !== current) continue;
    }
    const tags = `${opt.owned ? '' : ' (not owned)'}${opt.fit ? '' : ' (does not fit)'}${leagueOk ? '' : ' (wrong league)'}`;
    options.push({ value: opt.id, label: opt.id === '' ? 'None' : `${partName(opt.id)}${tags}` });
  }
  const wrap = makeCustomSelect(options, current, (v) => {
    if (field === 'ram') {
      (editor as any)[field] = v;
      // keep armor within the new limit
      const max = maxArmour(editor.ram, '');
      if (editor.pansar > max) editor.pansar = max;
      dirty = true;
      render();
    } else if (field === 'batteri') {
      (editor as any)[field] = v;
      // The second battery must be a different part.
      if (editor.batteri2 === v) editor.batteri2 = '';
      dirty = true;
      render();
    } else {
      (editor as any)[field] = v;
      dirty = true;
      updateDirtyIndicator();
    }
  });
  row.append(lab, wrap);
  return row;
}

function render() {
  if (!dialog) return;
  dialog.replaceChildren();
  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.textContent = 'Custom Garage · Racing Garage';
  header.append(title);
  if (data) {
    const credits = document.createElement('span');
    credits.className = 'credits';
    credits.id = 'rg-credits';
    credits.textContent = `Credits: ${data.credits}`;
    header.append(credits);
  }
  const racingBtn = document.createElement('button');
  racingBtn.type = 'button';
  racingBtn.className = 'done';
  racingBtn.textContent = 'Racing';
  racingBtn.addEventListener('click', () => {
    const fn = (window as any).__openRacing;
    if (typeof fn === 'function') fn();
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'done';
  close.textContent = 'Close';
  close.addEventListener('click', () => dialog?.close());
  header.append(racingBtn, close);
  dialog.append(header);

  const note = document.createElement('div');
  note.className = 'note';
  note.textContent = 'Racing setups only. Your actual robots and configurations stay unchanged in the Regular Garage.';
  dialog.append(note);

  // Tab bar
  const tabBar = document.createElement('div');
  tabBar.className = 'rg-tabs';
  tabBar.style.cssText = 'display:flex;gap:6px;margin:10px 0 12px;';
  const tabs: { key: 'setup' | 'shop' | 'preview'; label: string }[] = [
    { key: 'setup', label: 'Setup' },
    { key: 'shop', label: 'Shop' },
    { key: 'preview', label: 'Preview' },
  ];
  for (const t of tabs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'league' + (t.key === activeTab ? ' on' : '');
    b.textContent = t.label;
    b.addEventListener('click', () => { activeTab = t.key; render(); });
    tabBar.append(b);
  }
  dialog.append(tabBar);

  if (loading) {
    const l = document.createElement('div');
    l.className = 'loading';
    l.textContent = 'Loading your robots…';
    dialog.append(l);
    return;
  }

  if (errorMsg && !data) {
    const m = document.createElement('div');
    m.className = 'msg err';
    m.textContent = errorMsg;
    dialog.append(m);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => void loadGarage());
    dialog.append(retry);
    return;
  }

  if (!data) return;

  if (!data.robots.length) {
    const m = document.createElement('div');
    m.className = 'msg';
    m.textContent = 'You have no robots yet. Create one in the game first.';
    dialog.append(m);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn';
    retry.textContent = 'Refresh';
    retry.addEventListener('click', () => void loadGarage());
    dialog.append(retry);
    return;
  }

  const robot = currentRobot();
  if (!robot) return;

  if (activeTab === 'setup') {
  // Robot selector and visual preview
  const robotRow = document.createElement('div');
  robotRow.className = 'row';
  const robotLabel = document.createElement('label');
  robotLabel.textContent = 'Robot';
  const robotSelect = makeCustomSelect(
    data.robots.map((r) => ({ value: String(r.robotid), label: r.robotname })),
    selectedRobotId,
    (v) => void selectRobot(v),
  );
  robotSelect.classList.add('robot-select');
  robotSelect.id = 'rg-robot';
  robotRow.append(robotLabel, robotSelect);
  dialog.append(robotRow);

  const robotBox = document.createElement('div');
  robotBox.className = 'robot-box';
  const canvas = document.createElement('canvas');
  canvas.width = 150;
  canvas.height = 78;
  canvas.setAttribute('aria-label', `${robot.robotname} preview`);
  drawRobotPreview(canvas, robot);
  const info = document.createElement('div');
  info.className = 'robot-info';
  const nameLine = document.createElement('b');
  nameLine.textContent = robot.robotname;
  const reg = robot.regular;
  const summary = document.createElement('div');
  summary.textContent = `Regular Garage: ${partName(reg.ram)} · ${partName(reg.motor)} · ${partName(reg.hjul)} · ${partName(reg.batteri)} · Armor ${reg.pansar}`;
  info.append(nameLine, summary);
  robotBox.append(canvas, info);
  dialog.append(robotBox);

  // League tabs
  const leagueTabs = document.createElement('div');
  leagueTabs.className = 'leagues';
  for (const lg of data.leagues) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'league' + (lg === selectedLeague ? ' on' : '');
    b.textContent = LEAGUE_LABEL[lg] ?? lg;
    b.addEventListener('click', () => void selectLeague(lg));
    leagueTabs.append(b);
  }
  dialog.append(leagueTabs);

  // Setup slots (three per league)
  const slotsTitle = document.createElement('h3');
  slotsTitle.textContent = `${LEAGUE_LABEL[selectedLeague] ?? selectedLeague} — setup slots`;
  dialog.append(slotsTitle);
  const slots = document.createElement('div');
  slots.className = 'slots';
  for (const slot of data.slots) {
    const saved = slotSetup(robot, selectedLeague, slot);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'slot-btn' + (slot === selectedSlot ? ' on' : '');
    b.disabled = busy;
    const num = document.createElement('span');
    num.className = 'slot-num';
    num.textContent = `Setup ${slot}:`;
    b.append(num, document.createTextNode(saved ? saved.name : 'Empty'));
    b.addEventListener('click', () => void selectSlot(slot));
    slots.append(b);
  }
  dialog.append(slots);

  const savedNow = slotSetup(robot, selectedLeague, selectedSlot);
  const setupInfo = document.createElement('div');
  setupInfo.className = 'setup-info';
  setupInfo.textContent = `Selected: ${robot.robotname} · ${LEAGUE_LABEL[selectedLeague] ?? selectedLeague} · Setup ${selectedSlot}${savedNow ? ` (${savedNow.name})` : ' (empty)'}`;
  dialog.append(setupInfo);

  // Editor
  const editorBox = document.createElement('div');
  editorBox.className = 'editor';

  const nameRow = document.createElement('div');
  nameRow.className = 'row';
  const nameLabel = document.createElement('label');
  nameLabel.textContent = 'Setup name';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'rg-name';
  nameInput.maxLength = 40;
  nameInput.value = editor.name;
  nameInput.placeholder = `Setup ${selectedSlot}`;
  nameInput.addEventListener('input', () => {
    editor.name = nameInput.value;
    dirty = true;
    updateDirtyIndicator();
  });
  nameRow.append(nameLabel, nameInput);
  editorBox.append(nameRow);

  const owned = robot.owned || [];
  const chassisSel = partSelect('Chassis', 'ram', 'ram', owned);
  const chassisEl = chassisSel.querySelector('select') as HTMLSelectElement | null;
  if (chassisEl) chassisEl.id = 'rg-ram';
  editorBox.append(chassisSel);

  const engineSel = partSelect('Engine', 'motor', 'motor', owned, false, (id) => engineAllowedInLeague(id, selectedLeague));
  editorBox.append(engineSel);
  const wheelsSel = partSelect('Wheels', 'hjul', 'hjul', owned);
  editorBox.append(wheelsSel);
  const batterySel = partSelect('Battery', 'batteri', 'batteri', owned);
  editorBox.append(batterySel);
  const battery2Sel = partSelect('Battery 2', 'batteri2', 'batteri', owned, true, (id) => id === '' || id !== editor.batteri);
  editorBox.append(battery2Sel);

  const equipTitle = document.createElement('div');
  equipTitle.className = 'note';
  equipTitle.textContent = 'Racing parts from the Racing shop (optional, league tier or lower):';
  editorBox.append(equipTitle);
  const rank: Record<RaceLeague, number> = { Beginner: 0, Intermediate: 1, Advanced: 2 };
  const itemSelect = (label: string, field: 'frontWing' | 'rearWing' | 'bargeboard' | 'racingChassis', slotName: string): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'row';
    const lab = document.createElement('label');
    lab.textContent = label;
    const current = String(editor[field] ?? '');
    const allowed = (data?.shop || []).filter((it) => it.slot === slotName && it.tier && rank[it.tier] <= rank[selectedLeague]);
    let hasCurrent = !current;
    const options: { value: string; label: string; disabled?: boolean }[] = [{ value: '', label: 'None' }];
    for (const it of allowed) {
      const ownedCount = Number(data?.inventory?.[it.id] || 0);
      if (it.id !== current && ownedCount <= 0) continue;
      options.push({
        value: it.id,
        label: `${it.name} (Grip +${it.grip} · Turn +${it.turn} · Speed +${it.speed})${ownedCount > 0 ? '' : ' (not owned)'}`,
        disabled: it.id === current && ownedCount <= 0,
      });
      if (it.id === current) hasCurrent = true;
    }
    if (!hasCurrent && data) {
      const it = data.shop.find((s) => s.id === current);
      options.push({ value: current, label: `${it?.name || current} (not available for ${LEAGUE_LABEL[selectedLeague] ?? selectedLeague})` });
    }
    const wearSpan = document.createElement('span');
    wearSpan.className = 'note';
    wearSpan.style.cssText = 'margin-left:8px;font-size:12px;color:#7f9fb0;';
    const updateWear = () => {
      const saved = slotSetup(currentRobot(), selectedLeague, selectedSlot);
      const currentPart = String(editor[field] ?? '');
      if (!currentPart) { wearSpan.textContent = ''; return; }
      const it = (data?.shop || []).find((s) => s.id === currentPart);
      const ownedCount = it ? Number(data?.inventory?.[it.id] || 0) : 0;
      const savedPart = saved ? String(saved[field] ?? '') : '';
      const installed = savedPart === currentPart ? 1 : 0;
      const savedLeft = installed ? Number(saved?.wear?.[field] ?? 10) : 10;
      const spares = Math.max(0, ownedCount - installed);
      const left = savedLeft + spares * 10;
      wearSpan.textContent = `${left} race${left === 1 ? '' : 's'} left`;
    };
    const wrap = makeCustomSelect(options, current, (v) => {
      (editor as any)[field] = v;
      dirty = true;
      updateDirtyIndicator();
      updateWear();
    });
    updateWear();
    row.append(lab, wrap, wearSpan);
    return row;
  };
  editorBox.append(itemSelect('Front wing', 'frontWing', 'frontWing'));
  editorBox.append(itemSelect('Rear wing', 'rearWing', 'rearWing'));
  editorBox.append(itemSelect('Bargeboard', 'bargeboard', 'bargeboard'));
  editorBox.append(itemSelect('Racing chassis', 'racingChassis', 'racingChassis'));

  const maxA = maxArmour(editor.ram, editor.torn);
  const armourRow = document.createElement('div');
  armourRow.className = 'row';
  const armourLabel = document.createElement('label');
  armourLabel.textContent = 'Armor';
  const armourInput = document.createElement('input');
  armourInput.type = 'number';
  armourInput.id = 'rg-pansar';
  armourInput.min = '0';
  armourInput.max = String(maxA);
  armourInput.value = String(Math.min(editor.pansar, maxA));
  armourInput.addEventListener('input', () => {
    const v = Number(armourInput.value);
    editor.pansar = Number.isFinite(v) ? v : 0;
    dirty = true;
    updateDirtyIndicator();
  });
  const armourHint = document.createElement('span');
  armourHint.className = 'hint-inline';
  armourHint.textContent = `0–${maxA} for this chassis and tower`;
  armourRow.append(armourLabel, armourInput, armourHint);
  editorBox.append(armourRow);

  const msgEl = document.createElement('div');
  msgEl.id = 'rg-msg';
  msgEl.className = 'msg ' + messageKind;
  msgEl.textContent = message;
  editorBox.append(msgEl);

  const btnRow = document.createElement('div');
  btnRow.className = 'row';
  const dirtyEl = document.createElement('span');
  dirtyEl.id = 'rg-dirty';
  dirtyEl.className = 'hint-inline';
  dirtyEl.textContent = dirty ? 'Unsaved changes' : '';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn primary';
  saveBtn.textContent = busy ? 'Saving…' : 'Save setup';
  saveBtn.disabled = busy;
  saveBtn.addEventListener('click', () => void saveEditor());

  const loadRegBtn = document.createElement('button');
  loadRegBtn.type = 'button';
  loadRegBtn.className = 'btn';
  loadRegBtn.textContent = 'Load from Regular Garage robot';
  loadRegBtn.disabled = busy;
  loadRegBtn.addEventListener('click', () => {
    const r = robot.regular;
    editor = {
      name: `Setup ${selectedSlot}`,
      ram: r.ram || 'r1',
      torn: '',
      hjul: r.hjul || 'h2',
      motor: engineAllowedInLeague(r.motor || 'ma1', selectedLeague) ? (r.motor || 'ma1') : editor.motor,
      batteri: r.batteri || 'b1',
      batteri2: r.batteri2 || '',
      pansar: Math.min(Number(r.pansar) || 50, maxArmour(r.ram || 'r1', '')),
      frontWing: editor.frontWing || '',
      rearWing: editor.rearWing || '',
      bargeboard: editor.bargeboard || '',
      racingChassis: editor.racingChassis || '',
    };
    dirty = true;
    setMessage('Loaded the Regular Garage configuration into the editor. Save to store it in this racing slot.', 'ok');
    render();
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn';
  resetBtn.textContent = savedNow ? 'Reload saved setup' : 'Reset';
  resetBtn.disabled = busy;
  resetBtn.addEventListener('click', async () => {
    if (dirty && !(await confirmDialog('Discard the unsaved changes in this setup?'))) return;
    loadSlotToEditor();
    message = '';
    render();
  });

  btnRow.append(saveBtn, loadRegBtn, resetBtn, dirtyEl);
  editorBox.append(btnRow);
  dialog.append(editorBox);
  }

  if (activeTab === 'shop') {
  // Racing shop: uses the same shared credit balance as the Regular Garage.
  const shopTitle = document.createElement('h3');
  shopTitle.textContent = 'Racing shop — shared credits';
  dialog.append(shopTitle);
  const shopHint = document.createElement('div');
  shopHint.className = 'note';
  shopHint.textContent = 'Purchases come out of the same credit balance as the Regular Garage.';
  dialog.append(shopHint);
  const shopBox = document.createElement('div');
  shopBox.className = 'shop';
  shopBox.id = 'rg-shop';
  dialog.append(shopBox);
  renderShop();
  }

  if (activeTab === 'preview') {
    const previewTitle = document.createElement('h3');
    previewTitle.textContent = 'Robot preview';
    dialog.append(previewTitle);
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = 300;
    previewCanvas.height = 160;
    previewCanvas.style.cssText = 'background:rgba(0,10,18,0.6);border-radius:3px;border:1px solid rgba(0,255,255,0.2);';
    dialog.append(previewCanvas);
    drawRobotPreview(previewCanvas, robot);
    const previewInfo = document.createElement('div');
    previewInfo.className = 'setup-info';
    const savedNow = slotSetup(robot, selectedLeague, selectedSlot);
    previewInfo.textContent = `${robot.robotname} · ${LEAGUE_LABEL[selectedLeague] ?? selectedLeague} · Setup ${selectedSlot}${savedNow ? ` (${savedNow.name})` : ' (empty)'} · ${partName(editor.ram)} · ${partName(editor.motor)} · ${partName(editor.hjul)} · ${partName(editor.batteri)} · Armor ${editor.pansar}`;
    dialog.append(previewInfo);
  }
}

async function saveEditor() {
  if (!data || busy) return;
  const robot = currentRobot();
  const s = sid();
  if (!robot || !s) return;
  const existing = slotSetup(robot, selectedLeague, selectedSlot);
  if (!engineAllowedInLeague(editor.motor, selectedLeague)) {
    message = `${partName(editor.motor)} belongs to the ${LEAGUE_LABEL[engineLeague(editor.motor)] ?? engineLeague(editor.motor)}. Choose an engine for the ${LEAGUE_LABEL[selectedLeague] ?? selectedLeague} or higher.`;
    messageKind = 'err';
    render();
    return;
  }
      for (const eq of ['frontWing', 'rearWing', 'bargeboard', 'racingChassis'] as const) {
    const id = editor[eq];
    if (id && !(Number(data?.inventory?.[id] || 0) > 0)) {
      message = `${partName(id)} is not owned by this robot.`;
      messageKind = 'err';
      render();
      return;
    }
  }
  if (existing && !(await confirmDialog(`Overwrite the saved setup "${existing.name}" in Setup ${selectedSlot} (${LEAGUE_LABEL[selectedLeague] ?? selectedLeague})?`))) return;
  const max = maxArmour(editor.ram, editor.torn);
  const pansar = Math.max(0, Math.min(Math.round(Number(editor.pansar) || 0), max));
  const payload: RaceSetupValues = {
    name: (editor.name || '').trim() || `Setup ${selectedSlot}`,
    ram: editor.ram,
    torn: '',
    hjul: editor.hjul,
    motor: editor.motor,
    batteri: editor.batteri,
    batteri2: editor.batteri2 || '',
    pansar,
    frontWing: editor.frontWing || '',
    rearWing: editor.rearWing || '',
    bargeboard: editor.bargeboard || '',
    racingChassis: editor.racingChassis || '',
  };
  busy = true;
  setMessage('Saving…', 'ok');
  render();
  const res = await saveRacingSetup(s, robot.robotid, selectedLeague, selectedSlot, payload);
  busy = false;
  if (!res.ok) {
    message = res.error;
    messageKind = 'err';
    render();
    return;
  }
  if (!robot.setups[selectedLeague]) robot.setups[selectedLeague] = [];
  robot.setups[selectedLeague][selectedSlot - 1] = res.setup;
  editor = {
    name: res.setup.name,
    ram: res.setup.ram,
    torn: res.setup.torn || '',
    hjul: res.setup.hjul,
    motor: res.setup.motor,
    batteri: res.setup.batteri,
    pansar: Number(res.setup.pansar) || 0,
          frontWing: res.setup.frontWing || '',
      rearWing: res.setup.rearWing || '',
      bargeboard: res.setup.bargeboard || '',
      racingChassis: res.setup.racingChassis || '',
    };
  dirty = false;
  message = `Saved "${res.setup.name}" to Setup ${selectedSlot} (${LEAGUE_LABEL[selectedLeague] ?? selectedLeague}). The Regular Garage robot did not change.`;
  messageKind = 'ok';
  render();
}

export function openRacingGarage() {
  if (!dialog) {
    ensureStyle();
    installOutsideClick();
    dialog = document.createElement('dialog');
    dialog.id = 'racing-garage';
    dialog.setAttribute('aria-label', 'Custom Garage');
    dialog.tabIndex = -1;
    document.body.append(dialog);
  }
  try { dialog.showModal(); } catch { /* already open */ }
  void loadGarage();
}

export function installRacingGarage(player: Player) {
  playerRef = player;
  (window as any).__openRacingGarage = openRacingGarage;
}
