// Somebody on foot, as the others see them (net/avatars.ts): the bicycle's rider off the bike (models.ts: the same
// head, glasses, navy blazer open over a white shirt, dark trousers, pale shoes), 1.8 m tall as the walker's body is
// (walk.ts), walking or running with the speed they move at. Built once with the kit; each person is a copy sharing the
// geometry: the body, the head on its neck (it looks up and down as its owner does) and twelve instanced limbs.
// x forward, y up, z to the right, the origin between the feet.
import * as THREE from 'three';
import { Kit, Limbs, mats, type P2 } from './kit';
import { RIDER, riderHead, underShadow } from './models';
import { clamp, smoothstep } from '../util';

const HIP = 0.93, THIGH = 0.43, SHIN = 0.44, SOLE = 0.06, SHOULDER = 1.43, NECK = 1.57, UPPER = 0.29, FORE = 0.27;

let parts: { body: THREE.Group; head: THREE.Group } | null = null;
function build() {
  const M = mats(), { SKIN, JACKET, LAPEL, SHIRT, TROUSERS } = RIDER;
  const k = new Kit();
  k.box(0.2, 0.17, 0.32, M.matte, TROUSERS, 0, 0.98, 0);
  k.box(0.22, 0.47, 0.36, M.matte, JACKET, 0, 1.265, 0);
  k.box(0.2, 0.1, 0.42, M.matte, JACKET, 0, 1.46, 0);                          // shoulders
  // the blazer worn open: the white shirt down the front between its edges
  k.box(0.02, 0.45, 0.13, M.matte, SHIRT, 0.112, 1.27, 0);
  k.mirror((s) => k.box(0.035, 0.46, 0.035, M.matte, LAPEL, 0.113, 1.268, s * 0.082));
  k.cyl(0.055, 0.16, M.matte, SKIN, 0, 1.55, 0, 'y', 10);                      // neck
  k.box(0.13, 0.035, 0.15, M.matte, SHIRT, 0.005, 1.515, 0);                   // collar
  const body = k.build(false);
  riderHead(k, 0.01, 0.1);
  const head = k.build(false);
  head.position.y = NECK;
  return { body, head };
}

export class Person extends Limbs {
  readonly g = new THREE.Group();
  private readonly upper = new THREE.Group();
  private readonly head: THREE.Group;
  private readonly shade: THREE.Mesh;

  constructor() {
    const { TROUSERS, SHOE, JACKET, SKIN } = RIDER;
    super([TROUSERS, TROUSERS, SHOE, TROUSERS, TROUSERS, SHOE, JACKET, JACKET, SKIN, JACKET, JACKET, SKIN]);
    parts ??= build();
    this.head = parts.head.clone();
    this.upper.add(parts.body.clone(), this.head);
    this.limbs.castShadow = false;
    this.shade = underShadow(0.75, 0.5);
    this.g.add(this.upper, this.limbs, this.shade);
    this.pose(0, 0, 0);
  }

  // phase: where in the stride (radians, a full turn is two steps); speed in m/s; look: the head up (+) or down
  pose(phase: number, speed: number, look: number) {
    // the legs swing further the faster it goes; standing, they hang straight
    const A = Math.min(0.24 + 0.05 * speed, 0.74) * smoothstep(0.05, 0.6, speed);
    const legs: [P2, P2, P2][] = [];
    let low = 0;
    for (const s of [1, -1]) {
      const p = phase + (s < 0 ? Math.PI : 0), th = A * Math.sin(p), bend = 1.3 * A * Math.max(0, Math.cos(p));   // the knee bends as the leg comes forward
      const knee: P2 = [THIGH * Math.sin(th), -THIGH * Math.cos(th)];
      const ankle: P2 = [knee[0] + SHIN * Math.sin(th - bend), knee[1] - SHIN * Math.cos(th - bend)];
      legs.push([[0, 0], knee, ankle]);
      low = Math.min(low, ankle[1] - SOLE);
    }
    // the hips ride as high as the lower foot allows: one foot is always on the ground
    const hy = -low, lift = hy - HIP;
    this.upper.position.y = lift;
    this.shade.position.y = 0.03;
    legs.forEach(([h, kn, an], n) => {
      const z = (n ? -1 : 1) * 0.095, up = (p: P2): P2 => [p[0], p[1] + hy];
      this.seg(n * 3, up(h), up(kn), z, 0.14, 0.14);
      this.seg(n * 3 + 1, up(kn), up(an), z, 0.11, 0.11);
      this.seg(n * 3 + 2, [an[0] - 0.07, an[1] + hy - 0.025], [an[0] + 0.17, an[1] + hy - 0.03], z, 0.07, 0.1);
    });
    // the arms swing against the legs, the elbows bent a little more at a run
    [1, -1].forEach((s, n) => {
      const p = phase + (s < 0 ? Math.PI : 0), th = -0.9 * A * Math.sin(p), bend = 0.22 + 0.9 * A, y = SHOULDER + lift, z = s * 0.235;
      const elbow: P2 = [UPPER * Math.sin(th), y - UPPER * Math.cos(th)];
      const hand: P2 = [elbow[0] + FORE * Math.sin(th + bend), elbow[1] - FORE * Math.cos(th + bend)];
      const tip: P2 = [hand[0] + 0.07 * Math.sin(th + bend), hand[1] - 0.07 * Math.cos(th + bend)];
      this.seg(6 + n * 3, [0, y], elbow, z, 0.1, 0.1);
      this.seg(7 + n * 3, elbow, hand, z, 0.085, 0.085);
      this.seg(8 + n * 3, hand, tip, z, 0.07, 0.05);
    });
    this.limbs.instanceMatrix.needsUpdate = true;
    this.head.rotation.z = clamp(look, -0.9, 1.0);
  }

  dispose() {
    this.limbs.dispose();
    this.shade.geometry.dispose();
    (this.shade.material as THREE.Material).dispose();
  }
}
