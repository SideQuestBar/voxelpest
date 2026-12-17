// How the aircraft fly: no page, no camera and no scene in here, so it can be stepped and measured by itself
// (web/test/flight.test.ts). fly.ts owns the aircraft, asks for a step a frame and judges what it runs into.
//
// It is the fourth model, and the first that leaves the forces out where they were in the way. What each one is for:
// - The stick is a load factor (how hard it turns or pulls), not an angle and not a push on the tail. The flight path
//   bends by it, and the nose is laid on the path with the angle of attack that takes: they can't swing about each
//   other, so nothing has to settle when the stick moves or stops.
// - Sideways the stick is one law for keys, thumbs and controllers: part of the way over is a bank, held as long as
//   the stick is (a turn); all the way over keeps rolling. Let go, it comes level, unless it is being pulled round a
//   turn: then the bank stays where it was put.
// - Hands off it keeps its path: the climb, the glide or the level turn it was in, to the degree. It never stalls by
//   itself: with the speed going it lets its nose down.
// - Games cheat, and so does this, in three places: a banked wing pulls round harder than it should (`turn`), gravity
//   takes a little less speed in a climb (`ALONG`), and the helicopter and the drone answer harder than their tilt.
// The helicopter and the drone (rotor) are told a velocity by the stick and get there; let go, they stop and hover.
// Sideways they slide when slow and bank round a turn when fast.
import * as THREE from 'three';
import { clamp, smoothstep, wrapPi } from '../util';
import type { Rotor, Wing } from './aircraft';

export const G = 9.81;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const ALONG = 0.75;        // the share of gravity that a climb takes out of the speed, and a dive gives back
const STEP = 1 / 90;       // a longer frame is flown in several steps
const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

// the stick (pitch + pulls the nose up, roll + to the right; 1 all the way over), the rudder and the lever, -1..1
export interface Sticks { pitch: number; roll: number; yaw: number; up: number }
// how far over the stick a held key or the touch stick goes: the steepest steady bank, short of rolling
export const KEY_ROLL = 0.82;

// the world: what is under a point at or below a height
export type Surface = (x: number, z: number, y: number) => { top: number; water: boolean };

// the speed below which it stops flying
export const stallSpeed = (w: Wing) => Math.sqrt(G / (w.qs * w.lift));
// drag, m/s², at v while it pulls n g
const drag = (w: Wing, v: number, n: number) => w.qs * v * v * w.cd0 + (w.ki * (n * G) ** 2) / Math.max(w.qs * v * v, 2);
// the lever's place for level flight at v
export function trim(w: Wing, v: number) {
  const need = drag(w, v, 1);
  let lo = 0, hi = 1;
  for (let k = 0; k < 14; k++) { const p = (lo + hi) / 2; if (w.thrust(p, v) < need) lo = p; else hi = p; }
  return hi;
}

export class Flight {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  power = 0.6;
  onGround = false;
  crashed = false;         // it came down too hard, or in the river: the owner's to deal with
  braking = 0;             // the aeroplanes' airbrakes or wheel brakes, 0..1
  flap = 0;
  stall = 0;               // how much of the wing's airflow has let go, 0..1
  buffet = 0;              // the shaking before and in it
  load = 1;                // g
  yaw = 0;                 // the helicopter's and the drone's heading
  tilt = { p: 0, r: 0 };   // and how they lean
  turn = 0;                // rad/s round the vertical, right positive
  private roll = 0;        // rad/s
  private path = 0;        // the climb angle it keeps with the stick let go
  private kept = 0;        // the same, as far as the speed allows
  private lead = 0;        // how fast that angle was changing when it was
  private drop = 0;        // the wing that drops in a stall
  private fell = false;    // it has stalled since the stick was last let go
  private t = 0;

  constructor(private readonly surface: Surface) {}

  // an aeroplane in level flight at its cruise, or a helicopter or a drone hovering
  start(heading: number, w?: Wing) {
    this.onGround = this.crashed = this.fell = false;
    this.braking = this.flap = this.stall = this.buffet = this.roll = this.path = this.kept = this.lead = this.drop = this.turn = 0;
    this.load = 1;
    this.yaw = heading;
    this.tilt.p = this.tilt.r = 0;
    if (w) {
      this.power = trim(w, w.cruise);
      this.vel.set(Math.cos(heading) * w.cruise, 0, Math.sin(heading) * w.cruise);
      this.q.setFromEuler(new THREE.Euler(0, -heading, this.attack(w, w.cruise, 1), 'YZX'));
    } else {
      this.power = 0.5;
      this.vel.set(0, 0, 0);
      this.q.setFromAxisAngle(Y, -heading);
    }
  }

  wing(dt: number, s: Sticks, w: Wing) {
    const n = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < n && !this.crashed; i++) this.wingStep(dt / n, s, w);
  }

  rotor(dt: number, s: Sticks, r: Rotor) {
    const n = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < n && !this.crashed; i++) this.rotorStep(dt / n, s, r);
  }

  // how far the nose stands over the path while the wing pulls n g
  private attack(w: Wing, v: number, n: number) {
    const most = Math.max((w.qs * v * v * w.lift) / G, 0.05);
    return w.a0 + (w.stall - w.a0) * clamp(n / most, -0.5, 1);
  }

  // ---------------------------------------------------------------- the plane and the fighter
  private wingStep(dt: number, s: Sticks, w: Wing) {
    this.t += dt;
    this.power = clamp(this.power + s.up * dt * 0.8, 0, 1);
    this.braking += ((s.up < 0 && this.power < 0.01 ? 1 : 0) - this.braking) * ease(dt, 6);
    const f = X.clone().applyQuaternion(this.q), u = Y.clone().applyQuaternion(this.q), r = Z.clone().applyQuaternion(this.q);
    const V = this.vel.length(), vs = stallSpeed(w), d = V > 1 ? this.vel.clone().divideScalar(V) : f.clone();
    const ctl = smoothstep(0.3 * vs, 0.9 * vs, V);          // the controls bite with airspeed
    const vane = smoothstep(2, 0.6 * vs, V);                // and the tail keeps the nose in the airflow
    this.flap += ((1 - smoothstep(0.1, 0.35, this.power)) * smoothstep(2.1 * vs, 1.5 * vs, V) - this.flap) * ease(dt, 1.5);
    const avail = Math.max((w.qs * V * V * w.lift * (1 + 0.25 * this.flap)) / G, 0.02);   // the g the wing has at this speed

    // the path's own axes: level and to the right of it, and up square to it; the bank is told from them
    const cg = Math.hypot(d.x, d.z), climb = Math.asin(clamp(d.y, -1, 1));
    const side = cg > 1e-3 ? new THREE.Vector3(-d.z / cg, 0, d.x / cg) : r.clone();
    const over = side.clone().cross(d);
    const bank = Math.atan2(u.dot(side), u.dot(over)), cb = Math.cos(bank);
    const flat = smoothstep(0.12, 0.45, cg);                // straight up or down there is no bank to speak of

    // ---- the load factor
    // What keeps the path as it is: gravity's share, made up for the bank up to 72°; and what brings the climb back to
    // the angle held
    const pull = Math.max(s.pitch, 0), push = Math.max(-s.pitch, 0), idle = Math.abs(s.pitch) < 0.04;
    if (!idle) { this.path = this.kept = climb + this.lead * 0.12; this.calm = 0; }
    else {
      if (this.fell && V > 1.15 * vs) { this.path = -0.04; this.fell = false; }   // out of a stall: level off, not on down
      this.calm += dt;
    }
    if (idle && this.calm > 0.1 && Math.abs(this.path) < 0.07) this.path *= Math.exp(-dt * 2);   // nearly level is level
    // too slow to climb, it stops climbing and then glides; too steep a dive is eased out of
    const top = -0.34 + 0.25 * smoothstep(1, 1.2, V / vs) + 1.5 * smoothstep(1.2, 1.7, V / vs);
    if (this.path < -0.6) this.path = Math.min(-0.6, this.path + 0.3 * dt);
    this.kept += clamp(Math.min(this.path, top) - this.kept, -0.5 * dt, 0.5 * dt);
    const hold = cb > 0.3 ? cg / cb : 0.4 + 0.6 * Math.max(cb, 0);
    const back = idle && cb > 0.2 ? clamp(((this.kept - climb) * V * 1.6) / G, -1.2, 1.6) / Math.max(cb, 0.4) : 0;
    // close over the ground the air under the wing carries it: the last metres of a glide are a landing
    const agl = this.onGround ? 0 : this.pos.y - this.surface(this.pos.x, this.pos.z, this.pos.y).top;
    const cushion = cb > 0.8 && !push ? 1.1 * smoothstep(Math.max(10, 0.3 * V), 1.5, agl) * clamp((-this.vel.y - 1.5) / 5, 0, 1) : 0;
    const most = Math.min(w.gmax, 0.97 * avail), least = -Math.min(w.gmin, 0.5 * avail);
    const rest = clamp(hold + back + cushion, least, most);
    let want = rest + pull * (Math.max(most, rest) - rest) - push * (rest - least);
    // The stall: pulled hard with less lift than it takes to stay up. A shake, then the nose and a wing go, until the
    // stick is let go or the speed is back
    const ask = this.onGround ? 0 : (Math.max(cb, 0) * smoothstep(0.3, 0.75, pull)) / avail;
    if (ask > 0.93) this.stall = Math.min(1, this.stall + 1.6 * dt);
    else if (ask < 0.84) this.stall = Math.max(0, this.stall - 2.2 * dt);
    if (this.stall > 0.3) this.fell = true;
    if (this.stall === 0) this.drop = 0;
    else if (!this.drop) this.drop = Math.abs(bank) > 0.06 ? Math.sign(bank) : Math.sin(this.t * 7.3) > 0 ? 1 : -1;
    this.buffet = this.onGround ? 0 : Math.max(this.stall, 0.5 * smoothstep(0.72, 0.93, ask), 0.22 * smoothstep(0.75, 1, pull) * smoothstep(w.gmax, 0.8 * w.gmax, avail));
    want = Math.min(want, avail) * (1 - 0.55 * this.stall);
    this.load += (want - this.load) * ease(dt, w.pitch);
    const n = this.load = clamp(this.load, -avail, avail);

    // ---- the forces: along the path, then square to it
    const along = w.thrust(this.power, V) - drag(w, V, n) - w.idle * w.qs * V * V * (1 - smoothstep(0, 0.2, this.power))
      - w.qs * V * V * (w.brake * this.braking + 0.03 * this.flap + 0.06 * this.stall) - ALONG * G * d.y;
    const acc = over.clone().multiplyScalar(n * G * cb - G * cg)
      .addScaledVector(side, n * G * Math.sin(bank) * (1 + (w.turn - 1) * flat) + s.yaw * 0.5 * G * cg * ctl);
    // (with no airspeed there is no path to bend: it just falls)
    if (!this.onGround) {
      const om = d.clone().cross(acc).multiplyScalar(vane / Math.max(V, 0.5 * vs));   // the path's own turning
      this.lead += (om.dot(side) - this.lead) * ease(dt, 12);
      this.turn = -om.y;
      const a = V > 1 ? Math.atan2(-d.dot(u), d.dot(f)) : 0, b = V > 1 ? Math.atan2(d.dot(r), d.dot(f)) : 0;
      const aim = this.attack(w, V, n) * vane - 0.25 * this.stall;
      om.addScaledVector(r, clamp((aim - a) * 9, -2.5, 2.5) * vane + s.pitch * 0.5 * (1 - vane));
      om.addScaledVector(u, -clamp((b + s.yaw * 0.12 * ctl) * 6, -2, 2) * vane);

      // ---- the roll
      const x = clamp(s.roll, -1, 1), all = smoothstep(KEY_ROLL + 0.04, 1, Math.abs(x));
      // pulled with the stick over, it banks as steeply as that pull takes to stay a level turn
      const hard = Math.min(Math.acos(clamp(1 / Math.max(n, 1), 0, 1)), 1.42);
      const goal = clamp(x / KEY_ROLL, -1, 1) * Math.max(w.bank, w.bank + (hard - w.bank) * pull) + (1 - Math.min(Math.abs(x) * 4, 1)) * s.yaw * 0.3;
      const off = wrapPi(goal - bank), level = goal * bank >= -0.02 && Math.abs(goal) < Math.abs(bank);
      // coming level it is gentler, and while it is pulled round a turn it doesn't
      const lim = level ? w.roll * 0.55 : w.roll, held = level ? 1 - 0.95 * smoothstep(0.08, 0.4, pull + push) : 1;
      const rate = (clamp(off * 5, -lim, lim) * held * flat * (1 - all) + Math.sign(x) * all * w.roll) * ctl * (1 - 0.6 * this.stall)
        + (this.stall * this.drop * 0.9 + this.buffet * 0.12 * Math.sin(this.t * 23)) * vane;
      this.roll += (rate - this.roll) * ease(dt, w.snap);
      om.addScaledVector(f, this.roll);
      // too slow for the tail to hold anything: the nose is heavy
      om.addScaledVector(f.clone().cross(new THREE.Vector3(0, -1, 0)), 1.6 * (1 - vane));
      const size = om.length();
      if (size > 1e-6) this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(om.divideScalar(size), size * dt)).normalize();
    } else { this.roll = 0; this.lead = 0; this.turn = 0; }
    this.vel.addScaledVector(acc, dt).addScaledVector(d, along * dt);

    // ---- the ground: rolling resistance, the brakes, the nose wheel, no sliding sideways
    if (this.onGround) {
      const steer = (s.roll * 0.6 + s.yaw * 0.6) * smoothstep(0.3, 5, V) * (1 - 0.75 * smoothstep(15, 30, V));
      this.turn = steer;
      this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(Y, -steer * dt));
      const ff = new THREE.Vector3(f.x, 0, f.z).normalize().applyAxisAngle(Y, -steer * dt);
      const v = this.vel.x * ff.x + this.vel.z * ff.z, slow = (0.3 + w.wheelBrake * this.braking + (this.power < 0.02 ? 0.5 : 0)) * dt;
      const v2 = Math.sign(v) * Math.max(0, Math.abs(v) - slow);
      this.vel.set(ff.x * v2, Math.max(this.vel.y, 0), ff.z * v2);
    }
    this.pos.addScaledVector(this.vel, dt);
    this.touch(dt, s, w, V, vs, ctl, bank);
    this.yaw = this.heading();
  }

  private calm = 0;        // seconds since the stick was last pulled or pushed

  // a landing unless it is hard, banked over, nose first or too fast; the undercarriage takes steps and kerbs
  private touch(dt: number, s: Sticks, w: Wing, V: number, vs: number, ctl: number, bank: number) {
    const sf = this.surface(this.pos.x, this.pos.z, this.pos.y), gy = sf.top + 0.02;
    const nose = () => Math.asin(clamp(X.clone().applyQuaternion(this.q).y, -1, 1));
    if (this.pos.y <= gy) {
      if (sf.water || (!this.onGround && (this.vel.y < -w.sink || Math.abs(bank) > 0.5 || nose() < -0.22 || V > w.vland))) { this.crashed = true; return; }
      this.pos.y = gy;
      this.vel.y = Math.max(this.vel.y, 0);
      this.onGround = true;
    } else if (this.onGround && this.pos.y > gy + 0.25) { this.onGround = false; this.path = this.kept = 0.08; }
    if (!this.onGround) return;
    // the nose wheel comes down unless the stick holds it up at speed
    const up = s.pitch > 0.05 && V > 0.5 * vs ? s.pitch * 0.7 * ctl * dt : -0.8 * dt;
    this.q.setFromEuler(new THREE.Euler(0, -this.heading(), clamp(nose() + up, 0, w.stall * 0.8), 'YZX'));
    // down a step or off a kerb: it stays on its wheels
    if (this.pos.y > gy && this.pos.y - gy < 0.25 && this.vel.y <= 0.5) this.pos.y = Math.max(gy, this.pos.y - 3 * dt);
  }

  heading() {
    const f = X.clone().applyQuaternion(this.q);
    return Math.atan2(f.z, f.x);
  }

  // ---------------------------------------------------------------- the helicopter and the drone
  private rotorStep(dt: number, s: Sticks, r: Rotor) {
    this.t += dt;
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    const vf = this.vel.x * c + this.vel.z * sn, vr = -this.vel.x * sn + this.vel.z * c, V = Math.hypot(vf, vr);
    const fast = smoothstep(r.slide * 0.5, r.slide * 1.6, vf);      // flying along rather than hanging about
    // forwards and sideways: the speed the stick asks for, as hard as its tilt and a bit more will take it there
    const go = -s.pitch * (s.pitch < 0 ? r.vmax : r.back), slip = s.roll * r.slide * (1 - fast);
    const still = Math.abs(s.pitch) < 0.04 && Math.abs(s.roll) < 0.04;
    const want = new THREE.Vector2((go - vf) * r.grip, (slip - vr) * r.grip * (1 + fast));
    const brakes = go * vf <= 0 || Math.abs(go) < Math.abs(vf), cap = r.accel * (brakes ? 1.25 : 1);
    if (want.length() > cap) want.setLength(cap);
    if (this.onGround && s.up <= 0.05) want.set(-vf * 4, -vr * 4);
    this.push.lerp(want, ease(dt, r.snap));
    // round: banked into a turn when it flies along, on its pedals (or the stick's twist) when it hovers
    const lean = s.roll * r.bank * fast, round = clamp(((G * Math.tan(lean)) / Math.max(vf, r.slide * 0.6)) * r.turn, -r.yaw, r.yaw);
    const spin = round + s.yaw * r.yaw * (1 - 0.55 * fast);
    this.turn += (spin - this.turn) * ease(dt, 7);
    this.yaw = wrapPi(this.yaw + this.turn * dt);
    // up and down: a climb or a sink while held (slower close to the ground, to settle on it), else the height it has
    const agl = this.pos.y - this.surface(this.pos.x, this.pos.z, this.pos.y).top;
    let vt = s.up > 0 ? s.up * r.climb : s.up * r.sink;
    if (vt < 0) vt = Math.max(vt, -(1.6 + 0.5 * Math.max(agl, 0)));
    const lift = this.onGround && s.up <= 0.05 ? 0 : clamp((vt - this.vel.y) * 4, -0.9 * G, r.lift);
    // the velocity turns with the nose, so a turn is flown round rather than slid through
    const c2 = Math.cos(this.yaw), s2 = Math.sin(this.yaw), keep = fast;
    const ox = vf * (c2 * keep + c * (1 - keep)) - vr * (s2 * keep + sn * (1 - keep));
    const oz = vf * (s2 * keep + sn * (1 - keep)) + vr * (c2 * keep + c * (1 - keep));
    this.vel.x = ox + (this.push.x * c2 - this.push.y * s2) * dt;
    this.vel.z = oz + (this.push.x * s2 + this.push.y * c2) * dt;
    this.vel.y += lift * dt;
    if (still && V < 0.4) { this.vel.x *= Math.exp(-dt * 4); this.vel.z *= Math.exp(-dt * 4); }
    this.pos.addScaledVector(this.vel, dt);
    // how it leans: what the push would take, the drag it leans into at speed, and the bank of the turn
    const tp = -Math.atan(this.push.x / (G * r.cheat)) - r.drag * clamp(vf / r.vmax, -1, 1) ** 3;
    const tr = Math.atan((this.push.y * (1 - fast)) / (G * r.cheat)) + Math.atan((this.turn * vf) / (G * r.turn)) * fast;
    this.tilt.p += (clamp(tp, -r.tilt, r.tilt) - this.tilt.p) * ease(dt, r.snap * 1.6);
    this.tilt.r += (clamp(tr, -r.bank, r.bank) - this.tilt.r) * ease(dt, r.snap * 1.6);
    this.load = Math.hypot(1 + lift / G, Math.hypot(this.push.x, this.push.y) / G);
    this.power = clamp(0.5 * this.load + 0.16 * (V / r.vmax) ** 2, 0, 1) * (this.onGround ? 0.4 : 1);

    const sf = this.surface(this.pos.x, this.pos.z, this.pos.y), gy = sf.top + r.sits;
    if (this.pos.y <= gy) {
      if (sf.water || (!this.onGround && (this.vel.y < -r.hard || V > r.vland))) { this.crashed = true; return; }
      this.pos.y = gy;
      this.vel.y = Math.max(this.vel.y, 0);
      this.tilt.p *= Math.exp(-dt * 12); this.tilt.r *= Math.exp(-dt * 12);
      this.onGround = true;
    } else this.onGround = false;
    this.q.setFromEuler(new THREE.Euler(this.tilt.r, -this.yaw, this.tilt.p, 'YZX'));
  }

  private readonly push = new THREE.Vector2();   // m/s² forwards and to the right, eased
}
