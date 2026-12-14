// Draws the seven special weapons' inventory icons (robotwars bitmaps 1-210..1-216).
// They are small isometric renders of the same box shapes as proxy-parts.ts, on the
// dark panel the original icons use. Run: node scripts/make-weapon-icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const W = 89;
const H = 85;
// The original inventory icons' frame: a light 5 px rim, a dark 2 px seam, and a
// 19 px light band along the bottom where the Use-this-part button sits.
const CONTENT_X = 7;
const CONTENT_Y = 7;
const CONTENT_W = 75;
const CONTENT_H = 57;

/** size [w,h,d], pos [x,y,z] (y up), color [r,g,b]. */
const SHAPES = {
  arclance: {
    boxes: [
      { s: [52, 10, 52], p: [0, 0, 0], c: [45, 50, 60] },
      { s: [34, 24, 40], p: [0, 16, 0], c: [110, 118, 132] },
      { s: [20, 12, 20], p: [0, 32, 0], c: [170, 60, 255] },
      { s: [7, 28, 7], p: [-22, 38, -4], c: [40, 200, 255] },
      { s: [7, 28, 7], p: [22, 38, -4], c: [40, 200, 255] },
      { s: [46, 4, 4], p: [0, 52, -4], c: [170, 60, 255] },
    ],
  },
  ghost: {
    boxes: [
      { s: [48, 30, 12], p: [0, 0, 0], c: [30, 34, 42] },
      { s: [34, 20, 3], p: [0, 0, -8], c: [40, 200, 255] },
      { s: [44, 4, 4], p: [0, 17, -4], c: [110, 118, 132] },
      { s: [4, 20, 4], p: [-22, 20, 0], c: [110, 118, 132] },
      { s: [4, 20, 4], p: [22, 20, 0], c: [110, 118, 132] },
      { s: [6, 6, 6], p: [0, 26, -4], c: [40, 200, 255] },
    ],
  },
  ionlance: {
    boxes: [
      { s: [30, 18, 26], p: [0, 0, 10], c: [30, 34, 42] },
      { s: [12, 12, 130], p: [0, 4, -70], c: [110, 118, 132] },
      { s: [3, 3, 110], p: [8, 10, -66], c: [40, 200, 255] },
      { s: [3, 3, 110], p: [-8, -2, -66], c: [40, 200, 255] },
      { s: [8, 8, 22], p: [0, 4, -140], c: [40, 200, 255] },
    ],
  },
  fracture: {
    boxes: [
      { s: [54, 34, 10], p: [0, 0, 0], c: [30, 34, 42] },
      { s: [22, 22, 6], p: [0, 0, -6], c: [220, 190, 60] },
      { s: [40, 5, 6], p: [0, 14, -6], c: [110, 118, 132] },
      { s: [40, 5, 6], p: [0, -14, -6], c: [110, 118, 132] },
      { s: [5, 24, 6], p: [-19, 0, -6], c: [110, 118, 132] },
      { s: [5, 24, 6], p: [19, 0, -6], c: [110, 118, 132] },
    ],
  },
  nanocloud: {
    boxes: [
      { s: [48, 8, 48], p: [0, 0, 0], c: [30, 34, 42] },
      { s: [18, 22, 18], p: [0, 12, 0], c: [110, 118, 132] },
      { s: [22, 6, 22], p: [0, 25, 0], c: [60, 240, 140] },
      { s: [34, 5, 5], p: [0, 28, -18], c: [110, 118, 132] },
      { s: [34, 5, 5], p: [0, 28, 18], c: [110, 118, 132] },
      { s: [5, 5, 34], p: [-18, 28, 0], c: [110, 118, 132] },
      { s: [5, 5, 34], p: [18, 28, 0], c: [110, 118, 132] },
      { s: [6, 8, 6], p: [0, 24, -30], c: [60, 240, 140] },
      { s: [6, 8, 6], p: [0, 24, 30], c: [60, 240, 140] },
      { s: [6, 8, 6], p: [-30, 24, 0], c: [60, 240, 140] },
      { s: [6, 8, 6], p: [30, 24, 0], c: [60, 240, 140] },
    ],
  },
  phasestep: {
    boxes: [
      { s: [40, 8, 46], p: [0, 0, 0], c: [30, 34, 42] },
      { s: [12, 34, 40], p: [0, 18, 0], c: [110, 118, 132] },
      { s: [4, 22, 30], p: [-12, 24, 4], c: [40, 200, 255] },
      { s: [4, 22, 30], p: [12, 24, 4], c: [40, 200, 255] },
      { s: [10, 12, 10], p: [0, 32, -6], c: [170, 60, 255] },
    ],
  },
  empslug: {
    boxes: [
      { s: [26, 18, 18], p: [0, 0, 6], c: [30, 34, 42] },
      { s: [18, 18, 40], p: [0, 3, -20], c: [220, 190, 60] },
      { s: [20, 8, 8], p: [0, 3, -44], c: [110, 118, 132] },
      { s: [6, 6, 6], p: [0, 13, -12], c: [240, 60, 60] },
    ],
  },
};

const ORDER = ["arclance", "ghost", "ionlance", "fracture", "nanocloud", "phasestep", "empslug"];

// Isometric projection: x right-down, z left-down, y up.
const proj = (x, y, z) => [(x - z) * 0.866, (x + z) * 0.5 - y];

function render(key) {
  const boxes = SHAPES[key].boxes;
  const pts = [];
  for (const b of boxes) {
    const [w, h, d] = b.s;
    const [cx, cy, cz] = b.p;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      pts.push(proj(cx + (sx * w) / 2, cy + (sy * h) / 2, cz + (sz * d) / 2));
    }
  }
  const minX = Math.min(...pts.map((p) => p[0]));
  const maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const maxY = Math.max(...pts.map((p) => p[1]));
  // Keep the whole render inside the black well, clear of the frame and bottom band.
  const scale = Math.min((CONTENT_W - 8) / (maxX - minX), (CONTENT_H - 8) / (maxY - minY));
  const ox = CONTENT_X + CONTENT_W / 2 - ((minX + maxX) / 2) * scale;
  const oy = CONTENT_Y + CONTENT_H / 2 - ((minY + maxY) / 2) * scale;
  const tx = (p) => [p[0] * scale + ox, p[1] * scale + oy];

  // Faces of each box: corner index = 4*i + 2*sy + sz (sx = i? see loop order).
  const corner = (b, sx, sy, sz) => {
    const [w, h, d] = b.s;
    const [cx, cy, cz] = b.p;
    return tx(proj(cx + (sx * w) / 2, cy + (sy * h) / 2, cz + (sz * d) / 2));
  };
  const FACES = [
    { n: [0, 1, 0], q: [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]], shade: 1.0 },
    { n: [0, -1, 0], q: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], shade: 0.35 },
    { n: [0, 0, -1], q: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]], shade: 0.85 },
    { n: [0, 0, 1], q: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], shade: 0.5 },
    { n: [-1, 0, 0], q: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], shade: 0.55 },
    { n: [1, 0, 0], q: [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]], shade: 0.75 },
  ];
  const polys = [];
  for (const b of boxes) {
    for (const f of FACES) {
      // View direction for this projection is roughly (1, 0.6, 1); keep faces that face it.
      if (f.n[0] * 0.5 + f.n[1] * 0.6 + f.n[2] * 0.5 <= 0.01) continue;
      const q = f.q.map(([sx, sy, sz]) => corner(b, sx, sy, sz));
      const depth = q.reduce((a, p) => a + p[1], 0) / 4 + (b.p[0] + b.p[2]) * 0.01;
      const col = b.c.map((v) => Math.max(0, Math.min(255, Math.round(v * f.shade))));
      polys.push({ q, depth, col });
    }
  }
  polys.sort((a, b) => a.depth - b.depth);

  const img = new Uint8Array(W * H * 4);
  const put = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    const ia = a / 255;
    img[i] = Math.round(img[i] * (1 - ia) + r * ia);
    img[i + 1] = Math.round(img[i + 1] * (1 - ia) + g * ia);
    img[i + 2] = Math.round(img[i + 2] * (1 - ia) + b * ia);
    img[i + 3] = 255;
  };
  // Panel: the originals' exact border geometry (5 px rim, 2 px seam, 19 px bottom).
  // The seam turns the corner with two antialiased pixels, so the outer light rim stays
  // continuous around the icon instead of being cut by an edge-to-edge dark line.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, 152, 152, 152);
  for (let x = 7; x <= 81; x++) for (const y of [5, 6, 64, 65]) put(x, y, 48, 48, 48);
  for (const y of [5, 65]) {
    put(5, y, 136, 136, 136);
    put(6, y, 64, 64, 64);
    put(82, y, 64, 64, 64);
    put(83, y, 136, 136, 136);
  }
  for (const y of [6, 64]) {
    put(5, y, 64, 64, 64);
    put(6, y, 48, 48, 48);
    put(82, y, 48, 48, 48);
    put(83, y, 64, 64, 64);
  }
  for (let y = CONTENT_Y; y < CONTENT_Y + CONTENT_H; y++) {
    for (const x of [5, 6, 82, 83]) put(x, y, 48, 48, 48);
  }
  for (let y = CONTENT_Y; y < CONTENT_Y + CONTENT_H; y++) {
    for (let x = CONTENT_X; x < CONTENT_X + CONTENT_W; x++) put(x, y, 0, 0, 0);
  }

  for (const poly of polys) {
    const xs = poly.q.map((p) => p[0]);
    const ys = poly.q.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    const inside = (x, y) => {
      let sign = 0;
      for (let i = 0; i < 4; i++) {
        const a = poly.q[i];
        const b = poly.q[(i + 1) % 4];
        const cr = (b[0] - a[0]) * (y + 0.5 - a[1]) - (b[1] - a[1]) * (x + 0.5 - a[0]);
        if (Math.abs(cr) < 1e-6) continue;
        const s = Math.sign(cr);
        if (sign === 0) sign = s;
        else if (s !== sign) return false;
      }
      return true;
    };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inside(x, y)) put(x, y, poly.col[0], poly.col[1], poly.col[2]);
  }
  return img;
}

// ---------------------------------------------------------------- PNG
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(img) {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    Buffer.from(img.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const dir = path.join(process.cwd(), "port/assets/robotwars/bitmaps");
ORDER.forEach((key, i) => {
  // New numbers (not 176-182) so a cached old copy cannot hide the new picture.
  const file = path.join(dir, `1-${210 + i}.png`);
  fs.writeFileSync(file, png(render(key)));
  console.log("wrote", file);
});
