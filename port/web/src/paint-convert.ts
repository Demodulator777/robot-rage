// Shared conversion between an uploaded image and the game's run-length coded paint
// map text (image2text format). Used by the standalone paint tool and the in-game
// paintshop upload button.

const W_CHASSIS = 199;
const H_CHASSIS = 244;
const W_TOWER = 141;
const H_TOWER = 192;

export function mapDims(mapName: string): { w: number; h: number } {
  if (mapName === 'map1B' || mapName === 'map2B') {
    return { w: W_TOWER, h: H_TOWER };
  }
  return { w: W_CHASSIS, h: H_CHASSIS };
}

export interface ConvertResult { text: string; indices: Uint8Array; }

export function imageToMapText(img: HTMLImageElement, w: number, h: number): ConvertResult {
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = w;
  sourceCanvas.height = h;
  const sctx = sourceCanvas.getContext('2d')!;
  sctx.fillStyle = '#888888';
  sctx.fillRect(0, 0, w, h);
  const scale = Math.min(w / img.width, h / img.height);
  const dw = Math.round(img.width * scale);
  const dh = Math.round(img.height * scale);
  const dx = Math.round((w - dw) / 2);
  const dy = Math.round((h - dh) / 2);
  // Uploaded images are authored upside-down/mirrored relative to the paint map,
  // so flip 180 degrees and mirror them before quantizing.
  sctx.save();
  sctx.translate(dx + dw / 2, dy + dh / 2);
  sctx.rotate(Math.PI);
  sctx.scale(-1, 1);
  sctx.translate(-dw / 2, -dh / 2);
  sctx.drawImage(img, 0, 0, dw, dh);
  sctx.restore();
  const data = sctx.getImageData(0, 0, w, h).data;

  // Palette: 256 entries from the game's map palette member, fetched lazily.
  // We quantize to nearest palette entry by RGB distance.
  const palette = (window as any).__mapPalette as [number, number, number][] | undefined;
  const pal = palette ?? fallbackPalette();

  const indices = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    indices[i] = nearestIndex(r, g, b, pal);
  }

  return encodeIndices(indices, w, h);
}

function fallbackPalette(): [number, number, number][] {
  // Grey fallback if palette not loaded yet.
  const out: [number, number, number][] = [];
  for (let i = 0; i < 256; i++) out.push([136, 136, 136]);
  return out;
}

function nearestIndex(r: number, g: number, b: number, pal: [number, number, number][]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const [pr, pg, pb] = pal[i];
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function encodeIndices(indices: Uint8Array, w: number, h: number): ConvertResult {
  let txt = '';
  let x = 0, y = 0;
  while (y < h) {
    let c = indices[y * w + x];
    let dcounter = 1;
    while (x + 1 < w && indices[y * w + (x + 1)] === c && dcounter < 213) {
      x++;
      dcounter++;
      if (x === w - 1) {
        if (y + 1 < h && indices[(y + 1) * w + 0] === c) {
          dcounter++;
          x = 0;
          y++;
        }
      }
    }
    let code = c + 42;
    if (code > 255) code = 255;
    const ch = String.fromCharCode(code);
    if (dcounter <= 2) txt += ch;
    if (dcounter === 2) txt += ch;
    if (dcounter > 2) txt += '(' + ch + String.fromCharCode(dcounter + 40);
    x++;
    if (x >= w) { x = 0; y++; }
  }
  return { text: txt, indices };
}

export function setMapPalette(colors: [number, number, number][]) {
  (window as any).__mapPalette = colors;
}
