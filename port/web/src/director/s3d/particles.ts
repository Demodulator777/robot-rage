// Shockwave 3D #particle resources, as the arena builds them (InitFirePit): a
// stream or burst of textured billboards whose colour, size and opacity tween from
// start to end over each particle's life. Streams, bursts, loop, gravity, drag and
// tweening follow Adobe's player, measured with its OpenGL renderer (docs/port-issues.md
// #91). Particles live in their model's space: they move and turn with it.

import * as THREE from 'three';

export interface ParticleParams {
  /** Milliseconds. */
  lifeTime: number;
  colorStart: [number, number, number];
  colorEnd: [number, number, number];
  sizeStart: number;
  sizeEnd: number;
  /** Opacity percent (0-100). */
  blendStart: number;
  blendEnd: number;
  mode: 'stream' | 'burst';
  loop: boolean;
  direction: [number, number, number];
  /** Cone half-angle in degrees. */
  angle: number;
  minSpeed: number;
  maxSpeed: number;
  gravity: [number, number, number];
  /** Percent of velocity lost per frame of the movie. */
  drag: number;
  /** What carries a particle from start to end colour, size and blend. */
  tweenMode?: 'age' | 'velocity';
  numParticles: number;
}

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 offset;
attribute float tween; // 0 (start values) to 1 (end values); < 0 when dead
uniform vec3 uColorStart;
uniform vec3 uColorEnd;
uniform float uSizeStart;
uniform float uSizeEnd;
uniform float uBlendStart;
uniform float uBlendEnd;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  if (tween < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float size = mix(uSizeStart, uSizeEnd, tween);
  vec4 center = modelViewMatrix * vec4(offset, 1.0);
  // A camera-facing square of side \`size\` world units.
  center.xy += position.xy * size;
  gl_Position = projectionMatrix * center;
#include <logdepthbuf_vertex>
  vUv = position.xy + 0.5;
  vColor = vec4(mix(uColorStart, uColorEnd, tween), mix(uBlendStart, uBlendEnd, tween) / 100.0);
}
`;

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uTexture;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec4 t = texture2D(uTexture, vec2(vUv.x, 1.0 - vUv.y));
#include <logdepthbuf_fragment>
  gl_FragColor = vec4(t.rgb * vColor.rgb, t.a * vColor.a);
  if (gl_FragColor.a < 0.004) discard;
}
`;

/** The most particles one system draws (the game asks for at most a few hundred). */
const MAX_PARTICLES = 2000;

export class ParticleSystem {
  /** Whether numParticles may raise the capacity (the Lingo API's systems; the demo keeps 128). */
  growable = false;
  readonly mesh: THREE.Mesh;
  private offsets!: THREE.InstancedBufferAttribute;
  private tweens!: THREE.InstancedBufferAttribute;
  private readonly quad: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private pos: Float32Array = new Float32Array(0);
  private vel: Float32Array = new Float32Array(0);
  /** Seconds since birth; negative while waiting to be born. */
  private age: Float32Array = new Float32Array(0);
  private alive: Uint8Array = new Uint8Array(0);
  /** Born at least once (a stream's particles wait their turn). */
  private emitted: Uint8Array = new Uint8Array(0);
  private count = 0;

  constructor(
    private p: ParticleParams,
    texture: THREE.Texture,
    readonly emitter: THREE.Vector3,
    private capacity = 128,
  ) {
    const quad = (this.quad = new THREE.InstancedBufferGeometry());
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.allocate(capacity);
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTexture: { value: texture },
        uColorStart: { value: new THREE.Vector3() },
        uColorEnd: { value: new THREE.Vector3() },
        uSizeStart: { value: 0 },
        uSizeEnd: { value: 0 },
        uBlendStart: { value: 0 },
        uBlendEnd: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(quad, this.material);
    // Particles are drawn but never hit by modelsUnderRay.
    this.mesh.raycast = () => {};
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.set({});
  }

  /** GPU buffers for `capacity` particles. */
  private allocate(capacity: number) {
    this.capacity = capacity;
    this.offsets = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.tweens = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(-1), 1);
    this.offsets.setUsage(THREE.DynamicDrawUsage);
    this.tweens.setUsage(THREE.DynamicDrawUsage);
    this.quad.setAttribute('offset', this.offsets);
    this.quad.setAttribute('tween', this.tweens);
    this.quad.instanceCount = capacity;
  }

  get params(): Readonly<ParticleParams> {
    return this.p;
  }

  set texture(t: THREE.Texture) {
    this.material.uniforms.uTexture.value = t;
  }

  /** Change properties, as Lingo does (`emitter.loop = 1`, `numParticles = 50`...). */
  set(changes: Partial<ParticleParams>) {
    // Setting numParticles or lifeTime starts the system again, even at the same value
    // (the arena's explosions and flash bombs are fired again this way).
    const restart = changes.numParticles !== undefined || changes.lifeTime !== undefined;
    if ((changes.numParticles ?? 0) > this.capacity && this.growable) {
      this.quad.dispose();
      this.allocate(Math.min(MAX_PARTICLES, changes.numParticles!));
    }
    this.p = { ...this.p, ...changes };
    const u = this.material.uniforms;
    u.uColorStart.value.set(...this.p.colorStart.map((c) => c / 255));
    u.uColorEnd.value.set(...this.p.colorEnd.map((c) => c / 255));
    u.uSizeStart.value = this.p.sizeStart;
    u.uSizeEnd.value = this.p.sizeEnd;
    u.uBlendStart.value = this.p.blendStart;
    u.uBlendEnd.value = this.p.blendEnd;
    if (restart || this.count === 0) this.initialize(Math.min(this.capacity, this.p.numParticles));
  }

  private initialize(count: number) {
    this.count = count;
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.age = new Float32Array(count);
    this.alive = new Uint8Array(count);
    this.emitted = new Uint8Array(count);
    // A burst is born at once; a stream starts empty and fills over its first life.
    if (this.p.mode === 'stream') for (let i = 0; i < count; i++) this.age[i] = (-Math.random() * this.p.lifeTime) / 1000;
  }

  /** A fresh particle at the emitter, heading into the cone around `direction`. */
  private respawn(i: number) {
    const d = new THREE.Vector3(...this.p.direction);
    const full = d.lengthSq() < 1e-12;
    const axis = full ? new THREE.Vector3(0, 0, 1) : d.normalize();
    const thetaMax = full ? Math.PI : Math.min(Math.PI, (this.p.angle * Math.PI) / 180);
    const seed = Math.abs(axis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const t1 = new THREE.Vector3().crossVectors(axis, seed).normalize();
    const t2 = new THREE.Vector3().crossVectors(axis, t1);
    const theta = Math.random() * thetaMax;
    const phi = Math.random() * Math.PI * 2;
    const dir = axis
      .clone()
      .multiplyScalar(Math.cos(theta))
      .addScaledVector(t1, Math.sin(theta) * Math.cos(phi))
      .addScaledVector(t2, Math.sin(theta) * Math.sin(phi));
    const speed = this.p.minSpeed + Math.random() * (this.p.maxSpeed - this.p.minSpeed);
    this.pos.set([this.emitter.x, this.emitter.y, this.emitter.z], i * 3);
    this.vel.set([dir.x * speed, dir.y * speed, dir.z * speed], i * 3);
  }

  /**
   * Move on by `dt` seconds in a movie drawn at `fps`. Director changes a particle's
   * velocity once per drawn frame: gravity adds to it (units a second) and drag takes its
   * percentage. The same curve is followed exactly here, whatever the display's rate.
   */
  update(dt: number, fps = 20) {
    const life = this.p.lifeTime / 1000;
    const loss = -fps * Math.log(1 - Math.min(0.999, Math.max(0, this.p.drag / 100)));
    for (let i = 0; i < this.count; i++) {
      this.age[i] += dt;
      if (this.age[i] < 0) continue;
      let step = dt;
      if (!this.emitted[i] || this.age[i] >= life) {
        // Without loop each particle is emitted once. Its clock runs on, so turning loop
        // back on brings the particles back mid-flight, spread as a running stream is.
        if (this.emitted[i] && !this.p.loop) {
          this.alive[i] = 0;
          continue;
        }
        this.emitted[i] = 1;
        this.alive[i] = 1;
        this.age[i] %= life;
        this.respawn(i);
        step = this.age[i];
      }
      const kept = Math.exp(-loss * step);
      for (let k = 0; k < 3; k++) {
        const j = i * 3 + k;
        const g = this.p.gravity[k] * fps;
        const v = this.vel[j];
        if (loss > 0) {
          const end = g / loss;
          this.pos[j] += end * step + ((v - end) * (1 - kept)) / loss;
          this.vel[j] = end + (v - end) * kept;
        } else {
          this.pos[j] += v * step + (g * step * step) / 2;
          this.vel[j] = v + g * step;
        }
      }
    }
    for (let i = 0; i < this.capacity; i++) {
      const on = i < this.count && this.alive[i];
      this.tweens.setX(i, on ? this.tween(i, life) : -1);
      if (on) this.offsets.setXYZ(i, this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
    }
    this.offsets.needsUpdate = true;
    this.tweens.needsUpdate = true;
  }

  /** How far a particle is from its start colour, size and blend (0) to its end ones (1). */
  private tween(i: number, life: number): number {
    if (this.p.tweenMode !== 'velocity') return Math.min(1, this.age[i] / life);
    const [x, y, z] = this.vel.subarray(i * 3, i * 3 + 3);
    const lo = this.p.minSpeed ** 2;
    const range = this.p.maxSpeed ** 2 - lo;
    return range ? Math.min(1, Math.max(0, (x * x + y * y + z * z - lo) / range)) : 0;
  }
}
