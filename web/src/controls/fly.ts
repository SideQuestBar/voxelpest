// Fly mode: the FPV drone, the small plane, the helicopter and the fighter over the voxels.
// How they fly is controls/flight.ts; here are the hands on the stick, what they run into, the model and the camera.
// The drone is flown from its own camera, tilted up 20° (or from behind); the others from behind or from the pilot's
// seat (`first`, controls/seat.ts).
// A hard landing, the river or anything solid in the way is a crash: a moment's pause, then back in the air over
// where it last flew clear, the aeroplanes and the helicopter well above it. At the map's edge the aeroplanes are
// turned back towards the city.
// A drag (the mouse, or a finger on free screen) or a controller's right stick swings the camera round the aircraft,
// the wheel brings it closer or further; 1.5 s after the last of it, it eases back behind.
// Keys: W/S and A/D pitch and roll (W pushes the nose down; the settings can turn that round), Q/E yaw, Space/Shift
// or R/F up and down (throttle, or climb and sink), V the next aircraft, T back in the air. A controller: the left
// stick pitch and roll, X / B yaw, the right stick the camera (the drone's own camera can't turn, and a headset has
// no X: there the right stick is still the yaw), RT/LT up and down, LB/RB the aircraft, Y back in the air. Touch: the
// stick, the pedals up and down.
import * as THREE from 'three';
import type { World } from '../engine/world';
import { settings } from '../settings';
import { clamp, isTouch, smoothstep, wrapPi } from '../util';
import { AIR, buildCraft, type AircraftKind, type AirSpec, type Craft } from './aircraft';
import { cabin, type Cabin } from './cabins';
import { ViewDrag } from './drag';
import { Flight, KEY_ROLL, stallSpeed, type Sticks } from './flight';
import { MAT } from '../meta';
import { mats } from './kit';
import { PAD, type Input } from './input';
import { Frame, outside, Seat } from './seat';
import { Streaks } from './streaks';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const IDLE = 1.5;                                     // seconds after the last drag before the camera swings back
const ABOVE = { drone: 0, plane: 150, heli: 90, jet: 260 };   // m higher than the last clear spot after a crash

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
  private safe: { p: THREE.Vector3; yaw: number; t: number } = { p: new THREE.Vector3(), yaw: 0, t: 0 };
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
    private readonly input: Input, dom: HTMLElement) {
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
    this.safe = { p: this.pos.clone(), yaw: heading, t: 0 };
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
    this.craft!.g.visible = on && !(this.inside && this.kind === 'drone');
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
      if (code) { t.roll = code === t.code && this.t - t.at < 0.32; t.code = code; t.at = this.t; } else t.roll = false;
      this.held = code;
    }
    return t.roll;
  }
  private held = '';

  update(dt: number) {
    if (!this.craft) return;
    const i = this.input;
    this.t += dt;
    if (i.has('KeyT') || i.pressed(PAD.Y)) { i.down.delete('KeyT'); this.respawn(true); }
    if (this.crash > 0) {
      this.crash -= dt;
      this.breakup = 0.25;
      if (this.crash <= 0) this.respawn(true);
      this.follow(dt);
      return;
    }
    const s = this.sticks(dt);
    const fl = this.flight;
    if (this.spec.wing && fl.buffet > 0.05) i.rumble(0.7 * fl.buffet, 0.4 * fl.buffet);
    const was = this.vel.clone(), before = this.pos.clone();
    if (this.spec.wing) fl.wing(dt, s, this.spec.wing);
    else fl.rotor(dt, s, this.spec.rotor!);
    this.spin += (this.spec.wing ? 15 + 50 * this.power : this.kind === 'heli' ? (7 + 6 * this.power) * Math.PI * 2 : 0) * dt;
    if (fl.crashed) { this.crash = 1.6; i.rumble(1, 1); this.vel.set(0, 0, 0); this.follow(dt); return; }
    if (dt > 0) this.acc.copy(this.vel).sub(was).divideScalar(dt);
    this.edge(dt);
    if (this.pos.y > 1500) { this.pos.y = 1500; this.vel.y = Math.min(this.vel.y, 0); }
    // Anything solid at one of its points (nose, tail, wing or rotor tips: the spec's hull) is a crash. In the air,
    // what a point would land on (the top under it) is not in the way: the touchdown decides. On the ground an
    // aeroplane rolling slowly into something just stops, and a helicopter standing still hits nothing
    const f = X.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q);
    const slow = this.flight.onGround && this.vel.length() < (this.spec.wing ? 14 : 1);
    let hit = false;
    for (const [a, b, y0, y1] of this.spec.hull) {
      const px = this.pos.x + f.x * a + r.x * b, pz = this.pos.z + f.z * a + r.z * b, py = this.pos.y + f.y * a + r.y * b;
      let lo = py + y0;
      const hi = py + y1;
      if (!this.flight.onGround) {
        const fl = this.world.floor(px, pz, lo + 0.5, 0);
        if (fl && fl.top > lo) lo = fl.top + 0.3;
      } else lo = Math.max(lo, this.pos.y + 0.3);   // nose up on its wheels, the tail is not in the runway
      if (hi > lo && this.world.blocked(px, pz, lo, hi)) { hit = true; break; }
    }
    if (hit && slow) {
      this.pos.copy(before);
      this.vel.set(0, 0, 0);
    } else if (hit) {
      this.crash = 1.6;
      i.rumble(1, 1);
      this.vel.set(0, 0, 0);
    } else if (!this.flight.onGround && this.t - this.safe.t > 1.0 && this.pos.y > this.groundUnder() + 6) {
      this.safe = { p: this.pos.clone(), yaw: this.heading(), t: this.t };
    }
    // the ball: how far the nose is off the way it goes
    const V = this.vel.length(), b = V > 8 ? clamp(-2.2 * Math.atan2(this.vel.dot(r), Math.max(this.vel.dot(f), 1)), -1, 1) : 0;
    this.ball += (b - this.ball) * (1 - Math.exp(-dt * 4));
    if (this.kind === 'drone') this.linkStep(dt);
    this.flown += dt;
    this.pose();
    this.follow(dt);
  }

  private groundUnder(x = this.pos.x, z = this.pos.z, y = this.pos.y) {
    const fl = this.world.floor(x, z, y + 0.5, 0);
    return fl ? fl.top : this.world.groundAt(x, z) ?? this.farGround(x, z) ?? 0;
  }

  private respawn(higher = false) {
    const p = this.safe.p, y = higher ? this.clear(p.x, Math.min(p.y + ABOVE[this.kind], 1400), p.z) : p.y;
    this.place(p.x, y, p.z, this.safe.yaw, true);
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
      this.seat.update(dt, cam, this.frame, c, V, 74 + 8 * fast, !this.input.xr);
      const amp = (this.flight.onGround ? 0.002 * smoothstep(2, 30, V) : 0.0006 + 0.0018 * fast * fast) + 0.012 * this.flight.buffet;
      cam.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.shake(13, 1) * amp, this.shake(11, 2) * amp, this.shake(9, 3) * amp)));
      return;
    }
    outside(cam);
    if (this.fpv) {
      cam.up.set(0, 1, 0);
      cam.position.copy(this.pos).addScaledVector(Y, 0.03);
      cam.quaternion.copy(this.q).multiply(new THREE.Quaternion().setFromAxisAngle(Z, 0.35));
      // the camera on its soft mount: a buzz from the motors, more at full throttle and speed
      const amp = 0.0025 + 0.005 * this.power + 0.004 * smoothstep(10, 45, V);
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
      const d = Math.hypot(bk, hi) * o.zoom, el = clamp(Math.atan2(hi, bk) - this.camPitch + o.pitch, -0.45, 1.45), yw = this.camYaw + o.yaw;
      // It looks at a point straight over the aircraft, always: on the line the camera swings round, so the aircraft
      // stays where it is on the screen while it does. (It looked at a point ahead of the aircraft, and at the aircraft
      // once swung: starting to swing slid the aircraft a fifth of the screen up.)
      const swung = smoothstep(0, 0.45, Math.max(Math.abs(o.yaw), Math.abs(o.pitch)));
      this.camLook.set(this.pos.x, this.pos.y + up * 0.6, this.pos.z);
      this.camPos.set(this.pos.x - Math.cos(yw) * Math.cos(el) * d, this.pos.y + Math.sin(el) * d, this.pos.z - Math.sin(yw) * Math.cos(el) * d);
      const fl = this.world.floor(this.camPos.x, this.camPos.z, this.camPos.y + 0.5, 0);
      const low = Math.min(1.5, back * 0.15);
      if (fl && this.camPos.y < fl.top + low) this.camPos.y = fl.top + low;
      const stall = this.flight.buffet, size = Math.min(1, back / 17);   // (the drone's camera is close: it shakes less)
      const agl = this.pos.y - Math.max(this.groundUnder(), 0);
      const amp = (this.flight.onGround ? 0.02 * smoothstep(2, 30, V)
        : 0.03 + 0.16 * fast * fast + 0.12 * fast * smoothstep(80, 15, agl) + 0.35 * stall + (this.kind === 'heli' ? 0.03 : 0));
      const sh = new THREE.Vector3(this.shake(9, 1), this.shake(11, 2), this.shake(8, 3)).multiplyScalar(amp * size);
      cam.position.copy(this.camPos).add(sh);
      // the camera leans a little with the bank (not when swung round)
      const lean = (wing ? 0.3 : 0.18) * (1 - swung);
      this.camUp.lerp(Y.clone().lerp(bu, lean).normalize(), dt > 0 ? 1 - Math.exp(-dt * 4) : 0).normalize();
      cam.up.copy(this.camUp);
      cam.lookAt(this.camLook.clone().addScaledVector(sh, 0.5));
      const fwdAcc = dt > 0 ? this.acc.dot(f) : 0;
      this.fovKick += (clamp(fwdAcc / 4, -1, 1) - this.fovKick) * (1 - Math.exp(-dt * 2));
      fov += 10 * fast + 3 * this.fovKick;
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
