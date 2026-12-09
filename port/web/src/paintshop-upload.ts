// Paintshop image upload: convert an uploaded image to a paint map and apply it to the
// chassis or tower. The UI now lives in the Settings dialog (settings-panel.ts); this
// module keeps the conversion logic and paintshop detection.
import { member, sprite, the, sendSprite, updateStage } from './director';
import { Editor } from './movies/factory0604/s007-editor';
import { text2image } from './movies/robotwars/s007-jump-movie';
import { imageToMapText, mapDims, setMapPalette } from './paint-convert';

export function isPaintshop(): boolean {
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

export async function uploadPaintshopImage(file: File, target: 'chassis' | 'tower'): Promise<void> {
  if (!isPaintshop()) return;
  const ed = editorForTarget(target);
  if (!ed) { alert('Open the Paintshop first.'); return; }
  ensurePalette();
  const img = new Image();
  const url = URL.createObjectURL(file);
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
  try {
    text2image((member(mapName) as { image: any }).image, result.text);
  } catch (e) {
    alert('Apply failed: ' + (e as Error).message);
    return;
  }
  try {
    sendSprite(6, 'updateTexture', mapName, mapNumber);
    updateStage();
  } catch {
    // ignore
  }
  try {
    (ed as any).updateUndoImage?.();
  } catch {
    // ignore
  }
}

/** Kept for callers; no floating UI is created anymore. */
export function installPaintshopUpload() {
  // no-op: upload UI lives in Settings.
}
