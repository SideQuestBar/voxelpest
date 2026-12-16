// What the other visitors look like: the vehicles and aircraft this viewer already builds (controls/models.ts,
// controls/aircraft.ts) and somebody on foot (controls/person.ts). The first of each kind is built once and never
// shown; everybody's is a copy of it sharing its geometry and materials, so another taxi costs a handful of draw calls
// and no memory. What moves by itself is worked out here from what the owner sends: the wheels turn with the speed, the
// legs walk with it, the propeller with the throttle.
import * as THREE from 'three';
import { AIRCRAFT, buildCraft, copyCraft, type AircraftKind, type Craft } from '../controls/aircraft';
import { mats } from '../controls/kit';
import { buildModel, type Model } from '../controls/models';
import { Person } from '../controls/person';
import { KINDS as VEHICLES, SPECS, type VehicleKind } from '../controls/vehicles';
import { clamp, smoothstep } from '../util';
import { AUX, FLAG, type NetKind } from './protocol';

// where and how somebody is right now, between or just past the states they sent (peers.ts)
export interface Pose {
  flags: number;
  aux: number;
  speed: number;     // m/s along the way it faces (negative: backwards)
  ground: number;    // m/s over the ground, whichever way
}

export interface Avatar {
  readonly g: THREE.Object3D;
  readonly reach: number;   // metres it is drawn from
  readonly top: number;     // metres over its position that clear it: where the map's pin stands
  update(p: Pose, dt: number, time: number, night: number): void;
  dispose(): void;
}

const models = new Map<VehicleKind, Model>(), crafts = new Map<AircraftKind, Craft>();

class Vehicle implements Avatar {
  readonly g: THREE.Object3D;
  readonly reach = 1400;
  readonly top: number;
  private readonly model: Model;
  private spin = 0;
  private blur = 0;
  private crank = 0;

  constructor(private readonly kind: VehicleKind) {
    this.top = kind === 'bus' ? 3.8 : 2.2;
    let first = models.get(kind);
    if (!first) models.set(kind, first = buildModel(kind));
    this.model = first.copy();
    this.g = this.model.g;
  }

  update(p: Pose, dt: number, time: number, night: number) {
    const sp = SPECS[this.kind], m = this.model, per = m.period, roll = (p.speed * dt) / sp.r;
    // as drive.ts turns its own wheels: never past half the rim's symmetry a frame, the rim blurred instead
    this.spin += clamp(roll, -0.42 * per, 0.42 * per);
    if (dt > 0) this.blur += (smoothstep(0.18 * per, 0.45 * per, Math.abs(roll)) - this.blur) * (1 - Math.exp(-dt * 10));
    const braking = !!(p.flags & FLAG.BRAKE);
    if (sp.track === 0 && p.speed > 0.1 && !braking) this.crank += ((p.speed * dt) / 4.6) * Math.PI * 2;
    m.pose(this.spin, p.aux / AUX.steer, this.crank, time, !!(p.flags & FLAG.LIGHTS), this.blur);
    m.tail.emissiveIntensity = 0.3 + 0.9 * night + (braking ? 1.4 : 0);
  }

  dispose() { this.model.dispose(); }
}

class Aircraft implements Avatar {
  readonly g: THREE.Object3D;
  readonly reach = 2600;
  readonly top = 3.5;
  private readonly craft: Craft;
  private spin = 0;

  constructor(private readonly kind: AircraftKind) {
    let first = crafts.get(kind);
    if (!first) crafts.set(kind, first = buildCraft(kind));
    this.craft = copyCraft(first);
    this.g = this.craft.g;
  }

  update(p: Pose, dt: number, time: number) {
    const c = this.craft, power = clamp(p.aux / AUX.power, 0, 1), fast = this.kind === 'plane' ? power > 0.05 : true;
    this.spin += (this.kind === 'plane' ? 15 + 50 * power : this.kind === 'heli' ? (7 + 6 * power) * Math.PI * 2 : 0) * dt;
    if (c.gear) c.gear.visible = !!(p.flags & FLAG.LOW);
    if (c.burner) {
      const ab = smoothstep(0.9, 1, power);
      c.burner.visible = ab > 0.02;
      c.burner.scale.set(ab * (3.2 + 0.5 * Math.sin(time * 47)), 1, 1);
    }
    for (const o of c.spin) {
      if (c.spinAxis === 'x') o.rotation.x = this.spin;
      else o.rotation.y = this.spin;
      o.visible = !fast;
    }
    if (c.tail) { c.tail.rotation.z = this.spin * 4.2; c.tail.visible = !fast; }
    for (const b of c.blur) b.visible = fast;
  }

  dispose() { /* everything is the first one's */ }
}

class Walker implements Avatar {
  readonly g: THREE.Object3D;
  readonly reach = 900;
  readonly top = 2.1;
  private readonly person = new Person();
  private readonly body = new THREE.Group();
  private phase = 0;

  constructor() {
    this.g = new THREE.Group().add(this.body);
    this.body.add(this.person.g);
  }

  update(p: Pose, dt: number) {
    // two steps a turn, each as long as the legs swing; no faster than a run's cadence, whatever the speed
    const stride = 3.5 * Math.sin(Math.min(0.24 + 0.05 * p.ground, 0.74));
    this.phase = (this.phase + dt * Math.min((p.ground / stride) * Math.PI * 2, 17)) % (Math.PI * 2);
    this.person.pose(this.phase, p.ground, p.aux / AUX.pitch);
    this.body.position.y = p.flags & FLAG.LOW ? -1.1 : 0;   // up to the chest in the Danube, as walk.ts's camera is
  }

  dispose() { this.person.dispose(); }
}

export function makeAvatar(kind: NetKind): Avatar | null {
  if (kind === 'walk') return new Walker();
  if ((VEHICLES as string[]).includes(kind)) return new Vehicle(kind as VehicleKind);
  if ((AIRCRAFT as string[]).includes(kind)) return new Aircraft(kind as AircraftKind);
  return null;
}

// the lamps and signs everybody's vehicles share, by the hour (drive.ts and fly.ts set the same while they are shown)
export function lightAvatars(night: number) {
  mats().lamp.emissiveIntensity = 0.3 + 2.5 * night;
  for (const m of models.values()) for (const g of m.glow) g.emissiveIntensity = 0.5 + 2 * night;
  for (const c of crafts.values()) for (const g of c.glow) g.emissiveIntensity = 0.4 + 2.2 * night;
}
