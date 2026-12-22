// The custom arena's 3D geometry. The game (custommap.ts) and the map builder's 3D view
// (editor3d.ts) both build their arena from this module, so a map looks the same while it
// is being made and while it is played.
//
// Coordinates are the hidden map's own: locH/locV -> world x/z is (locH - 1200) * 20 and
// (locV - 200) * 20. The floor is at the robot's ground height, z = -530.

import * as THREE from 'three';
import { ARENA_LAYOUT, FLOOR, KERB_HEIGHT, MAP, mapExtents, rectCorners, type GameMap, type ImageLayer, type Prop, type Rect } from './mapdata';
import { applyPropSkin, buildBackdrop, buildBelow, buildProp, isGeneratedProp, isCustomProp, isGroundProp, type GroundHole } from './props3d';
import { raceEnvironment, buildRaceEnvironment, environmentBackdropBounds } from './raceenv';
import { kerbMaterial, racingSurfaceMaterial, sideMaterial } from './racetextures';
import { mergeSegments, mergeTriangles } from './racebatch';
import {
  buildWarningTexture,
  firePitShapePoints,
  pointInPolygon,
  resolveFirePitStyle,
  resolvePitStyle,
  resolveSpikeTrapStyle,
  type FirePitSurfaceType,
  type ResolvedFirePitStyle,
  type ResolvedPitStyle,
  type ResolvedSpikeTrapStyle,
  type ResolvedSurfaceStyle,
  type ResolvedWarningStyle,
  type SpikeShape,
} from './trapstyles';

/** The robot's ground height (world y / behavior z). */
export const GROUND = -530;
/**
 * The drawn opening is larger than the pit's tested rect by this much (map pixels):
 * `intersects` counts the robot's whole sprite, so it fires while the robot still only
 * touches the rect. A wider hole means the robot is visibly over the opening before it tips.
 */
const HOLE_MARGIN = 12;
/** The pit's shaft below the floor, so the robot is seen dropping into it. */
const SHAFT_DEPTH = 900;

export const stageX = (locH: number) => (locH - 1200) * 20;
export const stageZ = (locV: number) => (locV - 200) * 20;
const mapX = (locH: number) => ((locH - MAP.left) / (MAP.right - MAP.left)) * MAP.width;
const mapY = (locV: number) => ((locV - MAP.top) / (MAP.bottom - MAP.top)) * MAP.height;

export interface Trap {
  /** The plate's rectangle in map pixels. */
  rect: Rect;
  /** The spike group, and the height it rests at when down. */
  parts: THREE.Group;
  down: number;
  /** How far the spikes rise out of the floor (world units). */
  rise: number;
  /** When each robot (sprite number) first stood on the plate, by milliSeconds. */
  standing: Map<number, number>;
  /** When the spikes started rising, and when damage was last dealt. 0 is idle. */
  upAt: number;
  hitAt: number;
}

export interface MapScene {
  group: THREE.Group;
  traps: Trap[];
  /** The fire pit's centre in world coordinates, when the map has one. */
  firePit: { x: number; z: number; radius: number } | null;
}

/** Build every visible piece of a map: floor, paint, obstacles, hazards and image layers. */
/** The parts of a map's drivable area that lie outside the arena's own floor rectangle. */
function extensionBands(ext: Rect): Rect[] {
  const bands: Rect[] = [];
  if (ext.top < FLOOR.top) bands.push({ left: ext.left, top: ext.top, right: ext.right, bottom: FLOOR.top });
  if (ext.bottom > FLOOR.bottom) bands.push({ left: ext.left, top: FLOOR.bottom, right: ext.right, bottom: ext.bottom });
  if (ext.left < FLOOR.left) bands.push({ left: ext.left, top: FLOOR.top, right: FLOOR.left, bottom: FLOOR.bottom });
  if (ext.right > FLOOR.right) bands.push({ left: FLOOR.right, top: FLOOR.top, right: ext.right, bottom: FLOOR.bottom });
  return bands;
}

/** An axis-aligned rectangle as a shape, with map z mapped to shape y (negated). */
function rectShape(left: number, top: number, right: number, bottom: number, negateZ = true): THREE.Shape {
  const shape = new THREE.Shape();
  const y0 = negateZ ? -top : top;
  const y1 = negateZ ? -bottom : bottom;
  shape.moveTo(left, y0);
  shape.lineTo(right, y0);
  shape.lineTo(right, y1);
  shape.lineTo(left, y1);
  shape.closePath();
  return shape;
}

const expanded = (r: Rect, n: number): Rect => ({
  left: r.left - n,
  top: r.top - n,
  right: r.right + n,
  bottom: r.bottom + n,
});

/** Whether two map rects overlap (touching edges do not count). */
const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Keep only non-overlapping openings: the triangulator cannot nest two holes that
 * overlap, and the builder already refuses to draw one over another.
 */
function uniqueOpenings(rects: Rect[]): Rect[] {
  const kept: Rect[] = [];
  for (const r of rects) {
    if (r.right - r.left < 1 || r.bottom - r.top < 1) continue;
    if (kept.some((k) => overlaps(k, r))) continue;
    kept.push(r);
  }
  return kept;
}

/** The holes cut from a map's own floor: its pit (with the drawn margin) and its cuts. */
function ownFloorOpenings(map: GameMap): Rect[] {
  const rects: Rect[] = [];
  if (map.pit) rects.push(expanded(map.pit, HOLE_MARGIN));
  for (const hole of map.floorHoles ?? []) rects.push(hole);
  return uniqueOpenings(rects);
}

/**
 * The holes cut from floor image layers. The same as the floor's own holes, plus the
 * arena's own pit on a map built on the local arena: its floor is the arena's world, so
 * a floor texture would otherwise draw a lid over that hole.
 */
function floorTextureOpenings(map: GameMap): Rect[] {
  const rects = ownFloorOpenings(map);
  if (map.base === 'arena') rects.push(expanded(ARENA_LAYOUT.pit, HOLE_MARGIN));
  return uniqueOpenings(rects);
}

/**
 * The floor's openings as polygons in a flat prop's plate space, so a floor texture laid
 * over the arena leaves its pit open. The plate is built at the prop's own scale before
 * the group turns, so the world corners are un-rotated and divided by that scale.
 */
function groundHolesFor(map: GameMap, prop: Prop): GroundHole[] {
  if (!isGroundProp(prop.model)) return [];
  const theta = THREE.MathUtils.degToRad(prop.rotation);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const scale = Math.max(0.1, prop.scale);
  const cx = stageX(prop.h);
  const cz = stageZ(prop.v);
  return floorTextureOpenings(map).map((hole) => {
    const corners: [number, number][] = [
      [hole.left, hole.top],
      [hole.right, hole.top],
      [hole.right, hole.bottom],
      [hole.left, hole.bottom],
    ];
    return {
      points: corners.map(([h, v]) => {
        const dx = stageX(h) - cx;
        const dz = stageZ(v) - cz;
        const lx = (dx * cos - dz * sin) / scale;
        const lz = (dx * sin + dz * cos) / scale;
        // The plate is turned flat by rotation.x = -PI/2, which maps its v to -z.
        return [lx, -lz] as [number, number];
      }),
    };
  });
}

export function buildMapScene(map: GameMap): MapScene {
  const group = new THREE.Group();
  group.name = 'testmap';

  // A map on a base world (the local arena) plays on that world's own floor, so only the
  // pieces the map adds are built: a floor slab here would cover the arena's.
  const ownFloor = map.base !== 'arena';
  // Built-in race tracks have an environment: racing surface material, unique kerbs,
  // and the drivable outside floor with its own terrain, water and scenery.
  const env = raceEnvironment(map.name);

  // The floor's edge is the behavior's fall bound, so there is no floor to drive on past
  // the edge: robots fall exactly where the floor stops. A map with its own floor builds
  // the whole extended area as one slab so the floor holes cut through it; an arena map
  // only adds slabs beyond the arena's own floor.
  // The base floor rectangle: the arena's floor (plus any old Extend growth), or none on
  // a track map (there only the floor pieces are solid floor).
  const baseFloor = map.trackFloor ? null : map.extents ?? FLOOR;
  const fx0 = baseFloor ? stageX(baseFloor.left) : 0;
  const fx1 = baseFloor ? stageX(baseFloor.right) : 0;
  const fz0 = baseFloor ? stageZ(baseFloor.top) : 0;
  const fz1 = baseFloor ? stageZ(baseFloor.bottom) : 0;
  // Shift shape y to -z, then rotate the extrusion flat and extrude it downward.
  const floorShape = rectShape(fx0, fz0, fx1, fz1);
  const openings = ownFloorOpenings(map);
  for (const opening of openings) {
    floorShape.holes.push(
      rectShape(
        stageX(opening.left),
        stageZ(opening.top),
        stageX(opening.right),
        stageZ(opening.bottom),
        true,
      ),
    );
  }
  // The pit keeps its own shaft and coping; the extra holes are plain cut-outs.
  const opening = map.pit
    ? {
        left: stageX(map.pit.left - HOLE_MARGIN),
        top: stageZ(map.pit.top - HOLE_MARGIN),
        right: stageX(map.pit.right + HOLE_MARGIN),
        bottom: stageZ(map.pit.bottom + HOLE_MARGIN),
      }
    : null;

  const floorTop = new THREE.MeshBasicMaterial({ map: checkerTexture(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 0 });
  // The cut faces: the sides of the slab and the rim of the pit. Mid grey, so the
  // thickness of the floor reads at the pit and at the arena's edge.
  const floorSide = new THREE.MeshBasicMaterial({ color: 0x4a545f, side: THREE.DoubleSide });
  const floorMaterials = [floorTop, floorSide];
  const pieceMaterials = env
    ? [racingSurfaceMaterial(env.surface), sideMaterial(env.surfaceSide)]
    : floorMaterials;

  if (ownFloor && baseFloor) {
    const floor = new THREE.Mesh(
      new THREE.ExtrudeGeometry(floorShape, { depth: 200, bevelEnabled: false }),
      floorMaterials,
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = GROUND - 200;
    group.add(floor);

    if (opening) buildPit(group, opening, resolvePitStyle(map.pit?.style));

    // Warning paint along the floor's edge, so the drop is visible before a robot reaches it.
    const edge = 150;
    hazardStripes(group, fx0 + edge, fz0 + edge, fx1 - edge, fz0 + edge, 110);
    hazardStripes(group, fx0 + edge, fz1 - edge, fx1 - edge, fz1 - edge, 110);
    hazardStripes(group, fx0 + edge, fz0 + edge, fx0 + edge, fz1 - edge, 110);
    hazardStripes(group, fx1 - edge, fz0 + edge, fx1 - edge, fz1 - edge, 110);
  }

  // Floor pieces: rotated rectangles added with the Extend tool (a racing track's
  // straights and turns). Each is its own slab, so its width and angle stay exact.
  for (const piece of map.floorPieces ?? []) {
    if (piece.right <= piece.left || piece.bottom <= piece.top) continue;
    // Use the same rotated corners as the 2D editor and the fall test, so the drawn
    // floor, the collision test and the visual edge always agree.
    const corners = rectCorners(piece).map(([h, v]) => [stageX(h), stageZ(v)] as [number, number]);
    const shape = new THREE.Shape();
    corners.forEach(([x, z], i) => {
      if (i === 0) shape.moveTo(x, -z);
      else shape.lineTo(x, -z);
    });
    shape.closePath();
    const mesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 200, bevelEnabled: false }),
      pieceMaterials,
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = GROUND - 200;
    group.add(mesh);
  }

  // An arena map can extend the arena's floor outward (old Extend growth): slabs fill the
  // extra area, and the fall bounds follow the same rect (custommap.ts). A map with its
  // own floor already covers the whole extent above.
  for (const band of ownFloor ? [] : extensionBands(map.extents ?? FLOOR)) {
    const x0 = stageX(band.left);
    const x1 = stageX(band.right);
    const z0 = stageZ(band.top);
    const z1 = stageZ(band.bottom);
    const w = Math.abs(x1 - x0);
    const d = Math.abs(z1 - z0);
    if (w < 1 || d < 1) continue;
    const side = new THREE.MeshBasicMaterial({ color: 0x4a545f });
    const top = new THREE.MeshBasicMaterial({ color: 0x6c747c });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 200, d), [side, side, top, side, side, side]);
    slab.position.set((x0 + x1) / 2, GROUND - 100, (z0 + z1) / 2);
    group.add(slab);
  }

  // Paint on the floor (decals): drawn just above it, never collided with. A decal can
  // be rotated (track edge lines), so it is built from its rotated corners. All decals
  // share one vertex-coloured mesh, each keeping its own height step so overlapping
  // paint never z-fights.
  if (map.decals.length) {
    const items = map.decals.map((d, di) => {
      const shape = new THREE.Shape();
      rectCorners(d).forEach(([hh, vv], i) => {
        const x = stageX(hh);
        const y = -stageZ(vv);
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      });
      shape.closePath();
      const matrix = new THREE.Matrix4()
        .makeTranslation(0, GROUND + 2 + di * 0.5, 0)
        .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
      return { geometry: new THREE.ShapeGeometry(shape), matrix, color: new THREE.Color(d.color) };
    });
    const paint = new THREE.Mesh(
      mergeTriangles(items, { color: true }),
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    paint.name = 'map-decals';
    group.add(paint);
  }

  // A wall texture skins every wall (or kerb) automatically. The topmost matching layer wins,
  // so it can be changed without touching the individual obstacles.
  const wallSkin = skinLayer(map, 'walls');
  const kerbSkin = skinLayer(map, 'kerbs');

  // The map's obstacles.
  const kerbItems: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  const kerbEdges: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x161a20 });
  map.walls.forEach((s, index) => {
    const w = (s.right - s.left) * 20;
    const d = (s.bottom - s.top) * 20;
    const isKerb = s.height <= KERB_HEIGHT;
    const skin = isKerb ? kerbSkin : wallSkin;
    const geometry = new THREE.BoxGeometry(w, s.height, d);
    let material: THREE.MeshBasicMaterial;
    const ownKerb = isKerb && !!env && !skin;
    if (ownKerb) {
      // The track's own kerb design: one patterned tile (240 world units along the
      // kerb, full height up the side), repeated along the actual kerb length.
      material = kerbMaterial(env!.kerb);
      tileBox(geometry, w, s.height, d, 2880, 150);
    } else if (skin) {
      const opacity = Math.max(0, Math.min(1, skin.opacity));
      material = new THREE.MeshBasicMaterial({
        map: tiledImageTexture(skin.src),
        transparent: opacity < 1,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: opacity >= 1,
      });
      // UVs run 0..1 per face; scale them so one tile is skin.width/height map pixels.
      tileBox(geometry, w, s.height, d, Math.max(1, skin.width) * 20, Math.max(1, skin.height) * 20);
    } else {
      material = new THREE.MeshBasicMaterial({ color: s.color ?? wallColor(s.height), side: THREE.DoubleSide });
    }
    // Match the 2D editor and the collision test: a positive map rotation turns a local
    // +x axis towards +v, which is a negative turn about the 3D Y axis (z = +v).
    const rot = -THREE.MathUtils.degToRad(s.rotation ?? 0);
    const px = stageX((s.left + s.right) / 2);
    const py = GROUND + s.height / 2;
    const pz = stageZ((s.top + s.bottom) / 2);
    const matrix = new THREE.Matrix4().makeRotationY(rot).setPosition(px, py, pz);
    if (ownKerb) {
      // All kerbs of a track share one mesh and one outline (one draw call each).
      kerbItems.push({ geometry, matrix });
      kerbEdges.push({ geometry: new THREE.EdgesGeometry(geometry), matrix });
      return;
    }
    const box = new THREE.Mesh(geometry, material);
    box.name = `map-${isKerb ? 'kerb' : 'wall'}-${index + 1}`;
    box.userData.skinMode = skin?.mode ?? null;
    box.position.set(px, py, pz);
    box.rotation.y = rot;
    group.add(box);
    // A thin outline makes the walls read as walls.
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), edgeMaterial);
    edges.position.copy(box.position);
    edges.rotation.y = rot;
    group.add(edges);
  });
  if (kerbItems.length && env) {
    const kerbs = new THREE.Mesh(mergeTriangles(kerbItems, { uv: true }), kerbMaterial(env.kerb));
    kerbs.name = 'map-kerbs';
    group.add(kerbs);
    const outlines = new THREE.LineSegments(mergeSegments(kerbEdges), edgeMaterial);
    outlines.name = 'map-kerb-outlines';
    group.add(outlines);
  }

  // The fire pit: the modular pit (trapstyles.ts), and the arena's smoke and flame
  // particles. They are 3D particles InitFirePit keeps below the original floor at
  // y -900; this floor is a slab topping out at GROUND, so lift them onto it.
  let firePit: MapScene['firePit'] = null;
  if (map.firePit) {
    const pitX = stageX(map.firePit.h);
    const pitZ = stageZ(map.firePit.v);
    const radius = Math.max(20, map.firePit.radius * 20);
    firePit = { x: pitX, z: pitZ, radius };
    buildFirePit(group, pitX, pitZ, radius, resolveFirePitStyle(map.firePit.style));
  }

  // Fences are collision-only: their visible piece is a texture prop the builder places on
  // top of them, so nothing is drawn here. custommap.ts still builds the collision lines.

  // The spike traps: a hatch plate flush with the floor, over a grid of spikes kept under
  // it until a robot has stood on the plate for TRAP_DELAY (custommap.ts raises them).
  const traps = map.traps.map((r) => buildTrap(group, r, resolveSpikeTrapStyle(r.style)));

  // Generated props (props3d.ts): geometry props built from the map itself, so they work on
  // any arena and look the same in the builder's 3D view and in the game. The arena's own
  // models are moved by editor3d/custommap instead, and skipped here.
  (map.props ?? []).forEach((prop, index) => {
    if (!prop.visible || (!isGeneratedProp(prop.model) && !isCustomProp(prop.model))) return;
    const built = buildProp(prop.model, groundHolesFor(map, prop));
    if (!built) return;
    // A texture layer the map puts on this prop, before it is turned and placed.
    if (prop.skin) applyPropSkin(built, prop.skin, prop.skinTile);
    built.name = `prop-${index}`;
    built.renderOrder = index;
    built.position.set(stageX(prop.h), GROUND + prop.elevation, stageZ(prop.v));
    built.rotation.y = THREE.MathUtils.degToRad(prop.rotation);
    built.scale.setScalar(Math.max(0.1, prop.scale));
    group.add(built);
  });

  // Built-in race tracks: outside floor (with its own terrain and water), accent ground
  // patches, unique themed scenery and terrain formations around the circuit.
  if (env) group.add(buildRaceEnvironment(map, env));

  // What the floor tops: the building's walls and the city below, so a robot that drives
  // off the edge falls past something instead of into black. The local arena is its own
  // world, so a map built on it keeps whatever stands under that world unless it asks for
  // a rooftop of its own; any other map is a rooftop by default. The floor's openings are
  // cut through the building's top too, or it would put a lid under the pit.
  const belowHoles = floorTextureOpenings(map).map((o) => ({
    left: stageX(o.left),
    top: stageZ(o.top),
    right: stageX(o.right),
    bottom: stageZ(o.bottom),
  }));
  const below = buildBelow(
    map.below ?? (ownFloor ? 'city' : 'none'),
    {
      left: stageX(mapExtents(map).left),
      top: stageZ(mapExtents(map).top),
      right: stageX(mapExtents(map).right),
      bottom: stageZ(mapExtents(map).bottom),
    },
    GROUND - 200,
    belowHoles,
    map.belowTextures,
  );
  if (below) group.add(below);

  // The map's sky and distant scenery, drawn around the floor's centre (or the whole
  // terrain on a race track, so the skyline sits outside the outside ground too).
  const extents = mapExtents(map);
  const envBounds = env ? environmentBackdropBounds(map.name, extents) : null;
  const backdrop = buildBackdrop(
    map.background ?? 'none',
    envBounds?.centreX ?? stageX((FLOOR.left + FLOOR.right) / 2),
    envBounds?.centreZ ?? stageZ((FLOOR.top + FLOOR.bottom) / 2),
    // The skyline stands outside the arena's own footprint, in proportion to it.
    envBounds?.spread ?? Math.max(Math.abs(stageX(extents.right) - stageX(extents.left)), Math.abs(stageZ(extents.bottom) - stageZ(extents.top))) / 2,
  );
  if (backdrop) group.add(backdrop);

  // Image layers are drawn last: they are the map's textures, backdrops and decoration.
  buildImageLayers(group, map);

  return { group, traps, firePit };
}

/** A wall's colour: kerbs are concrete, full walls the arena's teal. */
const wallColor = (height: number) => (height <= KERB_HEIGHT ? 0x8e97a6 : 0x4aa09a);

/** The topmost image layer that skins every wall (or every kerb). */
function skinLayer(map: GameMap, mode: 'walls' | 'kerbs'): ImageLayer | null {
  const layers = map.images ?? [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (layer.mode === mode && layer.src) return layer;
  }
  return null;
}

/**
 * BoxGeometry's six faces all carry 0..1 UVs, which would stretch one image across each
 * wall. Scale each face's UVs by its size over the chosen tile size so the image repeats
 * at a consistent scale instead. Face order is +X, -X, +Y, -Y, +Z, -Z.
 *
 * The top face is the exception: its UVs run from +X across and +Z along, so on a kerb that
 * runs along Z the image's own up direction would lie across the kerb while the sides carry
 * it along them, which reads as a squashed, sideways top. Its UVs are turned with the kerb
 * instead, so a directional texture runs the same way on the top as it does on the sides.
 */
function tileBox(box: THREE.BoxGeometry, width: number, height: number, depth: number, tileW: number, tileH: number) {
  const uv = box.getAttribute('uv');
  if (!uv) return;
  const faces: [number, number][] = [
    [depth, height],
    [depth, height],
    [width, depth],
    [width, depth],
    [width, height],
    [width, height],
  ];
  // A box longer along Z than X gets its top texture turned a quarter turn.
  const turned = depth > width;
  // A group's start/count address the index buffer, not the vertices: read the vertex out of
  // it first, or each face is given the UV scale of a face somewhere else on the box.
  const index = box.index;
  for (const group of box.groups) {
    const face = group.materialIndex ?? 0;
    const [faceW, faceH] = faces[face] ?? [width, height];
    const top = face === 2 || face === 3;
    const done = new Set<number>();
    for (let i = group.start; i < group.start + group.count; i++) {
      const vertex = index ? index.getX(i) : i;
      if (done.has(vertex)) continue;
      done.add(vertex);
      const u = uv.getX(vertex);
      const v = uv.getY(vertex);
      if (top && turned) {
        // Along Z carries the image's width, across carries its height.
        uv.setXY(vertex, v * (depth / tileW), u * (width / tileH));
      } else {
        uv.setXY(vertex, u * (faceW / tileW), v * (faceH / tileH));
      }
    }
  }
  uv.needsUpdate = true;
}

interface Opening {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// ------------------------------------------------------------- trap materials

/** Parse a CSS colour, falling back when a map holds something the browser rejects. */
function cssColor(value: string, fallback = '#808080'): THREE.Color {
  const css = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('color', value)
    ? value
    : fallback;
  return new THREE.Color(css);
}

/** A flat surface's material: its colour, or a tiled image over white. */
function surfaceMaterial(
  style: ResolvedSurfaceStyle,
  opts: { polygonOffset?: boolean; side?: THREE.Side } = {},
): THREE.MeshBasicMaterial {
  const opacity = Math.max(0, Math.min(1, style.opacity));
  return new THREE.MeshBasicMaterial({
    color: style.texture ? 0xffffff : cssColor(style.color),
    map: style.texture ? tiledImageTexture(style.texture) : null,
    transparent: opacity < 1,
    opacity,
    side: opts.side ?? THREE.FrontSide,
    depthWrite: opacity >= 1,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffset ? -1 : 0,
    polygonOffsetUnits: opts.polygonOffset ? -1 : 0,
  });
}

/** A flat-coloured basic material (two-sided, since it is often a thin overlay). */
function flatMaterial(color: string, opacity = 1): THREE.MeshBasicMaterial {
  const alpha = Math.max(0, Math.min(1, opacity));
  return new THREE.MeshBasicMaterial({
    color: cssColor(color),
    transparent: alpha < 1,
    opacity: alpha,
    side: THREE.DoubleSide,
    depthWrite: alpha >= 1,
  });
}

/** Multiply a geometry's UVs so a repeating image tiles at the chosen world size. */
function scaleGeometryUvs(geometry: THREE.BufferGeometry, su: number, sv: number) {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
}

function tilePlaneUvs(geometry: THREE.BufferGeometry, width: number, height: number, tile: number) {
  const t = Math.max(1, tile);
  scaleGeometryUvs(geometry, width / t, height / t);
}

/** A textured or painted box for a trap's coping, rim or plate. */
function surfaceBox(style: ResolvedSurfaceStyle, w: number, h: number, d: number): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, d);
  if (style.texture) tileBox(geometry, w, h, d, style.tile, style.tile);
  return new THREE.Mesh(geometry, surfaceMaterial(style));
}

/** Reuse across trap builds, keyed by the style's values. */
const warningTextures = new Map<string, THREE.CanvasTexture>();

function warningTexture(style: ResolvedWarningStyle): THREE.CanvasTexture | null {
  if (style.pattern === 'none' || style.width <= 0) return null;
  const key = [style.pattern, style.colorA, style.colorB, style.width, style.spacing, style.stripeWidth, style.angle].join('|');
  const cached = warningTextures.get(key);
  if (cached) return cached;
  const canvas = buildWarningTexture(style);
  if (!canvas) return null;
  if (warningTextures.size > 160) warningTextures.clear();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 8;
  warningTextures.set(key, texture);
  return texture;
}

/**
 * A warning border around a rectangle. `innerHalfW`/`innerHalfD` are the half extents of the
 * opening or rim the border surrounds; the band extends outward from there by its width.
 */
function warningBand(
  group: THREE.Group,
  style: ResolvedWarningStyle,
  cx: number,
  cz: number,
  innerHalfW: number,
  innerHalfD: number,
  y = GROUND + 3,
) {
  const texture = warningTexture(style);
  if (!texture || style.width <= 0) return;
  const w = style.width;
  const outerHalfW = innerHalfW + w;
  const makeMaterial = () => {
    const opacity = Math.max(0, Math.min(1, style.opacity));
    if (opacity <= 0) return null;
    return new THREE.MeshBasicMaterial({
      map: texture,
      transparent: opacity < 1,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity >= 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  };
  const strip = (length: number, x: number, z: number, alongX: boolean) => {
    if (length <= 0.5) return;
    const material = makeMaterial();
    if (!material) return;
    const geometry = new THREE.PlaneGeometry(length, w);
    geometry.rotateX(-Math.PI / 2);
    const uv = geometry.getAttribute('uv');
    // Keep the pattern at its world size: a short side shows part of one repeat rather
    // than squeezing a whole repeat into a smaller space.
    const repeat = Math.max(0.0001, length / style.spacing);
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * repeat);
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    if (!alongX) mesh.rotation.y = Math.PI / 2;
    mesh.renderOrder = 1;
    group.add(mesh);
  };
  strip(outerHalfW * 2, cx, cz - innerHalfD - w / 2, true);
  strip(outerHalfW * 2, cx, cz + innerHalfD + w / 2, true);
  const sideLength = innerHalfD * 2;
  if (sideLength > 0.5) {
    strip(sideLength, cx - innerHalfW - w / 2, cz, false);
    strip(sideLength, cx + innerHalfW + w / 2, cz, false);
  }
}

// ------------------------------------------------------------- floor pit

/** The shaft under the floor pit: modular walls, floor, coping and warning border. */
function buildPit(group: THREE.Group, opening: Opening, style: ResolvedPitStyle) {
  const shaftW = opening.right - opening.left;
  const shaftD = opening.bottom - opening.top;
  // The floor slab is 200 units thick and its hole cuts a plain grey face around the top
  // of the shaft (buildMapScene). Run the styled shaft walls all the way up to the floor
  // surface, just inside the opening, so each side's colour/texture covers that rim too.
  const slabDepth = 200;
  const shaftTop = GROUND - slabDepth;
  const shaftBottom = shaftTop - SHAFT_DEPTH;
  const wallInset = 1;
  const wallHeight = GROUND - shaftBottom;
  const wallMidY = (GROUND + shaftBottom) / 2;
  const shaftX = (opening.left + opening.right) / 2;
  const shaftZ2 = (opening.top + opening.bottom) / 2;

  // Each of the four inside faces takes its own surface style.
  const walls: [keyof ResolvedPitStyle['walls'], number, number, number, number, number, number][] = [
    // side, width, x, z, rotY, inward x, inward z
    ['top', shaftW, shaftX, opening.top + wallInset, 0, 0, 1],
    ['bottom', shaftW, shaftX, opening.bottom - wallInset, 0, 0, -1],
    ['left', shaftD, opening.left + wallInset, shaftZ2, Math.PI / 2, 1, 0],
    ['right', shaftD, opening.right - wallInset, shaftZ2, Math.PI / 2, -1, 0],
  ];
  for (const [side, w, x, z, rot, inX, inZ] of walls) {
    const wallStyle = style.walls[side];
    const geometry = new THREE.PlaneGeometry(w, wallHeight);
    if (wallStyle.texture) tilePlaneUvs(geometry, w, wallHeight, wallStyle.tile);
    const wall = new THREE.Mesh(geometry, surfaceMaterial(wallStyle, { side: THREE.DoubleSide }));
    wall.position.set(x, wallMidY, z);
    wall.rotation.y = rot;
    group.add(wall);
    // Faint courses down the shaft: depth cues below the opening, tinted by the trim.
    for (const [y, bandHeight] of [
      [shaftTop - 420, 40],
      [shaftTop - 760, 30],
    ] as [number, number][]) {
      const band = new THREE.Mesh(new THREE.PlaneGeometry(w, bandHeight), flatMaterial(style.trim, 0.72));
      band.position.set(x + inX * 1.5, y, z + inZ * 1.5);
      band.rotation.y = rot;
      group.add(band);
    }
  }
  // Corner posts down the shaft, in the trim colour.
  const post = 14;
  for (const [px, pz] of [
    [opening.left + wallInset + post / 2, opening.top + wallInset + post / 2],
    [opening.right - wallInset - post / 2, opening.top + wallInset + post / 2],
    [opening.left + wallInset + post / 2, opening.bottom - wallInset - post / 2],
    [opening.right - wallInset - post / 2, opening.bottom - wallInset - post / 2],
  ] as [number, number][]) {
    const corner = new THREE.Mesh(new THREE.BoxGeometry(post, wallHeight, post), flatMaterial(style.trim));
    corner.position.set(px, wallMidY, pz);
    group.add(corner);
  }

  // The pit floor, independently painted or textured.
  const floorGeometry = new THREE.PlaneGeometry(shaftW, shaftD);
  if (style.floor.texture) tilePlaneUvs(floorGeometry, shaftW, shaftD, style.floor.tile);
  const floor = new THREE.Mesh(floorGeometry, surfaceMaterial(style.floor, { side: THREE.DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(shaftX, shaftBottom, shaftZ2);
  group.add(floor);

  // A raised coping around the opening, sized and painted by its own style.
  const cw = style.coping.width;
  const ch = style.coping.height;
  const hasCoping = cw > 0 && ch > 0;
  if (hasCoping) {
    const copings: [number, number, number, number][] = [
      [shaftW + cw * 2, cw, 0, -(shaftD / 2 + cw / 2)],
      [shaftW + cw * 2, cw, 0, shaftD / 2 + cw / 2],
      [cw, shaftD, -(shaftW / 2 + cw / 2), 0],
      [cw, shaftD, shaftW / 2 + cw / 2, 0],
    ];
    for (const [w, d, x, z] of copings) {
      const bar = surfaceBox(style.coping, w, ch, d);
      bar.position.set(shaftX + x, GROUND + ch / 2, shaftZ2 + z);
      group.add(bar);
    }
  }

  // Warning border around the full perimeter, outside the coping.
  const gap = 10;
  const offset = hasCoping ? cw : 0;
  warningBand(group, style.warning, shaftX, shaftZ2, shaftW / 2 + offset + gap, shaftD / 2 + offset + gap);
}

/** One spike's fixed-size geometry, per its chosen shape. */
function makeSpikeGeometry(shape: SpikeShape, radius: number, height: number): THREE.BufferGeometry {
  switch (shape) {
    case 'pyramid': {
      const geometry = new THREE.ConeGeometry(radius, height, 4, 1);
      geometry.rotateY(Math.PI / 4);
      return geometry;
    }
    case 'needle':
      return new THREE.ConeGeometry(radius * 0.3, height, 6);
    case 'blade': {
      const geometry = new THREE.ConeGeometry(radius, height, 4, 1);
      geometry.rotateY(Math.PI / 4);
      geometry.scale(1, 1, 0.24);
      return geometry;
    }
    case 'cone':
    default:
      return new THREE.ConeGeometry(radius, height, 8);
  }
}

/**
 * A spike trap: the hatch plate, its rim, a tiled field of fixed-size spikes and the
 * warning border. Resizing the plate adds or removes spikes at the same spacing instead
 * of stretching them.
 */
function buildTrap(group: THREE.Group, r: Rect, style: ResolvedSpikeTrapStyle): Trap {
  const trapX = stageX((r.left + r.right) / 2);
  const trapZ = stageZ((r.top + r.bottom) / 2);
  const trapW = Math.max(1, (r.right - r.left) * 20);
  const trapD = Math.max(1, (r.bottom - r.top) * 20);

  const plate = surfaceBox(style.plate, trapW, 8, trapD);
  plate.position.set(trapX, GROUND + 1, trapZ);
  group.add(plate);

  const rw = style.rim.width;
  const rh = style.rim.height;
  const hasRim = rw > 0 && rh > 0;
  if (hasRim) {
    const bars: [number, number, number, number][] = [
      [trapW + rw * 2, rw, 0, -(trapD / 2 + rw / 2)],
      [trapW + rw * 2, rw, 0, trapD / 2 + rw / 2],
      [rw, trapD, -(trapW / 2 + rw / 2), 0],
      [rw, trapD, trapW / 2 + rw / 2, 0],
    ];
    for (const [w, d, x, z] of bars) {
      const bar = surfaceBox(style.rim, w, rh, d);
      bar.position.set(trapX + x, GROUND + rh / 2, trapZ + z);
      group.add(bar);
    }
  }

  // Fixed-size spikes at a constant pitch; a bigger plate gets more of them.
  const spike = style.spikes;
  const spikeH = spike.height;
  const pitch = spike.radius * 2 + spike.gap;
  const countAlong = (span: number) =>
    Math.max(1, Math.floor(Math.max(0, span - spike.radius * 2) / pitch) + 1);
  const perH = countAlong(trapW);
  const perV = countAlong(trapD);
  const spanH = (perH - 1) * pitch;
  const spanV = (perV - 1) * pitch;
  const spikes = new THREE.Group();
  const down = GROUND - spikeH;
  spikes.position.set(trapX, down, trapZ);
  const geometry = makeSpikeGeometry(spike.shape, spike.radius, spikeH);
  if (spike.texture) {
    scaleGeometryUvs(
      geometry,
      Math.max(0.5, (Math.PI * 2 * spike.radius) / Math.max(1, spike.tile)),
      Math.max(0.5, spikeH / Math.max(1, spike.tile)),
    );
  }
  const material = surfaceMaterial(spike, { side: THREE.DoubleSide });
  for (let i = 0; i < perH; i++) {
    const x = -spanH / 2 + i * pitch;
    for (let j = 0; j < perV; j++) {
      const z = -spanV / 2 + j * pitch;
      const cone = new THREE.Mesh(geometry, material);
      cone.position.set(x, spikeH / 2, z);
      spikes.add(cone);
    }
  }
  group.add(spikes);

  // Warning border outside the rim.
  const gap = 10;
  const rimOuter = hasRim ? rw : 0;
  warningBand(group, style.warning, trapX, trapZ, trapW / 2 + rimOuter + gap, trapD / 2 + rimOuter + gap);

  return { rect: r, parts: spikes, down, rise: spikeH, standing: new Map(), upAt: 0, hitAt: 0 };
}

// ------------------------------------------------------------- fire pit

function hexToRgb(color: string): [number, number, number] {
  const clean = color.trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    const n = Number.parseInt(clean, 16);
    return [((n >> 8) & 15) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17];
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    const n = Number.parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return [128, 128, 128];
}

function blendColors(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const mix = (i: number) => Math.round(ca[i] + (cb[i] - ca[i]) * t);
  return `#${[mix(0), mix(1), mix(2)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

function seededRandom(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A closed polygon in shape space; shape y is local z before the flat rotation. */
function polygonGeometry(points: [number, number][], tile?: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  points.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, z);
    else shape.lineTo(x, z);
  });
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  if (tile && tile > 0) scaleGeometryUvs(geometry, 1 / tile, 1 / tile);
  return geometry;
}

function polygonArea(points: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[(i + 1) % points.length];
    sum += x1 * z2 - x2 * z1;
  }
  return sum / 2;
}

/** Where a line at `at` along one axis cuts a polygon, as a span along the other axis. */
function polygonSpan(points: [number, number][], alongX: boolean, at: number): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  const axis = alongX ? 0 : 1;
  const cut = alongX ? 1 : 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const pa = p[cut];
    const qa = q[cut];
    if ((pa <= at && qa > at) || (qa <= at && pa > at)) {
      const t = (at - pa) / (qa - pa);
      const v = p[axis] + (q[axis] - p[axis]) * t;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  return min <= max ? [min, max] : null;
}

/** A deterministic random point inside a polygon, scaled toward its centre by margin. */
function randomPointInPolygon(points: [number, number][], rng: () => number, margin = 0.85): [number, number] {
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  for (let attempt = 0; attempt < 80; attempt++) {
    const x = cx + ((minX + rng() * (maxX - minX) - cx) * margin);
    const z = cz + ((minZ + rng() * (maxZ - minZ) - cz) * margin);
    if (pointInPolygon(points, x, z)) return [x, z];
  }
  return [cx, cz];
}

/** Parallel bars across a polygon at a fixed world pitch, clipped to its outline. */
function addPitBars(
  pit: THREE.Group,
  points: [number, number][],
  pitch: number,
  barWidth: number,
  barHeight: number,
  color: string,
  y: number,
) {
  const zs = points.map((p) => p[1]);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const geometry = new THREE.BoxGeometry(1, barHeight, barWidth);
  const material = flatMaterial(color);
  for (let k = Math.ceil(minZ / pitch); k * pitch <= maxZ; k++) {
    const z = k * pitch;
    const span = polygonSpan(points, true, z);
    if (!span || span[1] - span[0] < barWidth * 1.4) continue;
    const bar = new THREE.Mesh(geometry, material);
    bar.scale.x = span[1] - span[0];
    bar.position.set((span[0] + span[1]) / 2, y, z);
    pit.add(bar);
  }
}

/** A seam/grid of fixed-pitch lines clipped to a polygon. */
function addPitGrid(
  pit: THREE.Group,
  points: [number, number][],
  pitch: number,
  thickness: number,
  color: string,
  y: number,
) {
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const material = flatMaterial(color);
  const rowGeometry = new THREE.BoxGeometry(1, 3, thickness);
  const colGeometry = new THREE.BoxGeometry(thickness, 3, 1);
  for (let k = Math.ceil(minZ / pitch); k * pitch <= maxZ; k++) {
    const z = k * pitch;
    const span = polygonSpan(points, true, z);
    if (!span || span[1] - span[0] < thickness * 2) continue;
    const row = new THREE.Mesh(rowGeometry, material);
    row.scale.x = span[1] - span[0];
    row.position.set((span[0] + span[1]) / 2, y, z);
    pit.add(row);
  }
  for (let k = Math.ceil(minX / pitch); k * pitch <= maxX; k++) {
    const x = k * pitch;
    const span = polygonSpan(points, false, x);
    if (!span || span[1] - span[0] < thickness * 2) continue;
    const col = new THREE.Mesh(colGeometry, material);
    col.scale.z = span[1] - span[0];
    col.position.set(x, y, (span[0] + span[1]) / 2);
    pit.add(col);
  }
}

/** A strip of fixed width along every edge of a polygon (neon rims, inner lips). */
function addEdgeStrips(
  group: THREE.Group,
  points: [number, number][],
  width: number,
  height: number,
  color: string,
  y: number,
) {
  const material = flatMaterial(color);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    const length = Math.hypot(dx, dz);
    if (length < 0.5) continue;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(length + width * 0.4, height, width), material);
    strip.position.set((p[0] + q[0]) / 2, y, (p[1] + q[1]) / 2);
    strip.rotation.y = Math.atan2(-dz, dx);
    group.add(strip);
  }
}

/** Small fixed-size studs/bolts around a polygon's perimeter. */
function addPerimeterStuds(
  group: THREE.Group,
  points: [number, number][],
  spacing: number,
  size: number,
  color: string,
  y: number,
) {
  const material = flatMaterial(color);
  const geometry = new THREE.BoxGeometry(size, 4, size);
  let carry = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    const length = Math.hypot(dx, dz);
    if (length < 1) continue;
    let d = carry;
    while (d < length) {
      const t = d / length;
      const stud = new THREE.Mesh(geometry, material);
      stud.position.set(p[0] + dx * t, y, p[1] + dz * t);
      group.add(stud);
      d += spacing;
    }
    carry = d - length;
  }
}

/** Fixed-size vents spread evenly along every edge of a polygon, pointing outward. */
function addPerimeterVents(
  group: THREE.Group,
  points: [number, number][],
  count: number,
  length: number,
  height: number,
  width: number,
  color: string,
  y: number,
) {
  if (count <= 0) return;
  const material = flatMaterial(color);
  const geometry = new THREE.BoxGeometry(length, height, width);
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    lengths.push(len);
    total += len;
  }
  if (total < 1) return;
  for (let i = 0; i < count; i++) {
    let remaining = ((i + 0.5) / count) * total;
    let edge = 0;
    while (edge < lengths.length - 1 && remaining > lengths[edge]) {
      remaining -= lengths[edge];
      edge++;
    }
    const p = points[edge];
    const q = points[(edge + 1) % points.length];
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    const len = Math.hypot(dx, dz) || 1;
    const t = Math.max(0, Math.min(1, remaining / len));
    const nx = dz / len;
    const nz = -dx / len;
    const vent = new THREE.Mesh(geometry, material);
    vent.position.set(p[0] + dx * t, y, p[1] + dz * t);
    vent.rotation.y = Math.atan2(-nz, nx);
    group.add(vent);
  }
}

/** A modular fire pit: polygon surface with material details, rim, bars, vents, embers. */
function buildFirePit(
  group: THREE.Group,
  cx: number,
  cz: number,
  radius: number,
  style: ResolvedFirePitStyle,
) {
  const pit = new THREE.Group();
  pit.position.set(cx, GROUND, cz);
  pit.rotation.y = THREE.MathUtils.degToRad(style.rotation || 0);
  group.add(pit);

  const shape = style.shape;
  const points = firePitShapePoints(shape, radius);
  const area = Math.abs(polygonArea(points));
  const surfaceY = 1.5;
  const glow = style.surface.glow;
  const baseColor = style.surface.color;
  const type: FirePitSurfaceType = style.surface.type;

  // Surface slab.
  const surfaceGeo = polygonGeometry(points, style.surface.texture ? style.surface.tile : undefined);
  const surface = new THREE.Mesh(
    surfaceGeo,
    surfaceMaterial(style.surface, { side: THREE.DoubleSide, polygonOffset: true }),
  );
  surface.position.y = surfaceY;
  pit.add(surface);

  const addFlatPolygon = (pts: [number, number][], color: string, opacity: number, y: number) => {
    const mesh = new THREE.Mesh(polygonGeometry(pts), flatMaterial(color, opacity));
    mesh.position.y = y;
    pit.add(mesh);
  };

  // Surface material details. Fixed-size pieces mean a bigger pit gets more of them.
  if (type === 'grate') {
    addFlatPolygon(firePitShapePoints(shape, radius * 0.82), glow, 0.24, surfaceY + 0.6);
  } else if (type === 'coals') {
    addFlatPolygon(firePitShapePoints(shape, radius * 0.9), glow, 0.16, surfaceY + 0.5);
    const rng = seededRandom(1337);
    const count = Math.max(6, Math.min(40, Math.round(area / (170 * 170))));
    const coalGeometry = new THREE.DodecahedronGeometry(1, 0);
    const palette = [
      blendColors(baseColor, glow, 0.12),
      blendColors(baseColor, glow, 0.32),
      blendColors(baseColor, glow, 0.52),
    ].map((c) => flatMaterial(c));
    for (let i = 0; i < count; i++) {
      const size = 16 + rng() * 26;
      const [x, z] = randomPointInPolygon(points, rng, 0.84);
      const coal = new THREE.Mesh(coalGeometry, palette[Math.floor(rng() * palette.length)]);
      coal.position.set(x, surfaceY + size * 0.55, z);
      coal.scale.setScalar(size);
      coal.rotation.set(rng() * Math.PI, rng() * Math.PI, rng() * Math.PI);
      pit.add(coal);
    }
  } else if (type === 'lava') {
    const rng = seededRandom(2718);
    const blobGeometry = new THREE.CircleGeometry(1, 12);
    blobGeometry.rotateX(-Math.PI / 2);
    const count = Math.max(4, Math.min(32, Math.round(area / (260 * 260))));
    const outerMat = flatMaterial(glow, 0.72);
    const innerMat = flatMaterial(blendColors(glow, '#ffffff', 0.42), 0.72);
    for (let i = 0; i < count; i++) {
      const size = 26 + rng() * 44;
      const [x, z] = randomPointInPolygon(points, rng, 0.8);
      const blob = new THREE.Mesh(blobGeometry, outerMat);
      blob.position.set(x, surfaceY + 0.9, z);
      blob.scale.setScalar(size);
      blob.rotation.y = rng() * Math.PI;
      pit.add(blob);
      const core = new THREE.Mesh(blobGeometry, innerMat);
      core.position.set(x + (rng() - 0.5) * size * 0.2, surfaceY + 1.1, z + (rng() - 0.5) * size * 0.2);
      core.scale.setScalar(size * 0.45);
      pit.add(core);
    }
  } else if (type === 'metal') {
    addPitGrid(pit, points, 220, 8, blendColors(baseColor, '#000000', 0.45), surfaceY + 0.9);
    addPerimeterStuds(
      pit,
      firePitShapePoints(shape, radius * 0.88),
      140,
      14,
      blendColors(baseColor, '#ffffff', 0.3),
      surfaceY + 1.6,
    );
  } else if (type === 'stone') {
    addPitGrid(pit, points, 165, 7, blendColors(baseColor, '#000000', 0.38), surfaceY + 0.8);
    const rng = seededRandom(5150);
    const count = Math.max(5, Math.min(34, Math.round(area / (200 * 200))));
    const chipGeometry = new THREE.BoxGeometry(1, 1, 1);
    const palette = [
      blendColors(baseColor, '#ffffff', 0.14),
      blendColors(baseColor, '#ffffff', 0.28),
      blendColors(baseColor, '#000000', 0.16),
    ].map((c) => flatMaterial(c));
    for (let i = 0; i < count; i++) {
      const size = 12 + rng() * 18;
      const [x, z] = randomPointInPolygon(points, rng, 0.82);
      const chip = new THREE.Mesh(chipGeometry, palette[Math.floor(rng() * palette.length)]);
      chip.position.set(x, surfaceY + 2.2, z);
      chip.scale.set(size * (0.8 + rng() * 0.7), 5, size * (0.8 + rng() * 0.5));
      chip.rotation.y = rng() * Math.PI;
      pit.add(chip);
    }
  } else if (type === 'void') {
    addFlatPolygon(firePitShapePoints(shape, radius * 0.74), '#000000', 0.72, surfaceY + 0.7);
    addFlatPolygon(firePitShapePoints(shape, radius * 0.28), glow, 0.2, surfaceY + 0.9);
  } else if (type === 'neon') {
    addFlatPolygon(firePitShapePoints(shape, radius * 0.9), glow, 0.12, surfaceY + 0.5);
    addPitGrid(pit, points, 128, 7, glow, surfaceY + 1.1);
    addEdgeStrips(pit, firePitShapePoints(shape, radius * 0.94), 10, 5, glow, surfaceY + 1.5);
  }

  // Grate bars, if enabled, regardless of the surface type.
  if (style.detail.bars) {
    addPitBars(pit, points, 68, 16, 8, style.detail.barColor, surfaceY + 5.5);
  }

  // Embers scattered over the surface.
  if (style.detail.embers) {
    const rng = seededRandom(4242);
    const count = Math.max(5, Math.min(48, Math.round(area / (260 * 260))));
    const emberGeometry = new THREE.CircleGeometry(1, 8);
    emberGeometry.rotateX(-Math.PI / 2);
    const emberMat = flatMaterial(style.detail.emberColor, 0.9);
    const coreMat = flatMaterial(blendColors(style.detail.emberColor, '#ffffff', 0.45), 0.9);
    for (let i = 0; i < count; i++) {
      const size = 10 + rng() * 14;
      const [x, z] = randomPointInPolygon(points, rng, 0.84);
      const ember = new THREE.Mesh(emberGeometry, emberMat);
      ember.position.set(x, surfaceY + 10.5, z);
      ember.scale.setScalar(size);
      pit.add(ember);
      const core = new THREE.Mesh(emberGeometry, coreMat);
      core.position.set(x, surfaceY + 10.7, z);
      core.scale.setScalar(size * 0.5);
      pit.add(core);
    }
  }

  // Rim ring, shaped and built from its own material.
  const rim = style.rim;
  const hasRim = rim.type !== 'none' && rim.width > 0 && rim.height > 0;
  if (hasRim) {
    const outer = firePitShapePoints(shape, radius + rim.width);
    const inner = firePitShapePoints(shape, radius);
    const ringShape = new THREE.Shape();
    outer.forEach(([x, z], i) => {
      if (i === 0) ringShape.moveTo(x, z);
      else ringShape.lineTo(x, z);
    });
    ringShape.closePath();
    const hole = new THREE.Path();
    inner.slice().reverse().forEach(([x, z], i) => {
      if (i === 0) hole.moveTo(x, z);
      else hole.lineTo(x, z);
    });
    hole.closePath();
    ringShape.holes.push(hole);
    const geometry = new THREE.ExtrudeGeometry(ringShape, { depth: rim.height, bevelEnabled: false });
    if (rim.texture) {
      const tile = Math.max(1, rim.tile);
      scaleGeometryUvs(geometry, 1 / tile, 1 / tile);
    }
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, surfaceMaterial(rim, { side: THREE.DoubleSide }));
    pit.add(mesh);

    // Rim material accents.
    if (rim.type === 'neon') {
      addEdgeStrips(pit, firePitShapePoints(shape, radius + rim.width - 6), 10, 4, glow, rim.height + 2);
    } else if (rim.type === 'stone') {
      addEdgeStrips(
        pit,
        firePitShapePoints(shape, radius + rim.width * 0.5),
        12,
        3,
        blendColors(rim.color, '#000000', 0.32),
        rim.height + 1.2,
      );
    } else if (rim.type === 'steel' || rim.type === 'rust') {
      addPerimeterStuds(
        pit,
        firePitShapePoints(shape, radius + rim.width * 0.55),
        rim.type === 'steel' ? 150 : 190,
        12,
        rim.type === 'steel' ? blendColors(rim.color, '#ffffff', 0.28) : blendColors(rim.color, '#000000', 0.4),
        rim.height + 2,
      );
    }
  }

  // Radial vents around the rim, kept on the rim for every shape.
  if (style.detail.vents > 0) {
    const radial = hasRim ? Math.max(14, Math.min(rim.width * 0.7, 54)) : 24;
    const ventHeight = 8;
    const at = radius + (hasRim ? rim.width * 0.55 : 0);
    const y = hasRim ? rim.height + ventHeight / 2 - 1 : surfaceY + ventHeight / 2;
    addPerimeterVents(
      pit,
      firePitShapePoints(shape, at),
      style.detail.vents,
      radial,
      ventHeight,
      16,
      style.detail.ventColor,
      y,
    );
  }
}

/**
 * A floor texture is a flat rectangle with every floor opening cut out of it, so an
 * arena-wide texture does not draw a lid over the pit or over a floor hole. Each opening
 * is the rect (in the layer's own rotated coordinates) clipped to the layer's edges, so it
 * stays correct at any rotation.
 */
function imageGeometry(map: GameMap, layer: ImageLayer): THREE.BufferGeometry {
  const width = Math.max(1, layer.width) * 20;
  const height = Math.max(1, layer.height) * 20;
  if (layer.mode === 'floor') {
    const openings = floorTextureOpenings(map);
    const rotation = THREE.MathUtils.degToRad(layer.rotation || 0);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    // World offsets from the layer's centre, in map pixels, into the plane's own x/y (the
    // plane is rotated flat afterwards, so y here is the map's -v).
    const local = (h: number, v: number) => {
      const dx = (h - layer.h) * 20;
      const dz = (v - layer.v) * 20;
      return { x: dx * cos - dz * sin, y: -dx * sin - dz * cos };
    };
    const holes: Point2[][] = [];
    let cutArea = 0;
    for (const opening of openings) {
      let hole = [
        local(opening.left, opening.top),
        local(opening.right, opening.top),
        local(opening.right, opening.bottom),
        local(opening.left, opening.bottom),
      ];
      hole = clip(hole, 'x', -width / 2, true);
      hole = clip(hole, 'x', width / 2, false);
      hole = clip(hole, 'y', -height / 2, true);
      hole = clip(hole, 'y', height / 2, false);
      const holeArea = Math.abs(area2(hole)) / 2;
      cutArea += holeArea;
      // A layer wholly inside the openings is invisible; coincident contours would confuse
      // the triangulator, so return an empty shape instead.
      if (holeArea >= width * height - 0.5 || cutArea >= width * height - 0.5) {
        return new THREE.BufferGeometry();
      }
      if (hole.length >= 3 && holeArea > 0.5) {
        if (area2(hole) > 0) hole.reverse();
        holes.push(hole);
      }
    }
    if (holes.length) {
      const shape = new THREE.Shape();
      shape.moveTo(-width / 2, -height / 2);
      shape.lineTo(width / 2, -height / 2);
      shape.lineTo(width / 2, height / 2);
      shape.lineTo(-width / 2, height / 2);
      shape.closePath();
      for (const hole of holes) {
        const path = new THREE.Path();
        path.moveTo(hole[0].x, hole[0].y);
        for (let i = 1; i < hole.length; i++) path.lineTo(hole[i].x, hole[i].y);
        path.closePath();
        shape.holes.push(path);
      }
      const geometry = new THREE.ShapeGeometry(shape);
      // ShapeGeometry's own UVs are the shape's units; stretch them over the image.
      const position = geometry.getAttribute('position');
      const uv = geometry.getAttribute('uv');
      for (let i = 0; i < position.count; i++) {
        uv.setXY(i, (position.getX(i) + width / 2) / width, (position.getY(i) + height / 2) / height);
      }
      uv.needsUpdate = true;
      geometry.rotateX(-Math.PI / 2);
      return geometry;
    }
  }
  const geometry = new THREE.PlaneGeometry(width, height);
  if (layer.mode === 'floor') geometry.rotateX(-Math.PI / 2);
  return geometry;
}

interface Point2 {
  x: number;
  y: number;
}

const area2 = (poly: Point2[]) => {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
};

/** Keep the part of a polygon on one side of an axis-aligned line (Sutherland–Hodgman). */
function clip(poly: Point2[], axis: 'x' | 'y', limit: number, above: boolean): Point2[] {
  if (!poly.length) return poly;
  const inside = (p: Point2) => (above ? p[axis] >= limit : p[axis] <= limit);
  const out: Point2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const aIn = inside(a);
    const bIn = inside(b);
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (limit - a[axis]) / (b[axis] - a[axis]);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** The map's image layers: floor textures lie flat; upright layers stand on the floor. */
function buildImageLayers(group: THREE.Group, map: GameMap) {
  const layers = map.images ?? [];
  layers.forEach((layer, index) => {
    if (!layer.src) return;
    // Textures for every wall/kerb are applied to the obstacle boxes, not drawn as panels.
    if (layer.mode === 'walls' || layer.mode === 'kerbs') return;
    const opacity = Math.max(0, Math.min(1, layer.opacity));
    // On a track map a floor texture covers each floor piece instead of one big square.
    const trackPieces = (map.trackFloor || map.racetrack) ? (map.floorPieces ?? []).filter((p) => p.right > p.left && p.bottom > p.top) : [];
    const areas = ((map.trackFloor || map.racetrack) && layer.mode === 'floor' && trackPieces.length)
      ? trackPieces.map((p) => ({
          h: (p.left + p.right) / 2,
          v: (p.top + p.bottom) / 2,
          width: p.right - p.left,
          height: p.bottom - p.top,
          rotation: -(p.rotation || 0) + (layer.rotation || 0),
        }))
      : (layer.mode === 'floor' && layer.tile === true)
        ? [{
            h: (FLOOR.left + FLOOR.right) / 2,
            v: (FLOOR.top + FLOOR.bottom) / 2,
            width: FLOOR.right - FLOOR.left,
            height: FLOOR.bottom - FLOOR.top,
            rotation: layer.rotation || 0,
          }]
        : [{ h: layer.h, v: layer.v, width: layer.width, height: layer.height, rotation: layer.rotation || 0 }];
    areas.forEach((area, ai) => {
      const height = Math.max(1, area.height) * 20;
      const cols = Math.max(1, Math.round(layer.tileCols ?? area.width / Math.max(1, layer.width)));
      const rows = Math.max(1, Math.round(layer.tileRows ?? area.height / Math.max(1, layer.height)));
      const geometry = imageGeometry(map, { ...layer, ...area });
      if (layer.mode === 'floor' && layer.tile === true) tileImageUvs(geometry, cols, rows);
      const isFloor = layer.mode === 'floor';
      const material = new THREE.MeshBasicMaterial({
        map: (layer.mode === 'floor' && layer.tile === true) ? tiledImageTexture(layer.src) : imageTexture(layer.src),
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: !isFloor,
        polygonOffsetFactor: isFloor ? 0 : -1,
        polygonOffsetUnits: isFloor ? 0 : -1,
      });
      const mesh = new THREE.Mesh(geometry, material);
      const x = stageX(area.h);
      const z = stageZ(area.v);
      const rotation = THREE.MathUtils.degToRad(area.rotation || 0);
      if (layer.mode === 'floor') {
        mesh.position.set(x, GROUND + layer.elevation + 1 + index * 2, z);
        mesh.rotation.y = rotation;
      } else {
        mesh.position.set(x, GROUND + layer.elevation + height / 2, z);
        mesh.rotation.y = rotation;
      }
      mesh.name = `image-layer-${index + 1}-${ai + 1}`;
      mesh.renderOrder = layer.mode === 'floor' ? -11 : 20 + index;
      group.add(mesh);
    });
  });
}


function tileImageUvs(geometry: THREE.BufferGeometry, repeatU: number, repeatV: number) {
  const uv = geometry.getAttribute('uv');
  if (!uv || !Number.isFinite(repeatU) || !Number.isFinite(repeatV)) return;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV);
  uv.needsUpdate = true;
}

/**
 * Free the map's geometries and materials; textures and the generated props' shared
 * materials (props3d.ts) are reused by the next build, so keep them.
 */
export function disposeMapScene(scene: MapScene) {
  scene.group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material;
    const release = (m: THREE.Material) => {
      if (m.userData.shared) return;
      m.dispose();
    };
    if (Array.isArray(material)) for (const m of material) release(m);
    else if (material) release(material);
  });
}

/**
 * Dashes of warning paint along a line: alternating yellow and dark bars. Used along the
 * floor's edge and around the pit, so both read as a drop at a glance.
 */
function hazardStripes(group: THREE.Group, x0: number, z0: number, x1: number, z1: number, width = 64) {
  const length = Math.hypot(x1 - x0, z1 - z0);
  const count = Math.max(1, Math.round(length / 420));
  const angle = Math.atan2(z1 - z0, x1 - x0);
  const warning = new THREE.MeshBasicMaterial({ color: 0xd8a72c, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const dark = new THREE.MeshBasicMaterial({ color: 0x1b1f26, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry((length / count) * 0.6, 6, width),
      i % 2 === 0 ? warning : dark,
    );
    bar.position.set(x0 + (x1 - x0) * t, GROUND + 1, z0 + (z1 - z0) * t);
    bar.rotation.y = -angle;
    group.add(bar);
  }
}

let checker: THREE.Texture | null = null;

/** The floor's checker, one 300-unit square per paint square, in world units (UVs). */
function checkerTexture(): THREE.Texture {
  if (checker) return checker;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2c3542';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#364152';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2 === 0) ctx.fillRect(x * 32, y * 32, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // The floor's UVs are world coordinates (ExtrudeGeometry), so one repeat per 2400 units.
  tex.repeat.set(1 / 2400, 1 / 2400);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapNearestFilter;
  checker = tex;
  return tex;
}

const imageTextures = new Map<string, THREE.Texture>();
const tiledImageTextures = new Map<string, THREE.Texture>();

/** One texture per image source, shared by every rebuild of the scene. */
function imageTexture(src: string): THREE.Texture {
  let tex = imageTextures.get(src);
  if (tex) return tex;
  tex = new THREE.TextureLoader().load(src);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  imageTextures.set(src, tex);
  return tex;
}

/** The same image, but tiling: for wall/kerb skins and their UV scaling. */
function tiledImageTexture(src: string): THREE.Texture {
  let tex = tiledImageTextures.get(src);
  if (tex) return tex;
  tex = new THREE.TextureLoader().load(src);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  // A kerb runs away from the camera and repeats its image many times along its length,
  // so without anisotropic filtering the receding side of it smears into a stripe.
  tex.anisotropy = 16;
  tiledImageTextures.set(src, tex);
  return tex;
}
