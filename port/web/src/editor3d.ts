// The map builder's 3D view: a small orbitable preview of the arena, built from the same
// map data as the game (mapscene.ts). It is intentionally separate from the movie's own
// 3D world: the builder opens before any arena assets are loaded.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { AMBIENT, DIRECTIONAL, LightRig } from './director/s3d/material';
import { W3dMember } from './director/s3d/w3d';
import { ARENA_MODELS, ARENA_TEXTURES } from './arenaworld';
import { mapExtents, type GameMap } from './mapdata';
import { GROUND, buildMapScene, disposeMapScene, stageX, stageZ, type MapScene } from './mapscene';
import { backdropColor, propDefaults } from './props3d';

/** The local arena's 3D world, as the game serves its extracted assets. */
const ARENA_WORLD = '/assets/arena104/w3d/arena.json';

export interface MapPreview {
  setMap(map: GameMap): void;
  /** Re-read the canvas's CSS size (call after showing it). */
  resize(): void;
  /** Put the camera back over the whole arena. */
  frame(): void;
  start(): void;
  stop(): void;
  dispose(): void;
  /** Outline the prop at this index (-1 for none). */
  setSelected(index: number): void;
  /** The builder's tool: 'prop' places on an empty click; select only picks existing props. */
  setTool(tool: 'select' | 'prop' | null): void;
  /** A prop was clicked (or a drag ended without moving). */
  onPick?: (index: number) => void;
  /** An empty click with the prop tool, at this map position. */
  onPlace?: (h: number, v: number) => void;
  /** A prop was dragged to a new map position. */
  onMove?: (index: number, h: number, v: number) => void;
  /** A prop was Shift-dragged to a new rotation, in degrees. */
  onRotate?: (index: number, degrees: number) => void;
}

/** A Three.js preview of a map for the builder. */
export function createMapPreview(canvas: HTMLCanvasElement): MapPreview {
  THREE.ColorManagement.enabled = false;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(devicePixelRatio || 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0d10);

  const camera = new THREE.PerspectiveCamera(45, 1, 50, 120000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1500;
  controls.maxDistance = 70000;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.set(0, GROUND, 0);

  let built: MapScene | null = null;
  let running = false;
  let raf = 0;

  // ---------------------------------------------------------- editing props in 3D
  //
  // The generated props (props3d.ts) are ordinary meshes in the built scene, named
  // prop-<index>. A press on one starts a ground-plane drag with the orbit controls off;
  // a press on the floor with the prop tool places a new one. The builder's own controls
  // do the map bookkeeping, so this only reports map positions in map pixels.

  let selected = -1;
  let highlight: THREE.BoxHelper | null = null;
  let toolMode: 'select' | 'prop' | null = null;
  interface PropDrag {
    index: number;
    object: THREE.Object3D;
    y: number;
    clientX: number;
    clientY: number;
    moved: boolean;
    h: number;
    v: number;
    /** A Shift-drag spins the prop about its vertical axis instead of moving it. */
    rotating: boolean;
    startRotation: number;
    startQuaternion: THREE.Quaternion;
    rotation: number;
  }
  let drag: PropDrag | null = null;
  /** A press on empty floor with the prop tool: only a click places, a drag orbits. */
  let pendingPlace: { clientX: number; clientY: number; h: number; v: number } | null = null;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -GROUND);

  /** World x/z back to map pixels: the inverse of mapscene's stageX/stageZ. */
  const hOf = (x: number) => x / 20 + 1200;
  const vOf = (z: number) => z / 20 + 200;

  function propObjects(): THREE.Object3D[] {
    if (!built) return [];
    return built.group.children.filter((child) => /^prop-\d+$/.test(child.name));
  }

  function objectOf(index: number): THREE.Object3D | undefined {
    return built?.group.children.find((child) => child.name === `prop-${index}`);
  }

  function indexOf(object: THREE.Object3D): number {
    for (let node: THREE.Object3D | null = object; node; node = node.parent) {
      const match = /^prop-(\d+)$/.exec(node.name);
      if (match) return Number(match[1]);
    }
    return -1;
  }

  function aim(ev: PointerEvent): void {
    const box = canvas.getBoundingClientRect();
    const width = Math.max(1, box.width);
    const height = Math.max(1, box.height);
    ndc.set(((ev.clientX - box.left) / width) * 2 - 1, -((ev.clientY - box.top) / height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }

  /** Where a pointer meets the floor plane, in world coordinates. */
  function floorPoint(ev: PointerEvent): THREE.Vector3 | null {
    aim(ev);
    const point = new THREE.Vector3();
    return raycaster.ray.intersectPlane(groundPlane, point) ? point : null;
  }

  const snap10 = (n: number) => Math.round(n / 10) * 10;

  /** The prop whose footprint is nearest a map position, for grabbing by clicking near it. */
  function nearestProp(h: number, v: number): number {
    let best = -1;
    let bestDistance = Infinity;
    for (const object of propObjects()) {
      const distance = Math.hypot(hOf(object.position.x) - h, vOf(object.position.z) - v);
      const index = indexOf(object);
      const model = currentMap?.props?.[index]?.model;
      const scale = object.scale.x || 1;
      const footprint = model ? (propDefaults(model).footprint * scale) / 20 : 0;
      const reach = Math.max(22, 26 * scale, footprint / 2);
      if (distance <= reach && distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    return best;
  }

  function onPointerDown(ev: PointerEvent) {
    if (ev.button !== 0) return;
    pendingPlace = null;
    aim(ev);
    // A direct hit on a prop's mesh, or failing that a click on the floor within its
    // footprint (props stand up from the floor, and their base is what is visible from
    // most angles).
    const hit = raycaster.intersectObjects(propObjects(), true)[0];
    const point = floorPoint(ev);
    const index = hit
      ? indexOf(hit.object)
      : point
        ? nearestProp(snap10(hOf(point.x)), snap10(vOf(point.z)))
        : -1;
    const object = objectOf(index);
    if (index >= 0 && object && point) {
      const prop = currentMap?.props?.[index];
      drag = {
        index,
        object,
        y: object.position.y,
        clientX: ev.clientX,
        clientY: ev.clientY,
        moved: false,
        h: snap10(hOf(point.x)),
        v: snap10(vOf(point.z)),
        rotating: ev.shiftKey,
        startRotation: prop?.rotation ?? 0,
        startQuaternion: object.quaternion.clone(),
        rotation: prop?.rotation ?? 0,
      };
      controls.enabled = false;
      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch {
        // A pointer the browser no longer tracks: the drag still works without capture.
      }
      ev.stopPropagation();
      ev.preventDefault();
      return;
    }
    if (toolMode === 'prop' && point) {
      // Place on a click, not on the press: a drag still orbits the map instead of
      // dropping a prop every time the view is turned.
      pendingPlace = {
        clientX: ev.clientX,
        clientY: ev.clientY,
        h: snap10(hOf(point.x)),
        v: snap10(vOf(point.z)),
      };
    }
  }

  function onPointerMove(ev: PointerEvent) {
    if (pendingPlace && Math.hypot(ev.clientX - pendingPlace.clientX, ev.clientY - pendingPlace.clientY) >= 4) {
      pendingPlace = null;
    }
    if (!drag) return;
    ev.stopPropagation();
    if (!drag.moved && Math.hypot(ev.clientX - drag.clientX, ev.clientY - drag.clientY) < 4) return;
    drag.moved = true;
    if (drag.rotating) {
      // Shift-drag: turn the prop about its own vertical axis and leave it where it stands.
      drag.rotation = drag.startRotation + (ev.clientX - drag.clientX) * 0.5;
      const spin = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        THREE.MathUtils.degToRad(drag.rotation - drag.startRotation),
      );
      drag.object.quaternion.copy(drag.startQuaternion).premultiply(spin);
      drag.object.updateMatrixWorld(true);
      highlight?.update();
      return;
    }
    const point = floorPoint(ev);
    if (!point) return;
    drag.h = snap10(hOf(point.x));
    drag.v = snap10(vOf(point.z));
    drag.object.position.set(stageX(drag.h), drag.y, stageZ(drag.v));
    drag.object.updateMatrixWorld(true);
    highlight?.update();
  }

  function onPointerUp(ev: PointerEvent) {
    if (drag) {
      ev.stopPropagation();
      const { index, moved, h, v, rotating, rotation } = drag;
      drag = null;
      controls.enabled = true;
      if (moved && rotating) api.onRotate?.(index, rotation);
      else if (moved) api.onMove?.(index, h, v);
      else api.onPick?.(index);
      return;
    }
    if (pendingPlace) {
      const place = pendingPlace;
      pendingPlace = null;
      if (Math.hypot(ev.clientX - place.clientX, ev.clientY - place.clientY) < 4) {
        api.onPlace?.(place.h, place.v);
      }
    }
  }

  /** A pointer lost outside the canvas, or the window losing focus: never stay in a drag. */
  function cancelPointer() {
    pendingPlace = null;
    if (!drag) return;
    drag = null;
    controls.enabled = true;
    highlight?.update();
  }

  function setSelected(index: number) {
    selected = index;
    if (highlight) {
      scene.remove(highlight);
      highlight.geometry.dispose();
      (highlight.material as THREE.Material).dispose();
      highlight = null;
    }
    if (index < 0) return;
    const object = objectOf(index);
    if (!object) return;
    highlight = new THREE.BoxHelper(object, 0xffd76a);
    highlight.material.depthTest = false;
    highlight.renderOrder = 999;
    scene.add(highlight);
  }

  // Maps built on the local arena (GameMap.base) are shown with the arena's own world
  // around them: its floor, crates, barrel, posts, fence and the city behind are the
  // assets the map is made on, so the preview shows the same thing the game will.
  interface ArenaWorld {
    root: THREE.Object3D;
    byName: Map<string, THREE.Group>;
    file: W3dMember;
  }

  let arenaFile: Promise<ArenaWorld | null> | null = null;
  let arena: ArenaWorld | null = null;
  let wantArena = false;
  let currentMap: GameMap | null = null;

  function loadArena(): Promise<ArenaWorld | null> {
    arenaFile ??= (async () => {
      try {
        const rig = new LightRig();
        rig.set([
          { type: AMBIENT, color: [0.55, 0.55, 0.55] },
          { type: DIRECTIONAL, color: [0.9, 0.9, 0.9], dir: new THREE.Vector3(0.35, -1, 0.3).normalize() },
        ]);
        const file = await W3dMember.loadUrl(ARENA_WORLD, rig);
        const { root, byName } = file.buildWorld();
        return { root, byName, file };
      } catch (e) {
        console.warn('map builder: could not load the local arena', e);
        return null;
      }
    })();
    return arenaFile;
  }

  const arenaImages = new Map<string, HTMLImageElement>();

  /** Show a map's props (its moves of the arena's models) on the staged arena. */
  function applyMapToWorld(map: GameMap | null) {
    if (!arena || !map) return;
    stageArena(arena.byName);
    // On a map that is not the local arena, only the models the map uses as props are
    // shown; the rest of the arena's world stays hidden.
    if (map.base !== 'arena') {
      const propNames = new Set((map.props ?? []).map((p) => p.model.toLowerCase()));
      for (const model of ARENA_MODELS) {
        if (propNames.has(model.name)) continue;
        const group = arena.byName.get(model.name);
        if (!group) continue;
        for (const child of group.children) if ((child as THREE.Mesh).isMesh) child.visible = false;
      }
    }
    for (const prop of map.props ?? []) {
      const group = arena.byName.get(prop.model.toLowerCase());
      if (!group) continue;
      const model = ARENA_MODELS.find((m) => m.name === prop.model.toLowerCase());
      const staged = new THREE.Matrix4().fromArray(
        model?.m ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      );
      const position = new THREE.Vector3();
      const rotation = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      staged.decompose(position, rotation, scale);
      const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(prop.rotation));
      group.matrixAutoUpdate = true;
      group.position.set(stageX(prop.h), GROUND + prop.elevation, stageZ(prop.v));
      group.quaternion.copy(yaw).multiply(rotation);
      group.scale.copy(scale).multiplyScalar(prop.scale);
      group.updateMatrix();
      for (const child of group.children) if ((child as THREE.Mesh).isMesh) child.visible = prop.visible;
    }
    void applyTextures(map);
  }

  /** Put a map's texture replacements (or the arena's own images) on the arena's textures. */
  async function applyTextures(map: GameMap) {
    if (!arena) return;
    const swaps = new Map((map.textures ?? []).map((t) => [t.name.toLowerCase(), t.src]));
    for (const tex of ARENA_TEXTURES) {
      const target = arena.file.texture(tex.name);
      if (!target) continue;
      const src = swaps.get(tex.name.toLowerCase()) ?? tex.src;
      let image = arenaImages.get(src);
      if (!image) {
        image = new Image();
        image.src = src;
        arenaImages.set(src, image);
      }
      if (!image.complete) await image.decode().catch(() => undefined);
      target.image = image;
      target.needsUpdate = true;
    }
  }

  /**
   * Put the arena's models where the game leaves them (arenaworld.ts): the member's file
   * has its own layout, which puts the city and the billboards around the rooftop.
   */
  function stageArena(byName: Map<string, THREE.Group>) {
    for (const model of ARENA_MODELS) {
      const group = byName.get(model.name);
      if (!group) continue;
      group.matrix.fromArray(model.m);
      group.matrixAutoUpdate = false;
      group.matrixWorldNeedsUpdate = true;
      // A model's own meshes only: its child nodes are models of their own, each with its
      // own visibility (Director's model.visibility = #none).
      for (const child of group.children) {
        if ((child as THREE.Mesh).isMesh) child.visible = model.vis !== 'none';
      }
    }
  }

  function showArena(on: boolean) {
    wantArena = on;
    if (!on) {
      if (arena) {
        scene.remove(arena.root);
        arena = null;
      }
      return;
    }
    void loadArena().then((world) => {
      if (!wantArena || !world || arena) return;
      arena = world;
      stageArena(arena.byName);
      scene.add(arena.root);
      applyMapToWorld(currentMap);
    });
  }

  function animate() {
    if (!running) return;
    controls.update();
    highlight?.update();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(animate);
  }

  function setMap(map: GameMap) {
    currentMap = map;
    if (built) {
      scene.remove(built.group);
      disposeMapScene(built);
    }
    built = buildMapScene(map);
    scene.add(built.group);
    scene.background = new THREE.Color(backdropColor(map.background ?? 'none'));
    // The arena's own world is only needed when the map is built on it or moves its models;
    // generated props (props3d.ts) come from the map itself.
    const usesArenaModels = (map.props ?? []).some((p) =>
      ARENA_MODELS.some((m) => m.name === p.model.toLowerCase()),
    );
    showArena(map.base === 'arena' || usesArenaModels);
    applyMapToWorld(map);
    setSelected(selected);
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 1 || height < 1) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function frame() {
    if (!currentMap) return;
    const ext = mapExtents(currentMap);
    const box = new THREE.Box3(
      new THREE.Vector3(stageX(ext.left), GROUND, stageZ(ext.top)),
      new THREE.Vector3(stageX(ext.right), GROUND + 600, stageZ(ext.bottom)),
    );
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const fit = Math.max(size.x / Math.max(0.2, camera.aspect), size.z);
    const distance = fit / (2 * Math.tan((camera.fov * Math.PI) / 360)) * 1.18;
    // An extended track is bigger than the arena; let the orbit pull back to frame it.
    controls.maxDistance = Math.max(70000, distance * 2.5);
    if (wantArena) {
      // The arena is a rooftop in a city: an overview from far above sits among the towers,
      // so look across the arena from just above it, as the game's camera does.
      camera.position.set(centre.x + 2400, GROUND + 1900, centre.z + 5200);
      camera.near = 30;
      camera.far = 400000;
      camera.updateProjectionMatrix();
      controls.target.set(centre.x, GROUND + 130, centre.z);
      controls.update();
      renderer.render(scene, camera);
      return;
    }
    const direction = new THREE.Vector3(0.55, 0.9, 1).normalize();
    camera.position.copy(centre).addScaledVector(direction, distance);
    camera.near = Math.max(30, distance / 400);
    camera.far = Math.max(120000, distance * 8);
    camera.updateProjectionMatrix();
    controls.target.copy(centre);
    controls.update();
    renderer.render(scene, camera);
  }

  function start() {
    if (running) return;
    running = true;
    raf = requestAnimationFrame(animate);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  function dispose() {
    stop();
    window.removeEventListener('pointerup', cancelPointer);
    window.removeEventListener('pointercancel', cancelPointer);
    window.removeEventListener('blur', cancelPointer);
    controls.dispose();
    if (highlight) {
      scene.remove(highlight);
      highlight.geometry.dispose();
      (highlight.material as THREE.Material).dispose();
      highlight = null;
    }
    if (built) {
      scene.remove(built.group);
      disposeMapScene(built);
      built = null;
    }
    renderer.dispose();
  }

  const api: MapPreview = {
    setMap,
    resize,
    frame,
    start,
    stop,
    dispose,
    setSelected,
    setTool(tool) {
      toolMode = tool;
      pendingPlace = null;
      cancelPointer();
    },
  };

  canvas.addEventListener('pointerdown', onPointerDown, true);
  canvas.addEventListener('pointermove', onPointerMove, true);
  canvas.addEventListener('pointerup', onPointerUp, true);
  canvas.addEventListener('pointercancel', cancelPointer);
  // A drag whose pointerup happens off the canvas must not leave the orbit controls off.
  window.addEventListener('pointerup', cancelPointer);
  window.addEventListener('pointercancel', cancelPointer);
  window.addEventListener('blur', cancelPointer);

  return api;
}
