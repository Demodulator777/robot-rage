// Race environment textures and shared surface materials.
//
// The supplied texture pack (public/race/*.jpeg) gives the base surfaces: racing
// asphalt, asphalt, concrete, grass, gravel, sand, snow, ice, steel plates, rusted
// steel and neon panels. Missing looks (dirt, dry grass, rock, volcanic rock, ash,
// water, lava, paving and neon floors) are made from those textures and drawn patterns
// on canvases, so they are always tileable and need no extra downloads.
//
// Materials are unlit (MeshBasicMaterial), like the rest of the generated scenery, so
// the map scene lights do not reach them. Everything is cached and shared across
// rebuilds; disposeMapScene skips materials marked userData.shared.

import * as THREE from 'three';

export type SurfaceKind =
  | 'asphalt'
  | 'darkasphalt'
  | 'lightasphalt'
  | 'concrete'
  | 'sidewalk'
  | 'metal'
  | 'rustmetal'
  | 'grass'
  | 'drygrass'
  | 'sand'
  | 'gravel'
  | 'dirt'
  | 'rock'
  | 'snow'
  | 'ice'
  | 'volcanicrock'
  | 'ash'
  | 'water'
  | 'lava'
  | 'neonfloor'
  | 'neonpanel';

export type KerbPattern = 'stripes' | 'blocks' | 'chevrons' | 'panels' | 'dashes' | 'glow' | 'neon' | 'photo';

export interface KerbStyle {
  pattern: KerbPattern;
  a: string;
  b: string;
  glow?: string;
  dark?: string;
}

export interface SurfaceSpec {
  kind: SurfaceKind;
  color?: number;
  /** World units one repeat of the texture covers. */
  tile?: number;
  opacity?: number;
}

/** The supplied JPEG images, served as /race/<name>.jpeg. */
const FILES: Partial<Record<SurfaceKind, string>> = {
  asphalt: 'asphalt',
  darkasphalt: 'racingasphalt',
  concrete: 'concrete',
  metal: 'metalplates',
  rustmetal: 'rustymetalsurface',
  grass: 'grass',
  sand: 'sand',
  gravel: 'gravel',
  snow: 'snow',
  ice: 'ice',
  neonpanel: 'neontexture',
};

/** Kinds built from a supplied image plus canvas work. */
const DERIVED: Partial<Record<SurfaceKind, SurfaceKind>> = {
  lightasphalt: 'asphalt',
  sidewalk: 'concrete',
  drygrass: 'grass',
  dirt: 'gravel',
  rock: 'gravel',
  volcanicrock: 'darkasphalt',
  ash: 'gravel',
};

const PROCEDURAL = new Set<SurfaceKind>(['water', 'lava', 'neonfloor']);

function urlFor(file: string): string {
  return `/race/${file}.jpeg`;
}

// ------------------------------------------------------------------ canvas helpers

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** Draw an image over the whole canvas, repeating if needed so it covers 512x512. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number) {
  const s = Math.max(size / img.width, size / img.height);
  const w = img.width * s;
  const h = img.height * s;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
}

/** Tile a small image across the canvas. */
function drawTile(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number, tiles: number) {
  const cell = size / tiles;
  for (let y = 0; y < tiles; y++) {
    for (let x = 0; x < tiles; x++) ctx.drawImage(img, x * cell, y * cell, cell + 0.5, cell + 0.5);
  }
}

/** A speckled noise layer for grain and worn patches. */
function speckle(ctx: CanvasRenderingContext2D, size: number, seed: number, count: number, colors: string[], minR = 1, maxR = 4) {
  const rnd = seeded(seed);
  for (let i = 0; i < count; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = minR + rnd() * (maxR - minR);
    ctx.globalAlpha = 0.08 + rnd() * 0.22;
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
    for (const ox of [0, -size, size]) {
      for (const oy of [0, -size, size]) {
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
}

/** Soft blotches, wrapped at the edges so the texture still tiles. */
function blotches(ctx: CanvasRenderingContext2D, size: number, seed: number, count: number, colors: string[], maxR = 110) {
  const rnd = seeded(seed);
  for (let i = 0; i < count; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = maxR * (0.35 + rnd() * 0.65);
    ctx.globalAlpha = 0.12 + rnd() * 0.18;
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
    for (const ox of [0, -size, size]) {
      for (const oy of [0, -size, size]) {
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
}

function tintOverlay(ctx: CanvasRenderingContext2D, size: number, color: string, alpha: number, mode: GlobalCompositeOperation = 'multiply') {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
}

// ------------------------------------------------------------------ derived looks

function paintDerived(kind: SurfaceKind, ctx: CanvasRenderingContext2D, base: HTMLImageElement, size: number) {
  const seed = seedOf(kind);
  ctx.clearRect(0, 0, size, size);
  switch (kind) {
    case 'lightasphalt': {
      drawCover(ctx, base, size);
      tintOverlay(ctx, size, '#aeb2b8', 0.35, 'screen');
      blotches(ctx, size, seed, 14, ['#8d9197', '#c5c7ca'], 80);
      speckle(ctx, size, seed + 7, 900, ['#5b5e63', '#d7d9dc'], 1, 3);
      break;
    }
    case 'sidewalk': {
      drawTile(ctx, base, size, 2);
      tintOverlay(ctx, size, '#cfd2d6', 0.35, 'multiply');
      // Paving joints: a grid with darker seams and a light bevel on one side.
      ctx.strokeStyle = 'rgba(40,44,50,0.55)';
      ctx.lineWidth = size / 160;
      const cells = 4;
      for (let i = 0; i <= cells; i++) {
        const p = (i / cells) * size;
        ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath(); ctx.moveTo(p + 2, 0); ctx.lineTo(p + 2, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, p + 2); ctx.lineTo(size, p + 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(40,44,50,0.55)';
      }
      speckle(ctx, size, seed, 500, ['#7c8188', '#e2e4e6'], 1, 2);
      break;
    }
    case 'drygrass': {
      drawCover(ctx, base, size);
      tintOverlay(ctx, size, '#b09a5a', 0.5, 'multiply');
      tintOverlay(ctx, size, '#c8a85a', 0.18, 'screen');
      blotches(ctx, size, seed, 16, ['#6f5a34', '#a8905c', '#8a7a45'], 90);
      speckle(ctx, size, seed + 3, 1400, ['#c9b578', '#5c4a2a', '#918046'], 1, 2.5);
      break;
    }
    case 'dirt': {
      drawTile(ctx, base, size, 2);
      tintOverlay(ctx, size, '#9a7448', 0.6, 'multiply');
      tintOverlay(ctx, size, '#b98a55', 0.14, 'screen');
      blotches(ctx, size, seed, 20, ['#5e462c', '#8f6f47', '#a98458'], 80);
      speckle(ctx, size, seed + 5, 1500, ['#4d3a24', '#c09a68', '#7a5f3d'], 1, 3);
      break;
    }
    case 'rock': {
      drawTile(ctx, base, size, 2);
      tintOverlay(ctx, size, '#8e8a84', 0.55, 'multiply');
      blotches(ctx, size, seed, 18, ['#6a6660', '#a8a39a', '#7c776f'], 100);
      // Cracks and strata lines, wrapped across the tile edges.
      const rnd = seeded(seed + 11);
      ctx.strokeStyle = 'rgba(42,38,34,0.42)';
      for (let i = 0; i < 26; i++) {
        const y = rnd() * size;
        ctx.lineWidth = 1 + rnd() * 2.2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        for (let x = 0; x <= size; x += size / 8) ctx.lineTo(x, y + (rnd() - 0.5) * 16);
        ctx.stroke();
      }
      speckle(ctx, size, seed + 2, 900, ['#4b4742', '#c2bcb2'], 1, 3);
      break;
    }
    case 'volcanicrock': {
      drawCover(ctx, base, size);
      tintOverlay(ctx, size, '#3a3533', 0.75, 'multiply');
      blotches(ctx, size, seed, 16, ['#1c1817', '#4a403c', '#2a2422'], 100);
      // Thin ember seams between basalt plates.
      const rnd = seeded(seed + 4);
      for (let i = 0; i < 14; i++) {
        const x = rnd() * size;
        const y = rnd() * size;
        const len = 40 + rnd() * 110;
        const ang = rnd() * Math.PI * 2;
        ctx.strokeStyle = rnd() > 0.55 ? 'rgba(255,110,28,0.5)' : 'rgba(10,8,8,0.6)';
        ctx.lineWidth = 1 + rnd() * 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }
      speckle(ctx, size, seed + 1, 900, ['#141110', '#5a4a42'], 1, 3);
      break;
    }
    case 'ash': {
      drawTile(ctx, base, size, 2);
      tintOverlay(ctx, size, '#5a5754', 0.7, 'multiply');
      blotches(ctx, size, seed, 18, ['#3b3836', '#706c68', '#4b4744'], 90);
      speckle(ctx, size, seed + 6, 1800, ['#2a2826', '#918c86', '#5e5a56'], 1, 2.5);
      break;
    }
    default:
      drawCover(ctx, base, size);
  }
}

function paintProcedural(kind: SurfaceKind, ctx: CanvasRenderingContext2D, size: number) {
  const seed = seedOf(kind);
  const rnd = seeded(seed);
  ctx.clearRect(0, 0, size, size);
  if (kind === 'water') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#0c3a5c');
    grad.addColorStop(0.5, '#125a80');
    grad.addColorStop(1, '#0b324e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    blotches(ctx, size, seed, 18, ['#1b6e94', '#0a2c44', '#2a86aa'], 120);
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 90; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const w = 18 + rnd() * 46;
      ctx.strokeStyle = `rgba(170,230,250,${0.08 + rnd() * 0.2})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + w * 0.5, y - 4 - rnd() * 4, x + w, y);
      for (const ox of [0, -size, size]) {
        if (ox === 0) continue;
      }
      ctx.stroke();
    }
    speckle(ctx, size, seed + 2, 500, ['#bfe8fb', '#08324c'], 1, 2);
  } else if (kind === 'lava') {
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.05, size * 0.5, size * 0.5, size * 0.7);
    grad.addColorStop(0, '#fff2a8');
    grad.addColorStop(0.28, '#ffb52e');
    grad.addColorStop(0.62, '#ff5a12');
    grad.addColorStop(1, '#7a1c07');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    blotches(ctx, size, seed, 26, ['#3b1106', '#ffd23f', '#b5320c', '#5c1707'], 70);
    ctx.lineWidth = 2;
    for (let i = 0; i < 40; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      ctx.strokeStyle = rnd() > 0.5 ? 'rgba(255,225,120,0.5)' : 'rgba(70,18,6,0.5)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * 90, y + (rnd() - 0.5) * 90);
      ctx.stroke();
    }
  } else if (kind === 'neonfloor') {
    ctx.fillStyle = '#121722';
    ctx.fillRect(0, 0, size, size);
    blotches(ctx, size, seed, 14, ['#1a2232', '#0c1018', '#1d283a'], 100);
    // Panel joints and glowing neon grid lines in the supplied neon palette.
    const cells = 4;
    const cell = size / cells;
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < cells; j++) {
        const x = i * cell;
        const y = j * cell;
        ctx.strokeStyle = 'rgba(60,74,96,0.75)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
        if ((i + j) % 2 === 0) {
          ctx.fillStyle = 'rgba(14,20,32,0.55)';
          ctx.fillRect(x + 6, y + 6, cell - 12, cell - 12);
        }
      }
    }
    const colors = ['#00e5ff', '#ff2bd6', '#8a5cff'];
    for (let i = 0; i < 6; i++) {
      const y = cell * (0.25 + Math.floor(rnd() * cells));
      const color = colors[i % colors.length];
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const x = cell * (0.25 + Math.floor(rnd() * cells));
      const color = colors[(i + 1) % colors.length];
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.shadowColor = color;
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    speckle(ctx, size, seed + 8, 500, ['#253248', '#070a10'], 1, 2);
  }
}

// ------------------------------------------------------------------ texture loading

const TEXTURE_SIZE = 512;
const baseImages = new Map<string, HTMLImageElement>();
const surfaceTextures = new Map<SurfaceKind, THREE.Texture>();
/** Every texture drawn from a kind's canvas, refreshed when that canvas is repainted. */
const canvasObservers = new Map<SurfaceKind, { canvas: HTMLCanvasElement; textures: THREE.Texture[] }>();

const FILLERS: Record<SurfaceKind, string> = {
  asphalt: '#5c6065',
  darkasphalt: '#2c2f35',
  lightasphalt: '#6d7176',
  concrete: '#a4a7ab',
  sidewalk: '#a6a9ad',
  metal: '#6e7680',
  rustmetal: '#7a5a44',
  grass: '#5f8a3f',
  drygrass: '#8a7a45',
  sand: '#d8b982',
  gravel: '#9a9388',
  dirt: '#7a5f3d',
  rock: '#77726b',
  snow: '#e9f0f7',
  ice: '#9cc8dd',
  volcanicrock: '#2a2523',
  ash: '#4b4744',
  water: '#0f4a6a',
  lava: '#ff7a1a',
  neonfloor: '#121722',
  neonpanel: '#1e2534',
};

function configureTexture(tex: THREE.Texture, anisotropy = 8) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

function loadBase(kind: SurfaceKind, onLoad: (img: HTMLImageElement) => void) {
  const file = FILES[kind] ?? FILES[DERIVED[kind] ?? 'asphalt'] ?? 'asphalt';
  if (baseImages.has(file)) {
    const cached = baseImages.get(file)!;
    if (cached.complete && cached.naturalWidth > 0) onLoad(cached);
    else cached.addEventListener('load', () => onLoad(cached), { once: true });
    return;
  }
  const img = new Image();
  baseImages.set(file, img);
  img.onload = () => onLoad(img);
  img.onerror = () => undefined;
  img.src = urlFor(file);
}

/** Paint a kind's canvas from the supplied JPEG (or from its derived/procedural look). */
function paintKind(kind: SurfaceKind, canvas: HTMLCanvasElement, img: HTMLImageElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (PROCEDURAL.has(kind)) {
    paintProcedural(kind, ctx, TEXTURE_SIZE);
  } else if (DERIVED[kind]) {
    paintDerived(kind, ctx, img, TEXTURE_SIZE);
  } else {
    ctx.clearRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    drawTile(ctx, img, TEXTURE_SIZE, 2);
  }
  for (const tex of canvasObservers.get(kind)?.textures ?? []) tex.needsUpdate = true;
}

/** The per-kind canvas, filled with a placeholder colour until its image arrives. */
function surfaceCanvas(kind: SurfaceKind): HTMLCanvasElement {
  const entry = canvasObservers.get(kind);
  if (entry) return entry.canvas;
  const canvas = makeCanvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = FILLERS[kind] ?? '#666a70';
    ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  }
  const record = { canvas, textures: [] as THREE.Texture[] };
  canvasObservers.set(kind, record);
  if (PROCEDURAL.has(kind)) {
    // Procedural looks need no image; draw them at once.
    if (ctx) paintProcedural(kind, ctx, TEXTURE_SIZE);
  } else {
    loadBase(kind, (img) => {
      try {
        paintKind(kind, canvas, img);
      } catch {
        /* keep the placeholder colour */
      }
    });
  }
  return canvas;
}

/** The repeating texture for a ground material kind (safe to use before it loads). */
export function surfaceTexture(kind: SurfaceKind): THREE.Texture {
  const cached = surfaceTextures.get(kind);
  if (cached) return cached;
  const canvas = surfaceCanvas(kind);
  const tex = configureTexture(new THREE.CanvasTexture(canvas));
  tex.needsUpdate = true;
  surfaceTextures.set(kind, tex);
  canvasObservers.get(kind)?.textures.push(tex);
  return tex;
}

/** A separate texture view of the same surface canvas, with its own repeat (for surface tiling). */
function surfaceTextureRepeated(kind: SurfaceKind, rx: number, ry: number): THREE.Texture {
  const canvas = surfaceCanvas(kind);
  const tex = configureTexture(new THREE.CanvasTexture(canvas), 16);
  tex.repeat.set(rx, ry);
  tex.needsUpdate = true;
  canvasObservers.get(kind)?.textures.push(tex);
  return tex;
}

// ------------------------------------------------------------------ surface materials

const materialCache = new Map<string, THREE.MeshBasicMaterial>();

function materialKey(spec: SurfaceSpec, extra: string): string {
  return [spec.kind, spec.color ?? 0xffffff, spec.opacity ?? 1, extra].join('|');
}

/** A flat textured material for ground planes; UVs carry the world tiling. */
export function groundMaterial(spec: SurfaceSpec): THREE.MeshBasicMaterial {
  const key = materialKey(spec, 'ground');
  const cached = materialCache.get(key);
  if (cached) return cached;
  const opacity = Math.max(0, Math.min(1, spec.opacity ?? 1));
  const mat = new THREE.MeshBasicMaterial({
    map: surfaceTexture(spec.kind),
    color: spec.color ?? 0xffffff,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: opacity >= 1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  mat.userData.shared = true;
  materialCache.set(key, mat);
  return mat;
}

/**
 * The racing surface material: ExtrudeGeometry gives the top face UVs in world
 * units, so the texture repeats once per `tile` world units without stretching.
 */
export function racingSurfaceMaterial(spec: SurfaceSpec): THREE.MeshBasicMaterial {
  const key = materialKey(spec, 'racing');
  const cached = materialCache.get(key);
  if (cached) return cached;
  const tile = Math.max(20, spec.tile ?? 900);
  const tex = surfaceTextureRepeated(spec.kind, 1 / tile, 1 / tile);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color: spec.color ?? 0xffffff,
    side: THREE.DoubleSide,
  });
  mat.userData.shared = true;
  materialCache.set(key, mat);
  return mat;
}

/** A plain colour slab side/underside material (shared). */
export function sideMaterial(color: number): THREE.MeshBasicMaterial {
  const key = `side|${color}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  mat.userData.shared = true;
  materialCache.set(key, mat);
  return mat;
}

// ------------------------------------------------------------------ kerbs

const kerbTextures = new Map<string, THREE.Texture>();

function drawKerbPattern(style: KerbStyle, size: number): HTMLCanvasElement {
  const W = size;
  const H = Math.round(size / 4);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const a = style.a;
  const b = style.b;
  const glow = style.glow ?? '#ffe27a';
  const dark = style.dark ?? '#141821';
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, W, H);

  const blocks = 4;
  const bw = W / blocks;

  const edgeLines = (color: string, alpha = 0.9) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, Math.max(2, H * 0.07));
    ctx.fillRect(0, H - Math.max(2, H * 0.07), W, Math.max(2, H * 0.07));
    ctx.restore();
  };

  switch (style.pattern) {
    case 'stripes': {
      for (let i = 0; i < blocks * 2; i++) {
        ctx.save();
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.beginPath();
        const x = (i * bw) / 2;
        ctx.moveTo(x, H);
        ctx.lineTo(x + bw, H);
        ctx.lineTo(x + bw + H * 0.5, 0);
        ctx.lineTo(x + H * 0.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      // Bright guide stripe along the top edge.
      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(0, 0, W, Math.max(2, H * 0.08));
      ctx.globalAlpha = 1;
      break;
    }
    case 'blocks': {
      for (let i = 0; i < blocks * 2; i++) {
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.fillRect((i * bw) / 2 + 2, 3, bw / 2 - 4, H - 6);
      }
      ctx.fillStyle = glow;
      for (let i = 0; i < blocks; i++) ctx.fillRect(i * bw + 6, H * 0.44, bw - 12, Math.max(2, H * 0.12));
      edgeLines(glow, 0.8);
      break;
    }
    case 'chevrons': {
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, W, H);
      const step = bw;
      for (let i = -1; i < blocks + 2; i++) {
        ctx.fillStyle = i % 2 === 0 ? a : b;
        const x = i * step;
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.lineTo(x + step * 0.55, H);
        ctx.lineTo(x + step * 0.55 + H * 0.42, 0);
        ctx.lineTo(x + H * 0.42, 0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.8;
      ctx.fillRect(0, H * 0.46, W, Math.max(2, H * 0.08));
      ctx.globalAlpha = 1;
      break;
    }
    case 'panels': {
      for (let i = 0; i < blocks; i++) {
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.fillRect(i * bw + 3, 5, bw - 6, H - 10);
        ctx.fillStyle = i % 2 === 0 ? b : a;
        ctx.fillRect(i * bw + 9, H * 0.18, bw - 18, H * 0.16);
        ctx.fillStyle = glow;
        ctx.fillRect(i * bw + 14, H * 0.66, bw - 28, Math.max(2, H * 0.1));
      }
      edgeLines(glow, 0.85);
      break;
    }
    case 'dashes': {
      for (let i = 0; i < blocks * 4; i++) {
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.fillRect((i * W) / (blocks * 4) + 2, 4, W / (blocks * 4) - 4, H * 0.5);
        ctx.fillStyle = i % 2 === 0 ? b : dark;
        ctx.fillRect((i * W) / (blocks * 4) + 2, H * 0.55, W / (blocks * 4) - 4, H * 0.36);
      }
      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.75;
      ctx.fillRect(0, H * 0.51, W, Math.max(2, H * 0.05));
      ctx.globalAlpha = 1;
      break;
    }
    case 'glow': {
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < blocks; i++) {
        const x = i * bw;
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.fillRect(x + 4, H * 0.2, bw - 8, H * 0.2);
        ctx.fillRect(x + 4, H * 0.6, bw - 8, H * 0.2);
        ctx.save();
        ctx.shadowColor = glow;
        ctx.shadowBlur = 10;
        ctx.fillStyle = glow;
        ctx.fillRect(x + bw * 0.3, H * 0.44, bw * 0.4, H * 0.12);
        ctx.restore();
      }
      edgeLines(a, 0.9);
      break;
    }
    case 'neon': {
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < blocks; i++) {
        const x = i * bw;
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x + 3, H * 0.12, bw - 6, H * 0.24);
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.shadowColor = i % 2 === 0 ? a : b;
        ctx.shadowBlur = 12;
        ctx.fillStyle = i % 2 === 0 ? b : a;
        ctx.fillRect(x + bw * 0.2, H * 0.48, bw * 0.6, H * 0.16);
        ctx.restore();
        ctx.fillStyle = glow;
        ctx.fillRect(x + bw * 0.45, H * 0.7, bw * 0.1, H * 0.2);
      }
      edgeLines(glow, 0.9);
      break;
    }
    case 'photo':
    default: {
      // A hand-painted fallback first; the supplied kerb photo is drawn over it.
      for (let i = 0; i < blocks * 2; i++) {
        ctx.fillStyle = i % 2 === 0 ? a : b;
        ctx.fillRect((i * bw) / 2, 0, bw / 2, H);
      }
      edgeLines(dark, 0.35);
      break;
    }
  }
  return canvas;
}

const kerbLoads = new Set<string>();

function finishPhotoKerb(key: string, canvas: HTMLCanvasElement, style: KerbStyle) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = new Image();
  img.onload = () => {
    const W = canvas.width;
    const H = canvas.height;
    // The supplied kerbs.jpeg: red/white blocks across the middle, with asphalt above
    // and concrete below. Take two blocks from the middle band and repeat them.
    const sw = Math.min(img.width, 448);
    const sx = (img.width - sw) / 2;
    const sy = img.height * 0.16;
    const sh = img.height * 0.68;
    ctx.clearRect(0, 0, W, H);
    const copies = 4;
    for (let i = 0; i < copies; i++) ctx.drawImage(img, sx, sy, sw, sh, (i * W) / copies, 0, W / copies + 1, H);
    // Theme tint so a track can reuse the photo with its own colours.
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = style.a;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  };
  img.onerror = () => undefined;
  img.src = urlFor('kerbs');
}

export function kerbTexture(style: KerbStyle): THREE.Texture {
  const key = [style.pattern, style.a, style.b, style.glow ?? '', style.dark ?? ''].join('|');
  const cached = kerbTextures.get(key);
  if (cached) return cached;
  const canvas = drawKerbPattern(style, 512);
  const tex = configureTexture(new THREE.CanvasTexture(canvas), 16);
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  if (style.pattern === 'photo' && !kerbLoads.has(key)) {
    kerbLoads.add(key);
    finishPhotoKerb(key, canvas, style);
    const refresh = () => { tex.needsUpdate = true; };
    const img = new Image();
    img.onload = refresh;
    img.src = urlFor('kerbs');
  }
  kerbTextures.set(key, tex);
  return tex;
}

const kerbMaterials = new Map<string, THREE.MeshBasicMaterial>();

/** The unlit kerb material for a track's unique kerb style. */
export function kerbMaterial(style: KerbStyle): THREE.MeshBasicMaterial {
  const key = [style.pattern, style.a, style.b, style.glow ?? '', style.dark ?? ''].join('|');
  const cached = kerbMaterials.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({
    map: kerbTexture(style),
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  mat.userData.shared = true;
  kerbMaterials.set(key, mat);
  return mat;
}

/** A small glowing colour material for light bars and lamps (shared). */
export function glowMaterial(color: number, opacity = 1): THREE.MeshBasicMaterial {
  const key = `glow|${color}|${opacity}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
  });
  mat.userData.shared = true;
  materialCache.set(key, mat);
  return mat;
}
