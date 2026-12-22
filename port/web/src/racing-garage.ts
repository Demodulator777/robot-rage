// A separate racing garage: racing-specific parts (front wing, rear wing,
// bargeboard) with wear, tiers and league gating. Battle robot setups are
// untouched; racing setups live in their own storage.
import type { Player } from './director';
import { sym } from './lingo/values';
import { RACE_LEAGUES, type RaceLeague } from './mapdata';

type Slot = 'frontWing' | 'rearWing' | 'bargeboard';

interface RacingPart {
  id: string;
  name: string;
  slot: Slot;
  tier: RaceLeague;
  cost: number;
  uses: number;
  grip: number;
  turn: number;
  speed: number;
}

const TIER_RANK: Record<RaceLeague, number> = { Beginner: 0, Advanced: 1, Expert: 2 };

const CATALOG: RacingPart[] = [
  // Front wings
  { id: 'fw-b', name: 'Novice Front Wing', slot: 'frontWing', tier: 'Beginner', cost: 100, uses: 10, grip: 1, turn: 1, speed: 0 },
  { id: 'fw-a', name: 'Pro Front Wing', slot: 'frontWing', tier: 'Advanced', cost: 400, uses: 8, grip: 2, turn: 2, speed: 1 },
  { id: 'fw-e', name: 'Elite Front Wing', slot: 'frontWing', tier: 'Expert', cost: 1200, uses: 6, grip: 3, turn: 3, speed: 2 },
  // Rear wings
  { id: 'rw-b', name: 'Novice Rear Wing', slot: 'rearWing', tier: 'Beginner', cost: 100, uses: 10, grip: 1, turn: 0, speed: 1 },
  { id: 'rw-a', name: 'Pro Rear Wing', slot: 'rearWing', tier: 'Advanced', cost: 400, uses: 8, grip: 2, turn: 1, speed: 2 },
  { id: 'rw-e', name: 'Elite Rear Wing', slot: 'rearWing', tier: 'Expert', cost: 1200, uses: 6, grip: 3, turn: 2, speed: 3 },
  // Bargeboards
  { id: 'bb-b', name: 'Novice Bargeboard', slot: 'bargeboard', tier: 'Beginner', cost: 80, uses: 12, grip: 1, turn: 1, speed: 0 },
  { id: 'bb-a', name: 'Pro Bargeboard', slot: 'bargeboard', tier: 'Advanced', cost: 320, uses: 10, grip: 2, turn: 2, speed: 1 },
  { id: 'bb-e', name: 'Elite Bargeboard', slot: 'bargeboard', tier: 'Expert', cost: 960, uses: 8, grip: 3, turn: 3, speed: 2 },
];

const SLOT_LABEL: Record<Slot, string> = { frontWing: 'Front wing', rearWing: 'Rear wing', bargeboard: 'Bargeboard' };

interface Setup { frontWing: string | null; rearWing: string | null; bargeboard: string | null; }

const CREDITS_KEY = 'rr-race-credits';
const INVENTORY_KEY = 'rr-race-inventory';
const SETUP_KEY = 'rr-race-setup';

function loadCredits(): number {
  try { const v = Number(localStorage.getItem(CREDITS_KEY)); return Number.isFinite(v) ? v : 1000; } catch { return 1000; }
}
function saveCredits(v: number) { try { localStorage.setItem(CREDITS_KEY, String(v)); } catch { /* ignore */ } }

function loadInventory(): Record<string, number> {
  try {
    const raw = localStorage.getItem(INVENTORY_KEY);
    if (!raw) return {};
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
function saveInventory(inv: Record<string, number>) { try { localStorage.setItem(INVENTORY_KEY, JSON.stringify(inv)); } catch { /* ignore */ } }

function loadSetup(): Setup {
  try {
    const raw = localStorage.getItem(SETUP_KEY);
    if (!raw) return { frontWing: null, rearWing: null, bargeboard: null };
    const o = JSON.parse(raw);
    return { frontWing: o?.frontWing ?? null, rearWing: o?.rearWing ?? null, bargeboard: o?.bargeboard ?? null };
  } catch { return { frontWing: null, rearWing: null, bargeboard: null }; }
}
function saveSetup(s: Setup) { try { localStorage.setItem(SETUP_KEY, JSON.stringify(s)); } catch { /* ignore */ } }

let setup = loadSetup();
let inventory = loadInventory();
let credits = loadCredits();

export function racingBonuses(): { grip: number; turn: number; speed: number } {
  const owned = equippedParts().map((id) => CATALOG.find((p) => p.id === id)).filter(Boolean) as RacingPart[];
  return owned.reduce((a, p) => ({ grip: a.grip + p.grip, turn: a.turn + p.turn, speed: a.speed + p.speed }), { grip: 0, turn: 0, speed: 0 });
}

export function equippedParts(): string[] {
  return [setup.frontWing, setup.rearWing, setup.bargeboard].filter((x): x is string => !!x);
}

export function highestEquippedTier(): RaceLeague | null {
  const tiers = equippedParts().map((id) => CATALOG.find((p) => p.id === id)?.tier).filter(Boolean) as RaceLeague[];
  if (!tiers.length) return null;
  return tiers.reduce((a, b) => (TIER_RANK[a] >= TIER_RANK[b] ? a : b));
}

export function canRaceWithEquipped(league: RaceLeague): { ok: boolean; reason?: string } {
  const t = highestEquippedTier();
  if (t && TIER_RANK[t] > TIER_RANK[league]) {
    return { ok: false, reason: `Equipped ${t} parts cannot be used in a ${league} race. Unequip or choose a higher league.` };
  }
  return { ok: true };
}

export function consumeRacingParts() {
  const inv = loadInventory();
  let changed = false;
  for (const slot of ['frontWing', 'rearWing', 'bargeboard'] as Slot[]) {
    const id = setup[slot];
    if (!id) continue;
    if (inv[id] !== undefined) {
      inv[id] = Math.max(0, inv[id] - 1);
      if (inv[id] <= 0) {
        delete inv[id];
        setup[slot] = null;
        changed = true;
      }
      changed = true;
    }
  }
  if (changed) {
    saveInventory(inv);
    saveSetup(setup);
    inventory = inv;
  }
}

let garageDialog: HTMLDialogElement | null = null;
let playerRef: Player | null = null;

function ensureStyle() {
  if (document.getElementById('rr-racing-garage-style')) return;
  const s = document.createElement('style');
  s.id = 'rr-racing-garage-style';
  s.textContent = `
#racing-garage { width: min(760px, calc(100vw - 24px)); max-height: calc(100dvh - 20px); box-sizing: border-box; padding: 18px 22px 20px; overflow-y: auto; outline: none;
  background: linear-gradient(145deg, #05080f 0%, #0a1020 48%, #070a14 100%); color: #d8f6ff; border: 1px solid rgba(0,255,255,0.55);
  clip-path: polygon(0 14px, 14px 0, calc(100% - 14px) 0, 100% 14px, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px));
  font: 13px/1.45 'Segoe UI', sans-serif; }
#racing-garage header { display:flex; align-items:center; gap:12px; padding-bottom:10px; border-bottom:1px solid rgba(0,255,255,0.25); }
#racing-garage h2 { margin:0; flex:1; font:900 20px/1 ui-monospace,Consolas,monospace; letter-spacing:0.16em; text-transform:uppercase; color:#6ffcff; }
#racing-garage .done { padding:5px 14px; background:rgba(0,255,255,0.08); color:#aff; border:1px solid rgba(0,255,255,0.45); border-radius:3px; cursor:pointer; }
#racing-garage .credits { color:#ffe66d; font:700 13px/1 ui-monospace,Consolas,monospace; margin:10px 0; }
#racing-garage .tabs { display:flex; gap:8px; margin:10px 0; }
#racing-garage .tab { padding:6px 14px; border:1px solid rgba(0,255,255,0.32); border-radius:2px; background:rgba(0,30,45,0.55); color:#9fe9f5; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.1em; }
#racing-garage .tab.on { background:linear-gradient(135deg,#ffe45c,#ffb300); color:#1a1200; }
#racing-garage .grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(220px,1fr)); gap:12px; margin-top:10px; }
#racing-garage .card { background:rgba(4,26,40,0.88); border:1px solid rgba(0,255,255,0.28); border-radius:3px; padding:10px 12px; }
#racing-garage .card h4 { margin:0 0 4px; font:800 12px/1.3 ui-monospace,Consolas,monospace; color:#ffe66d; }
#racing-garage .card .meta { color:#7f9fb0; font-size:11px; margin-bottom:6px; }
#racing-garage .card .stats { font:11px/1.5 ui-monospace,Consolas,monospace; color:#d8f6ff; margin-bottom:8px; }
#racing-garage .card button { padding:4px 12px; border:1px solid rgba(0,255,255,0.45); border-radius:2px; background:rgba(0,255,255,0.08); color:#aff; cursor:pointer; font:700 11px/1 ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:0.08em; }
#racing-garage .card button:hover { background:#6ffcff; color:#061018; }
#racing-garage .card button:disabled { opacity:0.4; cursor:default; }
#racing-garage .setup { margin-top:14px; }
#racing-garage .setup h3 { color:#ffe66d; font:800 12px/1 ui-monospace,Consolas,monospace; letter-spacing:0.1em; text-transform:uppercase; margin:0 0 6px; }
#racing-garage .setup .slot { display:flex; align-items:center; gap:10px; margin:4px 0; font:12px/1.5 ui-monospace,Consolas,monospace; }
#racing-garage .setup .slot label { width:110px; color:#9fe9f5; }
#racing-garage .setup select { padding:4px 8px; background:rgba(0,30,45,0.85); color:#d8f6ff; border:1px solid rgba(0,255,255,0.4); border-radius:2px; }
  `;
  document.head.append(s);
}

function partById(id: string | null): RacingPart | undefined {
  if (!id) return undefined;
  return CATALOG.find((p) => p.id === id);
}

function renderGarage() {
  if (!garageDialog) return;
  garageDialog.replaceChildren();
  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.textContent = 'Racing Garage';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'done';
  close.textContent = 'Close';
  close.addEventListener('click', () => garageDialog?.close());
  header.append(title, close);

  const creditsEl = document.createElement('div');
  creditsEl.className = 'credits';
  creditsEl.textContent = `Race credits: ${credits}`;

  const tabs = document.createElement('div');
  tabs.className = 'tabs';
  const tabBuy = document.createElement('button');
  tabBuy.type = 'button';
  tabBuy.className = 'tab on';
  tabBuy.textContent = 'Buy parts';
  const tabEquip = document.createElement('button');
  tabEquip.type = 'button';
  tabEquip.className = 'tab';
  tabEquip.textContent = 'Equip';
  tabs.append(tabBuy, tabEquip);

  const content = document.createElement('div');
  content.id = 'rg-content';

  const renderBuy = () => {
    content.replaceChildren();
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const p of CATALOG) {
      const owned = inventory[p.id] ?? 0;
      const card = document.createElement('div');
      card.className = 'card';
      const h = document.createElement('h4');
      h.textContent = p.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${SLOT_LABEL[p.slot]} · ${p.tier} · ${p.uses} uses`;
      const stats = document.createElement('div');
      stats.className = 'stats';
      stats.textContent = `Grip +${p.grip} · Turn +${p.turn} · Speed +${p.speed} · Cost ${p.cost}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = owned > 0 ? `Owned (${owned})` : 'Buy';
      btn.disabled = owned > 0 ? false : credits < p.cost;
      btn.addEventListener('click', () => {
        if ((inventory[p.id] ?? 0) > 0) return;
        if (credits < p.cost) return;
        credits -= p.cost;
        saveCredits(credits);
        inventory[p.id] = p.uses;
        saveInventory(inventory);
        renderGarage();
      });
      card.append(h, meta, stats, btn);
      grid.append(card);
    }
    content.append(grid);
  };

  const renderEquip = () => {
    content.replaceChildren();
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const slot of ['frontWing', 'rearWing', 'bargeboard'] as Slot[]) {
      const card = document.createElement('div');
      card.className = 'card';
      const h = document.createElement('h4');
      h.textContent = SLOT_LABEL[slot];
      const sel = document.createElement('select');
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = 'None';
      sel.append(noneOpt);
      for (const p of CATALOG.filter((x) => x.slot === slot && (inventory[x.id] ?? 0) > 0)) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name} (${inventory[p.id]} uses)`;
        sel.append(opt);
      }
      sel.value = setup[slot] ?? '';
      sel.addEventListener('change', () => {
        setup[slot] = sel.value || null;
        saveSetup(setup);
      });
      card.append(h, sel);
      grid.append(card);
    }
    content.append(grid);

    const setupBox = document.createElement('div');
    setupBox.className = 'setup';
    const sh = document.createElement('h3');
    sh.textContent = 'Equipped setup';
    setupBox.append(sh);
    for (const slot of ['frontWing', 'rearWing', 'bargeboard'] as Slot[]) {
      const row = document.createElement('div');
      row.className = 'slot';
      const lab = document.createElement('label');
      lab.textContent = SLOT_LABEL[slot];
      const val = document.createElement('span');
      const p = partById(setup[slot]);
      val.textContent = p ? `${p.name} (${inventory[p.id] ?? 0} uses left)` : 'None';
      row.append(lab, val);
      setupBox.append(row);
    }
    content.append(setupBox);
  };

  tabBuy.addEventListener('click', () => {
    tabBuy.classList.add('on');
    tabEquip.classList.remove('on');
    renderBuy();
  });
  tabEquip.addEventListener('click', () => {
    tabEquip.classList.add('on');
    tabBuy.classList.remove('on');
    renderEquip();
  });

  garageDialog.append(header, creditsEl, tabs, content);
  renderBuy();
}

export function openRacingGarage() {
  if (!garageDialog) {
    ensureStyle();
    garageDialog = document.createElement('dialog');
    garageDialog.id = 'racing-garage';
    document.body.append(garageDialog);
  }
  credits = loadCredits();
  inventory = loadInventory();
  setup = loadSetup();
  renderGarage();
  try { garageDialog.showModal(); } catch { /* ignore */ }
}

export function installRacingGarage(player: Player) {
  playerRef = player;
  // expose globally for race panel
  (window as any).__openRacingGarage = openRacingGarage;
}

// re-export helpers already exported above
