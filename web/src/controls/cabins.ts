// The insides of the vehicles and aircraft, for the view from the seat. Only what the outside doesn't have: the
// bodies are drawn from one side, so from within them the walls, the roof and the glass vanish and the bonnet, the
// mirrors, the wings and the propeller stay where they are, seen as the driver sees them. In here are the dashboard,
// the pillars, the headlining, the doors below the windows, the floor, the seats and the wheel or the stick, which move.
// The dials are a canvas (ui/dash.ts) on `dash`. x forward, y up, z to the right, as everywhere in the kit.
import * as THREE from 'three';
import type { AircraftKind } from './aircraft';
import { Kit, mats, type P2 } from './kit';
import type { VehicleKind } from './vehicles';

export interface Cabin {
  g: THREE.Group;
  eye: THREE.Vector3;
  tip: number;                // the gaze's rest: a little down to the road, radians
  dash: THREE.Mesh | null;    // the dials' sheet, its material's map set by whoever draws them
  // the wheel or the stick: a and b as steering and nothing, or roll and pitch, -1..1
  move(a: number, b: number): void;
}

const DARK = 0x24272b, DARKER = 0x17191c, LINING = 0x8d8f8c, SKIN = 0xd9a487, SLEEVE = 0x1f2a44;

// the dials' sheet, w × h at (x, y, z), facing back to the driver and leaning away by `lean`
function sheet(g: THREE.Group, w: number, h: number, x: number, y: number, z: number, lean: number) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true }));
  m.rotation.set(0, -Math.PI / 2, 0);
  m.rotateX(-lean);
  m.position.set(x, y, z);
  m.frustumCulled = false;
  g.add(m);
  return m;
}

// a steering wheel about its own axis: centre, radius, how far it leans back from upright
function steering(g: THREE.Group, x: number, y: number, z: number, r: number, lean: number, col: number, o: { spokes?: number; tube?: number; hands?: boolean } = {}) {
  const k = new Kit(), M = mats(), t = o.tube ?? 0.016;
  // built flat on to the driver: the axle along x
  k.add(new THREE.TorusGeometry(r, t, 8, 36).rotateY(Math.PI / 2), M.matte, col);
  k.cyl(r * 0.3, 0.03, M.matte, col, 0.01, 0, 0, 'x', 16);
  const n = o.spokes ?? 3;
  for (let i = 0; i < n; i++) {
    const a = n === 2 ? i * Math.PI : -Math.PI / 2 + ((i - 1) * Math.PI * (n === 3 ? 1 : 2)) / (n === 3 ? 2 : n);
    k.tube([0.008, 0, 0], [0, Math.sin(a) * r, Math.cos(a) * r], 0.014, M.matte, col);
  }
  if (o.hands !== false) k.mirror((s) => {
    const a = 0.25;
    k.box(0.06, 0.1, 0.055, M.matte, SKIN, -0.012, Math.sin(a) * r, s * Math.cos(a) * r, 0, 0, -0.1);
    k.box(0.07, 0.055, 0.062, M.matte, SLEEVE, -0.026, Math.sin(a) * r - 0.07, s * Math.cos(a) * r, 0, 0, -0.1);
  });
  const turn = k.build(false), hub = new THREE.Group();
  hub.position.set(x, y, z);
  hub.rotation.z = -lean;
  hub.add(turn);
  g.add(hub);
  return turn;
}

interface CarInside {
  wid: number;          // between the doors
  eye: [number, number, number];
  cowl: P2;             // the windscreen's foot and its top
  head: P2;
  roofEnd: number;      // the headlining's rear end
  dash: [number, number];   // the dashboard's near edge and its top
  sill: number;         // the windows' lower edge
  wheel: [number, number, number, number];   // x, y, radius, lean
  dials: [number, number, number, number];   // x, y, width, height
  trim: number; top: number; seat: number; lining: number;
  spokes: number;
}

function car(o: CarInside): Cabin {
  const k = new Kit(), M = mats(), hw = o.wid / 2, [dx, dy] = o.dash, [ex, ey, ez] = o.eye;
  const deep = o.cowl[0] - dx;
  // the dashboard: its top up to the windscreen, its face, the hood over the dials, the middle console
  k.box(deep + 0.06, 0.05, o.wid, M.matte, o.top, dx + deep / 2, dy - 0.025, 0);
  k.box(0.05, 0.26, o.wid, M.matte, o.trim, dx + 0.03, dy - 0.16, 0, 0, 0, 0.18);
  k.box(0.16, 0.018, o.dials[2] + 0.06, M.matte, o.top, o.dials[0] - 0.02, o.dials[1] + o.dials[3] / 2 + 0.014, ez, 0, 0, 0.1);
  k.mirror((s) => k.box(0.14, o.dials[3] + 0.02, 0.014, M.matte, o.top, o.dials[0], o.dials[1], ez + s * (o.dials[2] / 2 + 0.022)));
  k.box(0.02, o.dials[3] + 0.02, o.dials[2] + 0.05, M.matte, DARKER, o.dials[0] + 0.035, o.dials[1], ez);
  k.box(0.5, 0.2, 0.2, M.matte, o.trim, dx - 0.1, dy - 0.42, 0);
  k.tube([dx - 0.18, dy - 0.33, 0], [dx - 0.22, dy - 0.2, 0], 0.012, M.chrome, 0x9aa0a6);
  k.add(new THREE.SphereGeometry(0.028, 10, 8), M.matte, DARKER, dx - 0.222, dy - 0.19, 0);
  for (const z of [-0.06, 0.06]) k.box(0.012, 0.045, 0.09, M.matte, DARKER, dx - 0.004, dy - 0.08, z);      // the vents
  k.box(0.04, o.cowl[1] - 0.3, o.wid, M.matte, DARKER, o.cowl[0] + 0.04, (o.cowl[1] + 0.3) / 2, 0);          // the footwell's end
  // pillars, the headlining and the rail over the windscreen, the mirror under it
  k.mirror((s) => {
    k.bar(o.cowl, o.head, 0.05, 0.05, M.matte, o.lining, s * (hw - 0.02));
    k.bar([ex - 0.28, o.sill], [ex - 0.32, o.head[1]], 0.1, 0.05, M.matte, o.lining, s * (hw - 0.01));
    k.bar([o.roofEnd - 0.55, o.sill], [o.roofEnd, o.head[1]], 0.14, 0.05, M.matte, o.lining, s * (hw - 0.02));
    k.box(o.head[0] - o.roofEnd + 0.06, 0.05, 0.06, M.matte, o.lining, (o.head[0] + o.roofEnd) / 2, o.head[1] - 0.01, s * (hw - 0.03));
    // the doors below the windows
    k.box(dx - o.roofEnd + 0.75, 0.05, 0.09, M.matte, o.top, (dx + o.roofEnd - 0.35) / 2, o.sill, s * hw);
    k.box(dx - o.roofEnd + 0.75, 0.5, 0.05, M.matte, o.trim, (dx + o.roofEnd - 0.35) / 2, o.sill - 0.27, s * hw);
    k.box(0.3, 0.05, 0.06, M.matte, o.top, ex + 0.12, o.sill - 0.2, s * (hw - 0.05));
  });
  k.box(o.head[0] - o.roofEnd, 0.02, o.wid, M.matte, o.lining, (o.head[0] + o.roofEnd) / 2, o.head[1] + 0.02, 0);
  k.box(0.05, 0.04, o.wid, M.matte, o.lining, o.head[0], o.head[1] - 0.005, 0);
  k.box(0.02, 0.055, 0.2, M.matte, DARKER, o.head[0] - 0.03, o.head[1] - 0.06, 0);
  // the floor, the seats and the back shelf
  k.box(o.cowl[0] - o.roofEnd + 1, 0.04, o.wid, M.matte, DARKER, (o.cowl[0] + o.roofEnd - 0.6) / 2, 0.4, 0);
  for (const z of [ez, -ez]) {
    k.box(0.46, 0.12, 0.46, M.matte, o.seat, ex - 0.02, ey - 0.72, z);
    k.box(0.12, 0.56, 0.44, M.matte, o.seat, ex - 0.33, ey - 0.42, z, 0, 0, 0.2);
    k.box(0.08, 0.16, 0.24, M.matte, o.seat, ex - 0.42, ey - 0.04, z, 0, 0, 0.15);
  }
  k.box(0.12, 0.5, o.wid, M.matte, o.seat, o.roofEnd - 0.3, o.sill - 0.22, 0, 0, 0, 0.25);
  k.box(0.6, 0.04, o.wid, M.matte, o.trim, o.roofEnd - 0.6, o.sill, 0);
  // the driver's legs
  for (const z of [ez - 0.1, ez + 0.1]) k.tube([ex - 0.05, ey - 0.58, z], [ex + 0.45, ey - 0.52, z], 0.07, M.matte, 0x2a2e37);
  k.tube([o.wheel[0], o.wheel[1], ez], [o.wheel[0] + 0.3, o.wheel[1] - 0.3 * Math.tan(o.wheel[3]), ez], 0.03, M.matte, DARKER);
  const g = k.build(false);
  const wheel = steering(g, o.wheel[0], o.wheel[1], ez, o.wheel[2], o.wheel[3], DARKER, { spokes: o.spokes });
  const dash = sheet(g, o.dials[2], o.dials[3], o.dials[0], o.dials[1], ez, 0.25);
  return { g, eye: new THREE.Vector3(ex, ey, ez), tip: -0.05, dash, move: (a) => { wheel.rotation.x = a * 1.9; } };
}

const saloon = (trim = DARK) => car({ wid: 1.52, eye: [-0.2, 1.17, -0.37], cowl: [0.98, 0.94], head: [0.04, 1.42], roofEnd: -1.15, dash: [0.42, 0.93], sill: 0.95,
  wheel: [0.2, 0.83, 0.185, 0.42], dials: [0.41, 0.965, 0.28, 0.12], trim, top: 0x1c1f22, seat: 0x3a3d42, lining: LINING, spokes: 3 });

// the Duroplast's: a thin big wheel, a painted shelf, a light lining
const trabant = () => car({ wid: 1.24, eye: [-0.12, 1.14, -0.3], cowl: [0.73, 0.88], head: [0.18, 1.375], roofEnd: -0.9, dash: [0.4, 0.88], sill: 0.91,
  wheel: [0.19, 0.83, 0.2, 0.5], dials: [0.4, 0.905, 0.22, 0.095], trim: 0x9cbcd2, top: 0x2b2d30, seat: 0x7a6248, lining: 0xd8d4c6, spokes: 2 });

const supercar = () => car({ wid: 1.5, eye: [-0.1, 0.95, -0.36], cowl: [1.18, 0.82], head: [0.3, 1.125], roofEnd: -0.45, dash: [0.5, 0.78], sill: 0.83,
  wheel: [0.27, 0.71, 0.165, 0.32], dials: [0.48, 0.805, 0.27, 0.115], trim: 0x1b1d20, top: 0x131517, seat: 0xb4520c, lining: 0x202225, spokes: 3 });

function bus(): Cabin {
  const k = new Kit(), M = mats(), E: [number, number, number] = [5.02, 1.95, -0.74], Y0 = 0.42;
  // the driver's place: the dashboard round the big flat wheel, the till's screen, the half door behind
  k.box(0.46, 0.06, 2.3, M.matte, 0x3a3f45, 5.82, 1.28, 0);
  k.box(0.06, 0.6, 2.3, M.matte, 0x4a5058, 5.62, 0.98, 0, 0, 0, 0.12);
  k.box(0.1, 0.26, 0.5, M.matte, 0x2a2e33, 5.645, 1.5, E[2], 0, 0, -0.35);
  k.box(0.05, 0.18, 0.26, M.matte, DARKER, 5.5, 1.5, -0.3, 0, -0.5, 0.2);
  k.tube([5.5, 1.1, E[2]], [5.62, 0.7, E[2]], 0.05, M.matte, DARKER);
  // the frame: the corner posts, the rails over and under the glass, the ceiling with its lights
  k.mirror((s) => {
    k.box(0.08, 1.75, 0.07, M.matte, 0x2a2e33, 6.0, 1.85, s * 1.22);
    k.box(11.9, 0.08, 0.1, M.matte, 0x5a6068, 0, 1.12, s * 1.22);
    k.box(11.9, 0.76, 0.05, M.matte, 0x9aa1a8, 0, 0.74, s * 1.22);
    k.box(11.9, 0.28, 0.06, M.matte, 0xc9cdcf, 0, 2.74, s * 1.21);
    for (const x of [4.45, 2.9, 1.4, -0.1, -1.5, -3.1, -4.6, -5.9]) k.box(0.09, 1.6, 0.06, M.matte, 0x2a2e33, x, 1.9, s * 1.23);
    k.box(10, 0.03, 0.12, M.lamp, 0xf6f4ea, -0.4, 2.84, s * 0.62);
  });
  k.box(11.9, 0.03, 2.4, M.matte, 0xdadcdc, 0, 2.87, 0);
  k.box(0.1, 0.26, 2.4, M.matte, 0x2a2e33, 5.98, 2.74, 0);
  k.box(11.9, 0.04, 2.4, M.matte, 0x53585e, 0, Y0 - 0.02, 0);
  k.box(0.05, 1.5, 0.95, M.matte, 0x6b7279, 4.5, 1.2, -0.76);
  // the driver's seat and legs
  k.box(0.5, 0.14, 0.5, M.matte, 0x2c4a7c, E[0] - 0.02, 1.16, E[2]);
  k.box(0.12, 0.8, 0.46, M.matte, 0x2c4a7c, E[0] - 0.35, 1.55, E[2], 0, 0, 0.15);
  for (const z of [E[2] - 0.11, E[2] + 0.11]) k.tube([E[0] - 0.02, 1.3, z], [E[0] + 0.42, 1.26, z], 0.075, M.matte, 0x2a2e37);
  // the passengers': pairs of seats and yellow poles
  k.mirror((s) => {
    for (const x of [3.2, 2.35, -1.7, -2.5, -4.9, -5.6]) {
      k.box(0.42, 0.08, 0.9, M.matte, 0x2c4a7c, x, 0.9, s * 0.74);
      k.box(0.07, 0.6, 0.9, M.matte, 0x2c4a7c, x - 0.2, 1.2, s * 0.74, 0, 0, 0.12);
    }
    for (const x of [3.6, 1.3, -0.1, -2.1, -3.2]) k.tube([x, Y0, s * 0.42], [x, 2.85, s * 0.42], 0.017, M.matte, 0xf0c21c);
    k.tube([3.6, 2.45, s * 0.42], [-5.4, 2.45, s * 0.42], 0.016, M.matte, 0xf0c21c);
  });
  const g = k.build(false);
  const wheel = steering(g, 5.47, 1.36, E[2], 0.23, 1.0, DARKER, { spokes: 3, tube: 0.018 });
  const dash = sheet(g, 0.42, 0.18, 5.575, 1.545, E[2], 0.35);
  return { g, eye: new THREE.Vector3(...E), tip: -0.2, dash, move: (a) => { wheel.rotation.x = a * 2.4; } };
}

// the bicycle has its rider and its bars already (models.ts draws him without his head for this); a small computer
// on the stem
function bubi(): Cabin {
  const k = new Kit(), M = mats();
  k.box(0.05, 0.014, 0.1, M.matte, DARKER, 0.33, 1.095, 0, 0, 0, 0.5);
  const g = k.build(false), dash = sheet(g, 0.13, 0.056, 0.322, 1.108, 0, 1.05);
  return { g, eye: new THREE.Vector3(-0.06, 1.74, 0), tip: -0.3, dash, move: () => {} };
}

// ------------------------------------------------------------------ the aircraft
function plane(): Cabin {
  const k = new Kit(), M = mats(), E: [number, number, number] = [0.22, 1.64, -0.26], TRIM = 0x5b5e62;
  // the panel under its glare shield, the windscreen's posts, the cabin's top under the wing, the doors
  k.box(0.04, 0.5, 1.06, M.matte, 0x33363a, 1.0, 1.2, 0);
  k.box(0.3, 0.025, 1.08, M.matte, DARKER, 0.98, 1.455, 0);
  k.box(0.3, 0.18, 0.16, M.matte, 0x2a2d31, 0.95, 0.95, 0);
  k.cyl(0.016, 0.1, M.matte, DARKER, 0.93, 1.02, 0.03, 'x', 10);
  k.cyl(0.02, 0.02, M.matte, 0xb3261e, 0.87, 1.02, -0.03, 'x', 10);
  k.mirror((s) => {
    k.bar([1.4, 1.44], [0.93, 1.96], 0.045, 0.05, M.matte, TRIM, s * 0.53);
    k.bar([-0.6, 1.4], [-0.58, 1.98], 0.08, 0.05, M.matte, TRIM, s * 0.54);
    k.box(1.6, 0.05, 0.07, M.matte, TRIM, 0.2, 1.4, s * 0.54);
    k.box(1.6, 0.8, 0.04, M.matte, 0x8f9296, 0.2, 1.0, s * 0.55);
    k.box(1.55, 0.05, 0.06, M.matte, TRIM, 0.18, 1.97, s * 0.53);
  });
  k.box(1.9, 0.03, 1.08, M.matte, 0xb9b8b2, 0.0, 2.02, 0);
  k.box(2.9, 0.04, 1.1, M.matte, 0x3a3d41, 0.1, 0.56, 0);
  k.box(0.04, 0.95, 1.1, M.matte, DARKER, 1.46, 1.0, 0);                       // the firewall
  k.mirror((s) => k.box(0.6, 0.9, 0.04, M.matte, 0x6f7276, 1.2, 1.0, s * 0.55));
  for (const z of [-0.27, 0.27]) {
    k.box(0.44, 0.1, 0.42, M.matte, 0x5c4a3c, 0.05, 1.0, z);
    k.box(0.1, 0.66, 0.4, M.matte, 0x5c4a3c, -0.24, 1.3, z, 0, 0, 0.14);
  }
  for (const z of [E[2] - 0.1, E[2] + 0.1]) k.tube([0.1, 1.12, z], [0.62, 1.1, z], 0.07, M.matte, 0x2a2e37);
  const g = k.build(false);
  // the yoke: in and out with the pitch, round with the roll
  const yk = new Kit();
  yk.tube([0.4, 0, 0], [0, 0, 0], 0.014, M.chrome, 0xa4a9ad);
  yk.box(0.03, 0.04, 0.2, M.matte, DARKER, 0, 0, 0);
  yk.mirror((s) => {
    yk.tube([0, 0, s * 0.1], [-0.02, 0.11, s * 0.14], 0.016, M.matte, DARKER);
    yk.box(0.06, 0.08, 0.05, M.matte, SKIN, -0.02, 0.07, s * 0.135);
    yk.tube([-0.035, 0.03, s * 0.137], [-0.13, -0.06, s * 0.165], 0.034, M.matte, SLEEVE);
  });
  const yoke = yk.build(false);
  yoke.position.set(0.74, 1.2, E[2]);
  g.add(yoke);
  const dash = sheet(g, 1.0, 0.19, 0.972, 1.33, 0, 0);
  return { g, eye: new THREE.Vector3(...E), tip: -0.04, dash, move: (a, b) => { yoke.rotation.x = a * 0.9; yoke.position.x = 0.74 - b * 0.08; } };
}

function heli(): Cabin {
  const k = new Kit(), M = mats(), E: [number, number, number] = [1.45, 1.66, 0.36], F = 0x3a3e43;
  // a bubble: thin posts, a low panel on its pedestal between the windscreens
  k.box(0.28, 0.025, 1.04, M.matte, DARKER, 2.22, 1.305, 0.1);
  k.box(0.05, 0.3, 1.0, M.matte, 0x2d3034, 2.14, 1.15, 0.1, 0, 0, -0.2);
  k.box(0.5, 0.4, 0.24, M.matte, 0x2d3034, 2.1, 0.86, 0);
  k.bar([2.7, 1.28], [2.38, 1.84], 0.04, 0.04, M.matte, F, 0);
  k.bar([2.38, 1.84], [1.6, 2.32], 0.04, 0.04, M.matte, F, 0);
  k.mirror((s) => {
    k.bar([2.66, 1.28], [2.36, 1.84], 0.05, 0.04, M.matte, F, s * 0.74);
    k.bar([2.36, 1.84], [1.56, 2.32], 0.05, 0.04, M.matte, F, s * 0.74);
    k.bar([0.62, 1.4], [0.6, 2.36], 0.09, 0.05, M.matte, F, s * 0.76);
    k.box(2.1, 0.06, 0.07, M.matte, F, 1.6, 1.32, s * 0.77);
    k.box(2.0, 0.6, 0.04, M.matte, 0x6f767d, 1.5, 1.0, s * 0.77);
  });
  k.box(2.9, 0.03, 1.5, M.matte, 0x9b9d9a, 0.15, 2.4, 0);
  k.box(3.4, 0.04, 1.5, M.matte, 0x33373b, 1.0, 0.66, 0);
  for (const z of [-0.36, 0.36]) {
    k.box(0.46, 0.1, 0.44, M.matte, 0x33414f, E[0] - 0.14, 1.04, z);
    k.box(0.1, 0.7, 0.42, M.matte, 0x33414f, E[0] - 0.42, 1.36, z, 0, 0, 0.12);
  }
  k.box(0.08, 1.2, 1.4, M.matte, 0x6f767d, -0.95, 1.5, 0);
  for (const z of [E[2] - 0.11, E[2] + 0.11]) k.tube([E[0] - 0.1, 1.16, z], [E[0] + 0.42, 1.14, z], 0.07, M.matte, 0x2a2e37);
  k.tube([E[0] - 0.2, 0.9, E[2] - 0.3], [E[0] + 0.15, 1.1, E[2] - 0.3], 0.02, M.matte, DARKER);   // the collective
  const g = k.build(false), stick = joystick(g, E[0] + 0.34, 0.8, E[2], 0.44);
  const dash = sheet(g, 0.94, 0.179, 2.107, 1.185, 0.1, 0.2);
  return { g, eye: new THREE.Vector3(...E), tip: -0.14, dash, move: stick };
}

// a stick between the knees, its hand on it
function joystick(g: THREE.Group, x: number, y: number, z: number, h: number) {
  const k = new Kit(), M = mats();
  k.tube([0, 0, 0], [-0.03, h, 0], 0.016, M.matte, DARKER);
  k.box(0.045, 0.12, 0.045, M.matte, DARKER, -0.03, h, 0, 0, 0, 0.2);
  k.box(0.075, 0.08, 0.06, M.matte, SKIN, -0.045, h - 0.01, 0.012);
  k.tube([-0.06, h - 0.03, 0.015], [-0.34, h - 0.04, 0.16], 0.042, M.matte, SLEEVE);
  const s = k.build(false);
  s.position.set(x, y, z);
  g.add(s);
  return (a: number, b: number) => { s.rotation.x = a * 0.28; s.rotation.z = b * 0.25; };
}

function jet(): Cabin {
  const k = new Kit(), M = mats(), E: [number, number, number] = [3.25, 2.63, 0], F = 0x4a4f54;
  k.box(0.5, 0.03, 0.74, M.matte, DARKER, 4.15, 2.455, 0);
  k.box(0.05, 0.42, 0.78, M.matte, 0x2d3034, 3.88, 2.24, 0, 0, 0, -0.12);
  k.box(0.4, 0.3, 0.26, M.matte, 0x2d3034, 3.86, 1.98, 0);
  // the sills, the canopy's bow and its edge, the consoles at the elbows
  k.mirror((s) => {
    k.box(2.6, 0.06, 0.09, M.matte, F, 3.2, 2.47, s * 0.44);
    k.box(2.4, 0.5, 0.04, M.matte, 0x3a3e42, 3.1, 2.2, s * 0.45);
    k.box(1.3, 0.05, 0.16, M.matte, DARKER, 3.15, 2.2, s * 0.35);
    k.tube([4.34, 2.46, s * 0.42], [4.02, 2.8, s * 0.28], 0.022, M.matte, F);
    k.tube([4.02, 2.8, s * 0.28], [3.95, 2.9, 0], 0.022, M.matte, F);
    k.tube([2.5, 2.46, s * 0.42], [2.55, 2.98, s * 0.2], 0.03, M.matte, F);
  });
  // the head-up display's glass on its two arms
  k.mirror((s) => k.tube([4.02, 2.46, s * 0.1], [3.96, 2.66, s * 0.1], 0.006, M.matte, 0x6a7076));
  k.tube([3.96, 2.66, -0.1], [3.96, 2.66, 0.1], 0.005, M.matte, 0x6a7076);
  k.box(0.14, 0.7, 0.46, M.matte, 0x2b2f2a, 2.86, 2.36, 0, 0, 0, 0.25);
  k.box(0.1, 0.2, 0.28, M.matte, 0x1c1f1d, 2.78, 2.7, 0, 0, 0, 0.2);
  k.box(3, 0.04, 0.94, M.matte, DARKER, 3.3, 1.6, 0);
  k.box(0.04, 0.9, 0.94, M.matte, DARKER, 4.5, 2.04, 0);
  k.mirror((s) => k.box(2.9, 0.7, 0.04, M.matte, 0x2a2d30, 3.2, 1.95, s * 0.46));
  for (const z of [-0.11, 0.11]) k.tube([3.05, 2.06, z], [3.6, 2.04, z], 0.07, M.matte, 0x4b5340);
  k.box(0.05, 0.1, 0.05, M.matte, DARKER, 3.5, 2.27, -0.34);
  k.box(0.08, 0.06, 0.07, M.matte, SKIN, 3.49, 2.32, -0.34);
  const g = k.build(false), stick = joystick(g, 3.6, 1.8, 0, 0.38);
  const dash = sheet(g, 0.74, 0.141, 3.862, 2.345, 0, 0.12);
  return { g, eye: new THREE.Vector3(...E), tip: -0.03, dash, move: stick };
}

// the drone has nobody in it: its own camera, a little over its frame
function drone(): Cabin {
  return { g: new THREE.Group(), eye: new THREE.Vector3(0.02, 0.06, 0), tip: 0, dash: null, move: () => {} };
}

const BUILD: Record<VehicleKind | AircraftKind, () => Cabin> = { taxi: () => saloon(0x3a3632), police: () => saloon(), trabant, super: supercar, bus, bubi, plane, heli, jet, drone };
const built = new Map<string, Cabin>();
export function cabin(k: VehicleKind | AircraftKind, scene: THREE.Scene) {
  let c = built.get(k);
  if (!c) {
    built.set(k, c = BUILD[k]());
    c.g.visible = false;
    scene.add(c.g);
  }
  return c;
}
