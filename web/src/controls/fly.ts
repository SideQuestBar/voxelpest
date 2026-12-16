// Fly mode: the FPV drone, the small plane, the helicopter and the fighter over the voxels. Each is flown on forces
// (lift, drag, thrust, gravity), with the help an arcade game gives so that keys, a thumb or a pad are enough:
// - The plane and the fighter (wingStep, which says how): the stick asks for g and for a roll. Let go, they fly on
//   the way they flew, through a banked turn too; pulled, as tight as the wing allows at that speed, so a hard turn
//   costs speed; a loop and a roll are just the stick held. Held back with no speed left, they stall: a shake, then the
//   nose and a wing drop until the stick is let go. The throttle is a lever: with it shut the drag rises (flaps come
//   out as it slows), and holding it down further opens the airbrakes, on the ground the wheel brakes. They land on
//   anything flat and dry, on steps and kerbs too (the last metres of a glide are cushioned); on the ground, running
//   into something slowly only stops them.
// - The helicopter and the drone (rotorStep): the stick tilts them (let go, they level), and the thrust makes up for
//   the tilt, so they hold their height; up and down climb and sink while held, gently near the ground. Let go, they
//   slow down by themselves. Seen from behind; the drone from its own camera, tilted up 20°.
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
import { AIR, buildCraft, type AircraftKind, type AirSpec, type Craft, type Wing } from './aircraft';
import { MAT } from '../meta';
import { mats } from './kit';
import { PAD, type Input } from './input';
import { Streaks } from './streaks';

const G = 9.81;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const IDLE = 1.5;                                     // seconds after the last drag before the camera swings back
const ABOVE = { drone: 0, plane: 150, heli: 90, jet: 260 };   // m higher than the last clear spot after a crash

// a wing's lift coefficient at an angle of attack, the flaps out by `flap` (0..1): linear up to the stall, falling after
function lift(w: Wing, a: number, flap: number) {
  const a0 = w.a0 - 0.07 * flap, max = w.cla * (w.stall - a0), min = w.cla * (-w.stall - a0);
  if (a > w.stall) return Math.max(max - 4 * (a - w.stall), 0.9 * Math.sin(2 * a));
  if (a < -w.stall) return Math.min(min + 4 * (-w.stall - a), 0.9 * Math.sin(2 * a));
  return w.cla * (a - a0);
}
const drag = (w: Wing, cl: number, a: number) => w.cd0 + w.ki * cl * cl + 1.2 * Math.max(0, Math.abs(a) - w.stall) * Math.abs(Math.sin(a));
// level flight at v: the angle of attack and the throttle it takes
function trim(w: Wing, v: number) {
  const cl = G / (w.qs * v * v), a = cl / w.cla + w.a0, need = w.qs * v * v * drag(w, cl, a);
  let lo = 0, hi = 1;
  for (let k = 0; k < 14; k++) { const p = (lo + hi) / 2; if (w.thrust(p, v) < need) lo = p; else hi = p; }
  return { a, p: hi };
}
// the speed below which it stops flying, flaps in
export const stallSpeed = (w: Wing) => Math.sqrt(G / (w.qs * w.cla * (w.stall - w.a0)));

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

type Sticks = { pitch: number; roll: number; yaw: number; up: number };

export class Flyer {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  kind: AircraftKind = 'plane';
  spec: AirSpec = AIR.plane;
  power = 0.6;
  private readonly crafts = new Map<AircraftKind, Craft>();
  private craft: Craft | null = null;
  private yaw = 0;                // the drone's and the helicopter's heading
  private tilt = { p: 0, r: 0 };  // their pitch and roll
  private braking = 0;            // the aeroplanes' airbrakes or wheel brakes, 0..1
  private flap = 0;
  private sep = 0;                // the aeroplane's stall: how much of the wing's airflow has let go, 0..1
  private drop = 0;               // the wing that drops in it, -1 left, 1 right
  private buffet = 0;             // the shaking before and in it, 0..1
  private rollRate = 0;           // rad/s
  private free = false;           // flown with a controller's stick: it rolls as long as the stick is held
  private gload = 1;              // the lift over the weight
  outside = false;                // the drone seen from behind too (VR: no camera that rolls with it)
  private readonly st: Sticks = { pitch: 0, roll: 0, yaw: 0, up: 0 };
  private readonly acc = new THREE.Vector3();
  private onGround = false;
  private crash = 0;              // seconds left of the crash pause
  private spin = 0;
  private t = 0;
  private flown = 0;
  private turnRate = 0;
  private lastHead = 0;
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
  private drag: { id: number; x: number; y: number } | null = null;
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
    private readonly input: Input, private readonly dom: HTMLElement) {
    addEventListener('pointerdown', (e) => {
      if (!this.active || this.drag || this.fpv) return;
      const t = e.target as Element | null;
      if (e.pointerType === 'mouse' ? t !== dom || e.button !== 0 : !(t === dom || t?.closest?.('.label, #sq-pin'))) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (e.pointerType === 'mouse') { dom.setPointerCapture?.(e.pointerId); dom.style.cursor = 'grabbing'; }
    });
    addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const k = e.pointerType === 'mouse' ? 0.0055 : 0.0085;
      this.swing((e.clientX - d.x) * k, (e.clientY - d.y) * k * 0.7, 1);
      d.x = e.clientX; d.y = e.clientY;
    });
    const up = (e: PointerEvent) => {
      if (this.drag?.id !== e.pointerId) return;
      this.drag = null;
      this.cursor();
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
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
    if (on) { this.drag = null; this.cursor(); this.place(this.pos.x, this.pos.y, this.pos.z, this.heading(), true); }
    this.onKind?.(k);
  }

  heading() {
    const f = X.clone().applyQuaternion(this.q);
    return Math.atan2(f.z, f.x);
  }

  // into the air over (x, z): ground is the height under it; airborne at once, flying the way the view looks
  place(x: number, ground: number, z: number, heading: number, keepHeight = false) {
    if (!this.craft) this.setKind(this.kind);
    const y = keepHeight ? ground : this.clear(x, ground + this.spec.start, z);
    this.pos.set(x, y, z);
    this.yaw = heading;
    this.tilt = { p: 0, r: 0 };
    this.braking = 0; this.flap = 0; this.sep = 0; this.drop = 0; this.buffet = 0; this.rollRate = 0; this.gload = 1;
    const w = this.spec.wing;
    if (w) {
      const v = w.cruise, tr = trim(w, v);
      this.power = tr.p;
      this.q.setFromEuler(new THREE.Euler(0, -heading, tr.a, 'YZX'));
      this.vel.set(Math.cos(heading) * v, 0, Math.sin(heading) * v);
    } else {
      this.q.setFromAxisAngle(Y, -heading);
      this.vel.set(0, 0, 0);
      this.power = 0.5;
    }
    Object.assign(this.st, { pitch: 0, roll: 0, yaw: 0, up: 0 });
    this.onGround = false;
    this.crash = 0;
    this.lastHead = heading;
    this.turnRate = 0;
    if (!keepHeight) { this.home.copy(this.pos); this.flown = 0; }
    this.safe = { p: this.pos.clone(), yaw: heading, t: 0 };
    // a new start: the camera straight behind and level, whatever the last aircraft was doing
    this.camSet = false;
    this.camUp.set(0, 1, 0);
    this.camera.up.set(0, 1, 0);
    this.orbit = { yaw: 0, pitch: 0, zoom: this.orbit.zoom, idle: IDLE };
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
    if (on !== this.active) { this.active = on; this.drag = null; this.cursor(); }
    this.craft!.g.visible = on && !this.fpv;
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
    if (pitch || roll || i.stick.active) this.free = false;
    if (i.stick.active) { pitch = -i.stick.y; roll = i.stick.x; yaw = this.spec.wing ? 0 : i.stick.x * 0.6; analog = true; }
    // a controller's stick is finer round its middle
    if (pad.lx || pad.ly) { pitch = pad.ly * (0.5 + 0.5 * Math.abs(pad.ly)); roll = pad.lx * (0.5 + 0.5 * Math.abs(pad.lx)); analog = true; this.free = true; }
    // the rudder on X and B; the right stick swings the camera, as it does behind a car. Where no camera can be turned (the drone's own,
    // a headset) it is the rudder still
    if (pad.held[PAD.X] || pad.held[PAD.B]) yaw = (pad.held[PAD.B] ? 1 : 0) - (pad.held[PAD.X] ? 1 : 0);
    if (this.fpv || i.xr) { if (pad.rx) yaw = pad.rx; }
    else if (pad.rx || pad.ry) this.swing(pad.rx * Math.abs(pad.rx) * 2.6 * dt, pad.ry * Math.abs(pad.ry) * 1.5 * dt, 1);
    if (pad.rt || pad.lt) up = pad.rt - pad.lt;
    if (i.pedal.gas) up = 1;
    if (i.pedal.brake) up = -1;
    if (settings.invert) pitch = -pitch;
    const k = 1 - Math.exp(-dt * (analog ? 25 : 5.5));
    const s = this.st;
    s.pitch += (pitch - s.pitch) * k; s.roll += (roll - s.roll) * k;
    s.yaw += (yaw - s.yaw) * (1 - Math.exp(-dt * 9)); s.up = up;
    return s;
  }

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
    if (this.spec.wing && this.buffet > 0.05) i.rumble(0.7 * this.buffet, 0.4 * this.buffet);
    const was = this.vel.clone(), before = this.pos.clone();
    if (this.spec.wing) this.wingStep(dt, s, this.spec.wing);
    else this.rotorStep(dt, s);
    if (this.crash > 0) { this.vel.set(0, 0, 0); this.follow(dt); return; }
    if (dt > 0) this.acc.copy(this.vel).sub(was).divideScalar(dt);
    this.edge(dt);
    if (this.pos.y > 1500) { this.pos.y = 1500; this.vel.y = Math.min(this.vel.y, 0); }
    // Anything solid at one of its points (nose, tail, wing or rotor tips: the spec's hull) is a crash. In the air,
    // what a point would land on (the top under it) is not in the way: the touchdown decides. On the ground an
    // aeroplane rolling slowly into something just stops, and a helicopter standing still hits nothing
    const f = X.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q);
    const slow = this.onGround && this.vel.length() < (this.spec.wing ? 14 : 1);
    let hit = false;
    for (const [a, b, y0, y1] of this.spec.hull) {
      const px = this.pos.x + f.x * a + r.x * b, pz = this.pos.z + f.z * a + r.z * b, py = this.pos.y + f.y * a + r.y * b;
      let lo = py + y0;
      const hi = py + y1;
      if (!this.onGround) {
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
    } else if (!this.onGround && this.t - this.safe.t > 1.0 && this.pos.y > this.groundUnder() + 6) {
      this.safe = { p: this.pos.clone(), yaw: this.heading(), t: this.t };
    }
    // the turn needle and the ball
    const hd = this.heading();
    if (dt > 0) this.turnRate += (wrapPi(hd - this.lastHead) / dt - this.turnRate) * (1 - Math.exp(-dt * 3));
    this.lastHead = hd;
    const sf = this.acc.clone().add(new THREE.Vector3(0, G, 0)), u = Y.clone().applyQuaternion(this.q);
    const b = clamp(sf.dot(r) / Math.max(sf.dot(u), 2), -1, 1);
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
  get gearDown() { return this.craft?.gear ? this.craft.gear.visible : this.onGround; }
  get fpv() { return this.kind === 'drone' && !this.outside; }

  // a hand over the picture where a drag swings the camera
  private cursor() { this.dom.style.cursor = this.active && !this.fpv ? 'grab' : ''; }

  private swing(dy: number, dp: number, zoom: number) {
    if (this.fpv) return;
    const o = this.orbit;
    o.yaw = wrapPi(o.yaw + dy);
    o.pitch = clamp(o.pitch + dp, -0.9, 1.2);
    o.zoom = clamp(o.zoom * zoom, 0.45, 3);
    o.idle = 0;
  }

  // gusts: stronger low over the roofs, a slow drift of three sines in each direction
  private gust(out: THREE.Vector3, amp: number) {
    const t = this.t;
    out.set(Math.sin(t * 0.9) + 0.6 * Math.sin(t * 2.3 + 1) + 0.3 * Math.sin(t * 5.1 + 2),
      0.7 * (Math.sin(t * 1.3 + 3) + 0.5 * Math.sin(t * 3.7)) , Math.sin(t * 1.1 + 4) + 0.6 * Math.sin(t * 2.9 + 5) + 0.3 * Math.sin(t * 6.3));
    const agl = this.pos.y - Math.max(this.groundUnder(), 0);
    return out.multiplyScalar(amp * (0.35 + 0.65 * smoothstep(250, 20, agl)));
  }

  // the map's edges: an aeroplane is turned back towards the city, the others stop there
  private edge(dt: number) {
    const [x0, z0, x1, z1] = this.bounds, p = this.pos;
    if (p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1) return;
    if (this.spec.wing && !this.onGround) {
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

  // ---------------------------------------------------------------- the plane and the fighter
  // The stick asks for g, not for an angle: let go, the aeroplane keeps flying the way it flies (climbing, diving or
  // level, and level through a banked turn too: the lift a bank takes is added by itself, up to 68° of it, 80° for the fighter); pulled, as
  // much more lift as the wing has at this speed (never past its limit, or the airframe's); pushed, less and then the
  // other way. The nose is where that lift puts it: the angle of attack it takes, on top of the way it flies. So the
  // nose answers at once, turns are as tight as the speed allows, and a hard turn eats speed.
  // The stall: asking for more than the wing has. The stick alone never does (it stops at 97 %), but holding it back
  // when there isn't even the lift left to hold the nose where it is (too slow, wings about level) lets the airflow go
  // (`sep`): the lift halves, the nose and a wing drop, the ailerons go soft, until the stick is let go and the speed
  // is back. Let go in time, the nose is let down gently instead and it glides. Without airspeed (the top of a climb
  // straight up) nothing holds the nose and it falls over.
  // Roll: a controller's stick is a roll rate, all the way round; let go of everything, the wings come level. Keys and
  // the touch stick ask for a bank (60°, 70° for the fighter, 15° more while pulling) so that holding a key is a turn.
  private wingStep(dt: number, s: Sticks, w: Wing) {
    // the throttle lever; held down once it is shut: the airbrakes, on the ground the wheel brakes
    this.power = clamp(this.power + s.up * dt * 0.7, 0, 1);
    this.braking += ((s.up < 0 && this.power < 0.01 ? 1 : 0) - this.braking) * (1 - Math.exp(-dt * 6));
    const f = X.clone().applyQuaternion(this.q), u = Y.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q);
    const V = this.vel.length(), vs = stallSpeed(w);
    const vd = V > 0.5 ? this.vel.clone().divideScalar(V) : f.clone();
    const a = V > 1 ? Math.atan2(-this.vel.dot(u), this.vel.dot(f)) : 0;     // angle of attack
    const b = V > 1 ? Math.atan2(this.vel.dot(r), this.vel.dot(f)) : 0;      // sideslip, wind from the right +
    const bank = Math.atan2(-r.y, u.y);
    const pitch = Math.asin(clamp(f.y, -1, 1));
    const ctl = smoothstep(0.25 * vs, 0.85 * vs, V);      // the controls bite with airspeed
    const vane = smoothstep(2, 0.55 * vs, V);             // and the tail keeps the nose in the airflow
    // flaps: out as the throttle comes back and the speed falls towards the approach
    const flapT = (1 - smoothstep(0.2, 0.5, this.power)) * smoothstep(2.3 * vs, 1.6 * vs, V);
    this.flap += (flapT - this.flap) * (1 - Math.exp(-dt * 1.5));
    const a0 = w.a0 - 0.07 * this.flap, span = w.stall - a0, clMax = w.cla * span;
    const qd = w.qs * V * V, avail = Math.max((qd * clMax) / G, 0.02);       // the g the wing has at this speed
    // which way the lift points: square to the airflow, in the aeroplane's plane; and how much of it is up
    const up = u.clone().addScaledVector(vd, -u.dot(vd));
    if (up.lengthSq() < 1e-6) up.copy(u); else up.normalize();
    const cg = Math.sqrt(Math.max(0, 1 - vd.y * vd.y));                      // the cosine of the climb angle
    const c = cg > 1e-3 ? up.y / cg : 0;                                     // the cosine of the bank about the flight path
    // The g that keeps it flying the way it flies: 1 / the bank's cosine, on its back the same pushed; on its side
    // there is none (the nose falls). A dive
    // steeper than 30° is eased out of
    const side = Math.abs(c);
    const most = clamp(0.62 * w.gmax, 2.5, 5.5);       // 68° of bank for the plane, 80° for the fighter
    const comp = Math.sign(c) * (side >= 1 / most ? 1 / side : most * smoothstep(0.3 / most, 1 / most, side));
    const keep = cg * comp + 1.5 * smoothstep(0.5, 1, -Math.asin(clamp(vd.y, -1, 1))) * clamp(Math.max(c, 1 - cg / 0.3), 0, 1);
    // close over the ground the air under the wing carries it: a sink is slowed, which makes a landing of a glide
    const agl = this.onGround ? 0 : this.pos.y - this.groundUnder();
    const cushion = c > 0.8 ? 0.9 * smoothstep(Math.max(9, 0.25 * V), 1.5, agl) * clamp((-this.vel.y - 1.5) / 5, 0, 1) : 0;
    const bottom = Math.min(w.gmin, 0.5 * avail);
    const hold = clamp(keep + cushion, -bottom, (0.78 + 0.17 * Math.sign(cushion)) * avail);
    const pull = Math.max(s.pitch, 0), push = Math.max(-s.pitch, 0);
    let want = hold;
    // holding the stick back insists on the nose staying up, whether the wing has that or not
    const insist = cg * Math.max(c, 0) * smoothstep(0.1, 0.6, pull);
    if (pull > 0) want = Math.max(hold + pull * (Math.max(Math.min(w.gmax, 0.97 * avail), hold) - hold), insist);
    else if (push > 0) want = hold - push * (hold + bottom);
    // the stall
    const over = this.onGround ? 0 : want / avail, ask = this.onGround ? 0 : insist / avail;
    if (ask > 1 && V > 2) this.sep = Math.min(1, this.sep + 2.2 * smoothstep(1, 1.12, ask) * dt);
    else if (ask < 0.86) this.sep = Math.max(0, this.sep - 1.6 * dt);
    if (this.sep === 0) this.drop = 0;
    else if (!this.drop) this.drop = Math.abs(bank) > 0.06 ? Math.sign(bank) : Math.sin(this.t * 7.3) > 0 ? 1 : -1;
    this.buffet = this.onGround ? 0 : Math.max(this.sep, 0.3 * smoothstep(0.93, 1, over), 0.6 * smoothstep(0.78, 1, ask));   // it shakes before it lets go
    // the angle of attack that lift takes: past the stall's when asked for more than there is, less once it has let go
    const thrust = w.thrust(this.power, V);
    let aim = a0 + clamp((want * G - thrust * Math.sin(a)) / Math.max(qd, 1e-3), -0.6 * clMax, clMax) / w.cla;   // the thrust lifts a little too
    if (over > 1) aim += Math.min((over - 1) * 0.5, 0.1);
    aim -= this.sep * 0.45 * span;
    // the forces, per kg: thrust, lift square to the airflow, drag along it, the fuselage against sideslip, gravity
    const cl = lift(w, a, this.flap) * (1 - 0.5 * this.sep);
    const cd = drag(w, cl, a) + w.idle * (1 - smoothstep(0, 0.25, this.power)) + 0.04 * this.flap + w.brake * this.braking + 0.08 * this.sep;
    const acc = f.clone().multiplyScalar(thrust)
      .addScaledVector(up, qd * cl).addScaledVector(vd, -qd * cd).addScaledVector(r, -qd * 0.9 * b);
    acc.y -= G;
    this.gload = (qd * cl) / G;
    // a roll with the stick held stays on its line: what the wing doesn't carry on its side and its back is made up
    const spin = this.free && !this.onGround ? smoothstep(0.35, 0.8, Math.abs(this.rollRate) / w.roll) * smoothstep(0.3, 0.8, Math.abs(s.roll)) : 0;
    if (spin > 0) acc.y += clamp(G * cg - up.y * qd * cl, -G, G) * 0.8 * spin * ctl;
    if (!this.onGround) {
      acc.add(this.gust(new THREE.Vector3(), 0.4));
      // It turns with the way it flies (the flight path's own turning), plus what brings the angle of attack and
      // the sideslip to where they are asked (the rudder asks for a slip: a flat turn), plus the roll
      const om = vd.clone().cross(acc).multiplyScalar(vane / Math.max(V, 0.4 * vs));
      om.addScaledVector(r, clamp((aim - a) * 7, -w.pitch, w.pitch) * vane + s.pitch * 0.5 * (1 - vane));
      om.addScaledVector(u, -clamp((b + s.yaw * 0.2 * ctl) * 4, -1.5, 1.5) * vane);
      const level = u.y > 0.05 && Math.abs(pitch) < 1.2;
      let roll = 0;
      const lean = s.yaw * 0.35;   // the rudder banks it a little, as a skid does
      if (!this.free && level) roll = clamp((s.roll * Math.min(w.bank + 0.26 * pull, 1.4) + lean * (1 - Math.abs(s.roll)) - bank) * 3.5, -w.roll, w.roll);
      else if (Math.abs(s.roll) > 0.06 || Math.abs(pitch) >= 1.2) roll = s.roll * w.roll;
      else if (Math.abs(s.pitch) < 0.08) roll = clamp((lean - bank) * 1.4, -0.9, 0.9);
      roll = roll * ctl * (1 - 0.6 * this.sep)
        + (this.sep * this.drop * 1.0 + this.buffet * 0.3 * Math.sin(this.t * 23)) * vane;
      this.rollRate += (roll - this.rollRate) * (1 - Math.exp(-dt * 10));
      om.addScaledVector(f, this.rollRate);
      // too slow for the tail to hold anything: the nose is heavy
      om.addScaledVector(f.clone().cross(new THREE.Vector3(0, -1, 0)), 1.4 * (1 - vane));
      const rate = om.length();
      if (rate > 1e-6) this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(om.divideScalar(rate), rate * dt)).normalize();
    } else this.rollRate = 0;
    this.vel.addScaledVector(acc, dt);
    // on the ground: rolling resistance, the brakes, the nose wheel steering, no sliding sideways
    if (this.onGround) {
      const ff = new THREE.Vector3(f.x, 0, f.z).normalize();
      const steer = (s.roll * 0.6 + s.yaw * 0.6) * smoothstep(0.3, 5, V) * (1 - 0.75 * smoothstep(15, 30, V));
      this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(Y, -steer * dt));
      ff.applyAxisAngle(Y, -steer * dt);
      const along = this.vel.x * ff.x + this.vel.z * ff.z;
      const slow = (0.3 + w.wheelBrake * this.braking + (this.power < 0.02 ? 0.5 : 0)) * dt;
      const v2 = Math.sign(along) * Math.max(0, Math.abs(along) - slow);
      this.vel.set(ff.x * v2, Math.max(this.vel.y, 0), ff.z * v2);
    }
    this.pos.addScaledVector(this.vel, dt);
    // the ground: a landing unless it is hard, banked over or nose first; the undercarriage takes steps and kerbs
    const sf = this.surface(), gy = sf.top + 0.02;
    if (this.pos.y <= gy) {
      if (!this.onGround && (sf.water || this.vel.y < -w.sink || Math.abs(bank) > 0.5 || pitch < -0.22 || V > w.vland)) { this.crash = 1.6; return; }
      if (this.onGround && sf.water) { this.crash = 1.6; return; }
      this.pos.y = gy;
      this.vel.y = Math.max(this.vel.y, 0);
      this.onGround = true;
    } else if (this.onGround && this.pos.y > gy + 0.25) this.onGround = false;
    if (this.onGround) {
      // the nose wheel comes down unless the stick holds it up at speed
      const turn = s.pitch > 0.05 && V > 0.5 * vs ? s.pitch * 0.7 * ctl * dt : -0.8 * dt;
      const p2 = clamp(Math.asin(clamp(X.clone().applyQuaternion(this.q).y, -1, 1)) + turn, 0, w.stall * 0.8);
      this.q.setFromEuler(new THREE.Euler(0, -this.heading(), p2, 'YZX'));
      // down a step or off a kerb: it stays on its wheels
      if (this.pos.y > gy && this.pos.y - gy < 0.25 && this.vel.y <= 0.5) this.pos.y = Math.max(gy, this.pos.y - 3 * dt);
    }
    this.spin += (15 + 50 * this.power) * dt;
  }

  // ---------------------------------------------------------------- the drone and the helicopter
  private rotorStep(dt: number, s: Sticks) {
    const drone = this.kind === 'drone';
    const maxT = drone ? 0.95 : 0.5, resp = drone ? 10 : 3.4;
    // the attitude follows the stick: forward stick (pitch < 0) noses down
    this.tilt.p += (s.pitch * maxT - this.tilt.p) * (1 - Math.exp(-dt * resp));
    this.tilt.r += (s.roll * maxT - this.tilt.r) * (1 - Math.exp(-dt * resp));
    const vh = Math.hypot(this.vel.x, this.vel.z);
    let yawRate = s.yaw * (drone ? 3.2 : 1.5);
    if (!drone && vh > 3 && Math.abs(s.yaw) < 0.3) {  // the fin turns the nose into the airflow
      const beta = wrapPi(Math.atan2(this.vel.z, this.vel.x) - this.yaw);
      yawRate += 1.6 * beta * smoothstep(8, 28, vh) * (Math.abs(beta) < 2.4 ? 1 : 0.3);
    }
    this.yaw = wrapPi(this.yaw + yawRate * dt);
    this.q.setFromEuler(new THREE.Euler(this.tilt.r, -this.yaw, this.tilt.p, 'YZX'));
    const up = Y.clone().applyQuaternion(this.q);
    // Up and down ask for a climb or a sink while held (slower close to the ground, to settle on it); let go, it holds
    // its height. The thrust that takes, along the mast or the body, made up for the tilt
    const agl = this.pos.y - this.groundUnder();
    const max = drone ? 3.4 : 1.7;
    let vt = s.up > 0 ? s.up * (drone ? 13 : 10) : s.up * (drone ? 11 : 8);
    if (vt < 0) vt = Math.max(vt, -(1.6 + 0.45 * Math.max(agl, 0)));
    const want = clamp((vt - this.vel.y) * (drone ? 5 : 2.6), -0.92 * G, (max - 1) * G);
    let T = clamp((G + want) / Math.max(up.y, 0.45), 0.05 * G, max * G);
    if (this.onGround && s.up <= 0.05) T = 0;       // sitting on the ground until asked up
    this.power = T / (max * G);
    // drag; let go of the stick, it slows down by itself
    const V = this.vel.length(), k = drone ? 0.012 : 1.15e-3;
    const still = Math.hypot(s.pitch, s.roll) < 0.08 ? (drone ? 0.5 : 0.28) : 0;
    const acc = up.multiplyScalar(T).addScaledVector(this.vel, -k * V);
    acc.x -= this.vel.x * ((drone ? 0.04 : 0.01) + still);
    acc.z -= this.vel.z * ((drone ? 0.04 : 0.01) + still);
    acc.y -= G;
    if (!this.onGround) acc.add(this.gust(new THREE.Vector3(), drone ? 0.35 : 0.45));
    this.vel.addScaledVector(acc, dt);
    this.pos.addScaledVector(this.vel, dt);
    const sf = this.surface(), gy = sf.top + (drone ? 0.05 : 0.02);
    if (this.pos.y <= gy) {
      if (sf.water || (!this.onGround && (this.vel.y < (drone ? -9 : -6.5) || vh > (drone ? 18 : 14)
        || Math.abs(this.tilt.r) > 0.6 || Math.abs(this.tilt.p) > 0.6))) { this.crash = 1.6; return; }
      this.pos.y = gy;
      this.vel.y = Math.max(this.vel.y, 0);
      this.vel.x *= Math.exp(-dt * 4); this.vel.z *= Math.exp(-dt * 4);
      this.tilt.p *= Math.exp(-dt * 6); this.tilt.r *= Math.exp(-dt * 6);
      this.onGround = true;
    } else this.onGround = false;
    this.q.setFromEuler(new THREE.Euler(this.tilt.r, -this.yaw, this.tilt.p, 'YZX'));
    this.spin += (drone ? 0 : 7 + 6 * this.power) * dt * Math.PI * 2;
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
    if (c.gear) c.gear.visible = this.onGround || (this.pos.y - this.groundUnder() < 60 && this.vel.length() < 1.9 * stallSpeed(this.spec.wing!));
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
    if (this.drag) o.idle = 0;
    o.idle += dt;
    if (o.idle > IDLE) {
      const e = 1 - Math.exp(-dt * (1.2 + 2.5 * smoothstep(2, 30, V)) * smoothstep(IDLE, IDLE + 0.6, o.idle));
      o.yaw -= o.yaw * e; o.pitch -= o.pitch * e;
    }
    let fov = this.spec.fov;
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
      const head = wing ? Math.atan2(f.z, f.x) : this.yaw, nose = wing ? Math.asin(clamp(f.y, -1, 1)) * 0.6 : 0;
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
      if (fl && this.camPos.y < fl.top + 1.5) this.camPos.y = fl.top + 1.5;
      const stall = wing && !this.onGround ? this.buffet : 0;
      const agl = this.pos.y - Math.max(this.groundUnder(), 0);
      const amp = (this.onGround ? 0.02 * smoothstep(2, 30, V)
        : 0.03 + 0.16 * fast * fast + 0.12 * fast * smoothstep(80, 15, agl) + 0.35 * stall + (this.kind === 'heli' ? 0.03 : 0));
      const sh = new THREE.Vector3(this.shake(9, 1), this.shake(11, 2), this.shake(8, 3)).multiplyScalar(amp);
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
      turn: this.turnRate, slip: this.ball, aoa,
      power: this.power, brake: this.braking,
      rpm: this.kind === 'jet' ? 62 + 38 * Math.min(this.power / 0.9, 1) + 6 * smoothstep(0.9, 1, this.power) : plane ? 500 + 1800 * Math.sqrt(this.power) + 5 * V : 100 - 2.5 * (this.power - 0.5) + 0.3 * Math.sin(this.t * 0.7),
      torque: plane ? 0 : clamp(18 + 84 * this.power * (1 - 0.1 * smoothstep(6, 20, Math.hypot(this.vel.x, this.vel.z))), 0, 125),
      time: this.flown, home: Math.hypot(hx, hz), homeDir: wrapPi(Math.atan2(hz, hx) - head), link: this.link,
      crashed: this.crash > 0, ground: this.onGround, stall: !!w && !this.onGround && this.sep > 0.25, g: w ? this.gload : 1,
    };
  }
}
