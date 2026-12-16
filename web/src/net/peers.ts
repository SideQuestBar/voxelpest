// The other visitors, drawn where they are: smoothly, and as close to now as the network allows.
//
// States arrive 30 times a second from each of them, unevenly: the network holds some back, and sends some in bursts.
// Drawing each as it lands would make everybody stutter. So every state carries its sender's own clock (protocol.ts),
// and each sender's clock is mapped onto ours by the quickest state seen from them (`base`: the smallest of arrival
// minus sent; it creeps up a millisecond a second, so a route that got slower is followed). Against that, a state's
// lateness is known, and its spread: `delay` is what covers nearly all of them (mean + 3 deviations), plus half a
// sending interval. The picture shows each visitor at their time now - base - delay:
//  - between two states: on the curve through both places with both velocities (a cubic Hermite; the height of a walker
//    or a car is taken straight, their vertical speed is only a jump's or a fall's), the facing turned between them;
//  - past the newest state (half the time, by design: waiting for the next one would cost another 17 ms): along its
//    velocity, speeding up and turning as it was, for a quarter of a second at most; what that got wrong when the next state
//    lands (millimetres, a braking car's centimetres) is eased out rather than jumped;
//  - across a silence (somebody who stood still, a stalled connection): they stay put until the next state's time, no
//    slow slide through the gap; across a jump (protocol's sequence: a respawn, a new place): at once.
// Over the map (`pins`): everybody is heard of, the far ones five times a second (the server thins them, protocol's
// FAR_MS), which the running ahead above covers; from up there a walker is a pixel, so each has a pin over them, the
// colour of theirs (names.ts), the same size on the screen at any height and seen through the houses. Everybody's
// nickname stands over them (`Label`): over the pin from the map, over the head of whoever is within NAME_M otherwise.
// With a steady link the delay settles some 20-25 ms behind the network's own; a jittery one gets as much more as its
// jitter needs, and gives it back when it calms (the playback runs up to 4 % fast or 15 % slow for that, and not at all
// while the delay is about right).
import * as THREE from 'three';
import { lightAvatars, makeAvatar, type Avatar, type Pose } from './avatars';
import { GONE_MS, KINDS, SEND_MS, SEQ_SHIFT, WALK, blank, decodeState, type State } from './protocol';
import { AIRCRAFT } from '../controls/aircraft';
import { COLOURS, colourIndex, colourOf, nameOf } from './names';

const N = 32, STRIDE = 13;                       // states kept per visitor, numbers per state
const T = 0, X = 1, Y = 2, Z = 3, QX = 4, VX = 8, AUX = 11, FLAGS = 12;
const BUFFER = 0.5;                              // of a sending interval kept in hand
const NAME_M = 320, PIN_PX = 18, NAME_PX = 20;       // names shown this near (not over the map: all), sizes in CSS px
const AHEAD_MS = 250, TURN_MS = 100, GAP_MS = 250, BLEND_MS = 100;

class Peer {
  kind = -1;
  tag = -1;                      // names.ts: the nickname and the colour
  label: Label | null = null;
  avatar: Avatar | null = null;
  ready = false;                 // its shaders are compiled: it can be shown without a hitch
  readonly buf = new Float64Array(N * STRIDE);
  head = -1;                     // the newest state's slot
  count = 0;
  raw = 0;                       // the newest state's clock as sent (u32), and unwrapped
  time = 0;
  heard = 0;                     // when it arrived
  base = 0;                      // their clock to ours, by the quickest state
  play = 0;                      // the same, eased: what the picture uses
  iv = SEND_MS;                  // their sending interval, ms
  late = 0;                      // mean lateness, and its mean deviation
  dev = 0;
  delay = SEND_MS;
  tuning = false;                // the delay is on its way to what the link needs
  fresh = false;                 // a state arrived since the last picture
  ahead = false;                 // the last picture was past the newest state
  seq = -1;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly err = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  readonly pose: Pose = { flags: 0, aux: 0, speed: 0, ground: 0 };
  constructor(readonly id: number) {}
}

// A nickname: a small dark plate with the visitor's colour and name, a sprite that keeps its size on the screen and
// shows through walls. One texture each; the material's program is everybody's
class Label {
  readonly sprite: THREE.Sprite;
  private readonly aspect: number;
  constructor(tag: number) {
    const name = nameOf(tag), k = 2, h = NAME_PX * k, font = `600 ${12.5 * k}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    g.font = font;
    const w = Math.ceil(g.measureText(name).width + 27 * k);
    c.width = w; c.height = h;
    g.fillStyle = 'rgba(20, 23, 26, .78)';
    g.beginPath(); g.roundRect(0, 0, w, h, h / 2); g.fill();
    g.fillStyle = colourOf(tag);
    g.beginPath(); g.arc(11 * k, h / 2, 4 * k, 0, Math.PI * 2); g.fill();
    g.font = font; g.fillStyle = '#fff'; g.textBaseline = 'middle';
    g.fillText(name, 19 * k, h / 2 + k);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    this.aspect = w / h;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false }));
    this.sprite.renderOrder = 6;
    this.sprite.visible = false;
  }
  // unit: a CSS pixel in the sprite's scale; lift: how far over its point it stands, in its own heights
  place(at: THREE.Vector3, top: number, unit: number, lift: number, opacity: number) {
    const s = this.sprite;
    s.visible = opacity > 0.02;
    if (!s.visible) return;
    s.position.set(at.x, at.y + top, at.z);
    s.scale.set(NAME_PX * unit * this.aspect, NAME_PX * unit, 1);
    s.center.set(0.5, -lift);
    s.material.opacity = opacity;
  }
  dispose() { this.sprite.material.map!.dispose(); this.sprite.material.dispose(); }
}

// The pins: one set of points, each a dot in its visitor's colour with a white rim, on them
class Pins {
  readonly points: THREE.Points;
  private at = new Float32Array(64 * 3);
  private tint = new Float32Array(64 * 3);
  private readonly mat = new THREE.ShaderMaterial({
    uniforms: { uSize: { value: PIN_PX } },
    vertexShader: `uniform float uSize;
      attribute vec3 tint;
      varying vec3 vTint;
      void main() {
        vTint = tint;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize;
      }`,
    fragmentShader: `uniform float uSize;
      varying vec3 vTint;
      void main() {
        float px = 1.0 / uSize;
        float d = length(gl_PointCoord - 0.5) - (0.5 - 2.5 * px);
        float a = 1.0 - smoothstep(0.5 * px, 2.0 * px, d);           // a thin dark edge, for light ground
        if (a <= 0.0) discard;
        vec3 c = mix(vec3(1.0), vec3(0.078, 0.09, 0.102), smoothstep(-0.5 * px, 0.5 * px, d));   // a white rim
        c = mix(vTint, c, smoothstep(-2.6 * px, -1.6 * px, d));      // their colour inside
        gl_FragColor = vec4(c, a * mix(0.9, 0.45, smoothstep(-0.5 * px, 1.5 * px, d)));
      }`,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });

  constructor(scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer) {
    this.points = new THREE.Points(this.geometry(), this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
    scene.add(this.points);
  }

  private geometry() {
    const g = new THREE.BufferGeometry();
    const a = new THREE.BufferAttribute(this.at, 3);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', a);
    const t = new THREE.BufferAttribute(this.tint, 3);
    t.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('tint', t);
    g.setDrawRange(0, 0);
    return g;
  }

  // n of them, x y z each in `at`, their colours' numbers in `tints`
  set(n: number, at: number[], tints: number[]) {
    this.points.visible = n > 0;
    if (!n) return;
    if (n * 3 > this.at.length) {
      this.at = new Float32Array(n * 6);
      this.tint = new Float32Array(n * 6);
      this.points.geometry.dispose();
      this.points.geometry = this.geometry();
    }
    this.at.set(at);
    for (let i = 0; i < n; i++) TINTS[tints[i]].toArray(this.tint, i * 3);
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.tint.needsUpdate = true;
    g.setDrawRange(0, n);
    const ratio = this.renderer.getPixelRatio();
    this.mat.uniforms.uSize.value = Math.round(PIN_PX * Math.min(ratio, 3));
  }
}

const TINTS = COLOURS.map((c) => new THREE.Color(c));   // (the pins' shader writes them out as they are)

const S: State = blank();
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), fwd = new THREE.Vector3(), tmp = new THREE.Vector3();
const air = new Set<string>(AIRCRAFT);

export class Peers {
  readonly all = new Map<number, Peer>();
  moving = false;                // somebody in sight moves: the picture must be drawn
  shown = 0;
  private time = 0;
  private readonly pins: Pins;
  private readonly pinned: number[] = [];
  private readonly tints: number[] = [];

  constructor(private readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer, private readonly camera: THREE.Camera) {
    this.pins = new Pins(scene, renderer);
  }

  // a state off the wire, arrived at `at` (performance.now())
  state(dv: DataView, at: number) {
    const id = decodeState(dv, S);
    if (S.kind <= 0 || S.kind >= KINDS.length) return;
    let p = this.all.get(id);
    if (!p) this.all.set(id, p = new Peer(id));
    if (p.count === 0) p.time = S.t;
    else {
      const d = (S.t - p.raw) | 0;   // their clock wraps at 2^32 ms
      if (d <= 0) return;
      p.time += d;
      if (d < 80) p.iv += (d - p.iv) * 0.1;   // (while they move: a slower trickle is somebody creeping, not their rate)
    }
    p.raw = S.t;
    const off = at - p.time;
    if (p.count === 0) p.base = p.play = off;
    else {
      const gap = at - p.heard;
      p.base = Math.min(off, p.base + 0.001 * gap);
      // how late this one is against the quickest; a first state after a silence says nothing of the network
      if (gap < 200) {
        const late = off - p.base;
        p.late += (late - p.late) * 0.1;
        p.dev += (Math.abs(late - p.late) - p.dev) * 0.1;
      }
    }
    p.heard = at;
    if (S.kind !== p.kind) this.dress(p, S.kind);
    if (S.tag !== p.tag) this.name(p, S.tag);
    p.head = (p.head + 1) % N;
    p.count = Math.min(p.count + 1, N);
    const b = p.buf, o = p.head * STRIDE;
    b[o + T] = p.time; b[o + X] = S.x; b[o + Y] = S.y; b[o + Z] = S.z;
    b[o + QX] = S.qx; b[o + QX + 1] = S.qy; b[o + QX + 2] = S.qz; b[o + QX + 3] = S.qw;
    b[o + VX] = S.vx; b[o + VX + 1] = S.vy; b[o + VX + 2] = S.vz;
    b[o + AUX] = S.aux; b[o + FLAGS] = S.flags;
    p.fresh = true;
  }

  leave(id: number) {
    const p = this.all.get(id);
    if (!p) return;
    this.undress(p);
    this.unname(p);
    this.all.delete(id);
  }

  clear() { for (const id of [...this.all.keys()]) this.leave(id); }

  private unname(p: Peer) {
    if (!p.label) return;
    this.scene.remove(p.label.sprite);
    p.label.dispose();
    p.label = null;
  }
  private name(p: Peer, tag: number) {
    this.unname(p);
    p.tag = tag;
    p.label = new Label(tag);
    this.scene.add(p.label.sprite);
  }

  private undress(p: Peer) {
    if (!p.avatar) return;
    this.scene.remove(p.avatar.g);
    p.avatar.dispose();
    p.avatar = null;
  }

  // another body (they got out of the car): what was buffered belonged to the old one
  private dress(p: Peer, kind: number) {
    this.undress(p);
    p.kind = kind;
    p.seq = -1;
    p.count = 0;
    p.head = -1;
    p.err.set(0, 0, 0);
    const a = p.avatar = makeAvatar(KINDS[kind]);
    if (!a) return;
    a.g.visible = false;
    p.ready = false;
    this.scene.add(a.g);
    // its programs compiled off the picture's path where the browser can (as tiles.warm), then it shows
    const done = () => { p.ready = true; };
    if (this.renderer.extensions.has('KHR_parallel_shader_compile')) this.renderer.compileAsync(a.g, this.camera, this.scene).then(done, done);
    else done();
  }

  // everybody placed for the picture drawn at `now` (the frame's time, on performance.now()'s clock); pins: with a pin
  // over each (the map's view)
  update(now: number, dt: number, night: number, eye: THREE.Vector3, pins = false) {
    this.time += dt;
    this.moving = false;
    this.shown = 0;
    const pinned = this.pinned, tints = this.tints;
    pinned.length = tints.length = 0;
    if (!this.all.size) { this.pins.set(0, pinned, tints); return; }
    // a CSS pixel as a sprite's scale (sprites that keep their size are scaled as if a metre away)
    const cam = this.camera as THREE.PerspectiveCamera;
    const unit = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(this.renderer.domElement.clientHeight, 1);
    lightAvatars(night);
    for (const p of this.all.values()) {
      if (now - p.heard > GONE_MS) { this.leave(p.id); continue; }
      const a = p.avatar;
      if (!a || p.count === 0) continue;
      // the clock's mapping eased (a jump only when it is far out: the first live state after an old one)
      const diff = p.base - p.play;
      p.play = Math.abs(diff) > 80 ? p.base : p.play + diff * (1 - Math.exp(-dt * 3));
      // the delay follows what the link needs, but not its every flutter: changing it is playing them faster or
      // slower, which shows as much as the jitter it is there to hide. Only when it is clearly too short, or has been
      // too long by a good margin, and then gently
      const want = Math.min(BUFFER * p.iv + p.late + 3 * p.dev + 2, 400), off = want - p.delay;
      if (off > 3 || off < -8) p.tuning = true;
      else if (Math.abs(off) < 0.5) p.tuning = false;
      if (p.tuning) p.delay += Math.max(-40 * dt, Math.min(150 * dt, off * (1 - Math.exp(-dt * 3))));
      const ahead = p.ahead;
      const jumped = this.sample(p, now - p.play - p.delay);
      // what running ahead got wrong, eased out; a jump is a jump
      if (jumped) p.err.set(0, 0, 0);
      else if (p.fresh && ahead) {
        p.err.copy(a.g.position).addScaledVector(p.vel, dt).sub(p.pos);   // (p.pos: before the easing is added, below)
        if (p.err.lengthSq() > 9) p.err.set(0, 0, 0);
      }
      p.fresh = false;
      p.err.multiplyScalar(Math.exp(-dt * 14));
      p.pos.add(p.err);
      if (!a.g.position.equals(p.pos) || !a.g.quaternion.equals(p.q)) this.moving = true;
      a.g.position.copy(p.pos);
      a.g.quaternion.copy(p.q);
      if (pins) { pinned.push(p.pos.x, p.pos.y + a.top, p.pos.z); tints.push(colourIndex(p.tag)); }
      const d = pins ? 0 : p.pos.distanceTo(eye);
      p.label?.place(p.pos, a.top + (pins ? 0 : 0.25), unit, pins ? (PIN_PX / 2 + 3) / NAME_PX : 0, pins ? 1 : Math.min(1, (NAME_M - d) / 60));
      const far = a.g.position.distanceToSquared(eye) > a.reach * a.reach;
      a.g.visible = p.ready && !far;
      if (!a.g.visible) continue;
      this.shown++;
      fwd.set(1, 0, 0).applyQuaternion(p.q);
      p.pose.speed = p.vel.dot(fwd);
      p.pose.ground = Math.hypot(p.vel.x, p.vel.z);
      a.update(p.pose, dt, this.time, night);
    }
    this.pins.set(pinned.length / 3, pinned, tints);
  }

  // p.pos, p.q, p.vel and p.pose at their time t; true when it stepped over a jump
  private sample(p: Peer, t: number) {
    const b = p.buf, at = (k: number) => ((p.head - k + N) % N) * STRIDE;   // k states back from the newest
    let k = 0;
    while (k < p.count - 1 && b[at(k) + T] > t) k++;
    const o0 = at(k), t0 = b[o0 + T];
    const seq = b[o0 + FLAGS] >> SEQ_SHIFT, jumped = p.seq !== -1 && seq !== p.seq;
    p.seq = seq;
    p.pose.flags = b[o0 + FLAGS];
    p.pose.aux = b[o0 + AUX];
    p.pos.set(b[o0 + X], b[o0 + Y], b[o0 + Z]);
    p.vel.set(b[o0 + VX], b[o0 + VX + 1], b[o0 + VX + 2]);
    p.q.set(b[o0 + QX], b[o0 + QX + 1], b[o0 + QX + 2], b[o0 + QX + 3]).normalize();
    p.ahead = false;
    if (t <= t0) return jumped;                 // before the oldest kept: there
    if (k === 0) {
      // past the newest: on along its velocity, and its turning if the state before it is its neighbour
      p.ahead = true;
      const e = Math.min(t - t0, AHEAD_MS), es = e / 1000;
      p.pos.addScaledVector(p.vel, es);
      if (p.count > 1) {
        const o = at(1), span = t0 - b[o + T];
        if (span > 0 && span < TURN_MS && b[o + FLAGS] >> SEQ_SHIFT === seq) {
          // speeding up or slowing as it was between the last two (for a tenth of a second: nobody brakes for ever)
          const k = (Math.min(es, 0.1) ** 2 * 500) / span;
          p.pos.x += (p.vel.x - b[o + VX]) * k; p.pos.z += (p.vel.z - b[o + VX + 2]) * k;
        }
        if (p.kind !== WALK && span > 0 && span < TURN_MS && b[o + FLAGS] >> SEQ_SHIFT === seq) {
          qa.set(b[o + QX], b[o + QX + 1], b[o + QX + 2], b[o + QX + 3]).normalize();
          qb.copy(p.q);
          p.q.slerpQuaternions(qa, qb, 1 + Math.min(e, TURN_MS / 2) / span);
        }
      }
      return jumped;
    }
    const o1 = at(k - 1), t1 = b[o1 + T], span = t1 - t0;
    if (b[o1 + FLAGS] >> SEQ_SHIFT !== seq) return jumped;   // a jump ahead: here until its time
    tmp.set(b[o1 + X], b[o1 + Y], b[o1 + Z]);
    const gap = span > GAP_MS, d2 = tmp.distanceToSquared(p.pos);
    // too far for the speeds given (a place changed with no word of it): no gliding through walls
    const reach = (p.vel.length() + 10) * (span / 1000) * 3 + 2;
    if (d2 > reach * reach) return jumped;
    // across a silence they stand where they were, then move over in the last tenth of a second
    const u = gap ? Math.max(0, (t - (t1 - BLEND_MS)) / BLEND_MS) : (t - t0) / span;
    qa.copy(p.q);
    qb.set(b[o1 + QX], b[o1 + QX + 1], b[o1 + QX + 2], b[o1 + QX + 3]).normalize();
    p.q.slerpQuaternions(qa, qb, u);
    const v1x = b[o1 + VX], v1y = b[o1 + VX + 1], v1z = b[o1 + VX + 2];
    if (gap) {
      p.pos.lerp(tmp, u);
      p.vel.set(v1x, v1y, v1z).multiplyScalar(u);
    } else {
      const s = span / 1000, u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * s, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * s;
      const flying = air.has(KINDS[p.kind]);
      p.pos.set(
        h00 * p.pos.x + h10 * p.vel.x + h01 * tmp.x + h11 * v1x,
        flying ? h00 * p.pos.y + h10 * p.vel.y + h01 * tmp.y + h11 * v1y : p.pos.y + (tmp.y - p.pos.y) * u,
        h00 * p.pos.z + h10 * p.vel.z + h01 * tmp.z + h11 * v1z,
      );
      p.vel.set(p.vel.x + (v1x - p.vel.x) * u, p.vel.y + (v1y - p.vel.y) * u, p.vel.z + (v1z - p.vel.z) * u);
    }
    p.pose.aux += (b[o1 + AUX] - p.pose.aux) * u;
    return jumped;
  }

  // where everybody is, for the minimap: x, z and the colour's number of each
  dots(out: number[]) {
    out.length = 0;
    for (const p of this.all.values()) if (p.avatar && p.count) out.push(p.avatar.g.position.x, p.avatar.g.position.z, colourIndex(p.tag));
    return out;
  }

  // for ?fps=1 and tests: the delay behind the network, averaged over those heard, ms
  get lag() {
    let s = 0, n = 0;
    for (const p of this.all.values()) { s += p.delay; n++; }
    return n ? s / n : 0;
  }
}
