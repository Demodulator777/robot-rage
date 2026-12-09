import { ensureMapSession, listMaps, starMap, mapSession, setMapSession } from './mapdata';

const mapsEl = document.getElementById('maps') as HTMLDivElement;
const loginBtn = document.getElementById('login') as HTMLButtonElement;
const userEl = document.getElementById('user') as HTMLSpanElement;

function updateUser() {
  const sid = mapSession();
  userEl.textContent = sid ? 'Logged in' : 'Not logged in';
}

async function render() {
  mapsEl.textContent = 'Loading...';
  const maps = await listMaps();
  mapsEl.replaceChildren();
  if (!maps.length) {
    mapsEl.textContent = 'No shared maps yet.';
    return;
  }
  for (const m of maps) {
    const card = document.createElement('div');
    card.className = 'card';
    const title = document.createElement('h3');
    title.textContent = m.name;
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
    editLink.href = `index.html?editor&map=${encodeURIComponent(m.name)}`;
    editLink.textContent = 'Open in editor';
    editLink.style.color = '#6f8aa6';
    row.append(starBtn, editLink);
    card.append(title, meta, row);
    mapsEl.append(card);
  }
}

loginBtn.addEventListener('click', async () => {
  const sid = await ensureMapSession();
  if (sid) {
    updateUser();
    await render();
  }
});

updateUser();
render();
