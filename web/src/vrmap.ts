// The map in a headset: you stand over the city as a giant, and move the city rather than yourself.
// The rig (the room) is scaled: `scale` metres of city to a metre of the room. Three ways to move, which mix freely:
// - hands: with a grip held, the point of the city in that hand stays in it, sideways and up and down; with both, the
//   two points do, so pulling the hands apart stretches the city and turning them turns it. Let go while moving, it
//   glides on a little. Holding the world is the one way of moving a large model that upsets nobody's stomach: the eye
//   sees what the hand does.
// - pointing: a ring on the ground where the ray meets it, and the names of the places near it. The trigger on a name
//   goes to its view; on the ground it brings that spot close, at a closer scale (A goes down there on foot).
// - sticks: the left one moves the way you look, the right one turns (about your head) and, pushed and pulled, zooms
//   about the spot pointed at, which stays where it is in the room.
// The ground lies at a table's height (`table`, which a grip's drag changes), lower as you shrink to a person's size,
// and never above the chin: over the hills the room is lifted with the ground round the middle of the view.
import * as THREE from 'three';
import { onLang, placeName, viewName } from './i18n';
import type { Label, V3, View } from './meta';
import { clamp, smoothstep } from './util';

export interface Hand {
  side: XRHandedness;
  on: boolean;
  grip: THREE.Object3D;    // where the hand is in the room
  aim: THREE.Object3D;     // and where it points (its -z)
  ray: THREE.Mesh;         // the beam, its length its z scale
  trigger: boolean;
  squeeze: boolean;
}
interface World { ground(x: number, z: number): number; bounds: [number, number, number, number]; labels: Label[]; views: Record<string, View> }
interface Spot { name: string; x: number; z: number; view?: string }
interface Name { name: string; x: number; y: number; z: number; view?: string; far: number; tex: THREE.CanvasTexture | null; ratio: number }

const UP = new THREE.Vector3(0, 1, 0);
export const MIN = 1, MAX = 2500;
const TABLE = 0.82, REACH = 9;       // the ground's height in the room, and how far a ray looks for it, metres
const NAMES = 22;
const turned = (x: number, z: number, a: number): [number, number] => [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];

export class Giant {
  scale = 60;
  aimed: { x: number; z: number } | null = null;   // the spot pointed at
  rush = 0;                                        // how hard the sticks are moving the city, for the vignette
  private table = TABLE;
  private ground = 0;                              // the ground's height that the table's is measured from, eased
  private head = new THREE.Vector3(0, 1.6, 0);     // in the room
  private readonly held: { hand: Hand; at: THREE.Vector3 }[] = [];   // the points of the city in the hands
  private readonly drift = new THREE.Vector3();    // m/s of city, gliding on
  private readonly go = { x: 0, z: 0, s: 0 };      // the sticks, eased
  private glide: { from: [number, number, number]; to: [number, number, number]; t: number } | null = null;
  private pull: { t: number; spot: Spot | null } | null = null;
  private readonly ring: THREE.Mesh;
  private readonly names: Name[] = [];
  private readonly sprites: { s: THREE.Sprite; n: Name | null }[] = [];
  private over: Name | null = null;
  private sorted = 0;

  constructor(scene: THREE.Scene, private readonly rig: THREE.Group, private readonly w: World) {
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffc948, transparent: true, opacity: 0.95,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
    this.ring.renderOrder = 6;
    this.ring.frustumCulled = false;
    this.ring.visible = false;
    scene.add(this.ring);
    for (let i = 0; i < NAMES; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false, fog: false }));
      s.center.set(0.5, 0);
      s.frustumCulled = false;   // (the headset's two eyes' shared frustum is wrong in a scaled room)
      s.renderOrder = 7;
      s.visible = false;
      scene.add(s);
      this.sprites.push({ s, n: null });
    }
    this.list();
    onLang(() => this.list());
  }

  private list() {
    for (const n of this.names) n.tex?.dispose();
    this.names.length = 0;
    const seen = new Set<string>();
    for (const [k, v] of Object.entries(this.w.views)) {
      if (k === 'overview' || v.walk) continue;
      const name = viewName(v);
      seen.add(name.toLowerCase());
      this.names.push({ name, x: v.target[0], y: v.target[1], z: v.target[2], view: k, far: 1e9, tex: null, ratio: 4 });
    }
    for (const l of this.w.labels.slice(0, 200)) {
      const name = placeName(l);
      // (one name a place: not the Parliament Building over the Parliament)
      if (!seen.has(name.toLowerCase()) && !this.names.some((n) => n.view && Math.hypot(n.x - l.x, n.z - l.y) < 45)) this.names.push({ name, x: l.x + 0.5, y: l.z, z: l.y + 0.5, far: l.far, tex: null, ratio: 4 });
      seen.add(name.toLowerCase());
    }
    for (const s of this.sprites) { s.n = null; s.s.visible = false; }
  }

  hide() {
    this.letGo();
    this.aimed = null;
    this.over = null;
    this.ring.visible = false;
    this.rush = 0;
    for (const { s } of this.sprites) s.visible = false;
  }

  letGo() { this.held.length = 0; this.drift.set(0, 0, 0); this.pull = null; this.glide = null; }

  // the ground's height in the room at a scale: a table's for a giant, the floor's at your own size, under the chin
  private level(s = this.scale) { return Math.min(this.table, this.head.y - 0.3) * smoothstep(0.35, 1.25, Math.log10(s)); }

  // the ground round a spot, a metre of the room about, so that one tower block or a pit doesn't lift the city
  private base(x: number, z: number, s = this.scale) {
    if (s < 4) return this.w.ground(x, z);
    let sum = 2 * this.w.ground(x, z);
    for (let i = 0; i < 6; i++) sum += this.w.ground(x + Math.cos((i * Math.PI) / 3) * s * 0.8, z + Math.sin((i * Math.PI) / 3) * s * 0.8);
    return sum / 8;
  }

  // the middle of the view: the ground at arm's length before the head
  private focus(heading: number): [number, number] {
    const h = this.toWorld(this.head), d = 0.8 * this.scale * smoothstep(0.35, 1.25, Math.log10(this.scale));
    return [h.x + Math.cos(heading) * d, h.z + Math.sin(heading) * d];
  }

  private toWorld(p: THREE.Vector3) { return p.clone().applyAxisAngle(UP, this.rig.rotation.y).multiplyScalar(this.scale).add(this.rig.position); }

  // as the page's camera saw it from pos to target: ref and yaw are the head's place in the room and the way it looks
  view(pos: V3, target: V3, ref: THREE.Vector3, yaw: number) {
    this.letGo();
    this.table = Math.min(TABLE, ref.y - 0.45);
    this.head.copy(ref);
    const heading = Math.atan2(target[2] - pos[2], target[0] - pos[0]), [x0, z0, x1, z1] = this.w.bounds;
    const x = clamp(pos[0], x0, x1), z = clamp(pos[2], z0, z1), g = this.base(target[0], target[2], 60);
    this.scale = clamp((pos[1] - g) / Math.max(ref.y - this.table, 0.3), MIN * 2, MAX);
    this.ground = this.base(target[0], target[2]);
    this.rig.rotation.set(0, -heading - Math.PI / 2 - yaw, 0);
    this.rig.scale.setScalar(this.scale);
    const [ox, oz] = turned(ref.x, ref.z, this.rig.rotation.y);
    this.rig.position.set(x - ox * this.scale, this.ground - this.level() * this.scale, z - oz * this.scale);
  }

  // another scale, the spot (x, z) staying where it is in the room
  private zoom(to: number, x: number, z: number) {
    const k = clamp(to, MIN, MAX) / this.scale;
    this.scale *= k;
    this.rig.position.x = x + (this.rig.position.x - x) * k;
    this.rig.position.z = z + (this.rig.position.z - z) * k;
  }

  // a frame: turn is what the right stick asks for; returns the place chosen with the trigger
  update(dt: number, camera: THREE.Camera, hands: Hand[], pointer: number, pad: { lx: number; ly: number; rx: number; ry: number; held: boolean[] },
    turn: number, heading: number, latched: boolean): Spot | null {
    const rig = this.rig, [x0, z0, x1, z1] = this.w.bounds;
    this.head.copy(camera.position);
    let chosen: Spot | null = null;

    // ---- the hands
    const grips = hands.filter((h) => h.on && h.squeeze);
    if (grips.length !== this.held.length || grips.some((h, i) => this.held[i].hand !== h)) {
      if (grips.length) this.drift.set(0, 0, 0);
      this.held.length = 0;
      for (const hand of grips) this.held.push({ hand, at: this.toWorld(hand.grip.position) });
    }
    if (this.held.length) {
      this.glide = null;
      const was = rig.position.clone(), [a, b] = this.held, pa = a.hand.grip.position;
      if (b) {
        // the line between the hands is the line between the two points: its length and its turn, seen from above
        const pb = b.hand.grip.position, room = Math.hypot(pb.x - pa.x, pb.z - pa.z), full = pa.distanceTo(pb);
        if (full > 0.06) this.scale = clamp(a.at.distanceTo(b.at) / full, MIN, MAX);
        if (room > 0.06) rig.rotation.y = Math.atan2(-(b.at.z - a.at.z), b.at.x - a.at.x) - Math.atan2(-(pb.z - pa.z), pb.x - pa.x);
        const mid = pa.clone().add(pb).multiplyScalar(0.5).applyAxisAngle(UP, rig.rotation.y).multiplyScalar(this.scale);
        rig.position.copy(a.at).add(b.at).multiplyScalar(0.5).sub(mid);
      } else rig.position.copy(a.at).sub(pa.clone().applyAxisAngle(UP, rig.rotation.y).multiplyScalar(this.scale));
      // the height it was dragged to is the table's from now on
      const big = smoothstep(0.35, 1.25, Math.log10(this.scale));
      if (big > 0.5) this.table = clamp((this.ground - rig.position.y) / this.scale / big, 0.05, Math.max(this.head.y - 0.3, 0.4));
      if (dt > 0) this.drift.lerp(rig.position.clone().sub(was).divideScalar(dt).setY(0), 1 - Math.exp(-dt * 18));
      if (b) this.drift.set(0, 0, 0);
    } else if (this.drift.lengthSq() > 0) {
      // let go on the move: on a little, a slow hand not at all
      if (this.drift.length() < 0.12 * this.scale) this.drift.set(0, 0, 0);
      else { rig.position.addScaledVector(this.drift, dt); this.drift.multiplyScalar(Math.exp(-dt * 3.2)); }
    }

    // ---- the ray: a name, or the ground
    const hand = hands[pointer]?.on ? hands[pointer] : hands.find((h) => h.on);
    this.point(hand && !this.held.length ? hand : null);

    // ---- the sticks, eased in and out
    const ease = 1 - Math.exp(-dt * 7), big = (v: number) => v * Math.abs(v);
    this.go.x += (big(-pad.ly) - this.go.x) * ease; this.go.z += (big(pad.lx) - this.go.z) * ease; this.go.s += (big(pad.ry) - this.go.s) * ease;
    for (const k of ['x', 'z', 's'] as const) if (Math.abs(this.go[k]) < 0.01) this.go[k] = 0;
    const speed = 1.7 * this.scale * (pad.held[10] ? 2.5 : 1);
    if (!this.held.length) {
      const c = Math.cos(heading), s = Math.sin(heading);
      if (Math.abs(this.go.x) + Math.abs(this.go.z) > 0) {
        if (pad.lx || pad.ly) this.glide = null;
        rig.position.x += (c * this.go.x - s * this.go.z) * speed * dt;
        rig.position.z += (s * this.go.x + c * this.go.z) * speed * dt;
      }
      if (this.go.s) {
        if (pad.ry) this.glide = null;
        const at = this.aimed && Math.hypot(this.aimed.x - this.toWorld(this.head).x, this.aimed.z - this.toWorld(this.head).z) < 4 * this.scale ? [this.aimed.x, this.aimed.z] : this.focus(heading);
        this.zoom(this.scale * Math.exp(this.go.s * 1.5 * dt), at[0], at[1]);
      }
      if (turn) {
        const h = this.toWorld(this.head), p = rig.position.clone().sub(h).applyAxisAngle(UP, -turn);
        rig.rotation.y -= turn;
        rig.position.x = h.x + p.x; rig.position.z = h.z + p.z;
      }
    }
    this.rush = this.held.length ? 0 : clamp(Math.hypot(this.go.x, this.go.z), 0, 1);

    // ---- the trigger: pulled and let go on the same thing
    if (hand && !latched && !this.held.length) {
      if (hand.trigger && !this.pull) this.pull = { t: performance.now(), spot: this.over ?? (this.aimed ? { name: '', ...this.aimed } : null) };
      else if (!hand.trigger && this.pull) {
        const { spot, t } = this.pull;
        this.pull = null;
        if (spot && performance.now() - t < 700) {
          if (spot.view) chosen = spot;
          else {
            // that spot to the middle of the table, two and a half times as big
            const s = clamp(this.scale * 0.4, Math.min(this.scale, 12), MAX);
            this.glide = { from: [rig.position.x, rig.position.z, this.scale], to: [spot.x, spot.z, s], t: 0 };
          }
        }
      }
    } else if (!hand?.trigger) this.pull = null;
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / 0.7);
      const e = g.t * g.t * (3 - 2 * g.t);
      // where the rig has to be for the spot to lie before the head at the new scale
      const [hx, hz] = turned(this.head.x, this.head.z, rig.rotation.y), s1 = g.to[2], d = 0.85 * smoothstep(0.35, 1.25, Math.log10(s1));
      const tx = g.to[0] - (hx + Math.cos(heading) * d) * s1, tz = g.to[1] - (hz + Math.sin(heading) * d) * s1;
      this.scale = Math.exp(Math.log(g.from[2]) + (Math.log(s1) - Math.log(g.from[2])) * e);
      // straight in the room rather than over the ground: the share of the way is told by the scale
      const k = Math.abs(g.from[2] - s1) > 1e-3 ? (g.from[2] - this.scale) / (g.from[2] - s1) : e;
      rig.position.x = g.from[0] + (tx - g.from[0]) * k;
      rig.position.z = g.from[1] + (tz - g.from[1]) * k;
      if (g.t >= 1) this.glide = null;
    }

    // ---- inside the map, and the ground where it belongs
    const h = this.toWorld(this.head);
    rig.position.x += clamp(h.x, x0, x1) - h.x;
    rig.position.z += clamp(h.z, z0, z1) - h.z;
    if (!this.held.length) {
      const [fx, fz] = this.focus(heading), want = this.base(fx, fz);
      // (in proportion to the room: a hill under a giant is a step, under a person it is the street)
      this.ground += (want - this.ground) * (1 - Math.exp(-dt * (this.scale < 8 ? 8 : 2.5)));
      const y = this.ground - this.level() * this.scale;
      rig.position.y += (y - rig.position.y) * (1 - Math.exp(-dt * 12));
    }
    rig.scale.setScalar(this.scale);
    rig.updateMatrixWorld(true);
    this.label(camera, heading);
    return chosen;
  }

  // where the hand points: the nearest name along the ray, else the ground
  private point(hand: Hand | null) {
    this.aimed = null;
    this.over = null;
    this.ring.visible = false;
    if (!hand) return;
    const o = hand.aim.position, d = new THREE.Vector3(0, 0, -1).applyQuaternion(hand.aim.quaternion), s = this.scale;
    const inv = -this.rig.rotation.y, p = new THREE.Vector3();
    let best = 1;
    for (const { s: sp, n } of this.sprites) {
      if (!n || !sp.visible) continue;
      p.copy(sp.position).sub(this.rig.position).applyAxisAngle(UP, inv).divideScalar(s);
      const far = p.distanceTo(this.head), hh = sp.scale.y * far, hw = sp.scale.x * far;   // its size in the room
      p.y += hh * 0.65;
      const t = p.clone().sub(o).dot(d);
      if (t < 0.1) continue;
      const q = o.clone().addScaledVector(d, t).sub(p), off = Math.max(Math.abs(q.y) / (hh * 0.5), Math.hypot(q.x, q.z) / (hw * 0.52));
      if (off < best) { best = off; this.over = n; hand.ray.scale.z = t; }
    }
    hand.ray.visible = true;
    if (this.over) return;
    // the ground: a march down the ray, then halving
    const wo = this.toWorld(o), wd = d.clone().applyAxisAngle(UP, this.rig.rotation.y).multiplyScalar(s);
    const under = (t: number) => wo.y + wd.y * t < this.w.ground(wo.x + wd.x * t, wo.z + wd.z * t);
    let t0 = 0, t1 = 0;
    for (let t = 0.05; t < REACH; t *= 1.06) { if (under(t)) { t1 = t; break; } t0 = t; }
    const [x0, z0, x1, z1] = this.w.bounds;
    if (t1) {
      for (let i = 0; i < 9; i++) { const m = (t0 + t1) / 2; if (under(m)) t1 = m; else t0 = m; }
      const x = wo.x + wd.x * t1, z = wo.z + wd.z * t1;
      if (x > x0 && z > z0 && x < x1 && z < z1) {
        this.aimed = { x, z };
        this.ring.visible = true;
        this.ring.position.set(x, wo.y + wd.y * t1 + 0.01 * s, z);
        this.ring.scale.setScalar(clamp(0.018 + 0.008 * t1, 0.02, 0.06) * s);
      }
    }
    hand.ray.scale.z = t1 || 2.5;
  }

  // the names over the places round the middle of the view: the views first, then by what is nearest, never two
  // over each other; chosen five times a second, placed every frame
  private label(camera: THREE.Camera, heading: number) {
    const now = performance.now(), H = 0.048;
    if (now - this.sorted > 200) {
      this.sorted = now;
      const [fx, fz] = this.focus(heading), reach = 3.6 * this.scale, eye = this.toWorld(this.head), v = new THREE.Vector3();
      const shown = new Set(this.sprites.map((s) => s.n)), boxes: [number, number, number][] = [];
      const near = this.names.map((n) => ({ n, d: Math.hypot(n.x - fx, n.z - fz) })).filter(({ n, d }) => d < reach && (n.view || (this.scale * 1.3 < n.far && this.scale < 900)))
        .sort((a, b) => a.d / (a.n.view ? 3 : 1) / (shown.has(a.n) ? 1.3 : 1) - b.d / (b.n.view ? 3 : 1) / (shown.has(b.n) ? 1.3 : 1));
      const pick: Name[] = [];
      const inv = camera.quaternion.clone().invert();
      for (const { n } of near) {
        if (pick.length >= NAMES) break;
        v.set(n.x, n.y, n.z).sub(eye).applyAxisAngle(UP, -this.rig.rotation.y).applyQuaternion(inv);
        if (v.z > -0.1 * this.scale) continue;
        const x = v.x / -v.z, y = v.y / -v.z, w = (n.name.length * 0.5 + 1.4) * H * 0.55;
        if (Math.abs(x) > 1.6 || boxes.some(([bx, by, bw]) => Math.abs(bx - x) < (bw + w) / 2 + 0.01 && Math.abs(by - y) < H * 1.25)) continue;
        boxes.push([x, y, w]);
        pick.push(n);
      }
      for (const s of this.sprites) if (s.n && !pick.includes(s.n)) s.n = null;
      for (const n of pick) {
        if (this.sprites.some((s) => s.n === n)) continue;
        const free = this.sprites.find((s) => !s.n)!;
        free.n = n;
        free.s.material.map = this.texture(n);
        free.s.material.needsUpdate = true;
      }
    }
    for (const { s, n } of this.sprites) {
      s.visible = !!n;
      if (!n) continue;
      const on = n === this.over;
      s.position.set(n.x, n.y + 0.01 * this.scale, n.z);
      s.scale.set(H * n.ratio, H, 1).multiplyScalar(on ? 1.25 : 1);
      s.material.color.set(on ? 0xffd679 : 0xffffff);
    }
  }

  private texture(n: Name) {
    if (n.tex) return n.tex;
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!, font = '600 34px system-ui, sans-serif', h = 72;
    g.font = font;
    const w = Math.ceil(g.measureText(n.name).width) + 40;
    cv.width = w; cv.height = h;
    g.fillStyle = n.view ? 'rgba(29, 35, 40, .92)' : 'rgba(29, 35, 40, .68)';
    g.beginPath(); g.roundRect(1, 1, w - 2, 52, 14); g.fill();
    g.beginPath(); g.moveTo(w / 2 - 9, 52); g.lineTo(w / 2, h - 1); g.lineTo(w / 2 + 9, 52); g.fill();
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    g.fillText(n.name, w / 2, 28);
    n.ratio = w / h;
    n.tex = new THREE.CanvasTexture(cv);
    n.tex.colorSpace = THREE.SRGBColorSpace;
    return n.tex;
  }
}
