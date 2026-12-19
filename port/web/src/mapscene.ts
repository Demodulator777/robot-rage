// The custom arena's 3D geometry. The game (custommap.ts) and the map builder's 3D view
// (editor3d.ts) both build their arena from this module, so a map looks the same while it
// is being made and while it is played.
//
// Coordinates are the hidden map's own: locH/locV -> world x/z is (locH - 1200) * 20 and
// (locV - 200) * 20. The floor is at the robot's ground height, z = -530.

import * as THREE from 'three';
import { ARENA_LAYOUT, FLOOR, KERB_HEIGHT, MAP, mapExtents, type GameMap, type ImageLayer, type Prop, type Rect } from './mapdata';
import { applyPropSkin, buildBackdrop, buildBelow, buildProp, isGeneratedProp, isCustomProp, isGroundProp, type GroundHole } from './props3d';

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
/** How far the spikes stand out of the floor, in world units. */
const SPIKE = 170;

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

  // The floor's edge is the behavior's fall bound, so there is no floor to drive on past
  // the edge: robots fall exactly where the floor stops. A map with its own floor builds
  // the whole extended area as one slab so the floor holes cut through it; an arena map
  // only adds slabs beyond the arena's own floor.
  const ext = mapExtents(map);
  const fx0 = stageX(ext.left);
  const fx1 = stageX(ext.right);
  const fz0 = stageZ(ext.top);
  const fz1 = stageZ(ext.bottom);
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

  if (ownFloor) {
    const floor = new THREE.Mesh(
      new THREE.ExtrudeGeometry(floorShape, { depth: 200, bevelEnabled: false }),
      [
        new THREE.MeshBasicMaterial({ map: checkerTexture(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 0 }),
        // The cut faces: the sides of the slab and the rim of the pit. Mid grey, so the
        // thickness of the floor reads at the pit and at the arena's edge.
        new THREE.MeshBasicMaterial({ color: 0x4a545f, side: THREE.DoubleSide }),
      ],
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = GROUND - 200;
    group.add(floor);

    if (opening) buildPit(group, opening);

    // Warning paint along the floor's edge, so the drop is visible before a robot reaches it.
    const edge = 150;
    hazardStripes(group, fx0 + edge, fz0 + edge, fx1 - edge, fz0 + edge, 110);
    hazardStripes(group, fx0 + edge, fz1 - edge, fx1 - edge, fz1 - edge, 110);
    hazardStripes(group, fx0 + edge, fz0 + edge, fx0 + edge, fz1 - edge, 110);
    hazardStripes(group, fx1 - edge, fz0 + edge, fx1 - edge, fz1 - edge, 110);
  }

  // An arena map can extend the arena's floor outward (the builder's Extend tool): slabs
  // fill the extra area, and the fall bounds follow the same rect (custommap.ts). A map
  // with its own floor already covers the whole extent above.
  for (const band of ownFloor ? [] : extensionBands(ext)) {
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

  // Paint on the floor (decals): drawn just above it, never collided with.
  map.decals.forEach((d, di) => {
    const w = (d.right - d.left) * 20;
    const dd = (d.bottom - d.top) * 20;
    const paint = new THREE.Mesh(
      new THREE.PlaneGeometry(w, dd),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    paint.rotation.x = -Math.PI / 2;
    paint.position.set(stageX((d.left + d.right) / 2), GROUND + 2 + di * 0.5, stageZ((d.top + d.bottom) / 2));
    group.add(paint);
  });

  // A wall texture skins every wall (or kerb) automatically. The topmost matching layer wins,
  // so it can be changed without touching the individual obstacles.
  const wallSkin = skinLayer(map, 'walls');
  const kerbSkin = skinLayer(map, 'kerbs');

  // The map's obstacles.
  map.walls.forEach((s, index) => {
    const w = (s.right - s.left) * 20;
    const d = (s.bottom - s.top) * 20;
    const isKerb = s.height <= KERB_HEIGHT;
    const skin = isKerb ? kerbSkin : wallSkin;
    const geometry = new THREE.BoxGeometry(w, s.height, d);
    let material: THREE.MeshBasicMaterial;
    if (skin) {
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
      material = new THREE.MeshBasicMaterial({ color: wallColor(s.height), side: THREE.DoubleSide });
    }
    const box = new THREE.Mesh(geometry, material);
    box.name = `map-${isKerb ? 'kerb' : 'wall'}-${index + 1}`;
    box.userData.skinMode = skin?.mode ?? null;
    box.position.set(stageX((s.left + s.right) / 2), GROUND + s.height / 2, stageZ((s.top + s.bottom) / 2));
    group.add(box);
    // A thin outline makes the walls read as walls.
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(box.geometry),
      new THREE.LineBasicMaterial({ color: 0x161a20 }),
    );
    edges.position.copy(box.position);
    group.add(edges);
  });

  // The fire pit: the grate, and the arena's smoke and flame particles. They are 3D
  // particles InitFirePit keeps below the original floor at y -900; this floor is a slab
  // topping out at GROUND, so lift them onto it.
  let firePit: MapScene['firePit'] = null;
  if (map.firePit) {
    const pitX = stageX(map.firePit.h);
    const pitZ = stageZ(map.firePit.v);
    const radius = map.firePit.radius * 20;
    firePit = { x: pitX, z: pitZ, radius };
    const grate = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 40),
      new THREE.MeshBasicMaterial({ color: 0x15181d, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    );
    grate.rotation.x = -Math.PI / 2;
    grate.position.set(pitX, GROUND + 1, pitZ);
    group.add(grate);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 26, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0x5a6270 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(pitX, GROUND + 2, pitZ);
    group.add(rim);
  }

  // Fences are collision-only: their visible piece is a texture prop the builder places on
  // top of them, so nothing is drawn here. custommap.ts still builds the collision lines.

  // The spike traps: a hatch plate flush with the floor, over a grid of spikes kept under
  // it until a robot has stood on the plate for TRAP_DELAY (custommap.ts raises them).
  const traps = map.traps.map((r) => buildTrap(group, r));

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

  // The map's sky and distant scenery, drawn around the floor's centre.
  const extents = mapExtents(map);
  const backdrop = buildBackdrop(
    map.background ?? 'none',
    stageX((FLOOR.left + FLOOR.right) / 2),
    stageZ((FLOOR.top + FLOOR.bottom) / 2),
    // The skyline stands outside the arena's own footprint, in proportion to it.
    Math.max(Math.abs(stageX(extents.right) - stageX(extents.left)), Math.abs(stageZ(extents.bottom) - stageZ(extents.top))) / 2,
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

/** The shaft under the floor pit: walls and a bottom, so the fall is seen. */
function buildPit(group: THREE.Group, opening: Opening) {
  const shaftW = opening.right - opening.left;
  const shaftD = opening.bottom - opening.top;
  const shaftTop = GROUND - 200;
  const shaftBottom = shaftTop - SHAFT_DEPTH;
  const shaftMidY = (shaftTop + shaftBottom) / 2;
  const shaftX = (opening.left + opening.right) / 2;
  const shaftZ2 = (opening.top + opening.bottom) / 2;
  const wallMaterial = new THREE.MeshBasicMaterial({ color: 0x1c232b, side: THREE.DoubleSide });
  const shaftWalls: [number, number, number, number, number][] = [
    // width, height, x, z, rotation about y
    [shaftW, SHAFT_DEPTH, shaftX, opening.top, 0],
    [shaftW, SHAFT_DEPTH, shaftX, opening.bottom, 0],
    [shaftD, SHAFT_DEPTH, opening.left, shaftZ2, Math.PI / 2],
    [shaftD, SHAFT_DEPTH, opening.right, shaftZ2, Math.PI / 2],
  ];
  for (const [w, h, x, z, rot] of shaftWalls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMaterial);
    wall.position.set(x, shaftMidY, z);
    wall.rotation.y = rot;
    group.add(wall);
    // Faint courses down the shaft: depth cues below the dark opening.
    for (const [color, y, bandHeight] of [
      [0x2b343f, shaftTop - 420, 40],
      [0x232b35, shaftTop - 760, 30],
    ] as [number, number, number][]) {
      const band = new THREE.Mesh(
        new THREE.PlaneGeometry(w, bandHeight),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
      );
      band.position.set(x, y, z);
      band.rotation.y = rot;
      group.add(band);
    }
  }
  const shaftFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(shaftW, shaftD),
    new THREE.MeshBasicMaterial({ color: 0x12171d, side: THREE.DoubleSide }),
  );
  shaftFloor.rotation.x = -Math.PI / 2;
  shaftFloor.position.set(shaftX, shaftBottom, shaftZ2);
  group.add(shaftFloor);

  // A raised coping around the opening: a light frame on the floor so the pit's edge is
  // obvious, with the dark shaft just inside it.
  const coping = 64;
  const copingHeight = 30;
  const copingMaterial = new THREE.MeshBasicMaterial({ color: 0x7d8895 });
  const copings: [number, number, number, number][] = [
    [shaftW + coping * 2, coping, 0, -(shaftD / 2 + coping / 2)],
    [shaftW + coping * 2, coping, 0, shaftD / 2 + coping / 2],
    [coping, shaftD, -(shaftW / 2 + coping / 2), 0],
    [coping, shaftD, shaftW / 2 + coping / 2, 0],
  ];
  for (const [w, d, x, z] of copings) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, copingHeight, d), copingMaterial);
    bar.position.set(shaftX + x, GROUND + copingHeight / 2, shaftZ2 + z);
    group.add(bar);
  }
  const paint = 110;
  hazardStripes(group, opening.left - paint, opening.top - paint, opening.right + paint, opening.top - paint, 90);
  hazardStripes(group, opening.left - paint, opening.bottom + paint, opening.right + paint, opening.bottom + paint, 90);
  hazardStripes(group, opening.left - paint, opening.top - paint, opening.left - paint, opening.bottom + paint, 90);
  hazardStripes(group, opening.right + paint, opening.top - paint, opening.right + paint, opening.bottom + paint, 90);
}

/** A spike trap's plate, hatch rim and spikes. */
function buildTrap(group: THREE.Group, r: Rect): Trap {
  const trapX = stageX((r.left + r.right) / 2);
  const trapZ = stageZ((r.top + r.bottom) / 2);
  const trapW = (r.right - r.left) * 20;
  const trapD = (r.bottom - r.top) * 20;
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(trapW, 8, trapD),
    new THREE.MeshBasicMaterial({ color: 0x2a2f38, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  plate.position.set(trapX, GROUND + 1, trapZ);
  group.add(plate);
  const hatchLip = 22;
  const hatchMaterial = new THREE.MeshBasicMaterial({ color: 0xb3703a });
  const hatchBars: [number, number, number, number][] = [
    [trapW + hatchLip, hatchLip, 0, -trapD / 2],
    [trapW + hatchLip, hatchLip, 0, trapD / 2],
    [hatchLip, trapD, -trapW / 2, 0],
    [hatchLip, trapD, trapW / 2, 0],
  ];
  for (const [w, d, x, z] of hatchBars) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 6, d), hatchMaterial);
    bar.position.set(trapX + x, GROUND + 3, trapZ + z);
    group.add(bar);
  }
  const spikes = new THREE.Group();
  const down = GROUND - SPIKE;
  spikes.position.set(trapX, down, trapZ);
  const spikeMaterial = new THREE.MeshBasicMaterial({ color: 0xc8d0dc });
  const perH = Math.max(2, Math.min(6, Math.round((r.right - r.left) / 28)));
  const perV = Math.max(2, Math.min(6, Math.round((r.bottom - r.top) / 28)));
  for (let i = 0; i < perH; i++) {
    for (let j = 0; j < perV; j++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(Math.min(trapW / perH, trapD / perV) / 2.6, SPIKE, 6), spikeMaterial);
      cone.position.set(
        -trapW / 2 + (trapW * (i + 0.5)) / perH,
        SPIKE / 2,
        -trapD / 2 + (trapD * (j + 0.5)) / perV,
      );
      spikes.add(cone);
    }
  }
  group.add(spikes);
  return { rect: r, parts: spikes, down, rise: SPIKE, standing: new Map(), upAt: 0, hitAt: 0 };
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
    // A tiled floor layer covers the whole floor instead of one placed rectangle: its
    // width/height are the size of one repeat, and the pit is still cut out of it.
    const tiled = layer.mode === 'floor' && layer.tile === true;
    const area = tiled
      ? {
          h: (FLOOR.left + FLOOR.right) / 2,
          v: (FLOOR.top + FLOOR.bottom) / 2,
          width: FLOOR.right - FLOOR.left,
          height: FLOOR.bottom - FLOOR.top,
        }
      : { h: layer.h, v: layer.v, width: layer.width, height: layer.height };
    const height = Math.max(1, area.height) * 20;
    // The tiled floor's grid: how many tiles across and down. Without one, the tile's own
    // map-pixel size decides how often it repeats.
    const cols = Math.max(1, Math.round(layer.tileCols ?? area.width / Math.max(1, layer.width)));
    const rows = Math.max(1, Math.round(layer.tileRows ?? area.height / Math.max(1, layer.height)));
    const geometry = imageGeometry(map, { ...layer, ...area });
    if (tiled) tileImageUvs(geometry, cols, rows);
    const isFloor = layer.mode === 'floor';
    const material = new THREE.MeshBasicMaterial({
      map: tiled ? tiledImageTexture(layer.src) : imageTexture(layer.src),
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      // Floor textures must not pull themselves over the arena's models and
      // projectiles (beams, nails, shields): polygonOffset would draw the
      // transparent floor on top of them. Upright layers keep the offset so
      // they stay readable on the floor.
      polygonOffset: !isFloor,
      polygonOffsetFactor: isFloor ? 0 : -1,
      polygonOffsetUnits: isFloor ? 0 : -1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    const x = stageX(area.h);
    const z = stageZ(area.v);
    const rotation = THREE.MathUtils.degToRad(layer.rotation || 0);
    if (layer.mode === 'floor') {
      // A hair above the slab, under the paint, decals and hazard bars (those sit at
      // GROUND + 1 to +4), and one small step per layer so floor textures stack.
      mesh.position.set(x, GROUND + layer.elevation + 1 + index * 2, z);
      mesh.rotation.y = rotation;
    } else {
      mesh.position.set(x, GROUND + layer.elevation + height / 2, z);
      mesh.rotation.y = rotation;
    }
    mesh.name = `image-layer-${index + 1}`;
    // Floor textures must be drawn before the arena's models and projectiles (beams,
    // nails, shields), which have the default render order 0, so they do not paint
    // over them. Upright layers stay on top (20+). Decals and hazard bars (0) still
    // draw over the floor.
    mesh.renderOrder = (layer.mode === 'floor' ? -10 : 20) + index;
    group.add(mesh);
  });
}

/** Repeat a plane's 0..1 UVs so the image tiles across it. */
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
