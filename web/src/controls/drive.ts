// Driving round Budapest: arcade physics on the voxels for each vehicle of controls/vehicles.ts (the taxi, a Trabant,
// a police car, a bicycle, a BKK bus, a supercar). Throttle, brake and reverse, steering that tightens at low speed, the body
// following the ground under its wheels (pitch and roll; the bike leans into its turns instead), kerbs taken in its
// stride, walls bounced off, gravity off quay edges. The cars drift: the handbrake (Space, A) in a turn at speed breaks
// the rear loose, the car turns in faster than it changes course and slides sideways; the throttle keeps the slide
// going, steering the other way and lifting off catch it. A chase camera follows (controls/chase.ts: further back for the
// bus, close behind the bike; a drag or the right stick swings it round), exhaust puffs from the pipe
// (controls/exhaust.ts), streaks flow past at speed (controls/streaks.ts); R puts it back on the nearest road. On a
// controller: RT gas, LT brake and reverse, the left stick steers, A handbrake, B boost, Y back on the road.
import * as THREE from 'three';
import type { World } from '../engine/world';
import { MAT } from '../meta';
import { clamp, isTouch, smoothstep, wrapPi } from '../util';
import { cabin, type Cabin } from './cabins';
import { Chase } from './chase';
import { Exhaust } from './exhaust';
import { PAD, type Input } from './input';
import { mats } from './kit';
import { buildModel, type Model } from './models';
import { Frame, Seat } from './seat';
import { Streaks } from './streaks';
import { SPECS, type Spec, type VehicleKind } from './vehicles';

const GRAVITY = 22;
// how cold a day of each month is, for the exhaust's condensation (snow makes it cold whatever the month)
const WINTER = [1, 0.9, 0.6, 0.3, 0.1, 0, 0, 0, 0.1, 0.35, 0.7, 0.95];

export class Car {
  readonly head = new THREE.SpotLight(0xfff1d6, 0, 70, 0.55, 0.5, 1.2);
  readonly pos = new THREE.Vector3();
  heading = 0;          // grid angle: forward is (cos, sin) in (x, z)
  speed = 0;            // m/s along the heading
  kind: VehicleKind = 'taxi';
  spec: Spec = SPECS.taxi;
  flashing = false;     // the police car's lights
  braking = false;
  private readonly models = new Map<string, Model>();
  private model: Model;
  steer = 0;            // the front wheels' angle, radians
  course = 0;               // the way it moves: the heading, except in a slide (the camera follows this)
  private sliding = false;
  private slid = 0;         // seconds this slide has lasted
  private bite = 60;        // how firmly the course follows the heading: at once, except just after a slide
  private vy = 0;
  private pitch = 0;
  private roll = 0;
  private lean = 0;
  private spin = 0;
  private blur = 0;
  private crank = 0;
  private time = 0;
  private night = 0;
  private readonly winter = WINTER[new Date().getMonth()];
  readonly vel = new THREE.Vector3();
  readonly chase: Chase;
  readonly seat: Seat;
  readonly frame = new Frame();   // where the cabin is, for the view from the seat (and a headset's: vr.ts)
  cabin!: Cabin;
  private inside = false;
  private readonly exhaust: Exhaust;
  private readonly streaks: Streaks;
  private last = { x: 0, y: 0, z: 0, h: 0 };
  onReset: (() => void) | null = null;

  // dom: the canvas (drags on it swing the camera round); levels: the weather's (snow is cold for the exhaust)
  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly world: World,
    private readonly input: Input, dom: HTMLElement, private readonly levels: { snow: number } = { snow: 0 }) {
    scene.add(this.head, this.head.target);
    this.model = this.use('taxi');
    this.chase = new Chase(camera, world, input, dom);
    this.seat = new Seat(dom, input);
    this.cabin = cabin('taxi', scene);
    this.exhaust = new Exhaust(scene, isTouch() ? 90 : 220);
    this.streaks = new Streaks(scene, isTouch() ? 90 : 180, dom);
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }
  // how the body lies (heading, pitch, roll and lean), as the others are told (net/)
  get quat() { return this.model.g.quaternion; }
  // how far sideways it is going, radians (0: straight)
  get drift() { return wrapPi(this.heading - this.course); }

  private use(k: VehicleKind) {
    const inside = this.inside, key = inside ? `${k}-in` : k;
    let m = this.models.get(key);
    if (!m) {
      m = buildModel(k, inside);
      this.models.set(key, m);
      this.scene.add(m.g);
    }
    return m;
  }

  // from the driver's seat, or from behind
  get first() { return this.inside; }
  set first(on: boolean) {
    if (on === this.inside) return;
    this.inside = on;
    const was = this.model;
    this.model = this.use(this.kind);
    this.model.g.visible = was.g.visible;
    if (was !== this.model) was.g.visible = false;
    this.pose();
    if (!on) this.chase.reset(this);
  }

  // another vehicle where this one stands, facing the same way; back on the road if it doesn't fit there
  setKind(k: VehicleKind) {
    if (k === this.kind) return;
    const on = this.model.g.visible;
    this.model.g.visible = false;
    this.kind = k;
    this.spec = SPECS[k];
    this.model = this.use(k);
    this.model.g.visible = on;
    this.cabin.g.visible = false;
    this.cabin = cabin(k, this.scene);
    this.frame.reset();
    this.speed = clamp(this.speed, -this.spec.reverse, this.spec.vmax);
    this.steer = 0;
    this.lean = 0;
    this.course = this.heading; this.sliding = false;
    if (on) {
      this.pose();
      if (!this.fits()) this.onReset?.();
    }
  }

  place(x: number, y: number, z: number, heading: number) {
    this.pos.set(x, y, z);
    this.heading = heading;
    this.course = heading; this.sliding = false;
    this.speed = 0; this.vy = 0; this.steer = 0; this.lean = 0;
    this.last = { x, y, z, h: heading };
    this.frame.reset();
    this.pose();
    this.chase.reset(this);
    if (this.inside) this.view(0);
  }

  show(on: boolean, night: number) {
    this.model.g.visible = on;
    this.night = night;
    this.chase.active = on && !this.inside;
    this.seat.active(on && this.inside);
    this.cabin.g.visible = on && this.inside;
    this.exhaust.mesh.visible = on;
    if (!on) { this.exhaust.clear(); this.streaks.mesh.visible = false; }
    this.head.intensity = on ? (this.kind === 'bubi' ? 20 : this.kind === 'bus' ? 80 : 60) * night : 0;
    const M = mats();
    M.lamp.emissiveIntensity = 0.3 + 2.5 * night;
    M.tail.emissiveIntensity = 0.3 + 0.9 * night + (this.braking ? 1.4 : 0);   // brighter turns orange in the tone mapping
    for (const m of this.model.glow) m.emissiveIntensity = 0.5 + 2 * night;
  }

  // a point of the vehicle (lx forward, lz to the right) on the ground plane
  private at(lx: number, lz: number, h = this.heading, x = this.pos.x, z = this.pos.z): [number, number] {
    const c = Math.cos(h), s = Math.sin(h);
    return [x + c * lx - s * lz, z + s * lx + c * lz];
  }

  private blockedAt(lx: number, lz: number, h: number, x: number, z: number) {
    const [px, pz] = this.at(lx, lz, h, x, z);
    return this.world.blocked(px, pz, this.pos.y + this.spec.step, this.pos.y + this.spec.height) !== false;
  }

  // across the bumper at lx, no more than 0.6 m apart
  private across(): number[] {
    const w = this.spec.wid, n = Math.max(2, Math.ceil(w / 0.6));
    return Array.from({ length: n + 1 }, (_, i) => -w / 2 + (w * i) / n);
  }

  // along the sides (the corners too): long vehicles cut corners when they turn
  private along(): [number, number][] {
    const { len, wid } = this.spec, n = Math.max(1, Math.ceil(len / 2.2)), out: [number, number][] = [];
    for (let i = 0; i <= n; i++) for (const s of [-1, 1]) out.push([-len / 2 + (len * i) / n, (s * wid) / 2]);
    return out;
  }

  // nothing solid in the footprint, here and now
  private fits() {
    const { x, z } = this.pos;
    return this.along().every(([lx, lz]) => !this.blockedAt(lx, lz, this.heading, x, z))
      && this.across().every((lz) => !this.blockedAt(this.spec.len / 2, lz, this.heading, x, z) && !this.blockedAt(-this.spec.len / 2, lz, this.heading, x, z));
  }

  update(dt: number) {
    const i = this.input, pad = i.pad, sp = this.spec, bike = sp.track === 0;
    this.time += dt;
    if (i.has('KeyR') || i.pressed(PAD.Y)) { i.down.delete('KeyR'); this.onReset?.(); return; }
    let throttle = i.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    let steerIn = i.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    if (i.stick.active) steerIn = clamp(i.stick.x * 1.3, -1, 1);
    if (pad.lx) steerIn = clamp(pad.lx * 1.15, -1, 1);
    if (pad.rt || pad.lt) throttle = pad.rt - pad.lt;
    if (i.pedal.gas) throttle = 1;
    if (i.pedal.brake) throttle = -1;
    const hand = i.has('Space') || !!pad.held[PAD.A], boost = i.has('ShiftLeft', 'ShiftRight') || !!pad.held[PAD.B];
    const vmax = boost ? sp.boost : sp.vmax, th = Math.abs(throttle);
    if (throttle > 0) this.speed += (this.speed < 0 ? sp.brake : sp.accel * (1 - Math.max(this.speed, 0) / vmax)) * th * dt;
    else if (throttle < 0) this.speed -= (this.speed > 0 ? sp.brake : sp.accel * 0.65) * th * dt;
    else this.speed *= Math.exp(-dt * (bike ? 0.25 : 0.35));
    // the handbrake: brakes hard in a straight line, less with the wheel turned, where it starts a slide
    // the handbrake: brakes hard in a straight line; with the wheel turned it locks the rear and starts a slide
    // instead, which costs little speed
    if (hand) this.speed *= Math.exp(-dt * (bike ? 4 : this.sliding ? 0.12 : 4 - 3.7 * Math.min(Math.abs(steerIn) * 2, 1)));
    this.braking = (hand || (throttle < 0 && this.speed > 0.5)) && Math.abs(this.speed) > 0.1;
    if (this.speed > vmax) this.speed = Math.max(vmax, this.speed - 6 * dt);   // easing off the boost
    this.speed = clamp(this.speed, -sp.reverse, sp.boost);
    if (Math.abs(this.speed) < 0.05 && !throttle) this.speed = 0;
    const [fa, ra] = sp.axles, wb = fa - ra;
    const maxSteer = Math.atan(wb / sp.turn) / (1 + Math.abs(this.speed) / sp.grip);
    this.steer += (steerIn * maxSteer - this.steer) * (1 - Math.exp(-dt * (bike ? 10 : 8)));
    // A slide starts with the handbrake in a turn at speed, and lasts while the car is sideways and the handbrake or
    // the throttle is on. In it the car turns in half as fast again, but its course follows only as fast as the sliding
    // tyres can push it (`slip` m/s²), and going sideways scrubs speed off
    const off = wrapPi(this.heading - this.course);
    if (!bike && hand && Math.abs(steerIn) > 0.25 && this.speed > 6) { if (!this.sliding) this.slid = 0; this.sliding = true; }
    // (a tap of the handbrake is enough to start one; after it, the slide lasts while the throttle is on and the wheel turned)
    else if (this.sliding && (this.speed < 3 || (this.slid > 0.3 && !hand && (Math.abs(off) < 0.12 || throttle < 0.3 || Math.abs(steerIn) < 0.2)))) { this.sliding = false; this.bite = 4; }
    this.slid += dt;
    this.bite = Math.min(60, this.bite + 70 * dt);
    const slip = 7 + 0.5 * sp.grip;
    if (this.sliding) this.speed *= Math.exp(-dt * 0.35 * Math.abs(Math.sin(off)));
    const turn = (this.speed / wb) * Math.tan(this.steer) * dt * (this.sliding ? 1.15 : 1);
    // The next position, unless something is in the way: the bumper ahead (or behind, reversing), and anything along
    // the sides or at the corners that was clear before this step. In steps of 0.7 m at most: flat out the supercar
    // covers three metres a frame, more than a wall is thick
    const f = new THREE.Vector2(Math.cos(this.course), Math.sin(this.course));
    const course0 = this.course;
    const steps = clamp(Math.ceil(Math.abs(this.speed * dt) / 0.7), 1, 8), d = (this.speed * dt) / steps;
    for (let n = 0; n < steps; n++) {
      const h0 = this.heading;
      this.heading = wrapPi(this.heading + turn / steps);
      const e = wrapPi(this.heading - this.course), ds = dt / steps;
      if (this.sliding) {
        const rate = slip / Math.max(Math.abs(this.speed), 3);
        this.course = wrapPi(this.course + clamp(e * 6, -rate, rate) * ds);
        // never more than 40° sideways: past that the course is dragged round with the car
        const e2 = wrapPi(this.heading - this.course);
        if (Math.abs(e2) > 0.7) this.course = wrapPi(this.heading - Math.sign(e2) * 0.7);
      } else this.course = wrapPi(this.course + e * (1 - Math.exp(-ds * this.bite)));
      f.set(Math.cos(this.course), Math.sin(this.course));
      const nx = this.pos.x + f.x * d, nz = this.pos.z + f.y * d;
      const ahead = this.speed >= 0 ? sp.len / 2 : -sp.len / 2;
      let hit = this.across().some((lz) => this.blockedAt(ahead, lz, this.heading, nx, nz));
      if (!hit && d !== 0) {
        hit = this.along().some(([lx, lz]) => this.blockedAt(lx, lz, this.heading, nx, nz) && !this.blockedAt(lx, lz, h0, this.pos.x, this.pos.z));
      }
      if (hit) {
        this.speed = clamp(-this.speed * 0.25, -7, 7);
        this.heading = h0;
        this.course = h0; this.sliding = false;
        f.set(Math.cos(h0), Math.sin(h0));
        break;
      }
      this.pos.x = nx; this.pos.z = nz;
    }
    // the ground under the wheels: four, or two in line for the bike
    const t = sp.track / 2, wheels: [number, number][] = bike ? [[fa, 0], [ra, 0]] : [[fa, t], [fa, -t], [ra, t], [ra, -t]];
    const ys: number[] = [];
    let water = false;
    for (const [lx, lz] of wheels) {
      const [x, z] = this.at(lx, lz);
      const fl = this.world.floor(x, z, this.pos.y, sp.step);
      // a wheel in a post's column (the car clipped it between two of its side points): the ground and the post are
      // one solid there with no top to stand on, the floor comes back far below, and the car sank through the street
      const inside = this.world.blocked(x, z, this.pos.y + sp.step + 0.01, this.pos.y + sp.step + 0.3) === true;
      ys.push(fl && !inside ? fl.top : this.pos.y);
      if (fl?.mat === MAT.WATER) water = true;
    }
    // a wheel over a hole or an edge hangs at most 1.2 m under the highest: the others carry the car, which falls
    // only once they are all over the drop
    const hi = Math.max(...ys);
    for (let k = 0; k < ys.length; k++) ys[k] = Math.max(ys[k], hi - 1.2);
    const front = bike ? ys[0] : (ys[0] + ys[1]) / 2, rear = bike ? ys[1] : (ys[2] + ys[3]) / 2;
    const ground = Math.max(rear + ((front - rear) * -ra) / wb, Math.min(...ys));
    this.vy -= GRAVITY * dt;
    this.pos.y += this.vy * dt;
    if (this.pos.y <= ground) { this.pos.y = ground; this.vy = 0; }
    if (water && this.pos.y - ground < 0.1) { this.onReset?.(); return; }
    if (this.vy === 0 && Math.abs(this.speed) > 1) this.last = { x: this.pos.x, y: this.pos.y, z: this.pos.z, h: this.heading };
    // pitch from the axles, roll from the sides; the bike leans into the turn, the others roll out of it a little
    const pT = Math.atan2(front - rear, wb), rT = bike ? 0 : Math.atan2((ys[1] + ys[3]) / 2 - (ys[0] + ys[2]) / 2, sp.track);
    const lat = dt > 0 ? (this.speed * wrapPi(this.course - course0)) / dt : 0;
    const leanT = bike ? clamp(Math.atan(lat / 9.81), -0.55, 0.55) : clamp(sp.lean * lat, -0.08, 0.08);
    const k = 1 - Math.exp(-dt * 10);
    this.pitch += (clamp(pT, -0.5, 0.5) - this.pitch) * k;
    this.roll += (clamp(rT, -0.4, 0.4) - this.roll) * k;
    this.lean += (leanT - this.lean) * (1 - Math.exp(-dt * (bike ? 6 : 4)));
    // the wheels roll, but never by more than about half the rim's symmetry a frame (any faster and they'd seem to
    // stand still or turn backwards, the wagon-wheel effect); past that the rim blurs into a disc
    const roll = (this.speed * dt) / sp.r, per = this.model.period;
    this.spin += clamp(roll, -0.42 * per, 0.42 * per);
    if (dt > 0) this.blur += (smoothstep(0.18 * per, 0.45 * per, Math.abs(roll)) - this.blur) * (1 - Math.exp(-dt * 10));
    if (bike && throttle > 0 && this.speed > 0.1) this.crank += ((this.speed * dt) / 4.6) * Math.PI * 2;
    this.pose();
    this.view(dt);
    this.vel.set(f.x * this.speed, this.vy, f.y * this.speed);
    const gas = throttle > 0 ? throttle : this.speed < 0.5 && throttle < 0 ? -throttle : 0;
    const cold = Math.max(this.levels.snow, this.winter * (0.75 + 0.25 * this.night));
    this.exhaust.update(dt, sp, this.model.g, this.vel, ground, gas, this.night, cold, this.braking);
    this.streaks.update(this.camera, this.pos, this.vel, sp.boost > sp.vmax ? smoothstep(sp.vmax, sp.boost, Math.abs(this.speed)) : 0, this.night);
  }

  // the camera: in the seat, the view widening a little with speed, or behind
  private view(dt: number) {
    if (!this.inside) { this.chase.update(dt, this); return; }
    const c = this.cabin, max = Math.atan((this.spec.axles[0] - this.spec.axles[1]) / this.spec.turn);
    this.frame.follow(dt, this.pos, this.quat, 16);
    c.g.position.copy(this.frame.pos);
    c.g.quaternion.copy(this.frame.quat);
    this.model.g.position.y = this.frame.pos.y;   // the body goes with the cabin, not with the kerbs' jolts
    c.move(clamp(this.steer / max, -1, 1), 0);
    const s = Math.abs(this.speed);
    this.seat.update(dt, this.camera, this.frame, c, s, 72 + 0.7 * this.spec.feel.fov * smoothstep(0.1, 1, s / this.spec.vmax));
  }

  // the model where the vehicle is, and the headlamp ahead of it
  private pose() {
    const g = this.model.g;
    g.position.copy(this.pos);
    g.rotation.set(0, 0, 0);
    g.rotateY(-this.heading);
    g.rotateZ(this.pitch);
    g.rotateX(this.roll + this.lean);
    this.model.pose(this.spin, this.steer, this.crank, this.time, this.flashing && this.kind === 'police', this.blur);
    const [lx, ly] = this.spec.lamp, [hx, hz] = this.at(lx, 0);
    this.head.position.set(hx, this.pos.y + ly, hz);
    this.head.target.position.set(this.pos.x + Math.cos(this.heading) * 30, this.pos.y - 1.5, this.pos.z + Math.sin(this.heading) * 30);
  }

  lastSafe() { return this.last; }
}
