// Geometry batching for the track environments and backdrops.
//
// The arena draws unlit basic materials. Many small meshes (kerbs, floor paint,
// glow strips, scenery parts, skyline blocks) cost one draw call each, so they are
// merged into shared vertex-coloured or single-material meshes before they are added
// to a scene. Everything here keeps the final geometry in the batch root's local space.

import * as THREE from 'three';

export interface BatchItem {
  geometry: THREE.BufferGeometry;
  /** Transform baked into the vertices (in the same space as the output). */
  matrix?: THREE.Matrix4;
  /** Vertex colour for the whole item; geometry colours, if present, multiply it. */
  color?: THREE.Color;
}

export interface MergeOptions {
  uv?: boolean;
  color?: boolean;
}

/** Merge triangles from several geometries into one non-indexed buffer geometry. */
export function mergeTriangles(items: BatchItem[], opts: MergeOptions = {}): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (const item of items) {
    const geo = item.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) continue;
    const uv = opts.uv ? geo.getAttribute('uv') : undefined;
    const col = opts.color && geo.getAttribute('color') ? geo.getAttribute('color') : undefined;
    const index = geo.index;
    const total = index ? index.count : pos.count;
    const matrix = item.matrix;
    const base = item.color;
    for (let i = 0; i + 2 < total; i += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(i + k) : i + k;
        v.fromBufferAttribute(pos, vi);
        if (matrix) v.applyMatrix4(matrix);
        positions.push(v.x, v.y, v.z);
        if (opts.uv) {
          if (uv) uvs.push(uv.getX(vi), uv.getY(vi));
          else uvs.push(0, 0);
        }
        if (opts.color) {
          if (col) {
            c.setRGB(col.getX(vi), col.getY(vi), col.getZ(vi));
            if (base) c.multiply(base);
            else c.multiply(new THREE.Color(1, 1, 1));
          } else if (base) {
            c.copy(base);
          } else {
            c.setRGB(1, 1, 1);
          }
          colors.push(c.r, c.g, c.b);
        }
      }
    }
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (opts.uv) merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (opts.color) merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return merged;
}

/** Merge line segments (an indexed pair list or sequential vertex pairs) into one geometry. */
export function mergeSegments(items: { geometry: THREE.BufferGeometry; matrix?: THREE.Matrix4 }[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const v = new THREE.Vector3();
  for (const item of items) {
    const geo = item.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) continue;
    const index = geo.index;
    const total = index ? index.count : pos.count;
    const matrix = item.matrix;
    for (let i = 0; i + 1 < total; i += 2) {
      for (let k = 0; k < 2; k++) {
        const vi = index ? index.getX(i + k) : i + k;
        v.fromBufferAttribute(pos, vi);
        if (matrix) v.applyMatrix4(matrix);
        positions.push(v.x, v.y, v.z);
      }
    }
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return merged;
}

export interface OpaqueMergeOptions {
  side?: THREE.Side;
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
  /**
   * Split the merged mesh into square cells of this size (world units). Each cell
   * gets its own bounding sphere, so the camera's frustum culling skips off-screen
   * parts of the map instead of drawing the whole merged geometry every frame.
   */
  chunkSize?: number;
}

/**
 * Merge every opaque, untextured MeshBasicMaterial mesh under `root` into one
 * vertex-coloured mesh. Textured and transparent meshes stay where they are, so
 * window glass, signs and lamps keep their look. Returns `root`.
 */
export function mergeOpaqueBasic(root: THREE.Group, opts: OpaqueMergeOptions = {}): THREE.Group {
  root.updateWorldMatrix(true, true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const chunkSize = opts.chunkSize && opts.chunkSize > 0 ? opts.chunkSize : 0;
  const buckets = new Map<string, { positions: number[]; colors: number[] }>();
  const toRemove: THREE.Mesh[] = [];
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const local = new THREE.Matrix4();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshBasicMaterial[];
    const mergeable =
      mats.length > 0 &&
      mats.every((m) => m && (m as any).isMeshBasicMaterial && !(m as any).map && !m.transparent);
    if (!mergeable) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const colAttr = geo.getAttribute('color');
    const index = geo.index;
    const total = index ? index.count : pos.count;
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
    local.multiplyMatrices(rootInv, mesh.matrixWorld);
    const key = chunkSize
      ? `${Math.floor(local.elements[12] / chunkSize)}:${Math.floor(local.elements[14] / chunkSize)}`
      : '';
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { positions: [], colors: [] };
      buckets.set(key, bucket);
    }
    for (const g of groups) {
      const material = mats[Math.min(g.materialIndex ?? 0, mats.length - 1)];
      if (!material) continue;
      const base = material.color;
      const useVertexColor = !!colAttr && material.vertexColors === true;
      const end = Math.min(total, g.start + g.count);
      for (let i = g.start; i + 2 < end; i += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = index ? index.getX(i + k) : i + k;
          v.fromBufferAttribute(pos, vi).applyMatrix4(local);
          bucket.positions.push(v.x, v.y, v.z);
          c.copy(base);
          if (useVertexColor && colAttr) {
            c.r *= colAttr.getX(vi);
            c.g *= colAttr.getY(vi);
            c.b *= colAttr.getZ(vi);
          }
          bucket.colors.push(c.r, c.g, c.b);
        }
      }
    }
    toRemove.push(mesh);
  });

  if (toRemove.length < 2) return root;
  for (const mesh of toRemove) mesh.parent?.remove(mesh);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: opts.side ?? THREE.DoubleSide,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts.polygonOffsetUnits ?? 0,
  });
  for (const [key, bucket] of buckets) {
    if (!bucket.positions.length) continue;
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
    merged.setAttribute('color', new THREE.Float32BufferAttribute(bucket.colors, 3));
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = key ? `merged-static-${key}` : 'merged-static';
    root.add(mesh);
  }
  return root;
}
