// In-game paintshop image upload: a floating button over the stage that lets the
// player load an image straight into the paintshop's current map (chassis or tower).
import { member, sprite, the, sendSprite, updateStage } from './director';
import { Editor } from './movies/factory0604/s007-editor';
import { text2image } from './movies/robotwars/s007-jump-movie';
import { imageToMapText, mapDims, setMapPalette } from './paint-convert';

function isPaintshop(): boolean {
  try {
    return String(the.movieName ?? '').toLowerCase().includes('factory');
  } catch {
    return false;
  }
}

function editorForTarget(target: 'chassis' | 'tower'): Editor | null {
  const n = target === 'tower' ? 26 : 25;
  try {
    const ed = sprite(n)?.behavior?.(Editor) as Editor | undefined;
    if (ed) return ed;
  } catch {
    // ignore
  }
  return null;
}

function mapNameForTarget(target: 'chassis' | 'tower'): string {
  return target === 'tower' ? 'map1B' : 'map1A';
}

function mapNumberForTarget(target: 'chassis' | 'tower'): number {
  return target === 'tower' ? 2 : 1;
}

function ensurePalette() {
  try {
    const pal = (member('map palette') as { colors?: [number, number, number][] }).colors;
    if (pal && pal.length) setMapPalette(pal);
  } catch {
    // ignore
  }
}

export function installPaintshopUpload() {
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:50;display:none;gap:6px;align-items:center;font:13px sans-serif;';

  const select = document.createElement('select');
  select.style.cssText = 'padding:4px 6px;background:#222;color:#fff;border:1px solid #555;border-radius:6px;cursor:pointer;';
  const optChassis = document.createElement('option'); optChassis.value = 'chassis'; optChassis.textContent = 'Chassis';
  const optTower = document.createElement('option'); optTower.value = 'tower'; optTower.textContent = 'Tower';
  select.appendChild(optChassis); select.appendChild(optTower);

  const btn = document.createElement('button');
  btn.textContent = 'Upload image';
  btn.style.cssText = 'padding:6px 10px;background:#222;color:#fff;border:1px solid #555;border-radius:6px;cursor:pointer;';

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.style.display = 'none';

  panel.appendChild(select);
  panel.appendChild(btn);
  document.body.appendChild(panel);
  document.body.appendChild(input);

  btn.addEventListener('click', () => {
    if (!isPaintshop()) return;
    input.click();
  });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (!isPaintshop()) return;
    const target = (select.value === 'tower' ? 'tower' : 'chassis') as 'chassis' | 'tower';
    const ed = editorForTarget(target);
    if (!ed) { alert('Open the Paintshop first.'); return; }
    ensurePalette();
    const img = new Image();
    const url = URL.createObjectURL(f);
    try {
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('load failed')); img.src = url; });
    } catch (e) {
      alert('Could not load image: ' + (e as Error).message);
      URL.revokeObjectURL(url);
      return;
    }
    const mapName = mapNameForTarget(target);
    const mapNumber = mapNumberForTarget(target);
    const { w, h } = mapDims(mapName);
    const result = imageToMapText(img, w, h);
    URL.revokeObjectURL(url);
    // Write into the paint map member.
    try {
      text2image((member(mapName) as { image: any }).image, result.text);
    } catch (e) {
      alert('Apply failed: ' + (e as Error).message);
      return;
    }
    // Refresh 3D preview.
    try {
      sendSprite(6, 'updateTexture', mapName, mapNumber);
      updateStage();
    } catch {
      // ignore
    }
    // Update undo image bookkeeping is handled by the editor; mark map dirty.
    try {
      (ed as any).updateUndoImage?.();
    } catch {
      // ignore
    }
  });

  // Show/hide based on movie.
  const tick = () => {
    panel.style.display = isPaintshop() ? 'flex' : 'none';
  };
  setInterval(tick, 500);
  tick();
}
