import { ensureMapSession, listMaps, starMap, mapSession, setMapSession } from './mapdata';

const mapsEl = document.getElementById('maps') as HTMLDivElement;
const loginBtn = document.getElementById('login') as HTMLButtonElement;
const openSelectedBtn = document.getElementById('openSelected') as HTMLButtonElement;
const userEl = document.getElementById('user') as HTMLSpanElement;

const selected = new Set<string>();

function updateUser() {
  const sid = mapSession();
  userEl.textContent = sid ? 'Logged in' : 'Not logged in';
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
    const titleRow = document.createElement('div');
    titleRow.className = 'row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = selected.has(m.name);
    check.addEventListener('change', () => {
      if (check.checked) selected.add(m.name); else selected.delete(m.name);
    });
    const title = document.createElement('h3');
    title.textContent = m.name;
    titleRow.append(check, title);
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `by ${m.ownerName || 'unknown'} · ${m.stars} stars${m.public ? ' · public' : ''}${m.publicEdit ? ' · editable' : ''}`;
    const row = document.createElement('div');
    row.className = 'row';
    const starBtn = document.createElement('button');
    starBtn.textContent = m.starred ? '★ Starred' : '☆ Star';
    starBtn.addEventListener('click', async () => {
      const res = await starMap(m.name);
      if (res) {
        starBtn.textContent = res.starred ? '★ Starred' : '☆ Star';
        meta.textContent = `by ${m.ownerName || 'unknown'} · ${res.stars} stars${m.public ? ' · public' : ''}${m.publicEdit ? ' · editable' : ''}`;
      }
    });
    const editLink = document.createElement('a');
    editLink.href = `index?editor&clean&map=${encodeURIComponent(m.name)}`;
    editLink.textContent = 'Open in editor';
    editLink.style.color = '#6f8aa6';
    row.append(starBtn, editLink);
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
