// What an aircraft leaves in the air: the vapour off its wing tips in a hard pull (a ribbon each, that stays where it
// was laid and fades, so a loop can be seen after it is flown), and puffs: the spray over the river, the dust under a
// rotor, the sparks and grit of a scrape, the fire and smoke of a crash. Two draw calls for the ribbons and one for
// all the puffs; nothing here is lit by three.js's lights (a new light would recompile the whole city's programs), so
// they are told how bright the day is.
import * as THREE from 'three';

const N = 110;            // points a ribbon keeps
const LIFE = 2.6;         // seconds each is seen

const RIBBON_VERT = /* glsl */ `
  attribute vec3 along; attribute vec2 edge;   // the ribbon's direction; the side (-1, 1) and the age in seconds
  attribute float thick;
  uniform float uWide;
  varying float vA; varying float vS;
  void main() {
    vec4 p = modelViewMatrix * vec4(position, 1.0);
    vec3 t = (modelViewMatrix * vec4(along, 0.0)).xyz, n = cross(t, p.xyz);
    float l = length(n);
    // never under a pixel and a half across: a thread from far off, not a row of dots
    float w = max(uWide * (0.35 + 0.65 * edge.y), -p.z * 0.0011);
    if (l > 1e-6) p.xyz += n / l * edge.x * w;
    vS = edge.x;
    vA = thick * (1.0 - smoothstep(0.0, ${LIFE.toFixed(1)}, edge.y)) * smoothstep(1.0, 6.0, -p.z);
    gl_Position = projectionMatrix * p;
  }`;
const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uCol; uniform float uDay;
  varying float vA; varying float vS;
  void main() {
    float a = vA * (1.0 - vS * vS);
    if (a < 0.004) discard;
    gl_FragColor = vec4(uCol * uDay, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly p = new Float32Array(N * 3);
  private readonly k = new Float32Array(N);      // how thick it was laid
  private readonly born = new Float32Array(N).fill(-99);
  private head = 0;
  private n = 0;
  private t = 0;
  private readonly geo = new THREE.BufferGeometry();
  private readonly u: { uWide: { value: number }; uCol: { value: THREE.Color }; uDay: { value: number } };

  constructor(scene: THREE.Scene, colour: number, wide: number) {
    this.u = { uWide: { value: wide }, uCol: { value: new THREE.Color(colour) }, uDay: { value: 1 } };
    const index: number[] = [];
    for (let i = 0; i < N - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    for (const [name, size] of [['position', 3], ['along', 3], ['edge', 2], ['thick', 1]] as const) {
      this.geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(N * 2 * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.geo.setIndex(index);
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ vertexShader: RIBBON_VERT, fragmentShader: RIBBON_FRAG, uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  look(colour: number, wide: number) { this.u.uCol.value.set(colour); this.u.uWide.value = wide; }
  clear() { this.n = 0; this.mesh.visible = false; }

  // at: where it leaves the wing now; thick 0..1 (0: a gap)
  update(dt: number, at: THREE.Vector3, thick: number, day: number) {
    this.t += dt;
    this.u.uDay.value = day;
    const last = this.head, d = this.n ? Math.hypot(at.x - this.p[last * 3], at.y - this.p[last * 3 + 1], at.z - this.p[last * 3 + 2]) : 1e9;
    // a point every fortieth of a second at most; the newest one always at the wing
    if (d > 60) this.n = 0;
    if (!this.n || this.t - this.born[(last - 1 + N) % N] > 0.026) { this.head = (last + 1) % N; this.n = Math.min(this.n + 1, N); }
    const h = this.head;
    this.p[h * 3] = at.x; this.p[h * 3 + 1] = at.y; this.p[h * 3 + 2] = at.z;
    this.k[h] = thick; this.born[h] = this.t;
    const g = this.geo.attributes, pos = g.position.array as Float32Array, al = g.along.array as Float32Array, ed = g.edge.array as Float32Array, th = g.thick.array as Float32Array;
    let seen = false;
    for (let i = 0; i < N; i++) {
      const k = Math.min(i, this.n - 1), j = (h - k + N) % N, a = (h - Math.max(k - 1, 0) + N) % N, b = (h - Math.min(k + 1, this.n - 1) + N) % N;
      const age = this.t - this.born[j], on = i < this.n && age < LIFE ? this.k[j] : 0;
      if (on > 0.01) seen = true;
      for (let s = 0; s < 2; s++) {
        const o = i * 2 + s;
        for (let c = 0; c < 3; c++) { pos[o * 3 + c] = this.p[j * 3 + c]; al[o * 3 + c] = this.p[a * 3 + c] - this.p[b * 3 + c]; }
        ed[o * 2] = s ? 1 : -1; ed[o * 2 + 1] = age; th[o] = on;
      }
    }
    for (const a of Object.values(g)) (a as THREE.BufferAttribute).needsUpdate = true;
    this.mesh.visible = seen;
  }
}

const PUFF_VERT = /* glsl */ `
  attribute vec2 corner; attribute vec3 iPos; attribute vec4 iCol; attribute vec3 iSize;   // size, turn, its own light
  uniform float uDay;
  varying vec2 vUv; varying vec4 vCol;
  void main() {
    float c = cos(iSize.y), s = sin(iSize.y);
    vec4 p = viewMatrix * vec4(iPos, 1.0);
    p.xy += vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * iSize.x;
    vUv = corner;
    vCol = vec4(iCol.rgb * mix(uDay, 1.0, iSize.z), iCol.a * smoothstep(0.6, 3.0, -p.z));
    gl_Position = projectionMatrix * p;
  }`;
const PUFF_FRAG = /* glsl */ `
  varying vec2 vUv; varying vec4 vCol;
  void main() {
    float a = 1.0 - smoothstep(0.15, 1.0, length(vUv));
    a *= vCol.a * (0.82 + 0.18 * sin(vUv.x * 5.1 + 1.7) * sin(vUv.y * 4.3 + 0.6));
    if (a < 0.004) discard;
    gl_FragColor = vec4(vCol.rgb, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export interface Puff {
  size: [number, number];            // metres, from when it starts to when it goes
  life: number;
  col: [number, number, number];
  alpha: number;
  rise?: number;                     // m/s² up (negative: it falls)
  drag?: number;                     // 1/s
  glow?: number;                     // 1: its own light, whatever the hour
}
const D = 12;   // velocity, age, life, seed, size from and to, alpha, rise, drag, glow

export class Puffs {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private readonly p: Float32Array;
  private readonly c: Float32Array;
  private readonly d: Float32Array;
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly at: THREE.InstancedBufferAttribute[];
  private readonly u = { uDay: { value: 1 } };

  constructor(scene: THREE.Scene, private readonly max: number) {
    this.p = new Float32Array(max * 3); this.c = new Float32Array(max * 3); this.d = new Float32Array(max * D);
    const g = this.geo;
    g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.at = ([['iPos', 3], ['iCol', 4], ['iSize', 3]] as const).map(([name, size]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      g.setAttribute(name, a);
      return a;
    });
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, uniforms: this.u, transparent: true, depthWrite: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  clear() { this.n = 0; this.mesh.visible = false; }

  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, o: Puff) {
    const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max), k = i * D, r = 0.75 + Math.random() * 0.5;
    this.p.set([x, y, z], i * 3);
    this.c.set(o.col, i * 3);
    this.d.set([vx, vy, vz, 0, o.life * r, Math.random(), o.size[0], o.size[1] * r, o.alpha, o.rise ?? 0, o.drag ?? 1.5, o.glow ?? 0], k);
  }

  update(dt: number, day: number) {
    const { p, c, d } = this;
    this.u.uDay.value = day;
    for (let i = 0; i < this.n; i++) {
      const k = i * D;
      d[k + 3] += dt;
      if (d[k + 3] >= d[k + 4]) {       // gone: the last one takes its place
        const j = --this.n;
        if (i < j) { p.copyWithin(i * 3, j * 3, j * 3 + 3); c.copyWithin(i * 3, j * 3, j * 3 + 3); d.copyWithin(k, j * D, j * D + D); i--; }
        continue;
      }
      const e = Math.exp(-dt * d[k + 10]);
      d[k] *= e; d[k + 1] = d[k + 1] * e + d[k + 9] * dt; d[k + 2] *= e;
      for (let a = 0; a < 3; a++) p[i * 3 + a] += d[k + a] * dt;
    }
    const [ip, ic, is] = this.at.map((a) => a.array as Float32Array);
    for (let i = 0; i < this.n; i++) {
      const k = i * D, t = d[k + 3] / d[k + 4], seed = d[k + 5];
      for (let a = 0; a < 3; a++) { ip[i * 3 + a] = p[i * 3 + a]; ic[i * 4 + a] = c[i * 3 + a]; }
      ic[i * 4 + 3] = d[k + 8] * Math.min(1, t * 12) * (1 - t) ** 1.3;
      is[i * 3] = d[k + 6] + (d[k + 7] - d[k + 6]) * (1 - (1 - t) ** 2);
      is[i * 3 + 1] = seed * 6.283 + d[k + 3] * (seed - 0.5);
      is[i * 3 + 2] = d[k + 11] * (1 - t);
    }
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of this.at) a.needsUpdate = true;
  }
}

// the kinds there are
export const PUFF: Record<'spray' | 'dust' | 'grit' | 'spark' | 'fire' | 'smoke' | 'splash', Puff> = {
  spray: { size: [0.35, 2.1], life: 0.85, col: [0.88, 0.94, 0.98], alpha: 0.5, rise: -5, drag: 1.6 },
  dust: { size: [0.6, 3.2], life: 1.5, col: [0.66, 0.62, 0.54], alpha: 0.3, rise: 0.4, drag: 1.8 },
  grit: { size: [0.3, 1.5], life: 0.8, col: [0.6, 0.56, 0.5], alpha: 0.7, rise: -6, drag: 1.5 },
  spark: { size: [0.14, 0.05], life: 0.45, col: [2.6, 1.5, 0.5], alpha: 1, rise: -14, drag: 0.6, glow: 1 },
  fire: { size: [0.9, 4.2], life: 0.8, col: [1.5, 0.3, 0.035], alpha: 0.8, rise: 6, drag: 2.2, glow: 1 },
  smoke: { size: [1.6, 9], life: 3.4, col: [0.17, 0.16, 0.155], alpha: 0.6, rise: 2.6, drag: 1.4 },
  splash: { size: [0.6, 3.4], life: 1.3, col: [0.88, 0.94, 0.98], alpha: 0.75, rise: -11, drag: 0.5 },
};
