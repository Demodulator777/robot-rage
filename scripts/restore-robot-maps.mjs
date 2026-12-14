// Rebuilds the four blank robot paint maps. The icon generator used numbers 187-189
// by mistake, and those files are map1A, map1B and map2A. The game fills a map from
// the server text on login, so an empty map of the right size is enough.
// Run: node scripts/restore-robot-maps.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const rw = JSON.parse(fs.readFileSync(path.join(root, "port/assets/robotwars/index.json"), "utf8"));
const paletteMember = rw.members.find((m) => m.name === "map palette");
const palette = (paletteMember?.palette ?? []).map((h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
]);
while (palette.length < 256) palette.push([0, 0, 0]);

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

/** Indexed PNG, all pixels 0 (white, the paint map's empty colour). */
function blankMap(w, h) {
  const raw = Buffer.alloc((w + 1) * h); // filter byte 0 + one index per pixel
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // indexed colour
  const plte = Buffer.from(palette.flat());
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const name of ["map1A", "map1B", "map2A", "map2B"]) {
  const m = rw.members.find((x) => x.name === name);
  if (!m?.png) continue;
  const file = path.join(root, "port/assets/robotwars", m.png);
  fs.writeFileSync(file, blankMap(m.width, m.height));
  console.log("restored", name, m.width + "x" + m.height, "->", m.png);
}
