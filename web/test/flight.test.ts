// How the aircraft handle, in numbers (src/controls/flight.ts over a flat plain): `bun test` in web/. They are what
// was felt to be wrong before, so a change of the model that brings it back shows here.
import { describe, expect, test } from 'bun:test';
import { AIR, type AircraftKind } from '../src/controls/aircraft';
import { Flight, KEY_ROLL, lookAhead, stallSpeed, type Sticks, type Trick } from '../src/controls/flight';

const DEG = 180 / Math.PI, GROUND = 10;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const plain = () => ({ top: GROUND, water: false });
function fly(kind: AircraftKind, height = 600, surface: (x: number, z: number) => { top: number; water: boolean } = plain) {
  const f = new Flight(surface), spec = AIR[kind];
  f.pos.set(0, GROUND + height, 0);
  f.start(0, spec.wing);
  const s: Sticks = { pitch: 0, roll: 0, yaw: 0, up: 0 };
  return {
    f, s,
    run(secs: number, each?: (t: number) => void, hz = 60) {
      for (let i = 1; i <= secs * hz && !f.crashed; i++) {
        if (spec.wing) f.wing(1 / hz, s, spec.wing); else f.rotor(1 / hz, s, spec.rotor!);
        each?.(i / hz);
      }
    },
    speed: () => f.vel.length(),
    climb: () => Math.asin(f.vel.y / Math.max(f.vel.length(), 1e-6)) * DEG,
    // right wing down positive
    bank: () => {
      const { x, y, z, w } = f.q;
      return Math.atan2(2 * (x * w - y * z), 1 - 2 * (x * x + z * z)) * DEG;
    },
  };
}

for (const kind of ['plane', 'jet'] as const) {
  const w = AIR[kind].wing!;
  describe(kind, () => {
    test('hands off it flies straight and level', () => {
      const a = fly(kind);
      a.run(30);
      expect(Math.abs(a.f.pos.y - GROUND - 600)).toBeLessThan(2);
      expect(Math.abs(a.f.heading()) * DEG).toBeLessThan(0.5);
      expect(Math.abs(a.speed() - w.cruise)).toBeLessThan(2);
    });

    test('a held roll key is a steady turn, taken up at once, at the same height; let go, it comes level', () => {
      const a = fly(kind);
      a.s.roll = KEY_ROLL;
      let at = 0, most = 0;
      a.run(5, (t) => { if (!at && a.bank() > 0.9 * w.bank * DEG) at = t; most = Math.max(most, a.bank()); });
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(0.6);
      expect(most).toBeLessThan(w.bank * DEG + 3);                   // no overshoot
      expect(a.f.turn * DEG).toBeGreaterThan(kind === 'plane' ? 24 : 18);
      expect(Math.abs(a.f.pos.y - GROUND - 600)).toBeLessThan(6);
      a.s.roll = 0;
      a.run(1.2);
      expect(Math.abs(a.bank())).toBeLessThan(3);
    });

    test('the stick over and pulled is a hard turn, still about level', () => {
      const a = fly(kind);
      a.s.roll = KEY_ROLL; a.s.pitch = 0.75; a.s.up = 1;
      a.run(4);
      expect(Math.abs(a.f.turn) * DEG).toBeGreaterThan(kind === 'plane' ? 42 : 38);
      expect(Math.abs(a.f.pos.y - GROUND - 600)).toBeLessThan(45);
    });

    test('pulled round a turn, the bank stays where it was put', () => {
      const a = fly(kind);
      a.s.roll = KEY_ROLL;
      a.run(1.5);
      const b = a.bank();
      a.s.roll = 0; a.s.pitch = 1;
      a.run(1.5);
      expect(Math.abs(a.bank() - b)).toBeLessThan(12);
    });

    test('the stick all the way over keeps rolling, and it loops', () => {
      const a = fly(kind);
      a.s.roll = 1;
      let inverted = false;
      a.run(4, () => { if (Math.abs(a.bank()) > 170) inverted = true; });
      expect(inverted).toBe(true);
      const b = fly(kind);
      b.s.pitch = 1; b.s.up = 1;
      let top = false, round = 0;
      b.run(14, (t) => { if (b.f.q.x ** 2 + b.f.q.z ** 2 > 0.9) top = true; if (top && !round && Math.abs(b.climb()) < 5 && b.f.vel.x > 0) round = t; });
      expect(top).toBe(true);
      expect(round).toBeGreaterThan(0);
      expect(round).toBeLessThan(kind === 'plane' ? 12 : 10);
    });

    test('a climb is kept to the degree, and never into a stall', () => {
      const a = fly(kind);
      a.s.pitch = 0.5;
      a.run(0.7);
      a.s.pitch = 0;
      a.run(0.6);
      const c = a.climb();
      a.run(2);
      expect(Math.abs(a.climb() - c)).toBeLessThan(1.5);
      const b = fly(kind);
      b.s.up = -1;                                                    // the throttle shut, the brakes out
      b.run(25);
      b.s.up = 0;
      b.run(25);
      expect(b.f.stall).toBe(0);
      expect(b.speed()).toBeGreaterThan(stallSpeed(w) * 0.95);
      expect(b.f.vel.y).toBeGreaterThan(-12);
    });

    test('held back with no speed left it stalls, and is back once let go', () => {
      const a = fly(kind);
      a.f.vel.setLength(stallSpeed(w) * 1.02);
      a.f.power = 0; a.s.pitch = 1; a.s.up = -1;
      let stalled = 0;
      a.run(14, () => { stalled = Math.max(stalled, a.f.stall); });
      expect(stalled).toBeGreaterThan(0.5);
      a.s.pitch = 0; a.s.up = 1;
      a.run(6);
      expect(a.f.stall).toBe(0);
      expect(a.f.vel.y).toBeGreaterThan(-10);
    });

    test('an idle glide is a landing, and the brakes stop it', () => {
      const a = fly(kind, 40);
      a.f.power = 0; a.s.up = -1;
      a.run(60);
      expect(a.f.crashed).toBe(false);
      expect(a.f.onGround).toBe(true);
      expect(a.speed()).toBeLessThan(0.5);
      // and off again
      a.s.up = 1;
      a.run(6);
      a.s.pitch = 0.6;
      a.run(5);
      expect(a.f.onGround).toBe(false);
    });
  });
}

for (const kind of ['heli', 'drone'] as const) {
  const r = AIR[kind].rotor!;
  describe(kind, () => {
    test('gets to its speed, keeps its height, and stops when let go', () => {
      const a = fly(kind);
      a.s.pitch = -1;
      let quick = 0;
      a.run(14, (t) => { if (!quick && a.speed() > 20) quick = t; });
      expect(quick).toBeLessThan(kind === 'heli' ? 3 : 1.6);
      expect(a.speed()).toBeGreaterThan(0.97 * r.vmax);
      a.s.pitch = 0;
      let still = 0;
      a.run(12, (t) => { if (!still && a.speed() < 1) still = t; });
      expect(still).toBeGreaterThan(0);
      expect(still).toBeLessThan(kind === 'heli' ? 8.5 : 4);
      expect(Math.abs(a.f.pos.y - GROUND - 600)).toBeLessThan(1);
    });

    test('flying along, the stick sideways is a banked turn that goes where the nose does; slow, it slides', () => {
      const a = fly(kind);
      a.s.pitch = -1;
      a.run(8);
      a.s.roll = 1;
      const h = a.f.heading();
      a.run(2);
      expect(wrap(a.f.heading() - h) * DEG).toBeGreaterThan(kind === 'heli' ? 33 : 60);
      expect(a.bank()).toBeGreaterThan(30);
      expect(Math.abs(wrap(Math.atan2(a.f.vel.z, a.f.vel.x) - a.f.heading())) * DEG).toBeLessThan(8);
      const b = fly(kind);
      b.s.roll = 1;
      b.run(2.5);
      expect(Math.abs(b.f.heading()) * DEG).toBeLessThan(5);
      expect(b.f.pos.z).toBeGreaterThan(8);
    });

    test('sinks to the ground and stands on it', () => {
      const a = fly(kind, 30);
      a.s.up = -1;
      a.run(20);
      expect(a.f.crashed).toBe(false);
      expect(a.f.onGround).toBe(true);
      // and off again with the stick alone
      a.s.up = 0; a.s.pitch = -0.8;
      a.run(3);
      expect(a.f.onGround).toBe(false);
      expect(a.speed()).toBeGreaterThan(5);
    });
  });
}

const ahead = (f: ReturnType<typeof fly>['f']) => f.pos.clone().set(1, 0, 0).applyQuaternion(f.q);

for (const kind of ['plane', 'jet'] as const) {
  const w = AIR[kind].wing!;
  describe(`${kind}: more of it`, () => {
    test('the lever springs back: faster, slower, and to the cruise by itself', () => {
      const a = fly(kind);
      a.s.up = 1;
      a.run(10);
      expect(a.speed()).toBeGreaterThan(w.cruise * 1.3);
      a.s.up = 0;
      a.run(14);
      expect(Math.abs(a.speed() - w.cruise)).toBeLessThan(0.1 * w.cruise);
      a.s.up = -1;
      a.run(3);
      expect(a.speed()).toBeLessThan(w.cruise * 0.85);
    });

    test('the brakes out and the stick back is a harder turn than the stick back, and dearer', () => {
      const turn = (up: number) => {
        const a = fly(kind);
        a.s.roll = KEY_ROLL;
        a.run(0.8);
        a.s.roll = 0; a.s.pitch = 1; a.s.up = up;
        let best = 0;
        const n = ahead(a.f);
        a.run(1.6);
        best = n.angleTo(ahead(a.f)) * DEG;
        return { best, v: a.speed() };
      };
      const soft = turn(0), hard = turn(-1);
      expect(hard.best).toBeGreaterThan(soft.best * 1.12);
      expect(hard.v).toBeLessThan(soft.v);
    });

    for (const trick of (kind === 'jet' ? ['roll', 'loop', 'cobra'] : ['roll', 'loop']) as Trick[]) {
      test(`${trick}: all the way round, and out of it as it went in`, () => {
        for (const bank of [0, KEY_ROLL]) {
          const a = fly(kind);
          a.s.roll = bank;
          a.run(1.5);
          a.s.roll = 0;
          if (!bank) a.run(0.5);
          const y = a.f.pos.y, h = a.f.heading(), v = a.speed();
          expect(a.f.perform(trick, 1, w)).toBe(true);
          let over = false, off = 0, done: Trick | null = null, secs = 0;
          a.run(8, (t) => {
            const q = a.f.q, up = 1 - 2 * (q.x * q.x + q.z * q.z);
            if (up < -0.9) over = true;
            off = Math.max(off, ahead(a.f).angleTo(a.f.vel) * DEG);
            if (a.f.done) { done = a.f.done; secs = t; }
          });
          expect(done).toBe(trick);
          expect(secs).toBeLessThan(6);
          if (trick === 'cobra') { expect(off).toBeGreaterThan(80); } else { expect(over).toBe(true); expect(off).toBeLessThan(30); }
          expect(Math.abs(a.bank())).toBeLessThan(4);
          expect(Math.abs(a.climb())).toBeLessThan(4);
          expect(a.speed()).toBeGreaterThan(stallSpeed(w) * 1.1);
          if (!bank) { expect(Math.abs(wrap(a.f.heading() - h)) * DEG).toBeLessThan(6); expect(Math.abs(a.f.pos.y - y)).toBeLessThan(25); expect(v).toBeGreaterThan(0); }
        }
      });
    }

    test('it lifts itself over what is ahead, hands off or pushed, and lands when it is braked', () => {
      // a block 40 m high across the way, 600 m on
      const block = (x: number) => (x > 600 && x < 700 ? GROUND + 40 : GROUND), far = kind === 'jet' ? 3 : 2.4, clear = kind === 'jet' ? 14 : 7;
      for (const push of [0, -0.6]) {
        const a = fly(kind, 22, (x) => ({ top: block(x), water: false }));
        let low = 1e9;
        a.s.pitch = push;
        a.run(12, () => {
          a.f.guard = lookAhead(a.f, clear, far, 4, (x) => ({ top: block(x), floor: block(x), under: null }));
          if (a.f.pos.x > 595 && a.f.pos.x < 705) low = Math.min(low, a.f.pos.y - GROUND - 40);
        });
        expect(a.f.crashed).toBe(false);
        expect(a.f.bumped).toBe(0);
        expect(low).toBeGreaterThan(push ? 0.5 : 2);
      }
    });

    test('it skips off the river and bounces off a roof; only a hard one is a crash', () => {
      for (const water of [true, false]) {
        const a = fly(kind, 12, () => ({ top: GROUND, water }));
        a.s.pitch = -0.2;
        let touched = 0;
        a.run(8, () => { if (a.f.skipped || a.f.bumped) { touched++; a.s.pitch = 0; } });
        expect(a.f.crashed).toBe(false);
        expect(touched).toBeGreaterThan(0);
        a.run(2);
        expect(a.f.onGround).toBe(false);
        const b = fly(kind, 150, () => ({ top: GROUND, water }));
        b.s.pitch = -1;
        b.run(8);
        expect(b.f.crashed).toBe(true);
      }
    });
  });
}

test('low over the river it goes under a bridge, high it goes over it', () => {
  // a deck 10 to 12 m over the water, 500 m on, 15 m wide
  const on = (x: number) => x > 500 && x < 515;
  for (const kind of ['plane', 'jet', 'heli', 'drone'] as const) for (const [height, under] of [[5, true], [7.5, true], [26, false]] as const) {
    const a = fly(kind, height, () => ({ top: GROUND, water: true })), tall = 5;
    if (kind === 'heli' || kind === 'drone') a.s.pitch = -1;
    let at: number | null = null;
    a.run(25, () => {
      a.f.guard = lookAhead(a.f, 8, 2.5, tall, (x, _z, y) => (on(x) && y + tall > GROUND + 10 - 1.5 ? { top: GROUND + 12, floor: GROUND, under: GROUND + 10 } : { top: GROUND, floor: GROUND, under: null }));
      if (on(a.f.pos.x)) at = a.f.pos.y - GROUND;
    });
    expect(a.f.crashed).toBe(false);
    expect(at).not.toBeNull();
    if (under) { expect(at!).toBeLessThan(6.3); expect(at!).toBeGreaterThan(0.3); } else expect(at!).toBeGreaterThan(14);
  }
});

test('the drone flips and the helicopter spins on their way, and go on as they were', () => {
  for (const [kind, trick, side] of [['drone', 'flip', true], ['drone', 'flip', false], ['heli', 'spin', false]] as const) {
    const a = fly(kind);
    a.s.pitch = -0.6;
    a.run(12);
    const v = a.speed(), h = a.f.heading(), y = a.f.pos.y;
    expect(a.f.perform(trick, 1, undefined, side)).toBe(true);
    let done = false;
    a.run(2.5, () => { if (a.f.done === trick) done = true; });
    expect(done).toBe(true);
    expect(Math.abs(a.speed() - v)).toBeLessThan(2);
    expect(Math.abs(wrap(a.f.heading() - h)) * DEG).toBeLessThan(3);
    expect(Math.abs(a.f.pos.y - y)).toBeLessThan(4);
  }
});

test('a rotor stays up over the river on its own wash', () => {
  for (const kind of ['heli', 'drone'] as const) {
    const a = fly(kind, 20, () => ({ top: GROUND, water: true }));
    a.s.up = -1;
    a.run(15);
    expect(a.f.crashed).toBe(false);
    expect(a.f.pos.y - GROUND).toBeGreaterThan(0.2);
  }
});

test('whatever the stick does, at any frame rate, the numbers stay sane', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (const kind of ['plane', 'jet', 'heli', 'drone'] as const) for (const hz of [10, 60, 144]) {
    const a = fly(kind, 1e5);
    for (let k = 0; k < 60; k++) {
      Object.assign(a.s, { pitch: rnd(), roll: rnd(), yaw: rnd(), up: rnd() });
      a.run(1, () => {
        expect(Number.isFinite(a.f.pos.lengthSq() + a.f.vel.lengthSq() + a.f.load + a.f.power)).toBe(true);
        expect(Math.abs(a.f.q.length() - 1)).toBeLessThan(1e-3);
        expect(a.speed()).toBeLessThan(400);
        expect(Math.abs(a.f.load)).toBeLessThan(14);
      }, hz);
    }
  }
});
