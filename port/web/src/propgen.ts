// Word-to-shape helper for the prop builder.
//
// The builder makes a prop from 3D points: points on one plane give an outline, which a depth
// extrudes into a flat solid, while points spread in space wrap into a ball or a drum. Typing
// a few words is often quicker than clicking every corner, so this turns a short description
// ("big red star", "blue ball", "tall grey wall") into points and a depth the builder can show
// and the user can edit.
// It is a plain word matcher: no network, no model, and every result is a normal editable
// prop, so a wrong guess costs one undo.

export interface GeneratedProp {
  /** A slug made from the description, used as the prop's name. */
  name: string;
  /** What was built, for the builder's status line ("star", "wall"). */
  shape: string;
  width: number;
  height: number;
  /** How deep the solid is: the outline is copied to each side of the pane. */
  depth: number;
  color: number;
  /** Points in world units: centred on x and z, base on y = 0, pane facing +z. */
  points: [number, number, number][];
}

type ShapeId =
  | 'rectangle'
  | 'circle'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'pyramid'
  | 'triangle'
  | 'rightTriangle'
  | 'star'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'octagon'
  | 'arch'
  | 'dome';

const COLORS: Record<string, number> = {
  red: 0xd23f2f,
  crimson: 0xc0392b,
  orange: 0xe07a2a,
  amber: 0xd9972a,
  yellow: 0xe8c33a,
  gold: 0xd4a01f,
  green: 0x3f9a4a,
  lime: 0x8fd14f,
  teal: 0x2a9d8f,
  cyan: 0x35c6d6,
  blue: 0x2f6fd0,
  navy: 0x263a63,
  purple: 0x8a4fd0,
  violet: 0x7b52c9,
  pink: 0xe0569b,
  magenta: 0xc03a8a,
  brown: 0x8a5a34,
  tan: 0xc0a077,
  sand: 0xd6c18c,
  cream: 0xe8e0c8,
  white: 0xe8e8e8,
  grey: 0x8b9096,
  gray: 0x8b9096,
  silver: 0xb8bcc2,
  steel: 0x7c8794,
  black: 0x2b2f36,
  rust: 0x8a5230,
  copper: 0xb06a3b,
  bronze: 0x9a7434,
};

/** Shapes in the order they are checked, so "cone" is a triangle, not a circle. */
const SHAPES: { id: ShapeId; label: string; words: string[] }[] = [
  { id: 'star', label: 'star', words: ['star', 'asterisk', 'sparkle'] },
  { id: 'diamond', label: 'diamond', words: ['diamond', 'rhombus', 'kite', 'gem', 'crystal', 'shard'] },
  { id: 'arch', label: 'arch', words: ['arch', 'archway', 'gateway', 'portal', 'tunnel', 'rainbow'] },
  { id: 'dome', label: 'dome', words: ['dome', 'semicircle', 'semicircular', 'hump', 'halfmoon', 'hill', 'mound'] },
  { id: 'sphere', label: 'sphere', words: ['sphere', 'spherical', 'ball', 'orb', 'globe', 'planet', 'moon', 'marble', 'bubble', 'bead'] },
  {
    id: 'cylinder',
    label: 'cylinder',
    words: [
      'cylinder', 'cylindrical', 'barrel', 'drum', 'can', 'pipe', 'tube', 'column', 'pillar',
      'log', 'trunk', 'tank', 'roller', 'wheel', 'tyre', 'coin', 'ring', 'hoop', 'bumper',
    ],
  },
  { id: 'cone', label: 'cone', words: ['cone', 'spike', 'spire', 'funnel', 'horn'] },
  { id: 'pyramid', label: 'pyramid', words: ['pyramid'] },
  { id: 'octagon', label: 'octagon', words: ['octagon', 'octagonal'] },
  { id: 'hexagon', label: 'hexagon', words: ['hexagon', 'hexagonal', 'hex', 'nut', 'bolt'] },
  { id: 'pentagon', label: 'pentagon', words: ['pentagon', 'pentagonal'] },
  { id: 'rightTriangle', label: 'ramp', words: ['ramp', 'slope', 'wedge', 'skijump', 'wedge'] },
  { id: 'triangle', label: 'triangle', words: ['triangle', 'triangular', 'roof', 'tent'] },
  { id: 'circle', label: 'circle', words: ['circle', 'circular', 'round', 'disc', 'disk'] },
  {
    id: 'rectangle',
    label: 'wall',
    words: [
      'wall', 'fence', 'panel', 'plate', 'sign', 'board', 'screen', 'billboard', 'plank',
      'beam', 'sheet', 'door', 'window', 'gate',
    ],
  },
  {
    id: 'rectangle',
    label: 'box',
    words: ['box', 'cube', 'block', 'crate', 'brick', 'slab', 'rectangle', 'rectangular', 'frame', 'bar', 'pad', 'platform', 'table'],
  },
];

const TALL_WORDS = ['tall', 'high'];
const BIG_WORDS = ['huge', 'giant', 'massive', 'large', 'big'];
const SHORT_WORDS = ['short', 'low', 'stubby', 'squat'];
const WIDE_WORDS = ['wide', 'long', 'broad'];
const THIN_WORDS = ['thin', 'narrow', 'slim', 'slight'];
const SMALL_WORDS = ['small', 'tiny', 'little', 'mini'];
const FLAT_WORDS = ['flat', 'shallow'];
const THICK_WORDS = ['thick', 'deep', 'chunky', 'solid', 'fat'];

const clampSize = (v: number) => Math.max(60, Math.min(8000, v));

/** A point on an ellipse, for circles, arcs and regular polygons. */
const ellipse = (cx: number, cy: number, rx: number, ry: number, angle: number): [number, number] => [
  cx + Math.cos(angle) * rx,
  cy + Math.sin(angle) * ry,
];

/** The outline of a shape, in its own flat (u, v) space with its base on v = 0. */
function outline(shape: ShapeId, width: number, height: number): [number, number][] {
  const halfW = width / 2;
  switch (shape) {
    case 'circle': {
      const points: [number, number][] = [];
      const steps = 24;
      for (let i = 0; i < steps; i++) {
        points.push(ellipse(0, height / 2, halfW, height / 2, (i / steps) * Math.PI * 2 - Math.PI / 2));
      }
      return points;
    }
    case 'triangle':
      return [
        [-halfW, 0],
        [halfW, 0],
        [0, height],
      ];
    case 'rightTriangle':
      return [
        [-halfW, 0],
        [halfW, 0],
        [-halfW, height],
      ];
    case 'star': {
      const points: [number, number][] = [];
      const arms = 5;
      for (let i = 0; i < arms * 2; i++) {
        const angle = (i / (arms * 2)) * Math.PI * 2 - Math.PI / 2;
        const scale = i % 2 === 0 ? 1 : 0.45;
        points.push(ellipse(0, height / 2, halfW * scale, (height / 2) * scale, angle));
      }
      return points;
    }
    case 'diamond':
      return [
        [0, 0],
        [halfW, height / 2],
        [0, height],
        [-halfW, height / 2],
      ];
    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      const sides = shape === 'pentagon' ? 5 : shape === 'hexagon' ? 6 : 8;
      const points: [number, number][] = [];
      for (let i = 0; i < sides; i++) {
        const angle = (i / sides) * Math.PI * 2 - Math.PI / 2 + Math.PI / sides;
        points.push(ellipse(0, height / 2, halfW, height / 2, angle));
      }
      return points;
    }
    case 'arch': {
      const base = Math.min(height * 0.35, height - halfW * 0.6);
      const points: [number, number][] = [
        [-halfW, 0],
        [halfW, 0],
        [halfW, Math.max(0, base)],
      ];
      const steps = 12;
      for (let i = 1; i < steps; i++) {
        points.push(ellipse(0, Math.max(0, base), halfW, halfW, (i / steps) * Math.PI));
      }
      points.push([-halfW, Math.max(0, base)]);
      return points;
    }
    case 'dome': {
      const points: [number, number][] = [
        [-halfW, 0],
        [halfW, 0],
      ];
      const steps = 14;
      for (let i = 1; i < steps; i++) {
        points.push(ellipse(0, 0, halfW, height, Math.PI - (i / steps) * Math.PI));
      }
      return points;
    }
    case 'rectangle':
    default:
      return [
        [-halfW, 0],
        [halfW, 0],
        [halfW, height],
        [-halfW, height],
      ];
  }
}

/** Split a description into lowercase words, with simple plurals folded to one word. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

const TAU = Math.PI * 2;

/** Points around a ring at height y, centred on x = 0 and z = 0. */
function ringPoints(y: number, rx: number, rz: number, segments: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    out.push([Math.cos(a) * rx, y, Math.sin(a) * rz]);
  }
  return out;
}

/** Points over a ball's surface, or over its top half for a dome. */
function spherePoints(rx: number, ry: number, centreY: number, half: boolean): [number, number, number][] {
  const out: [number, number, number][] = [];
  const rings = 8;
  const segments = 16;
  for (let r = 0; r <= rings; r++) {
    const phi = half ? (r / rings) * (Math.PI / 2) : -Math.PI / 2 + (r / rings) * Math.PI;
    const y = centreY + Math.sin(phi) * ry;
    const scale = Math.cos(phi);
    if (scale < 1e-4) {
      out.push([0, y, 0]);
      continue;
    }
    for (const p of ringPoints(y, rx * scale, rx * scale, segments)) out.push(p);
  }
  return out;
}

/**
 * Points in 3D space for the shapes that are a solid on their own: a ball, a drum, a cone, a
 * pyramid, a gem or a dome. The builder wraps these points like a shell, so each one can be
 * dragged in any direction. Shapes that are a flat outline get no points here; they use the
 * outline and a depth instead.
 */
function solidPoints(shape: ShapeId, width: number, height: number): [number, number, number][] | null {
  const rx = width / 2;
  switch (shape) {
    case 'sphere':
      return spherePoints(rx, height / 2, height / 2, false);
    case 'dome':
      return spherePoints(rx, height, 0, true);
    case 'cylinder':
      return [...ringPoints(0, rx, rx, 20), ...ringPoints(height, rx, rx, 20)];
    case 'cone':
      return [...ringPoints(0, rx, rx, 20), [0, height, 0]];
    case 'pyramid':
      return [
        [-rx, 0, -rx], [rx, 0, -rx], [rx, 0, rx], [-rx, 0, rx],
        [0, height, 0],
      ];
    case 'diamond':
      return [
        [0, 0, 0], [0, height, 0],
        [rx, height / 2, 0], [0, height / 2, rx], [-rx, height / 2, 0], [0, height / 2, -rx],
      ];
    default:
      return null;
  }
}

/**
 * How deep each shape is, before the size words: a box is as deep as it is wide, a wall is
 * a thin slab, and a star is a shallow block so its points stay readable.
 */
function depthFor(shape: ShapeId, width: number, height: number): number {
  switch (shape) {
    case 'circle':
    case 'dome':
    case 'sphere':
    case 'cylinder':
    case 'cone':
    case 'pyramid':
      return width;
    case 'triangle':
    case 'rightTriangle':
    case 'diamond':
      return width * 0.9;
    case 'star':
      return Math.min(width, height) * 0.4;
    case 'arch':
      return width * 0.35;
    case 'pentagon':
    case 'hexagon':
    case 'octagon':
      return width * 0.6;
    case 'rectangle':
    default:
      // A tall, narrow panel (a wall, a sign) stays thin; a box is as deep as it is wide.
      return height > width * 1.4 ? width * 0.35 : Math.min(width, height);
  }
}

/**
 * Turn a description into a prop. Unknown words are ignored, and a description with no
 * shape word (or no words at all) gives a plain square, so the builder always has something
 * to show.
 */
export function generatePropFromText(text: string): GeneratedProp {
  const raw = (text ?? '').trim().toLowerCase();
  const tokens = words(raw);
  const has = (list: string[]) => list.some((w) => tokens.includes(w));

  let shape: ShapeId = 'rectangle';
  let shapeLabel = 'box';
  for (const entry of SHAPES) {
    if (has(entry.words)) {
      shape = entry.id;
      shapeLabel = entry.label;
      break;
    }
  }

  let width = 900;
  let height = 900;
  let sized = false;
  const pair = raw.match(/(\d{2,5})\s*(?:x|by)\s*(\d{2,5})/);
  if (pair) {
    width = clampSize(Number(pair[1]));
    height = clampSize(Number(pair[2]));
    sized = true;
  } else {
    const number = raw.match(/\b(\d{2,5})\b/);
    if (number) {
      width = clampSize(Number(number[1]));
      height = width;
      sized = true;
    }
  }

  // A wall, sign or door reads better wide than square.
  if (!sized && shape === 'rectangle' && has(['wall', 'fence', 'panel', 'plate', 'sign', 'board', 'screen', 'billboard', 'sheet', 'door', 'window', 'gate'])) {
    width = 1400;
    height = 780;
  }

  if (has(WIDE_WORDS)) width *= 1.8;
  if (has(TALL_WORDS)) height *= 1.8;
  if (has(BIG_WORDS)) {
    width *= 1.8;
    height *= 1.8;
  }
  if (has(SHORT_WORDS)) height *= 0.6;
  if (has(THIN_WORDS)) width *= 0.45;
  if (has(FLAT_WORDS)) height *= 0.35;
  if (has(SMALL_WORDS)) {
    width *= 0.5;
    height *= 0.5;
  }
  width = clampSize(width);
  height = clampSize(height);

  let color = 0x8899aa;
  for (const token of tokens) {
    if (COLORS[token] !== undefined) {
      color = COLORS[token];
      break;
    }
  }

  let depth = depthFor(shape, width, height);
  // A wall, fence, sign or door is a panel, whatever its height, so it stays thin.
  if (shape === 'rectangle' && shapeLabel === 'wall') depth = 70;
  if (has(THICK_WORDS)) depth *= 1.8;
  if (has(THIN_WORDS)) depth *= 0.3;
  if (has(FLAT_WORDS)) depth *= 0.35;
  depth = clampSize(depth);

  const slug = tokens.join('-').slice(0, 32).replace(/-+$/, '') || 'custom-prop';
  // A solid shape brings its own 3D points; the rest use the outline and the depth.
  const points: [number, number, number][] =
    solidPoints(shape, width, height) ?? outline(shape, width, height).map(([u, v]) => [u, v, 0]);
  return { name: slug, shape: shapeLabel, width, height, depth, color, points };
}
