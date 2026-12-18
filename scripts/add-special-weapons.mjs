// Adds the seven port weapons to the shop's extracted data:
//   - factory0604: seven entries appended to the Weapons list (frames 127-144), seven
//     detail pages 205-211, and a "special" label that points at 205.
//   - texter: the weapons list, a short list for the detail pages, and a description
//     member per weapon.
//   - robotwars: an inventory icon per weapon (drawn by make-weapon-icons.mjs).
//
// The script is idempotent: it first removes everything an earlier run (or an earlier
// generator) left behind, then rebuilds the data.
// Run: node scripts/add-special-weapons.mjs
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const write = (p, data, indent) => fs.writeFileSync(path.join(root, p), JSON.stringify(data, null, indent));
const clone = (o) => JSON.parse(JSON.stringify(o));

const WEAPONS = [
  { id: "v40", name: "Arc Tether", price: 450, weight: 2, place: "Tower", space: 2, desc: ["Charges: 3", "Drains up to 500 energy", "and restores 250 to you."] },
  { id: "v41", name: "Ghost Protocol Projector", price: 320, weight: 2, place: "Back", space: 2, desc: ["Deploys a holographic decoy", "that draws fire."] },
  { id: "v42", name: "Ion Lance", price: 420, weight: 3, place: "Front/Back", space: 3, desc: ["Charges: 20", "Piercing bolt: 12 damage,", "6 to a robot behind."] },
  { id: "v43", name: "Fracture Ward", price: 350, weight: 3, place: "Back", space: 2, desc: ["1 charge", "Press fire: hex shield for 20 s.", "Damage taken: 0%, 25%, 50%, 75%.", "Deals 45 damage and knocks back."] },
  { id: "v44", name: "Nano-Regen Cloud", price: 500, weight: 2, place: "Tower", space: 2, desc: ["Charges: 5", "Heals 10 armour every 2 s", "for 10 s in its cloud."] },
  { id: "v45", name: "Phase Step", price: 600, weight: 1, place: "Tower", space: 2, desc: ["Charges: 5", "Blinks 2 robot lengths", "forward, briefly invulnerable."] },
  { id: "v46", name: "Sticky EMP Slug", price: 280, weight: 2, place: "Front/Back", space: 2, desc: ["Charges: 3", "Sticks or lies as a trap.", "Scrambles controls and disables weapons for 3-5 s.", "Press fire again to detonate."] },
];

const IDS = WEAPONS.map((w) => w.id);
const ID_SET = new Set(IDS);
const SUPER_PAGES = [[146, "v1"], [147, "v9"], [148, "v4"], [149, "v16"], [150, "v17"], [151, "v3"], [152, "p1"], [153, "v31"], [154, "v32"], [155, "v33"], [156, "v34"], [157, "v35"], [158, "v36"], [159, "p2"]];
const WEAPON_NAMES = [
  "Nail Spreader", "Flame Thrower", "Oil Spreader", "Plow", "Dagger", "Power Axe",
  "Glue Spreader", "Drill", "Saw", "Rolling Pin", "Kamikaze Bomb", "Armour Regenerator",
  "Rear-View Camera", "Spear Gun", "Flash Bombs", "Razor-Discs",
];
const AMMO_NAMES = [
  "Land Mines", "The Claw", "Grenade Launcher", "Guided Missiles", "Heat-Seeking Missiles",
  "Laser Cannon", "Super Pack 1", "Mini-Robot", "Remote Charges", "Force Field",
  "Cloaking Device", "Mini-Gun", "EMP", "Super Pack 2",
];
const ALL_WEAPON_NAMES = [...WEAPON_NAMES, ...WEAPONS.map((w) => w.name)];
const WEAPON_LIST_LINE = 13;
const WEAPON_ROW_X = 50;
const WEAPON_ROW_TOP = 226;
const WEAPON_ROWS = 16;
const PAGE_TOP = 205;
const SUPER_DESC_CHANNEL = 48;

// ---------------------------------------------------------------- texter
const texter = read("port/assets/texter/index.json");
const firstSpan = (m) => clone(m.text.spans[0] ?? { bold: false, color: "#ffdddddd", font: "Verdana", italic: false, size: 10, text: "", underline: false });
const setList = (m, text, size, line) => {
  m.text.text = text;
  m.text.spans = [{ ...firstSpan(m), text }];
  m.text.size = size;
  m.text.fixedLineSpace = line;
  m.text.wordWrap = true;
};

// Everything the weapon feature added above the original h6 text (318-332).
texter.members = texter.members.filter((m) => m.num < 318 || m.name === 'h6 sell');

// The category list holds the original sixteen weapons plus the seven new ones. The
// rows are 13 px apart so all 23 names fit above the bottom bar.
const list11 = texter.members.find((m) => m.num === 11);
setList(list11, ALL_WEAPON_NAMES.join("\r"), [129, 320], WEAPON_LIST_LINE);

// The Super Weapons list goes back to its original fourteen names.
const list12 = texter.members.find((m) => m.num === 12);
setList(list12, AMMO_NAMES.join("\r"), [129, 315], 15);

const descBase = texter.members.find((m) => m.num === 316);
const textBase = texter.members.find((m) => m.num === 317);
const sellBase = texter.members.find((m) => m.name === 'v7 sell');

let nextDesc = 317;
let nextText = 324;
let nextSell = 331;
for (const w of WEAPONS) {
  nextDesc += 1;
  nextText += 1;
  const req = ["", "Requirements:", `Space: ${w.space.toFixed(1)}`];
  if (w.place === "Tower") req.push("Tower");
  const body = [`Weight: ${w.weight.toFixed(1)} kg`, `Placement: ${w.place}`, ...w.desc, ...req].join("\r");
  const head = w.name;
  const text = `${head}\rPrice: ${w.price} credits\r${body}`;
  const d = clone(descBase);
  d.num = nextDesc;
  d.name = w.id + " desc";
  d.text.text = text;
  d.text.paragraphRuns = [[0, 1], [head.length + 1, 0]];
  d.text.size = [170, text.split("\r").length * 15];
  d.text.spans = [
    { bold: true, color: "#ffdddddd", font: "Verdana", italic: false, size: 10, text: head + "\r", underline: false },
    { bold: false, color: "#ffdddddd", font: "Verdana", italic: false, size: 10, text: "Price: ", underline: false },
    { bold: true, color: "#ff00ff00", font: "Verdana", italic: false, size: 10, text: String(w.price), underline: false },
    { bold: false, color: "#ffdddddd", font: "Verdana", italic: false, size: 10, text: " credits\r" + body, underline: false },
  ];
  texter.members.push(d);

  const t = clone(textBase);
  t.num = nextText;
  t.name = w.id + " text";
  t.text.text = w.name;
  t.text.spans = [{ bold: false, color: "#ffcccccc", font: "Impact *", italic: false, size: 11, text: w.name, underline: false }];
  texter.members.push(t);

  nextSell += 1;
  const mv = Math.round(w.price * 0.9);
  const sellText = `${w.name}\rMarket Value: ${mv} credits`;
  const s = clone(sellBase);
  s.num = nextSell;
  s.name = w.id + " sell";
  s.text.text = sellText;
  s.text.paragraphRuns = [[0, 1], [sellText.length + 2, 0]];
  s.text.size = [325, 30];
  s.text.spans[0].text = w.name;
  s.text.spans[1].text = "\rMarket Value: ";
  s.text.spans[2].text = String(mv);
  s.text.spans[3].text = " credits";
  texter.members.push(s);
}

texter.castLibs[0].max = Math.max(...texter.members.map((m) => m.num));
fs.writeFileSync(path.join(root, "port/assets/texter/index.json"), JSON.stringify(texter, null, 1).replace(/\n/g, "\r\n"));

// ---------------------------------------------------------------- robotwars icons
const rw = read("port/assets/robotwars/index.json");
rw.members = rw.members.filter((m) => !ID_SET.has(m.name));
let iconNum = 209;
for (const w of WEAPONS) {
  iconNum += 1;
  rw.members.push({
    clutCastLib: -1,
    depth: 32,
    height: 85,
    lib: 1,
    name: w.id,
    num: iconNum,
    png: "bitmaps/1-" + iconNum + ".png",
    reg: [44, 42],
    type: "Bitmap",
    useAlpha: false,
    width: 89,
  });
}
write("port/assets/robotwars/index.json", rw, 0);

// ---------------------------------------------------------------- factory0604 pages
const fac = read("port/assets/factory0604/index.json");
const paramsText = (s) => JSON.stringify(s.params ?? "");
const rowSprite = (s) =>
  ((s.frame >= 127 && s.frame <= 160) || s.frame >= PAGE_TOP) &&
  s.channel >= 300 && s.member && s.member[1] === 159 && s.loc && s.loc[0] === WEAPON_ROW_X && s.loc[1] >= 430;

// Undo an earlier run: its pages, its extra Super-Weapons rows, and every special-item
// span (the earlier generator left row spans on several channel sets).
fac.sprites = fac.sprites.filter((s) => s.frame < PAGE_TOP && !rowSprite(s));
fac.sprites = fac.sprites.filter((s) => !(s.frame >= 146 && s.frame <= 159 && (s.channel === SUPER_DESC_CHANNEL || s.channel === 340)));
fac.spans = fac.spans.filter((s) => !(((s.channel === SUPER_DESC_CHANNEL - 5 || s.channel === 335) && s.start === 146 && s.end === 159 && s.scripts.length === 0)));
fac.spans = fac.spans.filter((s) => {
  if (s.start >= PAGE_TOP) return false;
  const p = paramsText(s);
  if (p.includes('special')) return false;
  return !IDS.some((id) => p.includes("#" + id));
});
fac.labels = fac.labels.filter((l) => l[1] !== "special");
fac.labels.push([PAGE_TOP, "special"]);

// Keep the shared preview behavior (channel 6) alive across the new detail pages. Its
// original span stops at 204, the last stock page; without this the port clears the
// preview sprite on 205 and the part only reappears after the next click.
const LAST_PAGE = PAGE_TOP + WEAPONS.length - 1;
for (const s of fac.spans) {
  if (s.channel === 6 && s.start === 101) s.end = Math.max(s.end, LAST_PAGE);
}

// Restore the frame-128 weapon page's list rows to the new 13 px spacing, and move its
// selected-row highlight with them. The rows' spans stay in place; only their hit
// boxes and the highlight bitmap move.
for (const s of fac.sprites) {
  if (s.channel >= 28 && s.channel <= 43 && s.frame >= 127 && s.frame <= 144) {
    const row = s.channel - 28;
    s.loc = [WEAPON_ROW_X, WEAPON_ROW_TOP + WEAPON_LIST_LINE * row];
    s.size = [140, 15];
  }
  if (s.channel === 46 && s.frame >= 128 && s.frame <= 143) {
    const row = s.frame - 128;
    s.loc = [WEAPON_ROW_X, WEAPON_ROW_TOP + WEAPON_LIST_LINE * row];
    s.size = [140, 15];
  }
}

// Seven rows under the sixteen existing weapons on frames 127-144. They open the
// dedicated pages 205-211.
for (let k = 0; k < WEAPONS.length; k++) {
  const row = WEAPON_ROWS + k;
  for (let F = 127; F <= 144; F++) {
    fac.sprites.push({
      back: [0, 0, 0],
      blend: 0,
      blendPct: 100,
      channel: 345 + k,
      colorFlag: 0,
      editable: false,
      flipH: false,
      flipV: false,
      fore: [255, 255, 255, 255],
      frame: F,
      ink: 0,
      loc: [WEAPON_ROW_X, WEAPON_ROW_TOP + WEAPON_LIST_LINE * row],
      member: [1, 159],
      moveable: false,
      rotation: 0,
      size: [140, 15],
      skew: 0,
      stretch: false,
      trails: false,
      type: 16,
    });
  }
  fac.spans.push({
    channel: 340 + k,
    end: 144,
    params: [[`[#theItem: "special", #theFrame: ${k}, #pAct: 1, #pname: #${WEAPONS[k].id}]`]],
    scripts: [[1, 164]],
    start: 127,
  });
}

// ---------------------------------------------------------------- detail pages 205-211
const TEMPLATE = 128;
const templateSprites = fac.sprites.filter((s) => s.frame === TEMPLATE);
const templateSpans = fac.spans.filter((s) => s.start <= TEMPLATE && s.end >= TEMPLATE);
const templateDesc = templateSprites.find((s) => s.channel === 48);
for (const [frame, part] of SUPER_PAGES) {
  const dm = texter.members.find((m) => m.name === part + " desc");
  if (!dm || !templateDesc) continue;
  const c = clone(templateDesc);
  c.frame = frame;
  c.channel = SUPER_DESC_CHANNEL;
  c.member = [3, dm.num];
  c.loc = [210, 285];
  c.size = clone(dm.text.size);
  fac.sprites.push(c);
}
fac.spans.push({ channel: SUPER_DESC_CHANNEL - 5, end: 159, params: [], scripts: [], start: 146 });
const isOldDropdown = (raw) => raw === 64 || raw === 65;
// Frame 128 is the first weapon page, so its own selected row (Nail Spreader, row 0)
// has no hit sprite or span: you are already on its page. The other weapon pages get
// that row back from frame 127 so every original weapon stays clickable there.
const row0Sprite = fac.sprites.find((s) => s.frame === 127 && s.channel === 28);
const row0Span = fac.spans.find((s) => s.channel === 23 && s.start <= 127 && s.end >= 127);

const clonePageSprite = (s, frame, descNum, item) => {
  const c = clone(s);
  c.frame = frame;
  if (c.channel === 27) {
    // The normal Weapons list (23 names), not a separate seven-item category.
    c.member = [3, 11];
    c.size = [129, 320];
    c.loc = [59, 225];
  }
  if (c.channel === 46) {
    c.member = [2, 203];
    c.loc = [WEAPON_ROW_X, WEAPON_ROW_TOP + WEAPON_LIST_LINE * (WEAPON_ROWS + item)];
    c.size = [140, 15];
  }
  if (c.channel === 48) c.member = [3, descNum];
  return c;
};

let descNum = 317;
for (let i = 0; i < WEAPONS.length; i++) {
  const w = WEAPONS[i];
  const F = PAGE_TOP + i;
  descNum += 1;

  // A normal weapon page: its own description and BUY button, over the same full weapons
  // list as frames 127-144. The shared preview behavior (channel 6) and the category
  // dropdown are not copied: the Buy frame script owns those for the whole room.
  for (const s of templateSprites) {
    if (isOldDropdown(s.channel)) continue;
    fac.sprites.push(clonePageSprite(s, F, descNum, i));
  }

  for (const s of templateSpans) {
    if (s.channel === 0 || s.channel === 6 || s.channel === 44 || s.channel === 59 || s.channel === 60) continue;
    const c = clone(s);
    c.start = F;
    c.end = F;
    fac.spans.push(c);
  }
  if (row0Sprite) {
    const c = clone(row0Sprite);
    c.frame = F;
    fac.sprites.push(c);
  }
  if (row0Span) {
    const c = clone(row0Span);
    c.start = F;
    c.end = F;
    fac.spans.push(c);
  }
  // One frame script and one BUY button, with this part's name.
  fac.spans.push({ channel: 0, end: F, params: [[]], scripts: [[1, 17]], start: F });
  fac.spans.push({ channel: 44, end: F, params: [[`[#pname: #${w.id}]`]], scripts: [[1, 165]], start: F });

}

fac.frameCount = PAGE_TOP + WEAPONS.length - 1;
write("port/assets/factory0604/index.json", fac, 0);
console.log("shop data updated: 7 weapon rows (127-144), 7 pages (205-211), 7 descriptions, 7 icons");
