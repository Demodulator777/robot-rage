import {
  ensureMapSession,
  listMaps,
  starMap,
  mapSession,
  setMapSession,
  getMap,
  saveMap,
  ensureAdminToken,
  setMapInGame,
  shareMap,
  adminToken,
  FLOOR,
  mapExtents,
  KERB_HEIGHT,
} from './mapdata';
import {
  firePitShapePoints,
  resolveFirePitStyle,
  resolvePitStyle,
  resolveSpikeTrapStyle,
} from './trapstyles';

const mapsEl = document.getElementById('maps') as HTMLDivElement;
const loginBtn = document.getElementById('login') as HTMLButtonElement;
const openSelectedBtn = document.getElementById('openSelected') as HTMLButtonElement;
const userEl = document.getElementById('user') as HTMLSpanElement;

const selected = new Set<string>();

function updateUser() {
  const sid = mapSession();
  userEl.textContent = sid ? 'Logged in' : 'Not logged in';
}

let settingsModal: HTMLDivElement | null = null;
function closeSettings() {
  if (settingsModal) { settingsModal.remove(); settingsModal = null; }
}
function openSettings(m: any) {
  closeSettings();
  const modal = document.createElement('div');
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:1000;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#14171b;border:1px solid #262c34;border-radius:8px;padding:16px;min-width:280px;max-width:90vw;';
  const title = document.createElement('h3');
  title.textContent = `Settings: ${m.name}`;
  title.style.margin = '0 0 12px';
  box.append(title);

  const inGameLine = document.createElement('p');
  inGameLine.style.color = '#7c8794';
  inGameLine.style.fontSize = '12px';
  inGameLine.textContent = m.racetrack
    ? 'This map is a racetrack: it is not in the PvP map rotation. Players test it in Racing mode.'
    : m.inGame ? 'This map is in the game rotation.' : 'This map is not in the game rotation.';
  box.append(inGameLine);

  const canManageSharing = !!m.isOwner || !!adminToken();
  if (canManageSharing) {
    const shareLine = document.createElement('p');
    shareLine.style.color = '#7c8794';
    shareLine.style.fontSize = '12px';
    shareLine.textContent = m.public ? 'This map is shared (public).' : 'This map is private.';
    box.append(shareLine);

    const shareBtn = document.createElement('button');
    shareBtn.textContent = m.public ? 'Unshare (make private)' : 'Share (make public)';
    shareBtn.style.marginRight = '8px';
    shareBtn.addEventListener('click', async () => {
      const makePublic = !m.public;
      const ok = await shareMap(m.name, makePublic, makePublic);
      if (ok) {
        m.public = makePublic;
        m.publicEdit = makePublic;
        shareLine.textContent = m.public ? 'This map is shared (public).' : 'This map is private.';
        shareBtn.textContent = m.public ? 'Unshare (make private)' : 'Share (make public)';
        alert(m.public ? 'Shared.' : 'Unshared.');
      } else {
        alert('Could not change sharing (login/admin token?).');
      }
    });
    box.append(shareBtn);
  }

  const addBtn = document.createElement('button');
  addBtn.textContent = m.inGame ? 'Remove from the game' : 'Add the map to the game';
  addBtn.style.marginRight = '8px';
  if (m.racetrack) addBtn.style.display = 'none';
  addBtn.addEventListener('click', async () => {
    const token = await ensureAdminToken();
    if (!token) return;
    const ok = await setMapInGame(m.name, !m.inGame, token);
    if (ok) {
      m.inGame = !m.inGame;
      inGameLine.textContent = m.inGame ? 'This map is in the game rotation.' : 'This map is not in the game rotation.';
      addBtn.textContent = m.inGame ? 'Remove from the game' : 'Add the map to the game';
      alert(m.inGame ? 'Added to the game.' : 'Removed from the game.');
    } else {
      alert('Could not change (admin token?)');
    }
  });
  box.append(addBtn);

  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeSettings);
  box.append(closeBtn);

  modal.append(box);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeSettings(); });
  document.body.append(modal);
  settingsModal = modal;
}

function drawMapPreview(canvas: HTMLCanvasElement, map: any) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#0b0d10';
  ctx.fillRect(0, 0, w, h);
  const ext = mapExtents(map);
  const pad = 8;
  const scale = Math.min((w - pad * 2) / Math.max(1, ext.right - ext.left), (h - pad * 2) / Math.max(1, ext.bottom - ext.top));
  const ox = (w - (ext.right - ext.left) * scale) / 2 - ext.left * scale;
  const oy = (h - (ext.bottom - ext.top) * scale) / 2 - ext.top * scale;
  const px = (x: number) => ox + x * scale;
  const py = (y: number) => oy + y * scale;
  // floor
  ctx.fillStyle = '#151b22';
  ctx.fillRect(px(ext.left), py(ext.top), (ext.right - ext.left) * scale, (ext.bottom - ext.top) * scale);
  // walls
  for (const wl of map.walls ?? []) {
    ctx.fillStyle = wl.height <= KERB_HEIGHT ? '#8e97a6' : '#4aa09a';
    ctx.fillRect(px(wl.left), py(wl.top), (wl.right - wl.left) * scale, (wl.bottom - wl.top) * scale);
  }
  // pit
  if (map.pit) {
    const p = map.pit;
    const ps = resolvePitStyle(p.style);
    const hole = { left: p.left - 6, top: p.top - 6, right: p.right + 6, bottom: p.bottom + 6 };
    const cw = ps.coping.width > 0 && ps.coping.height > 0 ? ps.coping.width / 20 : 0;
    const bw = ps.warning.pattern === 'none' ? 0 : ps.warning.width / 20;
    const frame = (r: { left: number; top: number; right: number; bottom: number }, pad: number) => ({
      left: r.left - pad,
      top: r.top - pad,
      right: r.right + pad,
      bottom: r.bottom + pad,
    });
    const fill = (r: { left: number; top: number; right: number; bottom: number }, color: string, alpha = 1) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(px(r.left), py(r.top), (r.right - r.left) * scale, (r.bottom - r.top) * scale);
      ctx.globalAlpha = 1;
    };
    if (bw > 0 && ps.warning.opacity > 0) fill(frame(hole, cw + bw), ps.warning.colorA, ps.warning.opacity);
    if (cw > 0) fill(frame(hole, cw), ps.coping.color);
    fill(hole, ps.floor.color);
  }
  // fire pit
  if (map.firePit) {
    const fp = map.firePit;
    const fs = resolveFirePitStyle(fp.style);
    const cx = px(fp.h);
    const cy = py(fp.v);
    const trace = (pts: [number, number][], reverse = false) => {
      const list = reverse ? [...pts].reverse() : pts;
      list.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(cx + x * scale, cy + y * scale);
        else ctx.lineTo(cx + x * scale, cy + y * scale);
      });
      ctx.closePath();
    };
    const hasRim = fs.rim.type !== 'none' && fs.rim.width > 0 && fs.rim.height > 0;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((-fs.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
    if (hasRim) {
      const outer = firePitShapePoints(fs.shape, fp.radius + fs.rim.width / 20);
      const inner = firePitShapePoints(fs.shape, fp.radius);
      ctx.beginPath();
      trace(outer);
      trace(inner, true);
      ctx.fillStyle = fs.rim.color;
      ctx.fill('evenodd');
    }
    ctx.beginPath();
    trace(firePitShapePoints(fs.shape, fp.radius));
    ctx.fillStyle = fs.surface.color;
    ctx.fill();
    ctx.strokeStyle = hasRim ? fs.rim.color : fs.surface.glow;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  // traps
  for (const t of map.traps ?? []) {
    const ts = resolveSpikeTrapStyle(t.style);
    const rimPx = ts.rim.width > 0 && ts.rim.height > 0 ? ts.rim.width / 20 : 0;
    const bw = ts.warning.pattern === 'none' ? 0 : ts.warning.width / 20;
    const fill = (left: number, top: number, right: number, bottom: number, color: string, alpha = 1) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(px(left), py(top), (right - left) * scale, (bottom - top) * scale);
      ctx.globalAlpha = 1;
    };
    if (bw > 0 && ts.warning.opacity > 0) {
      fill(t.left - rimPx - bw, t.top - rimPx - bw, t.right + rimPx + bw, t.bottom + rimPx + bw, ts.warning.colorA, ts.warning.opacity);
    }
    if (rimPx > 0) fill(t.left - rimPx, t.top - rimPx, t.right + rimPx, t.bottom + rimPx, ts.rim.color);
    fill(t.left, t.top, t.right, t.bottom, ts.plate.color);
  }
  // fences
  for (const f of map.fences ?? []) {
    ctx.strokeStyle = '#8b95a3';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(f.h), py(f.top));
    ctx.lineTo(px(f.h), py(f.bottom));
    ctx.stroke();
  }
  // floor holes
  for (const hole of map.floorHoles ?? []) {
    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(px(hole.left), py(hole.top), (hole.right - hole.left) * scale, (hole.bottom - hole.top) * scale);
  }
  // props as small dots
  for (const prop of map.props ?? []) {
    ctx.fillStyle = '#6f8aa6';
    ctx.beginPath();
    ctx.arc(px(prop.h), py(prop.v), 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

async function render() {
  mapsEl.textContent = 'Loading...';
  const maps = await listMaps();
  mapsEl.replaceChildren();
  if (!maps.length) {
    mapsEl.replaceChildren();
    const msg = document.createElement('p');
    msg.textContent = 'No shared maps yet. Create one in the editor, then share it here.';
    const link = document.createElement('a');
    link.href = 'index?editor&clean';
    link.textContent = 'Open the map editor';
    link.style.color = '#6f8aa6';
    mapsEl.append(msg, link);
    return;
  }
  for (const m of maps) {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.position = 'relative';

    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = 240;
    previewCanvas.height = 140;
    previewCanvas.style.width = '100%';
    previewCanvas.style.height = '140px';
    previewCanvas.style.display = 'block';
    previewCanvas.style.borderRadius = '6px';
    previewCanvas.style.marginBottom = '8px';
    previewCanvas.style.background = '#0b0d10';
    card.append(previewCanvas);

    const titleRow = document.createElement('div');
    titleRow.className = 'row';
    titleRow.style.justifyContent = 'space-between';
    titleRow.style.alignItems = 'center';

    const left = document.createElement('div');
    left.className = 'row';
    left.style.alignItems = 'center';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = selected.has(m.name);
    check.addEventListener('change', () => {
      if (check.checked) selected.add(m.name); else selected.delete(m.name);
    });
    const title = document.createElement('h3');
    title.textContent = m.name;
    title.style.margin = '0';
    left.append(check, title);

    const gear = document.createElement('button');
    gear.textContent = '\u2699';
    gear.title = 'Settings';
    gear.style.padding = '2px 6px';
    gear.addEventListener('click', () => openSettings(m));
    titleRow.append(left, gear);

    const meta = document.createElement('div');
    meta.className = 'meta';
          meta.textContent = `by ${m.ownerName || 'unknown'} \u00b7 ${m.stars} stars${m.public ? ' \u00b7 public' : ''}${m.publicEdit ? ' \u00b7 editable' : ''}${m.inGame ? ' \u00b7 in game' : ''}${m.racetrack ? ' \u00b7 racetrack' : ''}`;

    const row = document.createElement('div');
    row.className = 'row';
    const starBtn = document.createElement('button');
    starBtn.textContent = m.starred ? '\u2605 Starred' : '\u2606 Star';
    starBtn.addEventListener('click', async () => {
      const res = await starMap(m.name);
      if (res) {
        starBtn.textContent = res.starred ? '\u2605 Starred' : '\u2606 Star';
        meta.textContent = `by ${m.ownerName || 'unknown'} \u00b7 ${res.stars} stars${m.public ? ' \u00b7 public' : ''}${m.publicEdit ? ' \u00b7 editable' : ''}${m.inGame ? ' \u00b7 in game' : ''}${m.racetrack ? ' \u00b7 racetrack' : ''}`;
      }
    });

    const forkBtn = document.createElement('button');
    forkBtn.textContent = 'Fork';
    forkBtn.title = 'Create your own copy of this map';
    forkBtn.addEventListener('click', async () => {
      const sid = mapSession();
      if (!sid) { alert('Log in to fork a map.'); return; }
      const src = await getMap(m.name);
      if (!src) { alert('Could not load map.'); return; }
      const newName = window.prompt('Name for your copy:', `${m.name} (fork)`);
      if (!newName || !newName.trim()) return;
      const forked = { ...src, name: newName.trim() };
      delete (forked as any).inGame;
      saveMap(forked);
      window.location.href = `index?editor&clean&map=${encodeURIComponent(forked.name)}`;
    });

    const testBtn = document.createElement('button');
    testBtn.textContent = 'Test';
    testBtn.title = 'Play this map in the arena';
    testBtn.addEventListener('click', () => {
      window.location.href = `index?map=${encodeURIComponent(m.name)}&parts=r1,h2,ma1,b1,v6&pos=f`;
    });

    row.append(starBtn, forkBtn, testBtn);


    card.append(titleRow, meta, row);
    void getMap(m.name).then((map) => { if (map) drawMapPreview(previewCanvas, map); });
    mapsEl.append(card);
  }
}

openSelectedBtn.addEventListener('click', () => {
  if (selected.size === 0) {
    window.location.href = 'index?editor&clean';
    return;
  }
  const maps = [...selected].map(encodeURIComponent).join(',');
  window.location.href = `index?editor&clean&maps=${maps}`;
});

loginBtn.addEventListener('click', async () => {
  const sid = await ensureMapSession();
  if (sid) {
    updateUser();
    await render();
  }
});

updateUser();
render();
