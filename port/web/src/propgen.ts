// Word-to-shape helper for the prop builder.
//
// The builder makes a prop from 3D points: points on one plane give an outline, which a depth
// extrudes into a flat solid, while points spread in space wrap into a ball or a drum. Typing
// a few words is often quicker than clicking every corner, so this turns a short description
// ("big red star", "ruined stone tower", "8 sided pillar", "blue ball") into points and a
// depth the builder can show and the user can edit.
// It is a plain word matcher: no network, no model, and every result is a normal editable
// prop, so a wrong guess costs one undo.
//
// The description is read in this order:
//   numbers   "1200x400" or "1200x400x300" set width, height and depth
//   sides     "8 sided", "six-sided" makes a regular polygon with that many sides
//   letters   "L shaped", "u-shaped" makes that letter
//   shape     the first shape word wins ("star", "barrel", "tower", "gear" ...)
//   style     "ruined", "broken", "rough" give the outline a rough edge
//   size      "big", "tall", "wide", "thin", "flat", "small" and "three crates"
//   colour    a colour word ("red"), else a material word ("stone", "wood", "metal")

/** One piece of a prop that is made of several pieces, like a dish on its pole. */
export interface GeneratedPart {
  label: string;
  color: number;
  points: [number, number, number][];
  depth?: number;
}

export interface GeneratedProp {
  /** A slug made from the description, used as the prop's name. */
  name: string;
  /** What was built, for the builder's status line ("star", "wall", "8-sided"). */
  shape: string;
  width: number;
  height: number;
  /** How deep the solid is: the outline is copied to each side of the pane. */
  depth: number;
  color: number;
  /** Points in world units: centred on x and z, base on y = 0. Flat ones face +z. */
  points: [number, number, number][];
  /** Several pieces (a dish, a post and a base), used instead of points when present. */
  parts?: GeneratedPart[];
}

type ShapeId =
  | 'rectangle'
  | 'circle'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'pyramid'
  | 'capsule'
  | 'rocket'
  | 'triangle'
  | 'rightTriangle'
  | 'star'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'octagon'
  | 'arch'
  | 'dome'
  | 'cross'
  | 'gear'
  | 'shield'
  | 'arrow'
  | 'stairs'
  | 'tower'
  | 'house'
  | 'lshape'
  | 'ushape'
  | 'tshape';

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
  emerald: 0x2e8b57,
  ruby: 0xa61b31,
  sapphire: 0x2b62c9,
  turquoise: 0x2f9d9a,
  jade: 0x3f9a6a,
  ivory: 0xf0ead2,
  pearl: 0xf2eee2,
  charcoal: 0x3a3e44,
  maroon: 0x6d2430,
  olive: 0x6d7530,
  beige: 0xd8c9a8,
  indigo: 0x3b3f8f,
};

/** A material word gives a colour when the description has no colour word. */
const MATERIALS: Record<string, number> = {
  wood: 0x8a5a34,
  wooden: 0x8a5a34,
  timber: 0x7d5228,
  oak: 0x7f5a33,
  pine: 0xa9854f,
  metal: 0x8a939c,
  iron: 0x5a6168,
  brass: 0xb08d3f,
  chrome: 0xc6ccd2,
  aluminium: 0xa9b0b8,
  aluminum: 0xa9b0b8,
  concrete: 0x9aa0a6,
  cement: 0x8f959b,
  stone: 0x8d8a84,
  rock: 0x7b776f,
  granite: 0x8b8781,
  marble: 0xd9d6cf,
  brick: 0x9c4b3a,
  rusty: 0x8a5230,
  moss: 0x5f7a45,
  mossy: 0x5f7a45,
  grass: 0x4f7a3a,
  ice: 0xbfe6f2,
  glass: 0xa8cfe0,
  neon: 0x54ffd5,
  lava: 0xff5a1e,
  cardboard: 0xb08a58,
  paper: 0xe8e0c8,
  plastic: 0x4f7fbf,
  rubber: 0x2f333a,
  fabric: 0x9c6b8a,
  canvas: 0xb5a27a,
  dirt: 0x5c4a35,
  mud: 0x4f3d2b,
  snow: 0xeeeee8,
};

/** Shapes in the order they are checked, so "cone" is a cone, not a circle. */
const SHAPES: { id: ShapeId; label: string; words: string[] }[] = [
  { id: 'star', label: 'star', words: ['star', 'asterisk', 'sparkle'] },
  { id: 'diamond', label: 'gem', words: ['diamond', 'rhombus', 'kite', 'gem', 'crystal', 'shard', 'jewel'] },
  { id: 'arch', label: 'arch', words: ['arch', 'archway', 'gateway', 'portal', 'tunnel', 'rainbow', 'bridge'] },
  { id: 'dome', label: 'dome', words: ['dome', 'semicircle', 'semicircular', 'hump', 'halfmoon', 'hill', 'mound', 'igloo'] },
  { id: 'sphere', label: 'sphere', words: ['sphere', 'spherical', 'ball', 'orb', 'globe', 'planet', 'moon', 'marble', 'bubble', 'bead'] },
  {
    id: 'cylinder',
    label: 'cylinder',
    words: [
      'cylinder', 'cylindrical', 'barrel', 'drum', 'can', 'pipe', 'tube', 'column', 'pillar',
      'log', 'trunk', 'tank', 'roller', 'wheel', 'tyre', 'tire', 'coin', 'ring', 'hoop',
      'bumper', 'spool', 'reel',
    ],
  },
  { id: 'cone', label: 'cone', words: ['cone', 'spike', 'spire', 'funnel', 'horn'] },
  { id: 'pyramid', label: 'pyramid', words: ['pyramid'] },
  { id: 'capsule', label: 'capsule', words: ['capsule', 'pill', 'lozenge', 'tablet', 'bullet'] },
  { id: 'rocket', label: 'rocket', words: ['rocket', 'missile', 'torpedo', 'spaceship', 'shuttle', 'dart'] },
  { id: 'gear', label: 'gear', words: ['gear', 'cog', 'sprocket', 'cogwheel'] },
  { id: 'cross', label: 'cross', words: ['cross', 'plus', 'crucifix', 'intersection'] },
  { id: 'shield', label: 'shield', words: ['shield', 'badge', 'crest', 'emblem'] },
  { id: 'arrow', label: 'arrow', words: ['arrow', 'pointer', 'chevron'] },
  { id: 'stairs', label: 'stairs', words: ['stair', 'staircase', 'stairway', 'step'] },
  { id: 'tower', label: 'tower', words: ['tower', 'silo', 'castle', 'turret', 'lighthouse', 'chimney', 'minaret', 'bunker'] },
  { id: 'house', label: 'house', words: ['house', 'home', 'cabin', 'hut', 'shed', 'barn', 'building', 'cottage', 'kiosk'] },
  { id: 'octagon', label: 'octagon', words: ['octagon', 'octagonal'] },
  { id: 'hexagon', label: 'hexagon', words: ['hexagon', 'hexagonal', 'hex', 'nut', 'bolt'] },
  { id: 'pentagon', label: 'pentagon', words: ['pentagon', 'pentagonal'] },
  { id: 'rightTriangle', label: 'ramp', words: ['ramp', 'slope', 'wedge', 'skijump'] },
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
    words: ['box', 'cube', 'block', 'crate', 'slab', 'rectangle', 'rectangular', 'frame', 'bar', 'pad', 'platform', 'table'],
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
/** A rough outline, for old, broken and natural things. */
const ROUGH_WORDS = ['ruined', 'ruin', 'broken', 'cracked', 'crumbling', 'jagged', 'rough', 'chipped', 'old', 'ancient', 'damaged'];

/** Number words that make a stack of a box-shaped prop. */
const COUNTS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, dozen: 12,
};

const NUMBER_WORDS: Record<string, number> = {
  three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, sixteen: 16, twenty: 20,
  twentyfour: 24,
};

const clampSize = (v: number) => Math.max(60, Math.min(8000, v));

/** A point on an ellipse, for circles, arcs and regular polygons. */
const ellipse = (cx: number, cy: number, rx: number, ry: number, angle: number): [number, number] => [
  cx + Math.cos(angle) * rx,
  cy + Math.sin(angle) * ry,
];

/** Points in the order a solid wants them: anticlockwise, so faces point outwards. */
function toCcw(points: [number, number][]): [number, number][] {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area < 0 ? points.slice().reverse() : points;
}

/** A regular polygon with the given number of sides. */
function regularPolygon(sides: number, width: number, height: number): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2 - Math.PI / 2 + Math.PI / sides;
    points.push(ellipse(0, height / 2, width / 2, height / 2, angle));
  }
  return points;
}

/** The outline of a shape, in its own flat (u, v) space with its base on v = 0. */
function outline(shape: ShapeId, width: number, height: number): [number, number][] {
  const halfW = width / 2;
  const halfH = height / 2;
  switch (shape) {
    case 'circle': {
      const points: [number, number][] = [];
      const steps = 24;
      for (let i = 0; i < steps; i++) {
        points.push(ellipse(0, halfH, halfW, halfH, (i / steps) * Math.PI * 2 - Math.PI / 2));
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
        points.push(ellipse(0, halfH, halfW * scale, halfH * scale, angle));
      }
      return points;
    }
    case 'diamond':
      return [
        [0, 0],
        [halfW, halfH],
        [0, height],
        [-halfW, halfH],
      ];
    case 'pentagon':
    case 'hexagon':
    case 'octagon': {
      const sides = shape === 'pentagon' ? 5 : shape === 'hexagon' ? 6 : 8;
      return regularPolygon(sides, width, height);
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
    case 'cross': {
      // A plus sign: a vertical bar and a horizontal bar through its middle.
      const t = Math.min(width, height) * 0.34;
      return [
        [-t / 2, 0],
        [t / 2, 0],
        [t / 2, halfH - t / 2],
        [halfW, halfH - t / 2],
        [halfW, halfH + t / 2],
        [t / 2, halfH + t / 2],
        [t / 2, height],
        [-t / 2, height],
        [-t / 2, halfH + t / 2],
        [-halfW, halfH + t / 2],
        [-halfW, halfH - t / 2],
        [-t / 2, halfH - t / 2],
      ];
    }
    case 'gear': {
      // A toothed wheel: between 6 and 18 teeth, more for a wider gear.
      const teeth = Math.max(6, Math.min(18, Math.round(width / 90)));
      const step = (Math.PI * 2) / teeth;
      const points: [number, number][] = [];
      for (let i = 0; i < teeth; i++) {
        const start = i * step - Math.PI / 2;
        for (const [scale, at] of [[0.76, 0.05], [1, 0.22], [1, 0.45], [0.76, 0.62]] as [number, number][]) {
          points.push(ellipse(0, halfH, halfW * scale, halfH * scale, start + at * step));
        }
      }
      return points;
    }
    case 'shield':
      return [
        [0, 0],
        [halfW, halfH],
        [halfW, height],
        [-halfW, height],
        [-halfW, halfH],
      ];
    case 'arrow': {
      // An arrow that points up: a shaft with a head.
      const t = Math.min(width, height) * 0.3;
      const head = Math.min(height * 0.45, width * 0.45);
      return [
        [-t / 2, 0],
        [t / 2, 0],
        [t / 2, height - head],
        [halfW, height - head],
        [0, height],
        [-halfW, height - head],
        [-t / 2, height - head],
      ];
    }
    case 'house':
      return [
        [-halfW, 0],
        [halfW, 0],
        [halfW, height * 0.6],
        [0, height],
        [-halfW, height * 0.6],
      ];
    case 'stairs': {
      // Steps that rise from left to right.
      const steps = Math.max(3, Math.min(10, Math.round(width / 220)));
      const run = width / steps;
      const rise = height / steps;
      const points: [number, number][] = [
        [-halfW, 0],
        [halfW, 0],
      ];
      for (let k = steps - 1; k >= 0; k--) {
        const left = -halfW + k * run;
        const top = (k + 1) * rise;
        points.push([left + run, top], [left, top], [left, Math.max(0, top - rise)]);
      }
      return points;
    }
    case 'tower': {
      // A shaft on a wider base, so it reads as a tower.
      return [
        [-halfW, 0],
        [halfW, 0],
        [halfW, height * 0.12],
        [halfW * 0.72, height * 0.12],
        [halfW * 0.72, height * 0.92],
        [halfW, height * 0.92],
        [halfW, height],
        [-halfW, height],
        [-halfW, height * 0.92],
        [-halfW * 0.72, height * 0.92],
        [-halfW * 0.72, height * 0.12],
        [-halfW, height * 0.12],
      ];
    }
    case 'lshape':
      return [
        [-halfW, 0],
        [halfW, 0],
        [halfW, height * 0.4],
        [halfW - width * 0.38, height * 0.4],
        [halfW - width * 0.38, height],
        [-halfW, height],
      ];
    case 'ushape':
      return [
        [-halfW, 0],
        [-halfW, height],
        [-halfW + width * 0.3, height],
        [-halfW + width * 0.3, height * 0.35],
        [halfW - width * 0.3, height * 0.35],
        [halfW - width * 0.3, height],
        [halfW, height],
        [halfW, 0],
      ];
    case 'tshape':
      return [
        [-halfW, height * 0.7],
        [halfW, height * 0.7],
        [halfW, height],
        [-halfW, height],
        [-halfW, height * 0.7],
      ];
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
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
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

/** A drum with round ends, so it reads as a capsule or a pill. */
function capsulePoints(rx: number, height: number): [number, number, number][] {
  const r = Math.min(rx, height / 2);
  const straight = Math.max(0, height - 2 * r);
  const out: [number, number, number][] = [];
  const rings = 4;
  const segments = 16;
  for (let pass = 0; pass < 2; pass++) {
    const centre = pass === 0 ? r : r + straight;
    for (let i = 0; i <= rings; i++) {
      const phi = pass === 0
        ? -Math.PI / 2 + (i / rings) * (Math.PI / 2)
        : (i / rings) * (Math.PI / 2);
      const y = centre + Math.sin(phi) * r;
      const scale = Math.cos(phi);
      if (scale < 1e-4) {
        out.push([0, y, 0]);
        continue;
      }
      for (const p of ringPoints(y, rx * scale, rx * scale, segments)) out.push(p);
    }
  }
  return out;
}

/**
 * Points in 3D space for the shapes that are a solid on their own: a ball, a drum, a cone, a
 * pyramid, a capsule, a rocket, a gem or a dome. The builder wraps these points like a shell,
 * so each one can be dragged in any direction. Shapes that are a flat outline get no points
 * here; they use the outline and a depth instead.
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
    case 'capsule':
      return capsulePoints(rx, height);
    case 'rocket': {
      // A body, a nose and four fins at the base.
      const body = height * 0.62;
      const out: [number, number, number][] = [
        ...ringPoints(0, rx * 0.9, rx * 0.9, 12),
        ...ringPoints(body, rx, rx, 12),
        [0, height, 0],
      ];
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        out.push([Math.cos(a) * rx * 1.7, 0, Math.sin(a) * rx * 1.7]);
      }
      return out;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------- objects
//
// Some words name a thing, not a shape: a TV antenna is a dish on a pole, a table has a top
// and four legs, a tree has a trunk and leaves. Each recipe below builds that thing from a
// few pieces, so the prop looks like the description instead of a plain block.

const METAL = 0x8a939c;
const METAL_DARK = 0x4c545d;
const WOOD = 0x8a5a34;
const WOOD_DARK = 0x6d4426;
const WHITE = 0xe8e8e8;
const DARK = 0x2b2f36;
const GREEN = 0x3f9a4a;
const GLOW = 0xffe9a8;
const RED = 0xd23f2f;
const AMBER = 0xe0a52a;
const BLUE = 0x2f6fd0;
const GREY = 0xb9c0c8;

/** Eight corners of a box, with the centre at (cx, cy, cz). */
function boxAt(cx: number, cy: number, cz: number, w: number, h: number, d: number): [number, number, number][] {
  const x = w / 2, y = h / 2, z = d / 2;
  return [
    [cx - x, cy - y, cz - z], [cx + x, cy - y, cz - z], [cx + x, cy - y, cz + z], [cx - x, cy - y, cz + z],
    [cx - x, cy + y, cz - z], [cx + x, cy + y, cz - z], [cx + x, cy + y, cz + z], [cx - x, cy + y, cz + z],
  ];
}

/** A ring of points at height y. */
function ringAt(cx: number, cy: number, cz: number, r: number, segments = 16): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    out.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
  }
  return out;
}

/** A drum standing on cy. */
function cylinderAt(cx: number, cy: number, cz: number, r: number, h: number, segments = 16): [number, number, number][] {
  return [...ringAt(cx, cy, cz, r, segments), ...ringAt(cx, cy + h, cz, r, segments)];
}

/** A cone with its base on cy and its point at cy + h. */
function coneAt(cx: number, cy: number, cz: number, r: number, h: number, segments = 16): [number, number, number][] {
  return [...ringAt(cx, cy, cz, r, segments), [cx, cy + h, cz]];
}

/** A dish: a wide rim on top with a point below it. */
function funnelAt(cx: number, cy: number, cz: number, r: number, h: number, segments = 20): [number, number, number][] {
  return [...ringAt(cx, cy + h, cz, r, segments), [cx, cy, cz]];
}

/** A ball standing on cy, or its top half. */
function ballAt(cx: number, cy: number, cz: number, r: number, half = false): [number, number, number][] {
  const out: [number, number, number][] = [];
  const rings = half ? 4 : 6;
  const segments = 14;
  for (let i = 0; i <= rings; i++) {
    const phi = half ? (i / rings) * (Math.PI / 2) : -Math.PI / 2 + (i / rings) * Math.PI;
    const y = cy + Math.sin(phi) * r;
    const scale = Math.cos(phi);
    if (scale < 1e-4) {
      out.push([cx, y, cz]);
      continue;
    }
    for (const p of ringAt(cx, y, cz, r * scale, segments)) out.push(p);
  }
  return out;
}

interface Recipe {
  label: string;
  words: string[];
  build(width: number, height: number): GeneratedPart[];
}

/** Objects that are built from several pieces, checked before the plain shapes. */
const RECIPES: Recipe[] = [
  {
    label: 'TV antenna',
    words: ['antenna', 'aerial', 'dish', 'satellite', 'radar', 'transmitter', 'receiver', 'tv antenna', 'satellite dish'],
    build(w, h) {
      const mast = h * 0.66;
      return [
        { label: 'base', color: METAL_DARK, points: boxAt(0, h * 0.03, 0, w * 0.36, h * 0.06, w * 0.36) },
        { label: 'pole', color: METAL_DARK, points: cylinderAt(0, h * 0.06, 0, w * 0.05, mast) },
        { label: 'dish', color: GREY, points: funnelAt(0, mast + h * 0.06, 0, w * 0.44, w * 0.3) },
        { label: 'feed arm', color: WHITE, points: cylinderAt(0, mast + h * 0.06, 0, w * 0.03, w * 0.36) },
        { label: 'feed', color: WHITE, points: coneAt(0, mast + h * 0.36, 0, w * 0.06, w * 0.12) },
      ];
    },
  },
  {
    label: 'table',
    words: ['table', 'desk'],
    build(w, h) {
      const legH = h * 0.86;
      const dx = w * 0.4, dz = w * 0.25;
      const legs: GeneratedPart[] = [
        [-dx, -dz], [dx, -dz], [-dx, dz], [dx, dz],
      ].map(([x, z], i) => ({ label: `leg ${i + 1}`, color: WOOD_DARK, points: boxAt(x, legH / 2, z, w * 0.08, legH, w * 0.08) }));
      return [
        { label: 'top', color: WOOD, points: boxAt(0, h * 0.93, 0, w, h * 0.07, w * 0.65) },
        ...legs,
      ];
    },
  },
  {
    label: 'chair',
    words: ['chair', 'stool', 'seat'],
    build(w, h) {
      const seat = h * 0.45;
      return [
        { label: 'seat', color: WOOD, points: boxAt(0, seat, 0, w * 0.8, h * 0.08, w * 0.8) },
        { label: 'back', color: WOOD, points: boxAt(0, h * 0.72, -w * 0.36, w * 0.8, h * 0.48, w * 0.08) },
        ...[[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].map(([x, z], i) => ({
          label: `leg ${i + 1}`, color: WOOD_DARK, points: boxAt(x * w, seat / 2, z * w, w * 0.07, seat, w * 0.07),
        })),
      ];
    },
  },
  {
    label: 'bench',
    words: ['bench', 'bleacher'],
    build(w, h) {
      return [
        { label: 'seat', color: WOOD, points: boxAt(0, h * 0.5, 0, w, h * 0.1, w * 0.32) },
        { label: 'back', color: WOOD, points: boxAt(0, h * 0.8, -w * 0.14, w, h * 0.4, w * 0.07) },
        { label: 'legs', color: METAL_DARK, points: boxAt(-w * 0.4, h * 0.25, 0, w * 0.07, h * 0.5, w * 0.3) },
        { label: 'legs', color: METAL_DARK, points: boxAt(w * 0.4, h * 0.25, 0, w * 0.07, h * 0.5, w * 0.3) },
      ];
    },
  },
  {
    label: 'sofa',
    words: ['sofa', 'couch', 'armchair'],
    build(w, h) {
      return [
        { label: 'base', color: RED, points: boxAt(0, h * 0.3, 0, w, h * 0.35, w * 0.55) },
        { label: 'back', color: RED, points: boxAt(0, h * 0.62, -w * 0.22, w, h * 0.5, w * 0.14) },
        { label: 'arm', color: 0xb93a2b, points: boxAt(-w * 0.45, h * 0.5, 0, w * 0.1, h * 0.4, w * 0.55) },
        { label: 'arm', color: 0xb93a2b, points: boxAt(w * 0.45, h * 0.5, 0, w * 0.1, h * 0.4, w * 0.55) },
      ];
    },
  },
  {
    label: 'bed',
    words: ['bed'],
    build(w, h) {
      return [
        { label: 'base', color: WOOD_DARK, points: boxAt(0, h * 0.2, 0, w, h * 0.4, w * 0.62) },
        { label: 'mattress', color: WHITE, points: boxAt(0, h * 0.46, 0, w * 0.95, h * 0.14, w * 0.56) },
        { label: 'headboard', color: WOOD, points: boxAt(0, h * 0.7, -w * 0.3, w, h * 0.6, w * 0.06) },
      ];
    },
  },
  {
    label: 'lamp post',
    words: ['lamp', 'lamppost', 'streetlight', 'street light', 'lightpost', 'lamp post', 'lantern'],
    build(w, h) {
      return [
        { label: 'base', color: METAL_DARK, points: cylinderAt(0, 0, 0, w * 0.16, h * 0.05) },
        { label: 'pole', color: METAL_DARK, points: cylinderAt(0, h * 0.04, 0, w * 0.05, h * 0.78) },
        { label: 'arm', color: METAL_DARK, points: boxAt(w * 0.18, h * 0.84, 0, w * 0.4, h * 0.05, w * 0.07) },
        { label: 'lamp', color: GLOW, points: boxAt(w * 0.34, h * 0.78, 0, w * 0.22, h * 0.07, w * 0.22) },
      ];
    },
  },
  {
    label: 'tree',
    words: ['tree', 'bush', 'shrub', 'palm', 'oak'],
    build(w, h) {
      return [
        { label: 'trunk', color: WOOD_DARK, points: cylinderAt(0, 0, 0, w * 0.09, h * 0.5) },
        { label: 'leaves', color: GREEN, points: ballAt(0, h * 0.62, 0, w * 0.4) },
        { label: 'leaves', color: 0x357f3d, points: ballAt(0, h * 0.85, 0, w * 0.28) },
      ];
    },
  },
  {
    label: 'fence',
    words: ['fence', 'railing', 'guardrail', 'guard rail', 'barrier'],
    build(w, h) {
      return [
        { label: 'post', color: METAL_DARK, points: boxAt(-w * 0.46, h * 0.5, 0, w * 0.05, h, w * 0.05) },
        { label: 'post', color: METAL_DARK, points: boxAt(w * 0.46, h * 0.5, 0, w * 0.05, h, w * 0.05) },
        { label: 'rail', color: METAL, points: boxAt(0, h * 0.78, 0, w, h * 0.07, w * 0.04) },
        { label: 'rail', color: METAL, points: boxAt(0, h * 0.42, 0, w, h * 0.07, w * 0.04) },
      ];
    },
  },
  {
    label: 'sign post',
    words: ['signpost', 'sign post', 'billboard', 'noticeboard'],
    build(w, h) {
      return [
        { label: 'post', color: METAL_DARK, points: boxAt(0, h * 0.45, 0, w * 0.05, h * 0.9, w * 0.05) },
        { label: 'sign', color: BLUE, points: boxAt(0, h * 0.75, 0, w * 0.8, h * 0.3, w * 0.05) },
      ];
    },
  },
  {
    label: 'traffic light',
    words: ['trafficlight', 'traffic light', 'signal'],
    build(w, h) {
      const top = h * 0.92;
      return [
        { label: 'pole', color: METAL_DARK, points: cylinderAt(0, 0, 0, w * 0.05, h * 0.7) },
        { label: 'housing', color: DARK, points: boxAt(0, h * 0.74, 0, w * 0.26, h * 0.36, w * 0.18) },
        { label: 'red', color: RED, points: boxAt(0, top - h * 0.04, w * 0.1, w * 0.13, h * 0.09, w * 0.03) },
        { label: 'amber', color: AMBER, points: boxAt(0, top - h * 0.15, w * 0.1, w * 0.13, h * 0.09, w * 0.03) },
        { label: 'green', color: 0x3f9a4a, points: boxAt(0, top - h * 0.26, w * 0.1, w * 0.13, h * 0.09, w * 0.03) },
      ];
    },
  },
  {
    label: 'barrel',
    words: ['barrel', 'drum', 'keg', 'cask'],
    build(w, h) {
      return [
        { label: 'body', color: 0x8a5230, points: cylinderAt(0, 0, 0, w * 0.4, h) },
        { label: 'ring', color: 0x5a5f66, points: cylinderAt(0, h * 0.22, 0, w * 0.42, h * 0.06) },
        { label: 'ring', color: 0x5a5f66, points: cylinderAt(0, h * 0.72, 0, w * 0.42, h * 0.06) },
      ];
    },
  },
  {
    label: 'crate stack',
    words: ['stack', 'pile', 'crate stack'],
    build(w, h) {
      const s = w * 0.45;
      return [
        { label: 'crate', color: WOOD, points: boxAt(-s * 0.55, s / 2, 0, s, s, s) },
        { label: 'crate', color: WOOD_DARK, points: boxAt(s * 0.55, s / 2, 0, s, s, s) },
        { label: 'crate', color: WOOD, points: boxAt(0, s + s / 2, 0, s, s, s) },
      ];
    },
  },
  {
    label: 'monitor',
    words: ['monitor', 'television', 'screen', 'computer', 'terminal'],
    build(w, h) {
      return [
        { label: 'screen', color: DARK, points: boxAt(0, h * 0.62, 0, w * 0.9, h * 0.55, w * 0.1) },
        { label: 'glass', color: 0x2f6fd0, points: boxAt(0, h * 0.62, w * 0.06, w * 0.78, h * 0.44, w * 0.03) },
        { label: 'stand', color: METAL_DARK, points: boxAt(0, h * 0.2, 0, w * 0.1, h * 0.25, w * 0.1) },
        { label: 'base', color: METAL_DARK, points: boxAt(0, h * 0.04, 0, w * 0.45, h * 0.05, w * 0.3) },
      ];
    },
  },
  {
    label: 'goal',
    words: ['goal', 'goalpost'],
    build(w, h) {
      return [
        { label: 'post', color: WHITE, points: boxAt(-w * 0.48, h * 0.42, 0, w * 0.05, h * 0.85, w * 0.05) },
        { label: 'post', color: WHITE, points: boxAt(w * 0.48, h * 0.42, 0, w * 0.05, h * 0.85, w * 0.05) },
        { label: 'crossbar', color: WHITE, points: boxAt(0, h * 0.84, 0, w, h * 0.05, w * 0.05) },
        { label: 'net', color: 0xdfe6ea, points: boxAt(0, h * 0.42, -w * 0.22, w, h * 0.84, w * 0.02) },
      ];
    },
  },
  {
    label: 'traffic cone',
    words: ['trafficcone', 'traffic cone', 'marker'],
    build(w, h) {
      return [
        { label: 'base', color: 0xd85a1f, points: boxAt(0, h * 0.02, 0, w * 0.8, h * 0.05, w * 0.8) },
        { label: 'cone', color: 0xe07a2a, points: coneAt(0, h * 0.05, 0, w * 0.32, h * 0.9) },
        { label: 'band', color: WHITE, points: cylinderAt(0, h * 0.4, 0, w * 0.2, h * 0.08) },
      ];
    },
  },
  {
    label: 'bridge',
    words: ['bridge', 'overpass', 'walkway'],
    build(w, h) {
      return [
        { label: 'deck', color: 0x9aa0a6, points: boxAt(0, h * 0.45, 0, w, h * 0.1, w * 0.5) },
        { label: 'rail', color: METAL, points: boxAt(0, h * 0.7, -w * 0.22, w, h * 0.06, w * 0.05) },
        { label: 'rail', color: METAL, points: boxAt(0, h * 0.7, w * 0.22, w, h * 0.06, w * 0.05) },
        { label: 'post', color: METAL_DARK, points: boxAt(-w * 0.4, h * 0.2, 0, w * 0.06, h * 0.4, w * 0.5) },
        { label: 'post', color: METAL_DARK, points: boxAt(w * 0.4, h * 0.2, 0, w * 0.06, h * 0.4, w * 0.5) },
      ];
    },
  },
  {
    label: 'robot',
    words: ['robot', 'android', 'droid', 'mech'],
    build(w, h) {
      return [
        { label: 'legs', color: METAL_DARK, points: boxAt(-w * 0.13, h * 0.14, 0, w * 0.14, h * 0.28, w * 0.16) },
        { label: 'legs', color: METAL_DARK, points: boxAt(w * 0.13, h * 0.14, 0, w * 0.14, h * 0.28, w * 0.16) },
        { label: 'body', color: METAL, points: boxAt(0, h * 0.45, 0, w * 0.5, h * 0.34, w * 0.34) },
        { label: 'arm', color: METAL_DARK, points: boxAt(-w * 0.33, h * 0.45, 0, w * 0.12, h * 0.3, w * 0.12) },
        { label: 'arm', color: METAL_DARK, points: boxAt(w * 0.33, h * 0.45, 0, w * 0.12, h * 0.3, w * 0.12) },
        { label: 'head', color: 0xb9c0c8, points: boxAt(0, h * 0.72, 0, w * 0.34, h * 0.2, w * 0.28) },
        { label: 'eyes', color: RED, points: boxAt(-w * 0.07, h * 0.74, w * 0.15, w * 0.07, h * 0.05, w * 0.02) },
        { label: 'eyes', color: RED, points: boxAt(w * 0.07, h * 0.74, w * 0.15, w * 0.07, h * 0.05, w * 0.02) },
        { label: 'aerial', color: METAL_DARK, points: coneAt(0, h * 0.82, 0, w * 0.04, h * 0.1) },
      ];
    },
  },
];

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
    case 'capsule':
    case 'rocket':
      return width;
    case 'triangle':
    case 'rightTriangle':
    case 'diamond':
      return width * 0.9;
    case 'star':
      return Math.min(width, height) * 0.4;
    case 'arch':
    case 'house':
      return width * 0.35;
    case 'cross':
    case 'gear':
    case 'shield':
    case 'arrow':
    case 'tower':
    case 'lshape':
    case 'ushape':
    case 'tshape':
      return Math.min(width, height) * 0.35;
    case 'stairs':
      return width * 0.5;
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

/** Pull outline corners a little off line, for a ruined or rough look. */
function roughen(points: [number, number][], amount: number, seed: number): [number, number][] {
  return points.map(([u, v], i) => {
    const a = ((seed * 9301 + i * 49297) % 233280) / 233280;
    const b = ((seed * 49297 + i * 9301) % 233280) / 233280;
    return [u + (a - 0.5) * amount, Math.max(0, v + (b - 0.5) * amount)];
  });
}

/** "8 sided", "six-sided" or "sides: 8" tells how many sides a regular polygon has. */
function sideCount(raw: string): number | null {
  const match = raw.match(/(\d{1,2}|[a-z]+)\s*[- ]?\s*sided\b/) ?? raw.match(/\b(\d{1,2})\s*sides?\b/);
  if (!match) return null;
  const word = match[1];
  const n = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word];
  if (!n || n < 3) return null;
  return Math.max(3, Math.min(24, n));
}

/**
 * Turn a description into a prop. Unknown words are ignored, and a description with no
 * shape word (or no words at all) gives a plain box, so the builder always has something
 * to show.
 */
export function generatePropFromText(text: string): GeneratedProp {
  const raw = (text ?? '').trim().toLowerCase();
  const tokens = words(raw);
  const has = (list: string[]) => list.some((w) => tokens.includes(w));
  // The shape is named before "with", "made of" and the like: "crate with spikes" is a
  // crate, not a spike.
  const shapeTokens = words(raw.split(/\b(?:with|made of|covered in|having|plus)\b/)[0]);
  const hasShape = (list: string[]) => list.some((w) => shapeTokens.includes(w));
  // A word pair may name one thing: "traffic light", "crate stack".
  const phrase = ` ${shapeTokens.join(' ')} `;
  const recipe = RECIPES.find((r) => r.words.some((w) => phrase.includes(` ${w} `)));

  let shape: ShapeId = 'rectangle';
  let shapeLabel = 'box';
  for (const entry of SHAPES) {
    if (hasShape(entry.words)) {
      shape = entry.id;
      shapeLabel = entry.label;
      break;
    }
  }

  // A letter shape: "L shaped", "U", "T".
  const letter = raw.match(/\b([lut])\s*[- ]?\s*(?:shape|shaped)\b/);
  if (letter) {
    shape = `${letter[1]}shape` as ShapeId;
    shapeLabel = `${letter[1].toUpperCase()} shape`;
  }

  // A regular polygon: "8 sided", "six-sided".
  const sides = sideCount(raw);
  let polygon = sides !== null;
  if (polygon) shapeLabel = `${sides}-sided`;

  let width = 900;
  let height = 900;
  let third: number | null = null;
  let sized = false;
  const triple = raw.match(/(\d{2,5})\s*(?:x|by)\s*(\d{2,5})(?:\s*(?:x|by)\s*(\d{2,5}))?/);
  if (triple) {
    width = clampSize(Number(triple[1]));
    height = clampSize(Number(triple[2]));
    if (triple[3]) third = clampSize(Number(triple[3]));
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
  if (!sized && shape === 'rectangle' && shapeLabel === 'wall') {
    width = 1400;
    height = 780;
  }

  // "three crates": a stack of boxes.
  let count = 1;
  for (const token of tokens) {
    if (COUNTS[token]) {
      count = COUNTS[token];
      break;
    }
  }
  let stacked = false;
  if (count > 1 && shape === 'rectangle' && shapeLabel === 'box') {
    height *= Math.min(count, 6);
    shapeLabel = `stack of ${count}`;
    stacked = true;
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

  // A colour word wins; a material word comes next.
  let color = 0x8899aa;
  let namedColour = false;
  for (const token of tokens) {
    if (COLORS[token] !== undefined) {
      color = COLORS[token];
      namedColour = true;
      break;
    }
  }
  if (!namedColour) {
    for (const token of tokens) {
      if (MATERIALS[token] !== undefined) {
        color = MATERIALS[token];
        namedColour = true;
        break;
      }
    }
  }

  let depth = third ?? (stacked ? width * 0.9 : depthFor(shape, width, height));
  // A wall, fence, sign or door is a panel, whatever its height, so it stays thin.
  if (third === null && shape === 'rectangle' && shapeLabel === 'wall') depth = 70;
  if (has(THICK_WORDS)) depth *= 1.8;
  if (has(THIN_WORDS)) depth *= 0.3;
  if (has(FLAT_WORDS)) depth *= 0.35;
  depth = clampSize(depth);

  const slug = tokens.join('-').slice(0, 32).replace(/-+$/, '') || 'custom-prop';

  // A word that names a thing (a table, a TV antenna) is built from its own pieces.
  if (recipe) {
    const built = recipe.build(width, height);
    // A colour or material word in the description paints the whole object.
    const parts = namedColour ? built.map((part) => ({ ...part, color })) : built;
    return {
      name: slug,
      shape: recipe.label,
      width,
      height,
      depth: clampSize(width * 0.6),
      color: parts[0]?.color ?? color,
      points: [],
      parts,
    };
  }

  // A solid shape brings its own 3D points; the rest use the outline and the depth.
  let points: [number, number, number][];
  const solid = polygon ? null : solidPoints(shape, width, height);
  if (solid) {
    points = solid;
  } else {
    const flat = polygon ? regularPolygon(sides as number, width, height) : toCcw(outline(shape, width, height));
    let outlinePoints = flat;
    if (has(ROUGH_WORDS)) {
      let seed = 7;
      for (const ch of slug) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
      outlinePoints = roughen(flat, Math.min(width, height) * 0.06, seed);
    }
    points = outlinePoints.map(([u, v]) => [u, v, 0]);
  }

  return { name: slug, shape: shapeLabel, width, height, depth, color, points };
}
