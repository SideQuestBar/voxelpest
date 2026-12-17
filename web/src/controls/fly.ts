// Fly mode: the FPV drone, the small plane, the helicopter and the fighter over the voxels.
// How they fly is controls/flight.ts; here are the hands on the stick, what they run into, the model and the camera.
// The drone is flown from its own camera, tilted up 20° (or from behind); the others from behind or from the pilot's
// seat (`first`, controls/seat.ts).
// Low flying is the fun of it, so a touch is forgiven: it lifts itself over what is ahead (`look`, unless it brakes),
// skips off the river, bounces along a wall it meets at a slant, brushes past a lamp post; what hits something square
// is a crash, a moment's fireball, and then it is back in the air a little way before. At the map's edge the aeroplanes
// are turned back towards the city.
// What it leaves in the air is airfx.ts, what is counted as flown well stunts.ts, what it sounds like
// engine/airsound.ts.
// A drag (the mouse, or a finger on free screen) or a controller's right stick swings the camera round the aircraft,
// the wheel brings it closer or further; 1.5 s after the last of it, it eases back behind.
// Keys: W/S and A/D pitch and roll (W pushes the nose down; the settings can turn that round), A or D twice rolls, X
// with a direction held a trick, Q/E yaw, Space/Shift or R/F faster and slower (climb and sink), V the next aircraft, T
// back in the air. A controller: the left stick pitch and roll, A with the stick over a trick, X / B yaw, the right
// stick the camera (the drone's own camera can't turn, and a headset has no X: there the right stick is still the yaw),
// RT/LT faster and slower, LB/RB the aircraft, Y back in the air. Touch: the stick, the pedals faster and slower.
import * as THREE from 'three';
import type { AirSound, Heard } from '../engine/airsound';
import type { World } from '../engine/world';
import { settings } from '../settings';
import { clamp, isTouch, smoothstep, wrapPi } from '../util';
import { AIR, buildCraft, type AircraftKind, type AirSpec, type Craft } from './aircraft';
import { cabin, type Cabin } from './cabins';
import { ViewDrag } from './drag';
import { Flight, KEY_ROLL, lookAhead, stallSpeed, type Sticks } from './flight';
import { PUFF, Puffs, Ribbon, type Puff } from './airfx';
import { Stunts } from './stunts';
import { MAT, type Label } from '../meta';
import { mats } from './kit';
import { PAD, type Input } from './input';
import { Frame, outside, Seat } from './seat';
import { Streaks } from './streaks';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const IDLE = 1.5;                                     // seconds after the last drag before the camera swings back
const ABOVE = { drone: 4, plane: 30, heli: 18, jet: 80 };     // m higher than where it was, after a crash
const KNOCK = { drone: 15, plane: 19, heli: 12, jet: 36 };    // m/s into a wall that it still bounces off
const LOOK = { drone: [2.5, 1.5], plane: [8, 2.6], heli: [5, 2], jet: [10, 2.6] };   // how far over what is ahead, m, and how far ahead, s
// where the vapour leaves the wings: forward, up, out
const TIPS: Partial<Record<AircraftKind, [number, number, number]>> = { plane: [-0.5, 2.12, 5.45], jet: [-4.9, 1.6, 4.2] };

export interface Telemetry {
  kind: AircraftKind;
  speed: number;        // m/s through the air
  vs: number;           // m/s up
  alt: number;          // m above the model's base (≈ the Danube's level, 98 m above sea level: add for altitude)
  agl: number;          // m over what is under it
  heading: number;      // radians, map north = 0, clockwise
  pitch: number; roll: number;  // radians, nose up and right wing down positive
  turn: number;         // rad/s, right positive
  slip: number;         // the ball: sideways force over the weight, right positive
  aoa: number;          // the plane's angle of attack, radians
  power: number;        // throttle, or how hard the rotor works, 0..1
  brake: number;        // airbrakes or wheel brakes, 0..1
  rpm: number;          // the plane's engine, the helicopter's rotor in %
  torque: number;       // the helicopter's, %
  time: number;         // seconds since take-off
  home: number;         // m to where it started
  homeDir: number;      // radians, relative to the heading
  link: number;         // the drone's video link, 0..1
  crashed: boolean;
  ground: boolean;
  stall: boolean;
  g: number;            // the aeroplanes' lift over their weight
}

export class Flyer {
  // how it flies; its place, its velocity and how it lies are this one's
  readonly flight = new Flight((x, z, y) => this.surface(x, z, y));
  readonly pos = this.flight.pos;
  readonly vel = this.flight.vel;
  readonly q = this.flight.q;
  kind: AircraftKind = 'plane';
  spec: AirSpec = AIR.plane;
  private readonly crafts = new Map<AircraftKind, Craft>();
  private craft: Craft | null = null;
  private inside = false;         // from the pilot's seat, or the drone's camera
  readonly seat: Seat;
  readonly frame = new Frame();
  cabin: Cabin;
  private tap = { code: '', at: -1, roll: false };   // a roll key pressed twice and held rolls all the way round
  private readonly st: Sticks = { pitch: 0, roll: 0, yaw: 0, up: 0 };
  private readonly acc = new THREE.Vector3();
  private crash = 0;              // seconds left of the crash pause
  private spin = 0;
  private t = 0;
  private flown = 0;
  private ball = 0;
  private home = new THREE.Vector3();
  private safe: { p: THREE.Vector3; yaw: number }[] = [{ p: new THREE.Vector3(), yaw: 0 }];   // where it was clear, every half second
  private kept = 0;
  private next: { x: number; y: number; t: number } | null = null;   // a trick waiting for the last one to end
  private jolt = 0;               // a knock's shake, dying away
  private knocked = -1;
  private dusty = 0;
  private reach = 1;              // how much of its distance the chase camera has (a wall behind takes some)
  private readonly was = new THREE.Quaternion();
  private readonly puffs: Puffs;
  private readonly vapour: [Ribbon, Ribbon];
  stunts: Stunts;
  private readonly camPos = new THREE.Vector3();
  private camSet = false;
  private active = false;
  private camYaw = 0;             // the chase camera's angles: the heading and the pitch it is behind
  private camPitch = 0;
  private readonly camLook = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  // the camera swung round (not the drone's: it stays first person): yaw (radians round the aircraft), pitch (added
  // elevation), zoom (× the distance)
  private orbit = { yaw: 0, pitch: 0, zoom: 1, idle: IDLE };
  private readonly drag: ViewDrag;
  private fovKick = 0;
  // the drone's link: how much of the way home is blocked, glitches now and then
  private occl = 0;
  private linkT = 0;
  private glitch = { left: 0, k: 0 };
  link = 1;
  breakup = 0;
  private readonly streaks: Streaks;
  // the map's edges (m), and the compass: map north as a heading in the grid
  bounds: [number, number, number, number] = [-400, -400, 6300, 7000];
  // the ground where no fine tile is loaded yet (engine/relief.ts), for an aircraft faster than the tiles
  farGround: (x: number, z: number) => number | null = () => null;
  north = 0;
  onKind: ((k: AircraftKind) => void) | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly world: World,
    private readonly input: Input, dom: HTMLElement, private readonly sound: AirSound, bridges: Label[]) {
    this.stunts = new Stunts(world, bridges);
    this.puffs = new Puffs(scene, isTouch() ? 110 : 260);
    this.vapour = [new Ribbon(scene, 0xffffff, 0.3), new Ribbon(scene, 0xffffff, 0.3)];
    this.drag = new ViewDrag(dom, () => this.active && !this.fpv && !this.inside, (dx, dy) => this.swing(dx, dy, 1));
    this.seat = new Seat(dom, input);
    this.cabin = cabin('plane', scene);
    dom.addEventListener('wheel', (e) => { if (this.active) this.swing(0, 0, Math.exp(e.deltaY * 0.0012)); }, { passive: true });
    this.streaks = new Streaks(scene, isTouch() ? 140 : 280, dom, [140, 80, 140]);
    this.streaks.range = [22, 70];
    this.streaks.strength = 0.34;
    this.streaks.lift = 0;
    this.streaks.trail = 0.06;
  }

  private use(k: AircraftKind) {
    let c = this.crafts.get(k);
    if (!c) {
      c = buildCraft(k);
      this.crafts.set(k, c);
      this.scene.add(c.g);
    }
    return c;
  }

  setKind(k: AircraftKind) {
    if (this.craft && k === this.kind) return;
    const on = this.active;
    if (this.craft) this.craft.g.visible = false;
    this.kind = k;
    for (const v of this.vapour) { v.clear(); v.look(k === 'plane' ? 0xffc9e6 : 0xffffff, k === 'jet' ? 0.34 : 0.2); }
    this.spec = AIR[k];
    this.craft = this.use(k);
    this.cabin.g.visible = false;
    this.cabin = cabin(k, this.scene);
    if (on) { this.drag.drop(); this.place(this.pos.x, this.pos.y, this.pos.z, this.heading(), true); }
    this.onKind?.(k);
  }

  heading() { return this.flight.heading(); }
  get power() { return this.flight.power; }

  // from the pilot's seat (the drone: its camera), or from behind
  get first() { return this.inside; }
  set first(on: boolean) {
    if (on === this.inside) return;
    this.inside = on;
    this.camSet = false;
    this.camUp.set(0, 1, 0);
    this.camera.up.set(0, 1, 0);
    this.drag.drop();
  }

  // into the air over (x, z): ground is the height under it; airborne at once, flying the way the view looks
  place(x: number, ground: number, z: number, heading: number, keepHeight = false) {
    if (!this.craft) this.setKind(this.kind);
    const y = keepHeight ? ground : this.clear(x, ground + this.spec.start, z);
    this.pos.set(x, y, z);
    this.flight.start(heading, this.spec.wing);
    this.frame.reset();
    Object.assign(this.st, { pitch: 0, roll: 0, yaw: 0, up: 0 });
    this.crash = 0;
    if (!keepHeight) { this.home.copy(this.pos); this.flown = 0; }
    this.safe = [{ p: this.pos.clone(), yaw: heading }];
    this.kept = this.t;
    this.was.copy(this.q);
    this.stunts.reset();
    for (const v of this.vapour) v.clear();
    // a new start: the camera straight behind and level, whatever the last aircraft was doing
    this.camSet = false;
    this.camUp.set(0, 1, 0);
    this.camera.up.set(0, 1, 0);
    this.orbit = { yaw: 0, pitch: 0, zoom: this.orbit.zoom, idle: IDLE };
    this.acc.set(0, 0, 0);
    this.pose();
    this.follow(0);
  }

  // the first height from y up with nothing solid round it
  private clear(x: number, y: number, z: number) {
    const [l, h, w] = this.spec.size;
    for (let k = 0; k < 60; k++, y += 3) {
      if (!this.hit(x, y, z, Math.max(l, w) + 1, h + 1)) return y;
    }
    return y;
  }

  private hit(x: number, y: number, z: number, r: number, h: number) {
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (this.world.blocked(x + dx, z + dz, y - h, y + h)) return true;
    return false;
  }

  show(on: boolean, night: number) {
    if (!this.craft) this.setKind(this.kind);
    if (on !== this.active) { this.active = on; this.drag.drop(); }
    this.seat.active(on && this.inside && !this.fpv);
    this.craft!.g.visible = on && !(this.inside && this.kind === 'drone') && this.crash <= 0;
    this.night = night;
    if (!on) { this.puffs.clear(); for (const v of this.vapour) v.clear(); }
    this.cabin.g.visible = on && this.inside;
    for (const m of this.craft!.glow) m.emissiveIntensity = 0.4 + 2.2 * night;
    const M = mats();
    M.lamp.emissiveIntensity = 0.3 + 2.5 * night;
    if (!on) this.streaks.mesh.visible = false;
    else if (this.kind !== 'drone') this.streaks.update(this.camera, this.camera.position, this.vel, 0, night);
    else this.streaks.mesh.visible = false;
  }

  // the stick, keys and pedals, each -1..1; keys ease in and out as a thumb on a stick would
  private sticks(dt: number): Sticks {
    const i = this.input, pad = i.pad;
    let pitch = i.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);   // + pulls back: nose up, or backwards
    let roll = i.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    let yaw = i.axis(['KeyQ'], ['KeyE']);
    let up = i.axis(['ShiftLeft', 'ShiftRight', 'KeyF'], ['Space', 'KeyR']);
    let analog = false;
    // a key is the steepest steady turn and most of a pull; pressed twice and held, it rolls on
    if (this.spec.wing) { roll *= this.rolling() ? 1 : KEY_ROLL; pitch *= 0.75; }
    if (i.stick.active) { pitch = -i.stick.y; roll = i.stick.x * (this.spec.wing ? KEY_ROLL : 1); yaw = 0; analog = true; }
    // a controller's stick is finer round its middle
    if (pad.lx || pad.ly) { pitch = pad.ly * (0.45 + 0.55 * Math.abs(pad.ly)); roll = pad.lx * (0.45 + 0.55 * Math.abs(pad.lx)); analog = true; }
    // the rudder on X and B; the right stick swings the camera, as it does behind a car. Where no camera can be turned (the drone's own,
    // a headset) it is the rudder still
    if (pad.held[PAD.X] || pad.held[PAD.B]) yaw = (pad.held[PAD.B] ? 1 : 0) - (pad.held[PAD.X] ? 1 : 0);
    if (this.fpv || i.xr) { if (pad.rx) yaw = pad.rx; }
    else if (!this.inside && (pad.rx || pad.ry)) this.swing(pad.rx * Math.abs(pad.rx) * 2.6 * dt, pad.ry * Math.abs(pad.ry) * 1.5 * dt, 1);
    if (pad.rt || pad.lt) up = pad.rt - pad.lt;
    if (i.pedal.gas) up = 1;
    if (i.pedal.brake) up = -1;
    if (settings.invert) pitch = -pitch;
    // keys go over and come back at a steady speed, as a hand would move the stick: no slow tail at either end
    const s = this.st, step = (analog ? 18 : 6.5) * dt;
    s.pitch += clamp(pitch - s.pitch, -step, step); s.roll += clamp(roll - s.roll, -step, step);
    s.yaw += (yaw - s.yaw) * (1 - Math.exp(-dt * 9)); s.up = up;
    return s;
  }

  // whether the held roll key was pressed twice, quickly
  private rolling() {
    const i = this.input, t = this.tap;
    const code = ['KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight'].find((c) => i.has(c)) ?? '';
    if (code !== this.held) {
      if (code) {
        t.roll = code === t.code && this.t - t.at < 0.32; t.code = code; t.at = this.t;
        if (t.roll) this.trick(code === 'KeyA' || code === 'ArrowLeft' ? -1 : 1, 0);   // one whole roll, and on if it is held
      } else t.roll = false;
      this.held = code;
    }
    return t.roll;
  }
  private held = '';
  private night = 0;

  update(dt: number) {
    if (!this.craft) return;
    const i = this.input;
    this.t += dt;
    if (i.has('KeyT') || i.pressed(PAD.Y)) { i.down.delete('KeyT'); this.respawn(); }
    if (this.crash > 0) {
      this.crash -= dt;
      this.breakup = 0.25;
      if (this.crash <= 0) this.respawn();
      this.air(dt);
      this.follow(dt);
      return;
    }
    const s = this.sticks(dt), fl = this.flight;
    if (i.has('KeyX')) { i.down.delete('KeyX'); this.trick(i.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']), i.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown'])); }
    if (i.pressed(PAD.A)) this.trick(Math.abs(i.pad.lx) > 0.3 ? i.pad.lx : 0, Math.abs(i.pad.ly) > 0.3 ? i.pad.ly : 0);
    if (this.next && !fl.trick) { const { x, y, t } = this.next; this.next = null; if (this.t < t) this.trick(x, y); }
    this.look(s);
    if (this.spec.wing && fl.buffet > 0.05) i.rumble(0.7 * fl.buffet, 0.4 * fl.buffet);
    const was = this.vel.clone(), before = this.pos.clone();
    if (this.spec.wing) fl.wing(dt, s, this.spec.wing);
    else fl.rotor(dt, s, this.spec.rotor!);
    this.spin += (this.spec.wing ? 15 + 50 * this.power : this.kind === 'heli' ? (7 + 6 * this.power) * Math.PI * 2 : 0) * dt;
    if (fl.crashed) { this.wreck(); this.follow(dt); return; }
    if (dt > 0) this.acc.copy(this.vel).sub(was).divideScalar(dt);
    this.edge(dt);
    if (this.pos.y > 1500) { this.pos.y = 1500; this.vel.y = Math.min(this.vel.y, 0); }
    const f = X.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q);
    this.against(before, dt, f, r);
    if (this.crash > 0) { this.follow(dt); return; }
    if (!fl.onGround && this.t - this.kept > 0.5 && this.pos.y > this.groundUnder() + 6) {
      this.kept = this.t;
      this.safe.push({ p: this.pos.clone(), yaw: this.heading() });
      if (this.safe.length > 7) this.safe.shift();
    }
    this.watch(dt, f, r);
    // the ball: how far the nose is off the way it goes
    const V = this.vel.length(), b = V > 8 ? clamp(-2.2 * Math.atan2(this.vel.dot(r), Math.max(this.vel.dot(f), 1)), -1, 1) : 0;
    this.ball += (b - this.ball) * (1 - Math.exp(-dt * 4));
    if (this.kind === 'drone') this.linkStep(dt);
    this.flown += dt;
    this.pose();
    this.air(dt);
    this.follow(dt);
  }

  // the vapour off the wings, thicker the harder it pulls, and the puffs
  private air(dt: number) {
    const day = 1 - 0.86 * this.night, tip = TIPS[this.kind], w = this.spec.wing, fl = this.flight;
    this.jolt *= Math.exp(-dt * 4.5);
    this.puffs.update(dt, day);
    if (!tip || !w) return;
    const on = this.crash > 0 || fl.onGround ? 0 : Math.max(smoothstep(0.42, 0.85, Math.abs(fl.load) / w.gmax), fl.trick ? 0.85 : 0) * smoothstep(1, 1.5, this.vel.length() / stallSpeed(w));
    this.vapour.forEach((v, i) => v.update(dt, X.clone().set(tip[0], tip[1], i ? tip[2] : -tip[2]).applyQuaternion(this.q).add(this.pos), 0.6 * on, day));
  }

  private groundUnder(x = this.pos.x, z = this.pos.z, y = this.pos.y) {
    const fl = this.world.floor(x, z, y + 0.5, 0);
    return fl ? fl.top : this.world.groundAt(x, z) ?? this.farGround(x, z) ?? 0;
  }

  // back in the air: where it was two or three seconds ago, a little higher
  private respawn() {
    const { p, yaw } = this.safe[Math.max(0, this.safe.length - 6)];
    this.place(p.x, this.clear(p.x, Math.min(p.y + ABOVE[this.kind], 1400), p.z), p.z, yaw, true);
  }

  // a direction and the trick button: what that is for this one
  private trick(x: number, y: number) {
    const w = this.spec.wing, side = Math.abs(x) > 0.35 && Math.abs(x) >= Math.abs(y), k = this.kind;
    const ok = k === 'heli' ? this.flight.perform('spin', x || 1) : k === 'drone' ? this.flight.perform('flip', side ? x : y > 0 ? -1 : 1, undefined, side)
      : side || (!y && k === 'plane') ? this.flight.perform('roll', x || 1, w) : this.flight.perform(k === 'jet' && y >= 0 ? 'cobra' : 'loop', 1, w);
    // pressed while another is being flown: next, if that is nearly done
    this.next = ok || !this.flight.trick ? null : { x, y, t: this.t + 0.9 };
    if (ok) this.sound.hit('trick');
  }

  // The climb that clears what is ahead, for the flight model. Pushed, it may go closer; braking or in a trick it is
  // left alone (that is how it lands)
  private look(s: Sticks) {
    const fl = this.flight, V = this.vel.length();
    fl.guard = { over: null, below: null };
    if (!settings.assist || fl.onGround || fl.trick || s.up < -0.2 || (this.spec.wing && V < 1.25 * stallSpeed(this.spec.wing))) return;
    const [clear, far] = LOOK[this.kind], w = this.world, tall = Math.max(...this.spec.hull.map((h) => h[3])) + 0.7;
    fl.guard = lookAhead(fl, clear * (1 - 0.7 * Math.max(-s.pitch, 0) * (this.spec.wing ? 1 : 0)), far, tall, (x, z, y) => {
      const col = w.column(x, z);
      if (!col) { const g = this.farGround(x, z); return g === null ? null : { top: g, floor: g, under: null }; }
      // what it would meet between its wheels and its fin, or just over them; what is below that is the floor
      let floor = -1e9, top = -1e9, under: number | null = null, wet = false;
      for (let k = 0; k < col.length; k += 3) {
        const [a, b] = [col[k], col[k + 1]];
        if (b <= y + 1) { if (b > floor) { floor = b; wet = col[k + 2] === MAT.WATER; } }
        else if (a < y + tall + 1.5) { if (under === null || a < under) under = a; }
        if (a < y + tall) top = Math.max(top, b);
      }
      // (a wall stands on the ground: nothing is free under it)
      for (let k = 0; under !== null && k < col.length; k += 3) if (col[k] < under && col[k + 1] > under - 0.01) under = null;
      if (under !== null && top < under) top = floor;
      // the river is flat: half as far over it will do
      return { top: Math.max(top, floor - (wet ? clear * 0.5 : 0)), floor, under };
    });
  }

  // Anything solid at one of its points (nose, tail, wing or rotor tips: the spec's hull). In the air, what a point
  // would land on (the top under it) is not in the way: the touchdown decides. A thing it only brushes (a post, a
  // chimney) shakes it; a wall met at a slant turns it along; square on, it is a crash. The city's walls lie along the
  // grid's axes, so undoing one axis of the step says which way the wall faces.
  private against(before: THREE.Vector3, dt: number, f: THREE.Vector3, r: THREE.Vector3) {
    const w = this.world, fl = this.flight, ground = fl.onGround, V = this.vel.length();
    for (const [a, b, y0, y1] of this.spec.hull) {
      const px = this.pos.x + f.x * a + r.x * b, pz = this.pos.z + f.z * a + r.z * b, py = this.pos.y + f.y * a + r.y * b;
      let lo = py + y0;
      const hi = py + y1;
      if (ground) lo = Math.max(lo, this.pos.y + 0.3);   // nose up on its wheels, the tail is not in the runway
      else {
        const g = w.floor(px, pz, lo + 0.5, 0);
        if (g && g.top > lo) lo = g.top + 0.3;
      }
      const at = (x: number, z: number) => w.blocked(x, z, lo, hi) === true;
      if (hi <= lo || !at(px, pz)) continue;
      // on the ground an aeroplane rolling slowly into something just stops, and a helicopter standing still hits nothing
      if (ground && V < (this.spec.wing ? 14 : 1)) { this.pos.copy(before); this.vel.set(0, 0, 0); return; }
      const thin = 1.3;
      if ((!at(px - thin, pz) && !at(px + thin, pz)) && (!at(px, pz - thin) && !at(px, pz + thin))) { this.knock(0.35, px, py + (y0 + y1) / 2, pz); this.vel.multiplyScalar(0.985); continue; }
      // a step or a ridge just under it: over it
      const g = w.floor(px, pz, lo + 2, 0);
      if (!ground && g && g.top > lo && !w.blocked(px, pz, g.top + 0.1, g.top + hi - lo)) {
        this.pos.y += g.top - lo + 0.15;
        this.vel.y = Math.max(this.vel.y, 2.5);
        this.knock(0.4, px, g.top, pz);
        return;
      }
      // which way the wall faces
      const dx = this.vel.x * dt * 1.2, dz = this.vel.z * dt * 1.2, fx = !at(px - dx, pz), fz = !at(px, pz - dz);
      let nx = 0, nz = 0;
      if (fx && (!fz || Math.abs(this.vel.x) < Math.abs(this.vel.z))) nx = -Math.sign(this.vel.x);
      else if (fz) nz = -Math.sign(this.vel.z);
      else for (let k = 0.5; k <= 3 && !nx && !nz; k += 0.5) {   // a tip swung into it: the nearest way out
        if (!at(px + k, pz)) nx = 1; else if (!at(px - k, pz)) nx = -1; else if (!at(px, pz + k)) nz = 1; else if (!at(px, pz - k)) nz = -1;
      }
      const into = -(this.vel.x * nx + this.vel.z * nz), limit = KNOCK[this.kind];
      if ((!nx && !nz) || into > limit) { this.wreck(); return; }
      // out along the wall, a little slower
      this.pos.x = before.x + nx * 0.3; this.pos.z = before.z + nz * 0.3;
      if (into > -2) {
        const out = into + Math.max(0.3 * into, 2);
        this.vel.x += nx * out; this.vel.z += nz * out;
        this.vel.multiplyScalar(1 - 0.2 * clamp(into / limit, 0, 1));
      }
      this.knock(0.35 + 0.65 * clamp(into / limit, 0, 1), px, py + (y0 + y1) / 2, pz);
      return;
    }
  }

  // a knock at a point: felt, heard and seen; k 0..1
  private knock(k: number, x: number, y: number, z: number) {
    this.jolt = Math.max(this.jolt, k);
    this.input.rumble(0.4 + 0.6 * k, 0.5);
    if (this.t - this.knocked < 0.14) return;
    this.knocked = this.t;
    this.sound.hit('bump', 0.4 + 0.6 * k);
    const n = Math.round(3 + 7 * k), R = () => Math.random() - 0.5;
    for (let i = 0; i < n; i++) {
      this.puffs.add(x + R(), y + R(), z + R(), this.vel.x * 0.35 + R() * 12, 2 + R() * 8, this.vel.z * 0.35 + R() * 12, PUFF.spark);
      if (i % 2) this.puffs.add(x + R(), y + R(), z + R(), this.vel.x * 0.2 + R() * 5, R() * 4, this.vel.z * 0.2 + R() * 5, PUFF.grit);
    }
  }

  // the end of it, for a second
  private wreck() {
    const { x, z } = this.pos, sf = this.surface(), wet = sf.water && this.pos.y < sf.top + 3, small = this.kind === 'drone', R = () => Math.random() - 0.5;
    this.crash = 1.15;
    this.flight.trick = null;
    this.input.rumble(1, 1);
    this.jolt = 1;
    this.sound.hit(wet ? 'splash' : 'boom', small ? 0.4 : 1);
    const y = Math.max(this.pos.y + 1, sf.top + 0.5), n = small ? 6 : 26, k = small ? 0.25 : 1;
    const big = (p: Puff) => (small ? { ...p, size: [p.size[0] * k, p.size[1] * k] as [number, number] } : p);
    for (let i = 0; i < n; i++) {
      if (wet) { this.puffs.add(x + R() * 5 * k, sf.top + 0.4, z + R() * 5 * k, R() * 14 * k, (8 + Math.random() * 14) * k, R() * 14 * k, big(PUFF.splash)); continue; }
      this.puffs.add(x + R() * 4 * k, y + R() * 2 * k, z + R() * 4 * k, R() * 34 * k, (2 + Math.random() * 14) * k, R() * 34 * k, big(PUFF.fire));
      if (i % 3) this.puffs.add(x + R() * 4 * k, y, z + R() * 4 * k, R() * 9 * k, (2 + Math.random() * 6) * k, R() * 9 * k, big(PUFF.smoke));
      this.puffs.add(x, y, z, R() * 46 * k, (4 + Math.random() * 20) * k, R() * 46 * k, PUFF.spark);
    }
    this.vel.set(0, 0, 0);
    this.stunts.crash();
  }

  // what it does, told to whoever counts the stunts; and the spray and the dust under it
  private watch(dt: number, f: THREE.Vector3, r: THREE.Vector3) {
    if (dt <= 0) return;
    const fl = this.flight, sf = this.surface(), agl = this.pos.y - Math.max(sf.top, 0), V = this.vel.length(), k = this.kind;
    // how it turned in this frame: about its nose, and about the level axis to its right
    const dq = this.q.clone().multiply(this.was.invert()), sign = dq.w < 0 ? -1 : 1;
    this.was.copy(this.q);
    const om = new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar((2 * sign) / dt);
    this.stunts.update(dt, { kind: k, pos: this.pos, speed: V, heading: this.heading(), agl, water: sf.water, ground: fl.onGround,
      roll: om.dot(f), loop: om.x * r.x + om.z * r.z, trick: fl.done, busy: !!fl.trick, skip: fl.skipped && V > 12, sink: fl.landed });
    const R = () => Math.random() - 0.5;
    if (fl.bumped) {
      if (fl.skipped) {
        this.sound.hit('splash', fl.bumped);
        this.jolt = Math.max(this.jolt, 0.5 * fl.bumped);
        for (let i = 0; i < 14; i++) this.puffs.add(this.pos.x + R() * 3, sf.top + 0.3, this.pos.z + R() * 3, this.vel.x * 0.5 + R() * 9, 3 + Math.random() * 7, this.vel.z * 0.5 + R() * 9, PUFF.splash);
      } else this.knock(0.3 + 0.7 * fl.bumped, this.pos.x, sf.top + 0.2, this.pos.z);
    }
    const reach = { plane: 6, jet: 12, heli: 13, drone: 1.6 }[k], near = fl.onGround ? 0 : smoothstep(reach, reach * 0.25, agl);
    if (near > 0) {
      const wide = k === 'heli' ? 4 : k === 'drone' ? 0.3 : 2, small = k === 'drone' ? 0.2 : 1, blow = k === 'heli' || k === 'drone' ? 1 : smoothstep(20, 60, V);
      this.dusty += near * blow * (sf.water ? 120 : k === 'heli' ? 26 : 5) * dt;
      const kind = sf.water ? PUFF.spray : PUFF.dust, p = small < 1 ? { ...kind, size: [kind.size[0] * small, kind.size[1] * small] as [number, number] } : kind;
      for (; this.dusty >= 1; this.dusty--) {
        const a = Math.random() * 6.283, c = Math.cos(a), s = Math.sin(a), out = (k === 'heli' ? 9 : 2) * small, back = Math.random() * dt;
        this.puffs.add(this.pos.x + c * wide - this.vel.x * back, sf.top + 0.3 * small, this.pos.z + s * wide - this.vel.z * back, c * out + this.vel.x * 0.12, (1.5 + Math.random() * 4) * small, s * out + this.vel.z * 0.12, p);
      }
    }
  }

  // how it sounds now; null while it is a wreck
  heard(): Heard | null {
    if (!this.active || this.crash > 0) return null;
    return { kind: this.kind, speed: this.vel.length(), vmax: this.spec.vmax, power: this.power, burner: this.spec.wing ? smoothstep(0.9, 1, this.power) : 0,
      stall: this.spec.wing ? this.flight.stall : 0, load: Math.abs(this.flight.load), inside: this.inside };
  }

  // what is under it: its top, and whether that is the river
  private surface(x = this.pos.x, z = this.pos.z, y = this.pos.y) {
    const fl = this.world.floor(x, z, y + 0.5, 0);
    return fl ? { top: fl.top, water: fl.mat === MAT.WATER } : { top: this.world.groundAt(x, z) ?? this.farGround(x, z) ?? 0, water: false };
  }

  // the drone is flown from its own camera, always: no drag or wheel moves it
  // the wheels are out (the jet's fold away), as the others are told (net/)
  get gearDown() { return this.craft?.gear ? this.craft.gear.visible : this.flight.onGround; }
  // the drone's own camera on a screen (in a headset it would turn the world over: vr.ts keeps the horizon level)
  get fpv() { return this.kind === 'drone' && this.inside && !this.input.xr; }

  private swing(dy: number, dp: number, zoom: number) {
    if (this.inside) return;
    const o = this.orbit;
    o.yaw = wrapPi(o.yaw + dy);
    o.pitch = clamp(o.pitch + dp, -0.9, 1.2);
    o.zoom = clamp(o.zoom * zoom, 0.45, 3);
    o.idle = 0;
  }

  // the map's edges: an aeroplane is turned back towards the city, the others stop there
  private edge(dt: number) {
    const [x0, z0, x1, z1] = this.bounds, p = this.pos;
    if (p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1) return;
    if (this.spec.wing && !this.flight.onGround) {
      const d = wrapPi(Math.atan2((z0 + z1) / 2 - p.z, (x0 + x1) / 2 - p.x) - this.heading());
      const turn = new THREE.Quaternion().setFromAxisAngle(Y, -clamp(d * 2, -1.1, 1.1) * dt);
      this.q.premultiply(turn);
      this.vel.applyQuaternion(turn);
      // and no further out than a kilometre, whatever it does
      p.x = clamp(p.x, x0 - 1000, x1 + 1000); p.z = clamp(p.z, z0 - 1000, z1 + 1000);
    } else {
      p.x = clamp(p.x, x0, x1); p.z = clamp(p.z, z0, z1);
      this.vel.multiplyScalar(0.3);
    }
  }

  // the drone's video link: weaker with distance and with buildings between it and where it took off
  private linkStep(dt: number) {
    this.linkT -= dt;
    const hx = this.home.x, hy = this.home.y + 2, hz = this.home.z;
    const dist = this.pos.distanceTo(this.home);
    if (this.linkT <= 0) {
      this.linkT = 0.2;
      let n = 0;
      for (let i = 1; i < 10; i++) {
        const k = i / 10, x = this.pos.x + (hx - this.pos.x) * k, y = this.pos.y + (hy - this.pos.y) * k, z = this.pos.z + (hz - this.pos.z) * k;
        if (this.world.blocked(x, z, y - 0.5, y + 0.5)) n++;
      }
      this.occl = Math.min(1, n / 2);
    }
    const want = clamp(1 - 0.5 * smoothstep(300, 4000, dist) - this.occl * (0.2 + 0.55 * smoothstep(40, 500, dist)), 0, 1);
    this.link += (want - this.link) * (1 - Math.exp(-dt * 2.5));
    // the picture only glitches, slightly, now and then: every 10 s or so, a little more often on a weak link
    if (this.glitch.left > 0) this.glitch.left -= dt;
    else if (Math.random() < dt * (0.07 + 0.12 * (1 - this.link))) this.glitch = { left: 0.04 + Math.random() * 0.16, k: 0.05 + Math.random() * 0.13 };
    this.breakup = this.glitch.left > 0 ? this.glitch.k : 0;
  }

  // ---------------------------------------------------------------- the model and the camera
  private pose() {
    const c = this.craft!;
    c.g.position.copy(this.pos);
    c.g.quaternion.copy(this.q);
    const fast = this.kind === 'plane' ? this.power > 0.05 : true;
    if (c.gear) c.gear.visible = this.flight.onGround || (this.pos.y - this.groundUnder() < 60 && this.vel.length() < 1.9 * stallSpeed(this.spec.wing!));
    if (c.burner) {
      const ab = smoothstep(0.9, 1, this.power);
      c.burner.visible = ab > 0.02;
      c.burner.scale.set(ab * (3.2 + 0.5 * Math.sin(this.t * 47)), 1, 1);
    }
    for (const o of c.spin) {
      if (c.spinAxis === 'x') o.rotation.x = this.spin;
      else o.rotation.y = this.spin;
      o.visible = !fast;
    }
    if (c.tail) { c.tail.rotation.z = this.spin * 4.2; c.tail.visible = !fast; }
    for (const b of c.blur) b.visible = fast;
  }

  // the lever's last tenth, eased by the engine
  private boost() { return this.spec.wing ? smoothstep(0.9, 1, this.power) : 0; }

  // a shake from three sines per axis, amplitude 1
  private shake(f: number, seed: number) {
    const t = this.t * f;
    return Math.sin(t * 1.0 + seed) * 0.5 + Math.sin(t * 2.31 + seed * 2.1) * 0.3 + Math.sin(t * 4.7 + seed * 3.3) * 0.2;
  }

  private follow(dt: number) {
    const cam = this.camera, o = this.orbit;
    const V = this.vel.length(), vm = this.spec.vmax, fast = smoothstep(0.24 * vm, 1.2 * vm, V), wing = !!this.spec.wing;
    // after a rest from dragging the camera swings back behind
    if (this.drag.active) o.idle = 0;
    o.idle += dt;
    if (o.idle > IDLE) {
      const e = 1 - Math.exp(-dt * (1.2 + 2.5 * smoothstep(2, 30, V)) * smoothstep(IDLE, IDLE + 0.6, o.idle));
      o.yaw -= o.yaw * e; o.pitch -= o.pitch * e;
    }
    let fov = this.spec.fov;
    if (this.inside) this.frame.follow(dt, this.pos, this.q);
    if (this.inside && !this.fpv) {
      const c = this.cabin, s = this.st;
      c.g.position.copy(this.pos);
      c.g.quaternion.copy(this.q);
      c.move(s.roll, s.pitch);
      this.seat.update(dt, cam, this.frame, c, V, 74 + 8 * fast + 5 * this.boost(), !this.input.xr);
      const amp = (this.flight.onGround ? 0.002 * smoothstep(2, 30, V) : 0.0006 + 0.0018 * fast * fast) + 0.012 * this.flight.buffet + 0.03 * this.jolt;
      cam.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.shake(13, 1) * amp, this.shake(11, 2) * amp, this.shake(9, 3) * amp)));
      return;
    }
    outside(cam);
    if (this.fpv) {
      cam.up.set(0, 1, 0);
      cam.position.copy(this.pos).addScaledVector(Y, 0.03);
      cam.quaternion.copy(this.q).multiply(new THREE.Quaternion().setFromAxisAngle(Z, 0.35));
      // the camera on its soft mount: a buzz from the motors, more at full throttle and speed
      const amp = 0.0025 + 0.005 * this.power + 0.004 * smoothstep(10, 45, V) + 0.05 * this.jolt;
      cam.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.shake(31, 1) * amp, this.shake(27, 2) * amp, this.shake(23, 3) * amp)));
      // three.js cameras look down their -z: turn the body's +x forward onto it
      cam.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(Y, -Math.PI / 2));
      if (this.crash > 0) cam.position.y += Math.sin(this.t * 40) * 0.02;
    } else {
      // The aircraft is the pivot, as the car is of its camera: the camera's place and the point it looks at are both
      // told from the aircraft itself by two angles that follow it with a lag (its heading, and 0.6 of its nose's
      // pitch), so nothing trails behind it in space. (They were eased as points in the world before: the camera
      // cut corners and came closer in a turn, the point looked at hung back by an eighth of a second of flight, 15 m
      // for the fighter, and the view turned about neither.)
      const [back, up] = this.spec.cam;
      const f = X.clone().applyQuaternion(this.q), bu = Y.clone().applyQuaternion(this.q);
      const flatLen = Math.hypot(f.x, f.z);
      const head = wing ? Math.atan2(f.z, f.x) : this.flight.yaw, nose = wing ? Math.asin(clamp(f.y, -1, 1)) * 0.6 : 0;
      if (!this.camSet) { this.camYaw = head; this.camPitch = nose; this.camSet = true; }
      // straight up or down there is no heading to follow: it keeps the one it had
      this.camYaw = wrapPi(this.camYaw + wrapPi(head - this.camYaw) * (1 - Math.exp(-dt * (4 + 3 * fast))) * (wing ? smoothstep(0.12, 0.45, flatLen) : 1));
      this.camPitch += (nose - this.camPitch) * (1 - Math.exp(-dt * 6));
      // further back, wider and shakier the faster it goes; a kick of field of view as it speeds up
      const bk = back * (1 + 0.2 * fast), hi = up * (1 - 0.15 * fast);
      // swung round it: the same distance (times the zoom), turned about the vertical through it and raised or lowered
      let d = Math.hypot(bk, hi) * o.zoom;
      const el = clamp(Math.atan2(hi, bk) - this.camPitch + o.pitch, -0.45, 1.45), yw = this.camYaw + o.yaw;
      // It looks at a point straight over the aircraft, always: on the line the camera swings round, so the aircraft
      // stays where it is on the screen while it does. (It looked at a point ahead of the aircraft, and at the aircraft
      // once swung: starting to swing slid the aircraft a fifth of the screen up.)
      const swung = smoothstep(0, 0.45, Math.max(Math.abs(o.yaw), Math.abs(o.pitch)));
      this.camLook.set(this.pos.x, this.pos.y + up * 0.6, this.pos.z);
      // a wall between it and the camera (down among the houses): closer in at once, and back out slowly
      let free = 1, run = 0;
      for (let k = 0.3; k <= 1.05; k += 0.075) {
        const x = this.pos.x - Math.cos(yw) * Math.cos(el) * d * k, y = this.pos.y + up * 0.6 * (1 - k) + Math.sin(el) * d * k, z = this.pos.z - Math.sin(yw) * Math.cos(el) * d * k;
        run = this.world.blocked(x, z, y - 0.4, y + 0.4) ? run + 1 : 0;
        if (run === 2) { free = Math.max(k - 0.16, 0.42); break; }
      }
      this.reach = free < this.reach ? this.reach + (free - this.reach) * (1 - Math.exp(-dt * 14)) : this.reach + (free - this.reach) * (1 - Math.exp(-dt * 1.8));
      d *= this.reach;
      this.camPos.set(this.pos.x - Math.cos(yw) * Math.cos(el) * d, this.pos.y + Math.sin(el) * d, this.pos.z - Math.sin(yw) * Math.cos(el) * d);
      const fl = this.world.floor(this.camPos.x, this.camPos.z, this.camPos.y + 0.5, 0);
      const low = Math.min(1.5, back * 0.15);
      if (fl && this.camPos.y < fl.top + low) this.camPos.y = fl.top + low;
      const stall = this.flight.buffet, size = Math.min(1, back / 17);   // (the drone's camera is close: it shakes less)
      const agl = this.pos.y - Math.max(this.groundUnder(), 0);
      const amp = (this.flight.onGround ? 0.02 * smoothstep(2, 30, V)
        : 0.03 + 0.16 * fast * fast + 0.12 * fast * smoothstep(80, 15, agl) + 0.35 * stall + (this.kind === 'heli' ? 0.03 : 0) + 0.1 * this.boost()) + 1.1 * this.jolt;
      const sh = new THREE.Vector3(this.shake(9, 1), this.shake(11, 2), this.shake(8, 3)).multiplyScalar(amp * size);
      cam.position.copy(this.camPos).add(sh);
      // the camera leans a little with the bank (not when swung round)
      const lean = (wing ? 0.3 : 0.18) * (1 - swung);
      this.camUp.lerp(Y.clone().lerp(bu, lean).normalize(), dt > 0 ? 1 - Math.exp(-dt * 4) : 0).normalize();
      cam.up.copy(this.camUp);
      cam.lookAt(this.camLook.clone().addScaledVector(sh, 0.5));
      const fwdAcc = dt > 0 ? this.acc.dot(f) : 0;
      this.fovKick += (clamp(fwdAcc / 4, -1, 1) - this.fovKick) * (1 - Math.exp(-dt * 2));
      fov += 10 * fast + 3 * this.fovKick + 6 * this.boost();
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  telemetry(): Telemetry {
    const f = X.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q), u = Y.clone().applyQuaternion(this.q);
    const head = Math.atan2(f.z, f.x);
    const hx = this.home.x - this.pos.x, hz = this.home.z - this.pos.z;
    const V = this.vel.length();
    const aoa = V > 1 ? Math.atan2(-this.vel.dot(u), this.vel.dot(f)) : 0;
    const plane = this.kind === 'plane', w = this.spec.wing;
    return {
      kind: this.kind, speed: V, vs: this.vel.y, alt: this.pos.y, agl: this.pos.y - Math.max(this.groundUnder(), 0),
      heading: wrapPi(head - this.north + Math.PI / 2), pitch: Math.asin(clamp(f.y, -1, 1)), roll: Math.atan2(-r.y, u.y),
      turn: this.flight.turn, slip: this.ball, aoa,
      power: this.power, brake: this.flight.braking,
      rpm: this.kind === 'jet' ? 62 + 38 * Math.min(this.power / 0.9, 1) + 6 * smoothstep(0.9, 1, this.power) : plane ? 500 + 1800 * Math.sqrt(this.power) + 5 * V : 100 - 2.5 * (this.power - 0.5) + 0.3 * Math.sin(this.t * 0.7),
      torque: plane ? 0 : clamp(18 + 84 * this.power * (1 - 0.1 * smoothstep(6, 20, Math.hypot(this.vel.x, this.vel.z))), 0, 125),
      time: this.flown, home: Math.hypot(hx, hz), homeDir: wrapPi(Math.atan2(hz, hx) - head), link: this.link,
      crashed: this.crash > 0, ground: this.flight.onGround, stall: !!w && !this.flight.onGround && this.flight.stall > 0.2, g: this.flight.load,
    };
  }
}
