// Rewrites a part icon's frame to the original inventory geometry: a 5 px light
// rim, a 2 px dark seam, a black well, and the 19 px bottom band the Use-this-part
// button sits on. The artwork inside the well is copied from the source unchanged.
//
//   node scripts/match-part-icon-frame.mjs port/assets/robotwars/bitmaps/1-136.png
//   node scripts/match-part-icon-frame.mjs <png> [x0,y0,x1,y1]   (artwork box)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const W = 89;
const H = 85;
const CONTENT_X = 7;
const CONTENT_Y = 7;
const CONTENT_W = 75;
const CONTENT_H = 57;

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

function encodePng(img) {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    img.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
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

const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

function decodePng(buf) {
  let p = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("ascii", p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) {
        throw new Error("expected an 8-bit RGBA, non-interlaced PNG");
      }
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    const cur = y * stride;
    const prev = (y - 1) * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[cur + i - bpp] : 0;
      const b = y > 0 ? out[prev + i] : 0;
      const c = y > 0 && i >= bpp ? out[prev + i - bpp] : 0;
      const v = raw[row + i];
      out[cur + i] =
        filter === 0 ? v
        : filter === 1 ? (v + a) & 0xff
        : filter === 2 ? (v + b) & 0xff
        : filter === 3 ? (v + ((a + b) >> 1)) & 0xff
        : (v + paeth(a, b, c)) & 0xff;
    }
  }
  return { width, height, data: out };
}

const file = process.argv[2] ?? "port/assets/robotwars/bitmaps/1-136.png";
const box = (process.argv[3] ?? "10,10,78,60").split(",").map(Number);
if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) throw new Error("artwork box is x0,y0,x1,y1");
const src = decodePng(fs.readFileSync(file));
if (src.width !== W || src.height !== H) throw new Error(`expected ${W}x${H}, got ${src.width}x${src.height}`);

const out = Buffer.alloc(W * H * 4);
const put = (x, y, r, g, b) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  out[i] = r;
  out[i + 1] = g;
  out[i + 2] = b;
  out[i + 3] = 255;
};

// The original icons: 5 px light rim, 2 px dark seam, 57 px black well, and a 19 px
// light band along the bottom. The seam turns the corner with two antialiased pixels,
// keeping the outer light rim continuous around the icon.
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
for (let y = CONTENT_Y; y < CONTENT_Y + CONTENT_H; y++) for (const x of [5, 6, 82, 83]) put(x, y, 48, 48, 48);
for (let y = CONTENT_Y; y < CONTENT_Y + CONTENT_H; y++) for (let x = CONTENT_X; x < CONTENT_X + CONTENT_W; x++) put(x, y, 0, 0, 0);

const [x0, y0, x1, y1] = box;
for (let y = Math.max(CONTENT_Y, y0); y <= Math.min(CONTENT_Y + CONTENT_H - 1, y1); y++) {
  for (let x = Math.max(CONTENT_X, x0); x <= Math.min(CONTENT_X + CONTENT_W - 1, x1); x++) {
    const i = (y * src.width + x) * 4;
    put(x, y, src.data[i], src.data[i + 1], src.data[i + 2]);
  }
}

fs.writeFileSync(path.resolve(file), encodePng(out));
console.log("wrote", file);
