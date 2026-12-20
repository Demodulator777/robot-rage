// Trap appearance data: the modular pieces a map's pit, spike traps and fire pit are
// built from (mapscene.ts), the presets the builder offers (editor.ts), and the defaults
// old maps get when they have no style of their own.
//
// Everything here is plain data. The 3D builder turns it into geometry and materials; the
// 2D builder draws a simplified version of the same values. A style only describes one
// trap, so two spike traps can look completely different on one map.

export type TrapWarningPattern =
  | 'hazard'
  | 'chevron'
  | 'dash'
  | 'solid'
  | 'checker'
  | 'blocks'
  | 'none';

/** A warning band around a pit or spike plate. */
export interface TrapWarningStyle {
  pattern?: TrapWarningPattern;
  /** The stripe/ink colour. */
  colorA?: string;
  /** The band/base colour. */
  colorB?: string;
  /** Band width, in world units. */
  width?: number;
  /** One pattern repeat, in world units. */
  spacing?: number;
  /** Stripe thickness as a fraction of the band (0.05 - 1). */
  stripeWidth?: number;
  /** Hazard-stripe angle in degrees. */
  angle?: number;
  /** 0 - 1. */
  opacity?: number;
}

/** A colour and/or tiled image on one surface. */
export interface TrapSurfaceStyle {
  color?: string;
  /** Image URL or data URL; repeats over the surface. */
  texture?: string;
  /** World units covered by one texture repeat. */
  tile?: number;
  /** 0 - 1. */
  opacity?: number;
}

export interface PitWallStyles {
  top?: TrapSurfaceStyle;
  bottom?: TrapSurfaceStyle;
  left?: TrapSurfaceStyle;
  right?: TrapSurfaceStyle;
}

/** The pit's independently customisable parts. */
export interface PitStyle {
  preset?: string;
  /** The four inside faces of the shaft, named by where they are on the map. */
  walls?: PitWallStyles;
  /** The bottom of the shaft. */
  floor?: TrapSurfaceStyle;
  /** The raised frame around the opening. */
  coping?: TrapSurfaceStyle & { width?: number; height?: number };
  /** The corner posts down the shaft. */
  trim?: string;
  /** Paint around the opening. */
  warning?: TrapWarningStyle;
}

export type SpikeShape = 'cone' | 'pyramid' | 'needle' | 'blade';

export interface SpikeStyle extends TrapSurfaceStyle {
  shape?: SpikeShape;
  /** Base radius of one spike, in world units. Never scaled with the trap. */
  radius?: number;
  /** Height of one spike, in world units. */
  height?: number;
  /** Gap between neighbouring spikes, in world units. */
  gap?: number;
}

/** A spike trap's independently customisable parts. */
export interface SpikeTrapStyle {
  preset?: string;
  /** The hatch plate the spikes come through. */
  plate?: TrapSurfaceStyle;
  /** The raised lip around the plate. */
  rim?: TrapSurfaceStyle & { width?: number; height?: number };
  /** The spikes themselves. */
  spikes?: SpikeStyle;
  /** Paint around the plate. */
  warning?: TrapWarningStyle;
}

export type FirePitShape = 'circle' | 'square' | 'hexagon' | 'octagon';
export type FirePitSurfaceType = 'grate' | 'coals' | 'lava' | 'metal' | 'stone' | 'void' | 'neon';
export type FirePitRimType = 'steel' | 'stone' | 'rust' | 'neon' | 'none';

export interface FirePitSurfaceStyle extends TrapSurfaceStyle {
  type?: FirePitSurfaceType;
  /** Ember/glow colour used by the surface details. */
  glow?: string;
}

export interface FirePitRimStyle extends TrapSurfaceStyle {
  type?: FirePitRimType;
  width?: number;
  height?: number;
}

export interface FirePitDetailStyle {
  bars?: boolean;
  barColor?: string;
  /** Radial vents around the rim; 0 hides them. */
  vents?: number;
  ventColor?: string;
  embers?: boolean;
  emberColor?: string;
}

/** A fire pit's independently customisable parts. */
export interface FirePitStyle {
  preset?: string;
  shape?: FirePitShape;
  surface?: FirePitSurfaceStyle;
  rim?: FirePitRimStyle;
  detail?: FirePitDetailStyle;
  /** Turn the whole pit in degrees. */
  rotation?: number;
}

export interface ResolvedSurfaceStyle {
  color: string;
  texture?: string;
  tile: number;
  opacity: number;
}

export interface ResolvedWarningStyle {
  pattern: TrapWarningPattern;
  colorA: string;
  colorB: string;
  width: number;
  spacing: number;
  stripeWidth: number;
  angle: number;
  opacity: number;
}

export interface ResolvedPitStyle {
  walls: { top: ResolvedSurfaceStyle; bottom: ResolvedSurfaceStyle; left: ResolvedSurfaceStyle; right: ResolvedSurfaceStyle };
  floor: ResolvedSurfaceStyle;
  coping: ResolvedSurfaceStyle & { width: number; height: number };
  trim: string;
  warning: ResolvedWarningStyle;
}

export interface ResolvedSpikeStyle extends ResolvedSurfaceStyle {
  shape: SpikeShape;
  radius: number;
  height: number;
  gap: number;
}

export interface ResolvedSpikeTrapStyle {
  plate: ResolvedSurfaceStyle;
  rim: ResolvedSurfaceStyle & { width: number; height: number };
  spikes: ResolvedSpikeStyle;
  warning: ResolvedWarningStyle;
}

export interface ResolvedFirePitSurfaceStyle extends ResolvedSurfaceStyle {
  type: FirePitSurfaceType;
  glow: string;
}

export interface ResolvedFirePitRimStyle extends ResolvedSurfaceStyle {
  type: FirePitRimType;
  width: number;
  height: number;
}

export interface ResolvedFirePitStyle {
  shape: FirePitShape;
  surface: ResolvedFirePitSurfaceStyle;
  rim: ResolvedFirePitRimStyle;
  detail: { bars: boolean; barColor: string; vents: number; ventColor: string; embers: boolean; emberColor: string };
  rotation: number;
}

export interface Preset<T> {
  id: string;
  label: string;
  style: T;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const surface = (color: string, extra: Partial<TrapSurfaceStyle> = {}): TrapSurfaceStyle => ({
  color,
  tile: 500,
  opacity: 1,
  ...extra,
});

const warning = (extra: Partial<TrapWarningStyle> = {}): TrapWarningStyle => ({
  pattern: 'hazard',
  colorA: '#d8a72c',
  colorB: '#1b1f26',
  width: 70,
  spacing: 180,
  stripeWidth: 0.5,
  angle: 45,
  opacity: 1,
  ...extra,
});

const spike = (color: string, extra: Partial<SpikeStyle> = {}): SpikeStyle => ({
  ...surface(color),
  shape: 'cone',
  radius: 140,
  height: 170,
  gap: 100,
  ...extra,
});

export const PIT_PRESETS: Preset<PitStyle>[] = [
  {
    id: 'industrial',
    label: 'Industrial steel',
    style: {
      walls: {
        top: surface('#1c232b'),
        bottom: surface('#1c232b'),
        left: surface('#202a34'),
        right: surface('#202a34'),
      },
      floor: surface('#12171d'),
      coping: { ...surface('#7d8895'), width: 64, height: 30 },
      trim: '#2b343f',
      warning: warning({ colorA: '#d8a72c', colorB: '#1b1f26' }),
    },
  },
  {
    id: 'concrete',
    label: 'Concrete works',
    style: {
      walls: {
        top: surface('#4b5560'),
        bottom: surface('#4b5560'),
        left: surface('#3f4852'),
        right: surface('#3f4852'),
      },
      floor: surface('#2a3038'),
      coping: { ...surface('#9aa3ad'), width: 58, height: 24 },
      trim: '#6b747e',
      warning: warning({ pattern: 'dash', colorA: '#e8e2d2', colorB: '#2a2f38', width: 58, spacing: 150 }),
    },
  },
  {
    id: 'rust',
    label: 'Rust belt',
    style: {
      walls: {
        top: surface('#5a3a2a'),
        bottom: surface('#4a2e22'),
        left: surface('#4a2e22'),
        right: surface('#5a3a2a'),
      },
      floor: surface('#241a16'),
      coping: { ...surface('#8a5a3a'), width: 68, height: 32 },
      trim: '#3a241b',
      warning: warning({ pattern: 'chevron', colorA: '#e0a03a', colorB: '#20140e', width: 64, spacing: 220 }),
    },
  },
  {
    id: 'neon',
    label: 'Neon shaft',
    style: {
      walls: {
        top: surface('#101827'),
        bottom: surface('#101827'),
        left: surface('#0c1420'),
        right: surface('#0c1420'),
      },
      floor: surface('#070b14'),
      coping: { ...surface('#2e6fd0'), width: 52, height: 22 },
      trim: '#36e0ff',
      warning: warning({ pattern: 'chevron', colorA: '#36e0ff', colorB: '#07131f', width: 52, spacing: 170 }),
    },
  },
  {
    id: 'void',
    label: 'Black void',
    style: {
      walls: {
        top: surface('#080a0e'),
        bottom: surface('#080a0e'),
        left: surface('#05070a'),
        right: surface('#05070a'),
      },
      floor: surface('#030405'),
      coping: { ...surface('#2a2f38'), width: 46, height: 18 },
      trim: '#15181d',
      warning: warning({ pattern: 'solid', colorA: '#b0452f', colorB: '#080a0e', width: 54, spacing: 160 }),
    },
  },
  {
    id: 'hazard',
    label: 'Hazard zone',
    style: {
      walls: {
        top: surface('#2b2f35'),
        bottom: surface('#2b2f35'),
        left: surface('#24282e'),
        right: surface('#24282e'),
      },
      floor: surface('#15181d'),
      coping: { ...surface('#d8a72c'), width: 70, height: 34 },
      trim: '#6b4b12',
      warning: warning({ pattern: 'hazard', colorA: '#f2c230', colorB: '#15181d', width: 80, spacing: 210 }),
    },
  },
];

export const SPIKE_PRESETS: Preset<SpikeTrapStyle>[] = [
  {
    id: 'industrial',
    label: 'Industrial hatch',
    style: {
      plate: surface('#2a2f38'),
      rim: { ...surface('#b3703a'), width: 24, height: 8 },
      spikes: spike('#c8d0dc'),
      warning: warning({ width: 56, spacing: 160 }),
    },
  },
  {
    id: 'rust',
    label: 'Rusty scrapyard',
    style: {
      plate: surface('#3a2a22'),
      rim: { ...surface('#8a5a3a'), width: 26, height: 10 },
      spikes: spike('#b08a6a', { shape: 'needle', height: 190 }),
      warning: warning({ pattern: 'chevron', colorA: '#e0a03a', colorB: '#20140e', width: 58, spacing: 190 }),
    },
  },
  {
    id: 'neon',
    label: 'Neon grid',
    style: {
      plate: surface('#0a1220'),
      rim: { ...surface('#2e6fd0'), width: 20, height: 6 },
      spikes: spike('#36e0ff', { shape: 'needle', height: 180 }),
      warning: warning({ pattern: 'chevron', colorA: '#36e0ff', colorB: '#07131f', width: 50, spacing: 150 }),
    },
  },
  {
    id: 'clean',
    label: 'Clean chrome',
    style: {
      plate: surface('#4b5560'),
      rim: { ...surface('#9aa3ad'), width: 22, height: 7 },
      spikes: spike('#e6edf5', { shape: 'pyramid', height: 160 }),
      warning: warning({ pattern: 'dash', colorA: '#e8e2d2', colorB: '#2a2f38', width: 52, spacing: 140 }),
    },
  },
  {
    id: 'classic',
    label: 'Classic arena',
    style: {
      plate: surface('#2a2f38'),
      rim: { ...surface('#b3703a'), width: 22, height: 6 },
      spikes: spike('#c8d0dc'),
      warning: warning({ colorA: '#d8a72c', colorB: '#1b1f26', width: 54, spacing: 170 }),
    },
  },
];

export const FIRE_PIT_PRESETS: Preset<FirePitStyle>[] = [
  {
    id: 'classic',
    label: 'Classic grate',
    style: {
      shape: 'circle',
      surface: { type: 'grate', color: '#15181d', glow: '#ff7a1a', tile: 300, opacity: 1 },
      rim: { type: 'steel', color: '#5a6270', width: 55, height: 26, tile: 200, opacity: 1 },
      detail: { bars: true, barColor: '#3b424c', vents: 0, ventColor: '#2a2f38', embers: true, emberColor: '#ff7a1a' },
      rotation: 0,
    },
  },
  {
    id: 'industrial',
    label: 'Industrial foundry',
    style: {
      shape: 'octagon',
      surface: { type: 'metal', color: '#2a2f38', glow: '#ff7a1a', tile: 320, opacity: 1 },
      rim: { type: 'rust', color: '#8a5a3a', width: 70, height: 34, tile: 260, opacity: 1 },
      detail: { bars: true, barColor: '#4b5560', vents: 8, ventColor: '#b3703a', embers: true, emberColor: '#ff9a3a' },
      rotation: 0,
    },
  },
  {
    id: 'lava',
    label: 'Lava pool',
    style: {
      shape: 'circle',
      surface: { type: 'lava', color: '#2a1208', glow: '#ff5a10', tile: 260, opacity: 1 },
      rim: { type: 'stone', color: '#5b5148', width: 80, height: 40, tile: 240, opacity: 1 },
      detail: { bars: false, barColor: '#3b424c', vents: 0, ventColor: '#2a2f38', embers: true, emberColor: '#ffb347' },
      rotation: 0,
    },
  },
  {
    id: 'neon',
    label: 'Neon reactor',
    style: {
      shape: 'hexagon',
      surface: { type: 'neon', color: '#071018', glow: '#36e0ff', tile: 220, opacity: 1 },
      rim: { type: 'neon', color: '#2e6fd0', width: 45, height: 22, tile: 180, opacity: 1 },
      detail: { bars: false, barColor: '#2e6fd0', vents: 12, ventColor: '#36e0ff', embers: false, emberColor: '#36e0ff' },
      rotation: 0,
    },
  },
  {
    id: 'stone',
    label: 'Old stone well',
    style: {
      shape: 'square',
      surface: { type: 'stone', color: '#5b5148', glow: '#ff7a1a', tile: 280, opacity: 1 },
      rim: { type: 'stone', color: '#8a8275', width: 70, height: 30, tile: 220, opacity: 1 },
      detail: { bars: false, barColor: '#3b424c', vents: 0, ventColor: '#2a2f38', embers: true, emberColor: '#ff9a3a' },
      rotation: 0,
    },
  },
  {
    id: 'scrap',
    label: 'Scrap burner',
    style: {
      shape: 'square',
      surface: { type: 'grate', color: '#241a16', glow: '#ff7a1a', tile: 300, opacity: 1 },
      rim: { type: 'rust', color: '#8a5a3a', width: 60, height: 30, tile: 240, opacity: 1 },
      detail: { bars: true, barColor: '#b08a6a', vents: 6, ventColor: '#b3703a', embers: true, emberColor: '#ff9a3a' },
      rotation: 0,
    },
  },
  {
    id: 'void',
    label: 'Black void',
    style: {
      shape: 'circle',
      surface: { type: 'void', color: '#050607', glow: '#b0452f', tile: 300, opacity: 1 },
      rim: { type: 'none', color: '#2a2f38', width: 0, height: 0, tile: 200, opacity: 1 },
      detail: { bars: false, barColor: '#3b424c', vents: 0, ventColor: '#2a2f38', embers: false, emberColor: '#b0452f' },
      rotation: 0,
    },
  },
];

export const WARNING_PATTERNS: readonly [TrapWarningPattern, string][] = [
  ['hazard', 'Diagonal hazard stripes'],
  ['chevron', 'Chevrons'],
  ['dash', 'Dashed blocks'],
  ['solid', 'Solid band'],
  ['checker', 'Checkerboard'],
  ['blocks', 'Alternating blocks'],
  ['none', 'No warning paint'],
];

export function buildWarningTexture(
  style: ResolvedWarningStyle,
  widthPx = 256,
): HTMLCanvasElement | null {
  if (style.pattern === 'none' || style.width <= 0) return null;
  const heightPx = Math.max(8, Math.min(512, Math.round((widthPx * style.width) / style.spacing)));
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { colorA, colorB, pattern, stripeWidth, spacing, angle } = style;
  const W = canvas.width;
  const H = canvas.height;

  if (pattern === 'solid') {
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, W, H);
    return canvas;
  }
  if (pattern === 'chevron') {
    ctx.fillStyle = colorB;
    ctx.fillRect(0, 0, W, H);
    const stroke = Math.max(2, H * Math.max(0.1, stripeWidth) * 0.55);
    ctx.strokeStyle = colorA;
    ctx.lineWidth = stroke;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    // One chevron per horizontal repeat, zigzagging continuously across repeats.
    const rows = Math.max(1, Math.round(H / (stroke * 2.6)));
    for (let r = 0; r < rows; r++) {
      const cy = (H * (r + 0.5)) / rows;
      const amp = Math.min(H / (rows * 2), W * 0.4);
      ctx.beginPath();
      for (let x = -W; x <= W * 2; x += W) {
        ctx.moveTo(x, cy - amp);
        ctx.lineTo(x + W / 2, cy + amp);
        ctx.lineTo(x + W, cy - amp);
      }
      ctx.stroke();
    }
    return canvas;
  }

  const data = ctx.createImageData(W, H);
  const pixels = data.data;
  const hex = (value: string): [number, number, number] => {
    const clean = value.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const n = Number.parseInt(full, 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255];
  };
  const a = hex(colorA);
  const b = hex(colorB);
  const rad = (angle * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const safeSin = Math.abs(sin) < 0.05 ? 0.05 : sin;
  // A whole number of stripe periods along the tile keeps it seamless when repeated.
  const nHaz = Math.max(1, Math.round((spacing * Math.abs(safeSin)) / Math.max(4, style.width)));
  const pWorld = (spacing * safeSin) / nHaz;
  const blocks = Math.max(2, Math.round(spacing / Math.max(8, style.width * 0.75)) * 2);
  const cellX = spacing / Math.max(1, Math.round(spacing / Math.max(8, style.width / 2)));
  const cellY = style.width / Math.max(1, Math.round(style.width / Math.max(8, style.width / 2)));
  for (let py = 0; py < H; py++) {
    const yWorld = ((py + 0.5) / H) * style.width;
    for (let px = 0; px < W; px++) {
      const xWorld = ((px + 0.5) / W) * spacing;
      let useA = false;
      if (pattern === 'hazard') {
        const v = (xWorld * sin + yWorld * cos) / pWorld;
        useA = ((v % 1) + 1) % 1 < stripeWidth;
      } else if (pattern === 'dash') {
        const t = (xWorld / spacing) % 1;
        const half = stripeWidth / 2;
        useA = t >= 0.5 - half && t <= 0.5 + half;
      } else if (pattern === 'checker') {
        useA = (Math.floor(xWorld / cellX) + Math.floor(yWorld / cellY)) % 2 === 0;
      } else if (pattern === 'blocks') {
        useA = Math.floor((xWorld / spacing) * blocks) % 2 === 0;
      }
      const c = useA ? a : b;
      const i = (py * W + px) * 4;
      pixels[i] = c[0];
      pixels[i + 1] = c[1];
      pixels[i + 2] = c[2];
      pixels[i + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

export const SPIKE_SHAPES: readonly [SpikeShape, string][] = [
  ['cone', 'Cone'],
  ['pyramid', 'Pyramid'],
  ['needle', 'Needle'],
  ['blade', 'Blade'],
];

export const FIRE_PIT_SHAPES: readonly [FirePitShape, string][] = [
  ['circle', 'Circle'],
  ['square', 'Square'],
  ['hexagon', 'Hexagon'],
  ['octagon', 'Octagon'],
];

export const FIRE_PIT_SURFACES: readonly [FirePitSurfaceType, string][] = [
  ['grate', 'Grate'],
  ['coals', 'Coals'],
  ['lava', 'Lava'],
  ['metal', 'Metal plate'],
  ['stone', 'Stone'],
  ['void', 'Void'],
  ['neon', 'Neon grid'],
];

export const FIRE_PIT_RIMS: readonly [FirePitRimType, string][] = [
  ['steel', 'Steel'],
  ['stone', 'Stone'],
  ['rust', 'Rust'],
  ['neon', 'Neon'],
  ['none', 'No rim'],
];

const findPreset = <T>(presets: Preset<T>[], id: string | undefined): Preset<T> | undefined =>
  id ? presets.find((p) => p.id === id) : undefined;

const finite = (n: unknown, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? n : fallback;

const enumValue = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const color = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim() ? value : fallback;

const resolveSurface = (
  style: TrapSurfaceStyle | undefined,
  fallbackColor: string,
  fallbackTile = 500,
): ResolvedSurfaceStyle => ({
  color: color(style?.color, fallbackColor),
  texture: typeof style?.texture === 'string' && style.texture ? style.texture : undefined,
  tile: Math.max(40, finite(style?.tile, fallbackTile)),
  opacity: clamp(finite(style?.opacity, 1), 0, 1),
});

const resolveWarning = (style: TrapWarningStyle | undefined): ResolvedWarningStyle => ({
  pattern: enumValue(style?.pattern, WARNING_PATTERNS.map(([id]) => id), 'hazard'),
  colorA: color(style?.colorA, '#d8a72c'),
  colorB: color(style?.colorB, '#1b1f26'),
  width: Math.max(4, finite(style?.width, 70)),
  spacing: Math.max(20, finite(style?.spacing, 180)),
  stripeWidth: clamp(finite(style?.stripeWidth, 0.5), 0.05, 1),
  angle: finite(style?.angle, 45),
  opacity: clamp(finite(style?.opacity, 1), 0, 1),
});

export function resolvePitStyle(style?: PitStyle): ResolvedPitStyle {
  const base = findPreset(PIT_PRESETS, style?.preset)?.style ?? PIT_PRESETS[0].style;
  const baseWalls = base.walls ?? {};
  const walls = style?.walls ?? {};
  return {
    walls: {
      top: resolveSurface({ ...baseWalls.top, ...walls.top }, '#1c232b'),
      bottom: resolveSurface({ ...baseWalls.bottom, ...walls.bottom }, '#1c232b'),
      left: resolveSurface({ ...baseWalls.left, ...walls.left }, '#202a34'),
      right: resolveSurface({ ...baseWalls.right, ...walls.right }, '#202a34'),
    },
    floor: resolveSurface({ ...base.floor, ...style?.floor }, '#12171d'),
    coping: {
      ...resolveSurface({ ...base.coping, ...style?.coping }, '#7d8895'),
      width: Math.max(0, finite(style?.coping?.width, finite(base.coping?.width, 64))),
      height: Math.max(0, finite(style?.coping?.height, finite(base.coping?.height, 30))),
    },
    trim: color(style?.trim, color(base.trim, '#2b343f')),
    warning: resolveWarning({ ...base.warning, ...style?.warning }),
  };
}

export function resolveSpikeTrapStyle(style?: SpikeTrapStyle): ResolvedSpikeTrapStyle {
  const base = findPreset(SPIKE_PRESETS, style?.preset)?.style ?? SPIKE_PRESETS[0].style;
  const baseSpikes = base.spikes ?? {};
  const spikes = style?.spikes ?? {};
  const shapes = SPIKE_SHAPES.map(([id]) => id);
  return {
    plate: resolveSurface({ ...base.plate, ...style?.plate }, '#2a2f38'),
    rim: {
      ...resolveSurface({ ...base.rim, ...style?.rim }, '#b3703a'),
      width: Math.max(0, finite(style?.rim?.width, finite(base.rim?.width, 24))),
      height: Math.max(0, finite(style?.rim?.height, finite(base.rim?.height, 8))),
    },
    spikes: {
      ...resolveSurface({ ...baseSpikes, ...spikes }, '#c8d0dc'),
      shape: enumValue(spikes.shape, shapes, enumValue(baseSpikes.shape, shapes, 'cone')),
      radius: Math.max(8, finite(spikes.radius, finite(baseSpikes.radius, 140))),
      height: Math.max(20, finite(spikes.height, finite(baseSpikes.height, 170))),
      gap: Math.max(8, finite(spikes.gap, finite(baseSpikes.gap, 100))),
    },
    warning: resolveWarning({ ...base.warning, ...style?.warning }),
  };
}

export function resolveFirePitStyle(style?: FirePitStyle): ResolvedFirePitStyle {
  const base = findPreset(FIRE_PIT_PRESETS, style?.preset)?.style ?? FIRE_PIT_PRESETS[0].style;
  const baseSurface = base.surface ?? {};
  const baseRim = base.rim ?? {};
  const baseDetail = base.detail ?? {};
  const surfaceStyle = style?.surface ?? {};
  const rimStyle = style?.rim ?? {};
  const detailStyle = style?.detail ?? {};
  const rimTypes = FIRE_PIT_RIMS.map(([id]) => id);
  const rimType = enumValue(rimStyle.type, rimTypes, enumValue(baseRim.type, rimTypes, 'steel'));
  // Turning a rim back on after a rimless preset gives it a usable default size.
  const rimWasOff = enumValue(baseRim.type, rimTypes, 'steel') === 'none' && rimType !== 'none';
  const baseRimWidth = finite(baseRim.width, 55);
  const baseRimHeight = finite(baseRim.height, 26);
  return {
    shape: enumValue(style?.shape, FIRE_PIT_SHAPES.map(([id]) => id), enumValue(base.shape, FIRE_PIT_SHAPES.map(([id]) => id), 'circle')),
    surface: {
      ...resolveSurface({ ...baseSurface, ...surfaceStyle }, '#15181d', 300),
      type: enumValue(surfaceStyle.type, FIRE_PIT_SURFACES.map(([id]) => id), enumValue(baseSurface.type, FIRE_PIT_SURFACES.map(([id]) => id), 'grate')),
      glow: color(surfaceStyle.glow, color(baseSurface.glow, '#ff7a1a')),
    },
    rim: {
      ...resolveSurface({ ...baseRim, ...rimStyle }, '#5a6270', 200),
      type: rimType,
      width: Math.max(0, finite(rimStyle.width, rimWasOff && baseRimWidth <= 0 ? 55 : baseRimWidth)),
      height: Math.max(0, finite(rimStyle.height, rimWasOff && baseRimHeight <= 0 ? 26 : baseRimHeight)),
    },
    detail: {
      bars: typeof detailStyle.bars === 'boolean' ? detailStyle.bars : (baseDetail.bars ?? true),
      barColor: color(detailStyle.barColor, color(baseDetail.barColor, '#3b424c')),
      vents: Math.max(0, Math.min(48, Math.round(finite(detailStyle.vents, finite(baseDetail.vents, 0))))),
      ventColor: color(detailStyle.ventColor, color(baseDetail.ventColor, '#2a2f38')),
      embers: typeof detailStyle.embers === 'boolean' ? detailStyle.embers : (baseDetail.embers ?? true),
      emberColor: color(detailStyle.emberColor, color(baseDetail.emberColor, '#ff7a1a')),
    },
    rotation: finite(style?.rotation, finite(base.rotation, 0)),
  };
}

export function defaultPitStyle(): PitStyle {
  return clone({ ...PIT_PRESETS[0].style, preset: PIT_PRESETS[0].id });
}

export function defaultSpikeTrapStyle(): SpikeTrapStyle {
  return clone({ ...SPIKE_PRESETS[0].style, preset: SPIKE_PRESETS[0].id });
}

export function defaultFirePitStyle(): FirePitStyle {
  return clone({ ...FIRE_PIT_PRESETS[0].style, preset: FIRE_PIT_PRESETS[0].id });
}

export function pitPreset(id: string): PitStyle {
  const preset = findPreset(PIT_PRESETS, id) ?? PIT_PRESETS[0];
  return clone({ ...preset.style, preset: preset.id });
}

export function spikeTrapPreset(id: string): SpikeTrapStyle {
  const preset = findPreset(SPIKE_PRESETS, id) ?? SPIKE_PRESETS[0];
  return clone({ ...preset.style, preset: preset.id });
}

export function firePitPreset(id: string): FirePitStyle {
  const preset = findPreset(FIRE_PIT_PRESETS, id) ?? FIRE_PIT_PRESETS[0];
  return clone({ ...preset.style, preset: preset.id });
}

/** A regular polygon for a fire pit, in map-local world units (all fit a radius circle). */
export function firePitShapePoints(shape: FirePitShape | undefined, radius: number): [number, number][] {
  const r = Math.max(0.001, radius);
  const count = shape === 'square' ? 4 : shape === 'hexagon' ? 6 : shape === 'octagon' ? 8 : 48;
  const start = shape === 'circle' || !shape ? 0 : -Math.PI / 2 + Math.PI / count;
  return Array.from({ length: count }, (_, i) => {
    const a = start + (i * Math.PI * 2) / count;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
}

/** Point-in-polygon for the fire pit's collision mask. */
export function pointInPolygon(points: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}
