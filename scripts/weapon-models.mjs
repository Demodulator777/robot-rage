#!/usr/bin/env node
// Export the seven special weapon models for editing in Blender (or any program
// that reads GLB), then import the edited GLB back into the game.
//
//   node scripts/weapon-models.mjs export
//   node scripts/weapon-models.mjs import <edited.glb> [--key <name>] [--out <dir>]
//   node scripts/weapon-models.mjs check
//
// The default output folder is port/web/public/weapon-models. Vite serves that
// folder at /weapon-models in development and copies it into the production build.
// The source geometry is port/web/src/movies/robotwars/proxy-models.json.

import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../port/web/node_modules/three/build/three.module.js';
import { GLTFExporter } from '../port/web/node_modules/three/examples/jsm/exporters/GLTFExporter.js';

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class {
    constructor() {
      this.result = null;
      this.onloadend = null;
    }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onloadend?.();
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
        this.onloadend?.();
      });
    }
  };
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFS_FILE = join(ROOT, 'port/web/src/movies/robotwars/proxy-models.json');
const DEFAULT_OUT = join(ROOT, 'port/web/public/weapon-models');
const KEYS = ['arclance', 'ghost', 'ionlance', 'fracture', 'nanocloud', 'phasestep', 'empslug', 'floater'];
const KEY_SET = new Set(KEYS);
const DEG = Math.PI / 180;

function usage() {
  console.log(`Usage:
  node scripts/weapon-models.mjs export [--only <key>] [--out <dir>] [--force]
  node scripts/weapon-models.mjs import <file-or-folder...> [--key <name>] [--out <dir>]
  node scripts/weapon-models.mjs check [--out <dir>]

Weapons: ${KEYS.join(', ')}
Default model folder: ${DEFAULT_OUT}`);
}

function argValue(args, name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}

function positional(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--only' || a === '--out' || a === '--key') {
      i++;
      continue;
    }
    if (a.startsWith('--')) continue;
    out.push(a);
  }
  return out;
}

function srgbColor(arr) {
  return new THREE.Color().setRGB(arr[0] / 255, arr[1] / 255, arr[2] / 255, THREE.SRGBColorSpace);
}

function buildPartGroup(key, doc) {
  const part = doc.parts?.[key];
  if (!part) throw new Error(`No definition for "${key}" in ${DEFS_FILE}`);
  const group = new THREE.Group();
  group.name = key;
  const materials = new Map();
  const materialFor = (name) => {
    const cached = materials.get(name);
    if (cached) return cached;
    const def = doc.materials?.[name] ?? { diffuse: [200, 200, 200] };
    const mat = new THREE.MeshStandardMaterial({
      name,
      color: srgbColor(def.diffuse),
      emissive: def.emissive ? srgbColor(def.emissive) : new THREE.Color(0, 0, 0),
      roughness: 0.48,
      metalness: 0.2,
    });
    if (def.opacity !== undefined) {
      mat.transparent = true;
      mat.opacity = def.opacity;
    }
    materials.set(name, mat);
    return mat;
  };
  for (const shape of part.shapes) {
    let geo;
    if (shape.kind === 'box') {
      geo = new THREE.BoxGeometry(shape.size[0], shape.size[1], shape.size[2]);
    } else if (shape.kind === 'cylinder') {
      geo = new THREE.CylinderGeometry(shape.top, shape.bottom, shape.height, 40, 1);
    } else if (shape.kind === 'sphere') {
      geo = new THREE.SphereGeometry(shape.radius, 40, 20);
    } else {
      throw new Error(`Unknown shape kind "${shape.kind}" in ${key}.${shape.name}`);
    }
    const mesh = new THREE.Mesh(geo, materialFor(shape.material));
    mesh.name = shape.name;
    mesh.position.set(shape.pos[0], shape.pos[1], shape.pos[2]);
    const rot = shape.rot ?? [0, 0, 0];
    mesh.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'ZYX');
    group.add(mesh);
  }
  return group;
}

function parseGlb(buffer) {
  if (buffer.length < 20) throw new Error('file is too small to be a GLB');
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  const length = buffer.readUInt32LE(8);
  if (magic !== 0x46546c67) throw new Error('not a GLB file (bad magic)');
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  if (length !== buffer.length) throw new Error(`GLB length mismatch (header ${length}, file ${buffer.length})`);
  let offset = 12;
  let json = null;
  while (offset + 8 <= buffer.length) {
    const chunkLength = buffer.readUInt32LE(offset);
    const chunkType = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > buffer.length) throw new Error('GLB chunk runs past the end of the file');
    if (chunkType === 0x4e4f534a) {
      const text = buffer.subarray(start, end).toString('utf8').replace(/\0+$/g, '').trim();
      json = JSON.parse(text);
    }
    offset = end;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  if (!Array.isArray(json.meshes) || json.meshes.length === 0) throw new Error('GLB has no meshes');
  for (const ext of json.extensionsRequired ?? []) {
    if (ext === 'KHR_draco_mesh_compression' || ext === 'EXT_meshopt_compression') {
      throw new Error(`${ext} is not supported. Export the GLB without compression.`);
    }
  }
  let primitives = 0;
  let vertices = 0;
  let triangles = 0;
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.attributes?.POSITION === undefined) continue;
      const accessor = json.accessors?.[prim.attributes.POSITION];
      if (!accessor) throw new Error('GLB mesh references a missing POSITION accessor');
      const count = accessor.count ?? 0;
      if (count < 3) continue;
      primitives++;
      vertices += count;
      if (prim.indices !== undefined) {
        const indexAccessor = json.accessors?.[prim.indices];
        if (!indexAccessor) throw new Error('GLB primitive references a missing index accessor');
        triangles += Math.floor((indexAccessor.count ?? 0) / 3);
      } else {
        triangles += Math.floor(count / 3);
      }
    }
  }
  if (!primitives || !vertices || !triangles) throw new Error('GLB has no triangle geometry');
  return {
    meshes: json.meshes.length,
    materials: json.materials?.length ?? 0,
    vertices,
    triangles,
    bytes: buffer.length,
  };
}

function keyOf(file, forced) {
  if (forced) {
    if (!KEY_SET.has(forced)) throw new Error(`Unknown weapon key "${forced}". Use one of: ${KEYS.join(', ')}`);
    return forced;
  }
  let name = file.split(/[\\/]/).pop().replace(/\.glb$/i, '');
  if (name.startsWith('proxy_')) name = name.slice('proxy_'.length);
  if (!KEY_SET.has(name)) {
    throw new Error(`Cannot tell which weapon "${file}" is. Name it one of: ${KEYS.join(', ')}.glb, or pass --key.`);
  }
  return name;
}

async function exportModels(args) {
  const outDir = resolve(argValue(args, '--out') ?? DEFAULT_OUT);
  const only = argValue(args, '--only');
  const force = args.includes('--force');
  if (only && !KEY_SET.has(only)) throw new Error(`Unknown weapon key "${only}". Use one of: ${KEYS.join(', ')}`);
  const keys = only ? [only] : KEYS;
  const doc = JSON.parse(await readFile(DEFS_FILE, 'utf8'));
  await mkdir(outDir, { recursive: true });
  for (const key of keys) {
    const file = join(outDir, `${key}.glb`);
    if (!force && existsSync(file)) {
      console.log(`skip ${key}.glb (already exists; use --force to overwrite your edited file)`);
      continue;
    }
    const group = buildPartGroup(key, doc);
    const result = await new GLTFExporter().parseAsync(group, { binary: true, onlyVisible: true });
    const buffer = Buffer.from(result);
    await writeFile(file, buffer);
    console.log(`exported ${key}.glb (${group.children.length} parts, ${buffer.length} bytes) -> ${file}`);
  }
}

async function readGlbFile(file) {
  let buffer;
  try {
    buffer = await readFile(file);
  } catch (err) {
    throw new Error(`cannot read ${file}: ${err.message}`);
  }
  return parseGlb(buffer);
}

async function importFile(file, key, outDir) {
  if (extname(file).toLowerCase() !== '.glb') throw new Error(`${file}: only .glb files are supported (export GLB from Blender)`);
  const info = await readGlbFile(file);
  const target = join(outDir, `${key}.glb`);
  await mkdir(outDir, { recursive: true });
  if (resolve(file) !== resolve(target)) await copyFile(file, target);
  console.log(
    `${resolve(file) === resolve(target) ? 'checked' : 'imported'} ${key}.glb: ${info.meshes} meshes, ${info.vertices} vertices, ${info.triangles} triangles, ${info.materials} materials -> ${target}`,
  );
}

async function importModels(args) {
  const outDir = resolve(argValue(args, '--out') ?? DEFAULT_OUT);
  const forced = argValue(args, '--key');
  const files = positional(args);
  if (!files.length) throw new Error('import needs at least one .glb file or folder');
  if (forced && files.length > 1) throw new Error('--key can only be used with one file');
  const expanded = [];
  for (const file of files) {
    const path = resolve(file);
    let stat;
    try {
      stat = await import('node:fs/promises').then((fs) => fs.stat(path));
    } catch {
      throw new Error(`no such file or folder: ${file}`);
    }
    if (stat.isDirectory()) {
      for (const name of await readdir(path)) if (name.toLowerCase().endsWith('.glb')) expanded.push(join(path, name));
    } else {
      expanded.push(path);
    }
  }
  if (!expanded.length) throw new Error('no .glb files found');
  for (const file of expanded) {
    const key = keyOf(file, forced);
    await importFile(file, key, outDir);
  }
}

async function checkModels(args) {
  const outDir = resolve(argValue(args, '--out') ?? DEFAULT_OUT);
  let names;
  try {
    names = (await readdir(outDir)).filter((n) => n.toLowerCase().endsWith('.glb'));
  } catch {
    throw new Error(`model folder not found: ${outDir}. Run export first.`);
  }
  if (!names.length) throw new Error(`no .glb files in ${outDir}. Run export first.`);
  let failed = 0;
  for (const key of KEYS) {
    const file = join(outDir, `${key}.glb`);
    if (!names.includes(`${key}.glb`)) {
      console.log(`missing ${key}.glb`);
      failed++;
      continue;
    }
    try {
      const info = await readGlbFile(file);
      console.log(`ok ${key}.glb: ${info.meshes} meshes, ${info.vertices} vertices, ${info.triangles} triangles, ${info.materials} materials, ${info.bytes} bytes`);
    } catch (err) {
      console.log(`bad ${key}.glb: ${err.message}`);
      failed++;
    }
  }
  if (failed) throw new Error(`${failed} weapon file(s) missing or invalid`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') return usage();
  if (cmd === 'export') return exportModels(args);
  if (cmd === 'import') return importModels(args);
  if (cmd === 'check') return checkModels(args);
  usage();
  throw new Error(`unknown command "${cmd}"`);
}

main().catch((err) => {
  console.error(`weapon-models: ${err.message}`);
  process.exitCode = 1;
});
