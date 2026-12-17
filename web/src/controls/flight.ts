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
// - The lever springs back: pushed, the aeroplane speeds up (the last tenth is the boost), pulled, it slows and then
//   brakes, let go, it goes back to its cruise by itself. Pulling the stick with the brakes out is the hardest turn
//   there is, paid for in speed.
// - It looks where it is going (`guard`, told by the owner): low over the roofs it lifts itself over what is ahead,
//   unless it is braking, which is how it is landed.
// - A touch is not the end: it skips off the river and bounces off a roof, and only a hard one is a crash.
// - Tricks (`perform`): a roll, a loop, the fighter's cobra, a drone's flips, a helicopter's spin, flown by themselves
//   from a button, ending as they began.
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
export type Trick = 'roll' | 'loop' | 'cobra' | 'flip' | 'spin';
// dir: to the right, or (a flip) forwards; side: a flip over the side rather than over the nose
// axis: what a loop goes round, level and to the right of the way it was going
interface Act { kind: Trick; dir: number; side: boolean; t: number; secs: number; climb: number; axis: THREE.Vector3 }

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
const cruise = new Map<Wing, number>();
const cruising = (w: Wing) => { let p = cruise.get(w); if (p === undefined) cruise.set(w, p = trim(w, w.cruise)); return p; };
// how far a trick has got at a share u of its time: in and out of it smoothly (0..1), and how fast that goes
const gone = (u: number) => u * u * (3 - 2 * u);
const going = (u: number) => 6 * u * (1 - u);

// what stands at a point of the way: how high it reaches, and the underside of what hangs over it at this height (a
// bridge's deck), if there is one
export interface Ahead { top: number; floor: number; under: number | null }
export interface Guard { over: number | null; below: number | null }

// What it takes to clear what lies ahead on the way it is going, its turn and all: the climb (radians) over the
// ground and the roofs by `clear` metres, and under a bridge the climb it mustn't go past, for something `tall` metres
// high: whichever way is the shorter. It looks `far` seconds ahead. null: nothing near the way.
export function lookAhead(f: Flight, clear: number, far: number, tall: number, at: (x: number, z: number, y: number) => Ahead | null): Guard {
  const v = Math.hypot(f.vel.x, f.vel.z), out: Guard = { over: null, below: null };
  if (v < 3) return out;
  let h = Math.atan2(f.vel.z, f.vel.x), x = f.pos.x, z = f.pos.z, t = 0, need = -2, low = -2, most = 2;
  const climb = f.vel.y / v, y = f.pos.y;
  const n = clamp(Math.ceil((v * far) / 9), 6, 36);     // every 9 m or so: a bridge's deck is no wider
  for (let i = 0; i <= n; i++) {
    const k = i / n, dt = k * far - t, reach = Math.max(v * Math.max(k, 0.28) * far, 4);   // (what is under the nose is no reason to stand on the tail)
    t = k * far;
    h += f.turn * dt;
    x += Math.cos(h) * v * dt; z += Math.sin(h) * v * dt;
    const s = at(x, z, y);
    if (!s) continue;
    const roof = s.under === null ? -1e9 : s.under - tall;
    if (s.under !== null && roof > s.floor + 1 && y - roof < s.top + clear - y) {
      most = Math.min(most, Math.atan2(roof - y, reach));
      low = Math.max(low, Math.atan2(s.floor + 1 - y, reach));
    } else {
      need = Math.max(need, Math.atan2(s.top + clear - y, reach));
      low = Math.max(low, Math.atan2(s.top + 1 - y, reach));
    }
  }
  if (most < 2) need = low;      // on the way under something: as low as it takes
  // what it clears already is no concern
  const now = Math.atan(climb);
  if (need > now - 0.12) out.over = need;
  if (most < now + 0.12) out.below = most;
  if (out.over !== null && out.below !== null && out.over > out.below) out.over = out.below;
  return out;
}

export class Flight {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  power = 0.6;
  onGround = false;
  // told by the owner each frame: what it takes to clear what is ahead (lookAhead)
  guard: Guard = { over: null, below: null };
  trick: Act | null = null;
  // what happened in the last step, for the owner to show: a trick finished, how hard it bounced (0..1), the river
  // skipped off, the sink of a touchdown, m/s
  done: Trick | null = null;
  bumped = 0;
  skipped = false;
  landed = 0;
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
  private rose = false;    // the climb it keeps was lifted to clear something
  private fell = false;    // it has stalled since the stick was last let go
  private t = 0;

  constructor(private readonly surface: Surface) {}

  // an aeroplane in level flight at its cruise, or a helicopter or a drone hovering
  start(heading: number, w?: Wing) {
    this.onGround = this.crashed = this.fell = this.rose = false;
    this.braking = this.flap = this.stall = this.buffet = this.roll = this.path = this.kept = this.lead = this.drop = this.turn = 0;
    this.load = 1;
    this.trick = this.done = null;
    this.guard = { over: null, below: null };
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

  private clean() { this.done = null; this.bumped = 0; this.skipped = false; this.landed = 0; }

  // a trick, if it can be flown now: in the air, with some speed, one at a time
  perform(kind: Trick, dir: number, w?: Wing, side = false) {
    if (this.trick || this.onGround || this.crashed || (w && this.vel.length() < 1.15 * stallSpeed(w))) return false;
    const V = this.vel.length(), climb = Math.asin(clamp(this.vel.y / Math.max(V, 1), -1, 1));
    const secs = kind === 'roll' ? 5.2 / w!.roll : kind === 'loop' ? 3.1 + V / 60 : kind === 'cobra' ? 2.3 : kind === 'flip' ? 0.55 : 1.15;
    this.trick = { kind, dir: Math.sign(dir) || 1, side, t: 0, secs, climb: clamp(climb, -0.5, 0.6),
      axis: new THREE.Vector3(-this.vel.z, 0, this.vel.x).normalize() };
    return true;
  }

  wing(dt: number, s: Sticks, w: Wing) {
    this.clean();
    const n = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < n && !this.crashed; i++) this.wingStep(dt / n, s, w);
  }

  rotor(dt: number, s: Sticks, r: Rotor) {
    this.clean();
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
    const act = this.trick;
    if (act) act.t += dt;
    const turnT = act ? Math.min(act.t / act.secs, 1) : 0;
    // the lever: let go, as much as keeps the cruise (on the ground nothing)
    const hold0 = this.onGround ? 0 : clamp(cruising(w) + (w.cruise - this.vel.length()) * 0.07, 0.12, 0.88);
    const lever = s.up >= 0 ? hold0 + (1 - hold0) * s.up : hold0 * (1 + s.up);
    this.power += (lever - this.power) * ease(dt, 4);
    this.braking += (smoothstep(0.15, 0.85, -s.up) - this.braking) * ease(dt, 6);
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
    const pull = act ? 0 : Math.max(s.pitch, 0), push = act ? 0 : Math.max(-s.pitch, 0), idle = !!act || Math.abs(s.pitch) < 0.04;
    if (!idle) { this.path = this.kept = climb + this.lead * 0.12; this.calm = 0; }
    else {
      if (this.fell && V > 1.15 * vs) { this.path = -0.04; this.fell = false; }   // out of a stall: level off, not on down
      this.calm += dt;
    }
    if (idle && this.calm > 0.1 && Math.abs(this.path) < 0.07) this.path *= Math.exp(-dt * 2);   // nearly level is level
    if (act) this.path = this.kept = act.climb;
    // too slow to climb, it stops climbing and then glides; too steep a dive is eased out of
    const top = -0.34 + 0.25 * smoothstep(1, 1.2, V / vs) + 1.5 * smoothstep(1.2, 1.7, V / vs);
    if (this.path < -0.6) this.path = Math.min(-0.6, this.path + 0.3 * dt);
    const goal0 = Math.min(this.path, top);
    this.kept += clamp(goal0 - this.kept, (this.rose ? -1.6 : -0.5) * dt, 0.5 * dt);   // once over a roof, level again at once
    if (this.kept <= goal0) this.rose = false;
    const hold = cb > 0.3 ? cg / cb : 0.4 + 0.6 * Math.max(cb, 0);
    const back = idle && cb > 0.2 ? clamp(((this.kept - climb) * V * 1.6) / G, -1.2, 1.6) / Math.max(cb, 0.4) : 0;
    // close over the ground the air under the wing carries it: the last metres of a glide are a landing
    const agl = this.onGround ? 0 : this.pos.y - this.surface(this.pos.x, this.pos.z, this.pos.y).top;
    const cushion = cb > 0.8 ? 1.1 * Math.max(0, 1 - 2 * push) * smoothstep(Math.max(10, 0.3 * V), 1.5, agl) * clamp((-this.vel.y - 1.5) / 5, 0, 1) : 0;
    // the hardest turn: pulled with the brakes out it takes more than the wing has by rights
    const hard = this.onGround ? 0 : smoothstep(0.2, 0.7, -s.up) * smoothstep(0.5, 0.9, pull) * smoothstep(1.2, 1.5, V / vs);
    const most = Math.min(w.gmax * (1 + 0.45 * hard), 0.97 * avail * (1 + 0.4 * hard)), least = -Math.min(w.gmin, 0.5 * avail);
    const rest = clamp(hold + back + cushion, least, most);
    let want = rest + pull * (Math.max(most, rest) - rest) - push * (rest - least);
    // something ahead: over it, whatever the stick says
    const { over: lift, below } = this.guard, alarm = lift !== null && !this.onGround && !act ? smoothstep(-0.07, 0.02, lift - climb) : 0;
    if (alarm > 0) {
      want = Math.max(want, Math.min(most, (cg + clamp(((lift! - climb) * V * 2.6) / G, 0, most)) / Math.max(cb, 0.45)) * alarm + want * (1 - alarm));
      this.kept = Math.max(this.kept, Math.min(climb, lift!));
      this.rose = true;
    }
    // and under a bridge: no higher than its deck allows
    if (below !== null && !this.onGround && !act && cb > 0.3) {
      want = Math.min(want, Math.max(least, (cg + clamp(((below - climb) * V * 2.6) / G, -3, 3)) / Math.max(cb, 0.45)));
      this.kept = Math.min(this.kept, Math.max(below, -0.3));
    }
    // The stall: pulled hard with less lift than it takes to stay up. A shake, then the nose and a wing go, until the
    // stick is let go or the speed is back
    const ask = this.onGround ? 0 : (Math.max(cb, 0) * smoothstep(0.3, 0.75, pull)) / avail;
    if (ask > 0.93) this.stall = Math.min(1, this.stall + 1.6 * dt);
    else if (ask < 0.84) this.stall = Math.max(0, this.stall - 2.2 * dt);
    if (this.stall > 0.3) this.fell = true;
    if (this.stall === 0) this.drop = 0;
    else if (!this.drop) this.drop = Math.abs(bank) > 0.06 ? Math.sign(bank) : Math.sin(this.t * 7.3) > 0 ? 1 : -1;
    this.buffet = this.onGround ? 0 : Math.max(this.stall, 0.5 * smoothstep(0.72, 0.93, ask), 0.22 * smoothstep(0.75, 1, pull) * smoothstep(w.gmax, 0.8 * w.gmax, avail), 0.4 * hard);
    want = Math.min(want, avail * (1 + 0.4 * hard)) * (1 - 0.55 * this.stall);
    this.load += (want - this.load) * ease(dt, w.pitch);
    const n = this.load = clamp(this.load, -avail, avail * (1 + 0.4 * hard));

    // ---- the forces: along the path, then square to it
    const stunt = act ? smoothstep(1.1 * vs, 1.7 * vs, V) * (act.kind === 'cobra' ? Math.sin(Math.PI * turnT) * 24 : 0) : 0;
    const along = w.thrust(this.power, V) - drag(w, V, n) - stunt - w.idle * w.qs * V * V * (1 - smoothstep(0, 0.2, this.power))
      - w.qs * V * V * (w.brake * this.braking + 0.03 * this.flap + 0.06 * this.stall) - (act?.kind === 'loop' ? 0.3 : ALONG) * G * d.y;
    const acc = over.clone().multiplyScalar(n * G * cb - G * cg)
      .addScaledVector(side, n * G * Math.sin(bank) * (1 + (w.turn - 1) * flat) + s.yaw * 0.5 * G * cg * ctl);
    // a trick flies its own path: straight on through a roll and a cobra, round a circle in a loop
    if (act) {
      const round = act.kind === 'loop' ? (V * 2 * Math.PI * going(turnT)) / act.secs : 0;
      const up = act.axis.clone().cross(d).normalize();
      acc.copy(over).multiplyScalar(round ? 0 : clamp((act.climb - climb) * V * 1.6, -15, 15)).addScaledVector(up, round);
      this.load = round ? Math.min(round / G, w.gmax) : 1;
    }
    // (with no airspeed there is no path to bend: it just falls)
    if (!this.onGround) {
      const om = d.clone().cross(acc).multiplyScalar(vane / Math.max(V, 0.5 * vs));   // the path's own turning
      this.lead += (om.dot(side) - this.lead) * ease(dt, 12);
      this.turn = -om.y;
      const a = V > 1 ? Math.atan2(-d.dot(u), d.dot(f)) : 0, b = V > 1 ? Math.asin(clamp(d.dot(r), -1, 1)) * clamp(d.dot(f) * 2, 0, 1) : 0;
      const rear = act?.kind === 'cobra' ? 1.85 * Math.sin(Math.PI * turnT) ** 1.4 : 0;    // the nose thrown up and back, the path straight on
      const aim = (act ? 0.03 : this.attack(w, V, n)) * vane - 0.25 * this.stall + rear;
      om.addScaledVector(r, clamp((aim - a) * 9, rear ? -6 : -2.5, rear ? 6 : 2.5) * vane + s.pitch * 0.5 * (1 - vane));
      om.addScaledVector(u, -clamp((b + s.yaw * 0.12 * ctl) * 6, -2, 2) * vane);

      // ---- the roll
      const x = clamp(s.roll, -1, 1), all = smoothstep(KEY_ROLL + 0.04, 1, Math.abs(x));
      // pulled with the stick over, it banks as steeply as that pull takes to stay a level turn
      const deep = Math.min(Math.acos(clamp(1 / Math.max(n, 1), 0, 1)), 1.42);
      const goal = clamp(x / KEY_ROLL, -1, 1) * Math.max(w.bank, w.bank + (deep - w.bank) * pull) * (1 - 0.45 * alarm) + (1 - Math.min(Math.abs(x) * 4, 1)) * s.yaw * 0.3;
      const off = wrapPi(goal - bank), level = goal * bank >= -0.02 && Math.abs(goal) < Math.abs(bank);
      // coming level it is gentler, and while it is pulled round a turn it doesn't
      const lim = level ? w.roll * 0.55 : w.roll, held = level ? 1 - 0.95 * smoothstep(0.08, 0.4, pull + push) : 1;
      const rate = (clamp(off * 5, -lim, lim) * held * flat * (1 - all) + Math.sign(x) * all * w.roll) * ctl * (1 - 0.6 * this.stall)
        + (this.stall * this.drop * 0.9 + this.buffet * 0.12 * Math.sin(this.t * 23)) * vane;
      if (act?.kind === 'roll') this.roll = (act.dir * 2 * Math.PI * going(turnT)) / act.secs;
      else if (act) {
        // the wings brought level across the loop's circle, or the path (not while the nose is thrown back)
        const lean = act.kind === 'loop' ? Math.atan2(u.dot(act.axis), u.dot(act.axis.clone().cross(d))) : Math.abs(a) < 0.5 ? bank : 0;
        this.roll += (clamp(-lean * 6, -w.roll, w.roll) - this.roll) * ease(dt, w.snap);
      }
      else this.roll += (rate - this.roll) * ease(dt, w.snap);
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
    if (act && act.t >= act.secs) { this.done = act.kind; this.trick = null; this.lead = 0; }
    this.touch(dt, s, w, V, vs, ctl, bank);
    this.yaw = this.heading();
  }

  private calm = 0;        // seconds since the stick was last pulled or pushed

  // The ground and the river. Slow or braking and gentle enough, it lands (the undercarriage takes steps and kerbs);
  // fast, it bounces off and flies on, and skips off the water; a crash is hard, banked over or nose first
  private touch(dt: number, s: Sticks, w: Wing, V: number, vs: number, ctl: number, bank: number) {
    const sf = this.surface(this.pos.x, this.pos.z, this.pos.y), gy = sf.top + 0.02;
    const nose = () => Math.asin(clamp(X.clone().applyQuaternion(this.q).y, -1, 1));
    if (this.pos.y <= gy) {
      const sink = Math.max(-this.vel.y, 0), flat = Math.abs(bank) < 0.75 && nose() > -0.32;
      if (this.onGround ? sf.water : !flat || sink > 2.2 * w.sink || (sf.water && (sink > 1.8 * w.sink || V < 0.95 * vs))) { this.crashed = true; return; }
      const slow = s.up < -0.2 || V < 1.3 * vs;
      if (!this.onGround && (sf.water || !slow || sink > w.sink || V > w.vland)) {
        this.pos.y = gy;
        this.vel.x *= 0.975; this.vel.z *= 0.975;
        this.vel.y = Math.max(1.6, 0.35 * sink);
        this.path = this.kept = 0.03;
        this.trick = null;
        if (sf.water) this.skipped = true;
        this.bumped = Math.max(this.bumped, clamp(sink / w.sink, 0.15, 1));
        return;
      }
      if (!this.onGround) this.landed = Math.max(sink, 0.01);
      this.pos.y = gy;
      this.vel.y = Math.max(this.vel.y, 0);
      this.onGround = true;
      this.trick = null;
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
    // on the ground, the stick pushed over is a wish to go: up a little first
    if (this.onGround && !s.up && Math.hypot(s.pitch, s.roll) > 0.4) s = { ...s, up: 0.5 };
    const act = this.trick;
    if (act) { act.t += dt; if (act.t >= act.secs) { this.done = act.kind; this.trick = null; } }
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
    // something ahead: up over it, as fast as it comes
    const { over, below } = this.guard;
    if (over !== null && over > 0 && s.up > -0.2 && V > 4) vt = Math.max(vt, Math.min(Math.tan(Math.min(over, 1.1)) * V * 1.25, 1.7 * r.climb));
    if (below !== null && V > 4) vt = Math.min(vt, Math.max(Math.tan(below) * V * 1.25, -r.sink));
    if (act?.kind === 'flip') vt = Math.max(vt, act.t < 0.25 ? 5 : 0);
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

    // over the river it stays up on its own wash; on the ground it stands, or bounces off if it comes fast
    const sf = this.surface(this.pos.x, this.pos.z, this.pos.y), gy = sf.top + (sf.water ? r.wash : r.sits);
    if (this.pos.y <= gy) {
      const sink = Math.max(-this.vel.y, 0);
      if (sink > (sf.water ? 1.4 : 2) * r.hard) { this.crashed = true; return; }
      this.pos.y = gy;
      if (sf.water || (!this.onGround && (sink > r.hard || V > r.vland))) {
        this.vel.y = sf.water && sink < 2 ? 0 : Math.max(0.35 * sink, 1.2);
        if (sink > 2) this.bumped = clamp(sink / r.hard, 0.15, 1);
        if (sf.water && sink > 2) this.skipped = true;
        if (!sf.water) { this.vel.x *= 0.96; this.vel.z *= 0.96; }
        this.lie(act);
        return;
      }
      if (!this.onGround) this.landed = Math.max(sink, 0.01);
      this.vel.y = Math.max(this.vel.y, 0);
      this.tilt.p *= Math.exp(-dt * 12); this.tilt.r *= Math.exp(-dt * 12);
      this.onGround = true;
    } else this.onGround = false;
    this.lie(act);
  }

  // how a rotor lies: its heading and its lean, and round on top of that in a flip or a spin
  private lie(act: Act | null) {
    this.q.setFromEuler(new THREE.Euler(this.tilt.r, -this.yaw, this.tilt.p, 'YZX'));
    if (!act || !this.trick) return;
    const a = act.dir * 2 * Math.PI * gone(Math.min(act.t / act.secs, 1));
    if (act.kind === 'spin') this.q.premultiply(this.more.setFromAxisAngle(Y, -a));
    else this.q.multiply(act.side ? this.more.setFromAxisAngle(X, a) : this.more.setFromAxisAngle(Z, -a));
  }
  private readonly more = new THREE.Quaternion();

  private readonly push = new THREE.Vector2();   // m/s² forwards and to the right, eased
}
