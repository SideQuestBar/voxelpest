// What was flown well: rolls and loops, the tricks, passes low over the roofs or the river, gaps between houses, bridges
// flown under. Each has points; one soon after another makes a run, each different one worth once more, and the run counts
// when it ends without a crash. Only watching: nothing here flies the aircraft. ui/stunts.ts shows it.
import type * as THREE from 'three';
import type { Label } from '../meta';
import type { World } from '../engine/world';
import { placeName } from '../i18n';
import type { AircraftKind } from './aircraft';
import type { Trick } from './flight';

export type Feat = 'roll' | 'loop' | 'cobra' | 'flip' | 'spin' | 'low' | 'waves' | 'gap' | 'shave' | 'under' | 'skip' | 'landing';
const POINTS: Record<Feat, number> = { roll: 50, loop: 100, cobra: 150, flip: 60, spin: 60, low: 50, waves: 50, gap: 100, shave: 70, under: 200, skip: 80, landing: 150 };
const RUN = 6;          // seconds in which the next one still belongs to the run
const MOST = 8;         // the steepest multiplier

// how low is low, how wide a gap still is one, m, and the speed from which any of it counts
const SIZE: Record<AircraftKind, { low: number; gap: number; wing: number; fast: number }> = {
  plane: { low: 9, gap: 17, wing: 5.5, fast: 32 }, jet: { low: 16, gap: 26, wing: 4.3, fast: 70 }, heli: { low: 6, gap: 15, wing: 5.3, fast: 18 }, drone: { low: 2.5, gap: 5, wing: 0.15, fast: 10 },
};

export interface Flown {
  kind: AircraftKind; pos: THREE.Vector3; speed: number; heading: number; agl: number; water: boolean; ground: boolean;
  roll: number;         // rad/s about the nose, right positive
  loop: number;         // rad/s the path bends, up positive
  trick: Trick | null;  // one that has just been finished, and whether one is being flown
  busy: boolean;
  skip: boolean;        // the river just touched
  sink: number;         // m/s of a touchdown just made, 0 otherwise
}

export class Stunts {
  run = { points: 0, times: 0, left: 0 };     // the one going on
  on: (feat: Feat, where: string, points: number, times: number) => void = () => {};
  end: (points: number, crashed: boolean) => void = () => {};
  private turned = 0;
  private looped = 0;
  private lowT = 0;
  private gapT = 0;
  private shaveT = 0;
  private roof = false;
  private air = 0;
  private readonly rest = new Map<Feat, number>();   // seconds till the same one counts again
  private t = 0;
  private last: Feat | null = null;

  constructor(private readonly world: World, private readonly bridges: Label[]) {}

  reset() { this.turned = this.looped = this.lowT = this.gapT = this.shaveT = this.air = 0; this.roof = false; }

  private did(feat: Feat, where = '', wait = 0) {
    if ((this.rest.get(feat) ?? 0) > this.t) return;
    this.rest.set(feat, this.t + wait);
    const r = this.run;
    // something else each time: the same again is worth half and no step up
    const again = feat === this.last && r.times > 0;
    if (!again) r.times = Math.min(r.times + 1, MOST);
    this.last = feat;
    const p = Math.round((POINTS[feat] * r.times) / (again ? 20 : 10)) * 10;
    r.points += p;
    r.left = RUN;
    this.on(feat, where, p, r.times);
  }

  crash() {
    if (this.run.points) this.end(this.run.points, true);
    this.run = { points: 0, times: 0, left: 0 };
    this.reset();
  }

  update(dt: number, f: Flown) {
    this.t += dt;
    const z = SIZE[f.kind], quick = f.speed > z.fast;
    // all the way round, one way: the sum drains while it stops or turns back
    const sum = (a: number, rate: number, least: number) => (Math.abs(rate) < least || a * rate < 0 ? a * Math.exp(-dt * 2.5) : a) + (Math.abs(rate) >= least ? rate * dt : 0);
    if (f.busy || f.trick) this.turned = this.looped = 0;
    else {
      this.turned = sum(this.turned, f.roll, 1.2);
      this.looped = sum(this.looped, f.loop, 0.25);
    }
    if (f.trick) this.did(f.trick);
    else {
      if (Math.abs(this.turned) > 6.1) { this.turned = 0; this.did('roll'); }
      if (Math.abs(this.looped) > 6.0) { this.looped = 0; this.did('loop'); }
    }
    this.air = f.ground ? 0 : this.air + dt;
    if (f.skip) this.did('skip', '', 1.2);
    if (f.sink > 0 && f.sink < 3) this.did('landing', '', 25);
    // low and fast: a second and a half of it, and again for as long as it lasts
    this.lowT = !f.ground && quick && f.agl < z.low ? this.lowT + dt : Math.max(0, this.lowT - 2 * dt);
    if (this.lowT > 1.5) { this.lowT = 0; this.did(f.water ? 'waves' : 'low', '', 4); }
    if (!f.ground && quick) this.beside(dt, f, z);
    if (this.run.left > 0 && (this.run.left -= dt) <= 0) {
      this.end(this.run.points, false);
      this.run = { points: 0, times: 0, left: 0 };
    }
  }

  // walls to the right and the left, and what is overhead
  private beside(dt: number, f: Flown, z: (typeof SIZE)[AircraftKind]) {
    const { x, y, z: pz } = f.pos, c = Math.cos(f.heading), s = Math.sin(f.heading), w = this.world;
    const wall = (side: number) => {
      for (let d = z.wing; d <= z.gap; d += Math.max(z.gap / 14, 0.5)) if (w.blocked(x - s * d * side, pz + c * d * side, y, y + 1.5)) return d;
      return Infinity;
    };
    const right = wall(1), left = wall(-1), both = right < Infinity && left < Infinity;
    this.gapT = both ? this.gapT + dt : 0;
    if (this.gapT > 0.45) { this.gapT = 0; this.did('gap', '', 3); }
    // close past one wall, a corner or a tower: just the once
    const near = Math.min(right, left) < z.wing + Math.max(z.wing * 0.55, 0.8);
    if (near && !both) this.shaveT += dt;
    else { if (this.shaveT > 0.02 && this.shaveT < 1.2) this.did('shave', '', 4); this.shaveT = 0; }
    const col = w.column(x, pz);
    let over = false;
    if (col) for (let k = 0; k < col.length; k += 3) if (col[k] > y + 1 && col[k] < y + 60) over = true;
    if (this.roof && !over) {
      // out on the other side: which bridge it was, if it was one
      let best: Label | null = null, far = 320;
      for (const b of this.bridges) { const d = Math.hypot(b.x - x, b.y - pz); if (d < far) { far = d; best = b; } }
      this.did('under', best ? placeName(best) : '', 1.5);
    }
    this.roof = over;
  }
}
