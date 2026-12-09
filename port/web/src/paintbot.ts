// Paint a robot's chassis or tower: upload an image, quantize it to the paint palette,
// encode it as the game's run-length map text, and save it to a chosen bot via setrobotmap.

import { imageToMapText, mapDims, setMapPalette } from './paint-convert';

const API = '/api/main.asp';
const TAB = '\t';

interface Bot { botid: string; robotid: number; robotname: string; map: string; }

let palette: string[] = [];
let bots: Bot[] = [];
let chassisMap = '';
let towerMap = '';
let currentMapText = '';

const botSelect = document.getElementById('bot') as HTMLSelectElement;
const targetSelect = document.getElementById('target') as HTMLSelectElement;
const fileInput = document.getElementById('file') as HTMLInputElement;
const saveBtn = document.getElementById('save') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;
const previewCanvas = document.getElementById('preview') as HTMLCanvasElement;
const sourceCanvas = document.getElementById('source') as HTMLCanvasElement;

function dims() { return targetSelect.value === 'tower' ? { w: 141, h: 192 } : { w: 199, h: 244 }; }

function say(msg: string, err = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('err', err);
}

function latin1Encode(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) & 0xff;
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95 || c === 46 || c === 126) {
      out += String.fromCharCode(c);
    } else {
      out += '%' + c.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out;
}

async function loadPalette() {
  const res = await fetch('/assets/robotwars/index.json');
  const data = await res.json();
  const m = data.members.find((x: { name: string }) => x.name === 'map palette');
  palette = m.palette as string[];
  setMapPalette(palette.map((c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] as [number, number, number]));
}

async function fetchBots(): Promise<Bot[]> {
  const res = await fetch(API, { method: 'POST', body: new URLSearchParams({ action: 'getbotstats' }) });
  const text = await res.text();
  const out: Bot[] = [];
  const re = /\[#botid:\s*"([^"]+)"[\s\S]*?#robotid:\s*(\d+)[\s\S]*?#robotname:\s*"([^"]*)"[\s\S]*?#map:\s*"([^"]*)"/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push({ botid: m[1], robotid: Number(m[2]), robotname: m[3], map: m[4] });
  }
  return out;
}

function drawQuantized(indices: number[], canvas: HTMLCanvasElement, w: number, h: number) {
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const c = palette[indices[i]];
    imgData.data[i * 4] = parseInt(c.slice(1, 3), 16);
    imgData.data[i * 4 + 1] = parseInt(c.slice(3, 5), 16);
    imgData.data[i * 4 + 2] = parseInt(c.slice(5, 7), 16);
    imgData.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
}

function loadBotMaps(bot: Bot) {
  const parts = bot.map.split(TAB);
  chassisMap = parts[0] ?? '';
  towerMap = parts[1] ?? '';
}

async function processFile(file: File) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('could not load image'));
    img.src = url;
  });
  const { w, h } = dims();
  const result = imageToMapText(img, w, h);
  URL.revokeObjectURL(url);
  currentMapText = result.text;
  if (targetSelect.value === 'tower') towerMap = currentMapText;
  else chassisMap = currentMapText;
  drawQuantized(Array.from(result.indices), previewCanvas, w, h);
  say(`Converted (${targetSelect.value}): ${currentMapText.length} chars. Ready to save.`);
}

async function loginBot(bot: Bot): Promise<string> {
  const membername = `bot-${bot.botid}@robotrage.local`;
  const res = await fetch(API, { method: 'POST', body: new URLSearchParams({ action: 'loginmember', membername, password: 'bot' }) });
  const text = await res.text();
  const m = text.match(/sid:\s*"([^"]+)"/i);
  if (!m) throw new Error('login failed: ' + text.slice(0, 120));
  return m[1];
}

async function save() {
  const bot = bots[botSelect.selectedIndex];
  if (!bot) { say('No bot selected.', true); return; }
  if (!chassisMap && !towerMap) { say('Pick an image first.', true); return; }
  saveBtn.disabled = true;
  try {
    const sid = await loginBot(bot);
    const combined = towerMap ? (chassisMap + TAB + towerMap) : chassisMap;
    const body = 'action=setrobotmap'
      + '&robotid=' + encodeURIComponent(String(bot.robotid))
      + '&robotname=' + latin1Encode(bot.robotname)
      + '&map=' + latin1Encode(combined)
      + '&sessionid=' + latin1Encode(sid);
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const text = await res.text();
    const errMatch = text.match(/err:\s*(-?\d+)/i);
    const err = errMatch ? Number(errMatch[1]) : 0;
    if (err !== 0) throw new Error('save failed: ' + text.slice(0, 120));
    say(`Saved map to ${bot.robotname} (chassis ${chassisMap.length}, tower ${towerMap.length} chars).`);
    bot.map = combined;
  } catch (e) {
    say((e as Error).message, true);
  } finally {
    saveBtn.disabled = false;
  }
}

async function init() {
  try {
    await loadPalette();
  } catch (e) {
    say('Could not load palette: ' + (e as Error).message, true);
    return;
  }
  try {
    bots = await fetchBots();
  } catch (e) {
    say('Could not load bots: ' + (e as Error).message, true);
    return;
  }
  botSelect.replaceChildren();
  for (const b of bots) {
    const opt = document.createElement('option');
    opt.value = b.botid;
    opt.textContent = `${b.robotname} (${b.botid})`;
    botSelect.appendChild(opt);
  }
  if (bots.length) {
    loadBotMaps(bots[0]);
    say(`Loaded ${bots.length} bots. Pick an image.`);
  } else {
    say('No bots found. Load the lobby first so bots exist.', true);
  }
}

botSelect.addEventListener('change', () => {
  const bot = bots[botSelect.selectedIndex];
  if (bot) loadBotMaps(bot);
});
targetSelect.addEventListener('change', () => {
  const { w, h } = dims();
  previewCanvas.width = w; previewCanvas.height = h;
  sourceCanvas.width = w; sourceCanvas.height = h;
  say(`Target: ${targetSelect.value} (${w}x${h}).`);
});
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) processFile(f).catch((e) => say((e as Error).message, true));
});
saveBtn.addEventListener('click', save);

init();
