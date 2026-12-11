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
} from './mapdata';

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
  inGameLine.textContent = m.inGame ? 'This map is in the game rotation.' : 'This map is not in the game rotation.';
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
    meta.textContent = `by ${m.ownerName || 'unknown'} \u00b7 ${m.stars} stars${m.public ? ' \u00b7 public' : ''}${m.publicEdit ? ' \u00b7 editable' : ''}${m.inGame ? ' \u00b7 in game' : ''}`;

    const row = document.createElement('div');
    row.className = 'row';
    const starBtn = document.createElement('button');
    starBtn.textContent = m.starred ? '\u2605 Starred' : '\u2606 Star';
    starBtn.addEventListener('click', async () => {
      const res = await starMap(m.name);
      if (res) {
        starBtn.textContent = res.starred ? '\u2605 Starred' : '\u2606 Star';
        meta.textContent = `by ${m.ownerName || 'unknown'} \u00b7 ${res.stars} stars${m.public ? ' \u00b7 public' : ''}${m.publicEdit ? ' \u00b7 editable' : ''}${m.inGame ? ' \u00b7 in game' : ''}`;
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
