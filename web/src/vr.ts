// VR (WebXR, immersive-vr): the same city and the same four modes in a headset.
//
// The page's own camera keeps being steered by the modes' controls as on a screen; the headset looks through a second
// camera inside a `rig`, and this file puts the rig where each mode wants the visitor:
// - map: a giant over the city. The rig is scaled (`scale` metres of city to a metre of the room), so the city lies
//   round you like a model on a table at hip height; the left stick walks you across it (the way you look), the right
//   stick turns (in steps, or smoothly: the settings) and, pushed and pulled, shrinks and grows you, from standing in
//   a street to seeing the whole map. Growing, shrinking and turning happen about your head, so what you look at stays.
// - walk: on your feet where the walker stands, walking the way you look; the right stick turns.
// - drive, fly: behind the vehicle or the aircraft, the horizon always level (the world never rolls or pitches with
//   it: that is what makes people sick), following its heading with a little lag; the right stick turns the view when
//   driving (flying, it is the rudder).
// Comfort: turning in steps, and a vignette that narrows the view while the world turns round you or speeds up
// (both in the settings). The room's centre is taken when a mode starts (and again on a press of the right stick), so
// leaning and stepping about move you naturally from there.
// The controllers stand in for a game controller (controls/input.ts: xrPad). On the left wrist: the minimap with its
// compass, the mode, the speed or the height, and which button does what.
// Nothing here needs a headset to load: without WebXR `supported` stays false and no button shows.
import * as THREE from 'three';
import type { Car } from './controls/drive';
import type { Flyer } from './controls/fly';
import type { Input } from './controls/input';
import type { Walker } from './controls/walk';
import { settings } from './settings';
import { T } from './i18n';
import { clamp, smoothstep, wrapPi } from './util';

export type VrMode = 'map' | 'walk' | 'drive' | 'fly';

export interface VrWorld {
  walker: Walker; car: Car; flyer: Flyer;
  ground(x: number, z: number): number;                 // metres above the base
  bounds: [number, number, number, number];
  minimap: HTMLCanvasElement;
  kmh(): number;
}

const UP = new THREE.Vector3(0, 1, 0);
const TABLE = 0.8;         // how high the city lies over the floor once you are a giant, metres of the room
const SNAP = Math.PI / 6;

export class VR {
  supported = false;
  on = false;
  readonly rig = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.08, 45000);   // the headset's (three.js fills in the eyes)
  readonly eye = new THREE.PerspectiveCamera(90, 1, 0.1, 45000);       // where the head is in the world: for the tiles, the weather
  viewH = 1600;              // an eye's height in pixels
  scale = 60;                // map mode: metres of city per metre of room
  private heading = 0;       // the way the rig faces, as a grid angle
  private follow = 0;        // drive, fly: the vehicle's heading, lagging
  private turn = 0;          // drive: the view turned from straight behind
  private followY = 0;
  private groundY = 0;
  private mode: VrMode | null = null;
  private armed = true;      // the right stick is back in the middle: the next push turns a step
  private readonly ref = new THREE.Vector3(0, 1.6, 0);   // the head's place in the room when the mode began
  private readonly head = new THREE.Vector3();           // in the world
  private lastYaw = 0;
  private lastSpeed = 0;
  private narrow = 0;
  private readonly shade: THREE.Mesh;
  private readonly wrist: { mesh: THREE.Mesh; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; t: number };
  private session: XRSession | null = null;
  onChange: ((on: boolean) => void) | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer, scene: THREE.Scene, private readonly input: Input, private readonly w: VrWorld) {
    this.rig.add(this.camera);
    scene.add(this.rig);
    // the vignette: a black sheet before the eyes with a hole in it
    const sm = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { uOpen: { value: 2 } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; uniform float uOpen; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(uOpen, uOpen + 0.22, length(vP) / 0.3) * 0.96); }',
    });
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), sm);
    this.shade.position.z = -0.3;
    this.shade.renderOrder = 10;
    this.shade.frustumCulled = false;
    this.shade.visible = false;
    this.camera.add(this.shade);
    // the wrist: a small board over the left controller
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 352;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.151), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }));
    board.position.set(0, 0.075, 0.035);
    board.rotation.x = -Math.PI / 4;
    board.frustumCulled = false;
    this.wrist = { mesh: board, g: cv.getContext('2d')!, tex, t: 0 };
    // the hands: a stub where each controller is, the board on the left one
    const stub = new THREE.CylinderGeometry(0.018, 0.022, 0.11, 10).rotateX(-Math.PI / 2.6);
    const hand = new THREE.MeshBasicMaterial({ color: 0x2b3238, toneMapped: false });
    for (const i of [0, 1]) {
      const grip = renderer.xr.getControllerGrip(i);
      const m = new THREE.Mesh(stub, hand);
      m.frustumCulled = false;
      grip.add(m);
      grip.addEventListener('connected', (e) => { if ((e as unknown as { data?: XRInputSource }).data?.handedness === 'left') grip.add(board); });
      grip.visible = false;
      grip.addEventListener('connected', () => { grip.visible = true; });
      grip.addEventListener('disconnected', () => { grip.visible = false; });
      this.rig.add(grip);
    }
    void navigator.xr?.isSessionSupported('immersive-vr').then((ok) => {
      this.supported = ok;
      if (ok) { renderer.xr.enabled = true; this.onChange?.(false); }
    }, () => {});
  }

  // into the headset; must come from a click or a key (the browser refuses otherwise): false if it didn't start
  async enter(start: { x: number; z: number; heading: number; height: number }) {
    if (this.on || !navigator.xr) return false;
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      this.renderer.xr.setReferenceSpaceType('local-floor');
      this.renderer.xr.setFoveation(1);   // the rim of the view at a lower resolution: a headset's chip needs it
      await this.renderer.xr.setSession(session);
      this.session = session;
      this.input.xr = session;
      session.addEventListener('end', () => this.ended());
    } catch { return false; }
    this.on = true;
    this.mode = null;
    this.heading = start.heading;
    this.scale = clamp(start.height / 1.1, 1, 2500);
    this.rig.position.set(start.x, 0, start.z);
    this.head.set(start.x, 0, start.z);
    this.groundY = this.w.ground(start.x, start.z);
    this.w.flyer.outside = true;
    this.onChange?.(true);
    return true;
  }

  exit() { void this.session?.end().catch(() => {}); }

  private ended() {
    this.on = false;
    this.session = null;
    this.input.xr = null;
    this.w.flyer.outside = false;
    this.shade.visible = false;
    this.rig.position.set(0, 0, 0); this.rig.rotation.set(0, 0, 0); this.rig.scale.setScalar(1);
    this.onChange?.(false);
  }

  // where you are and which way you look, for a change of mode
  where() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.eye.quaternion);
    return { x: this.head.x, z: this.head.z, heading: Math.hypot(f.x, f.z) > 0.05 ? Math.atan2(f.z, f.x) : this.heading };
  }

  // the head in the room, and which way it looks in the world
  private local() { return this.camera.position; }
  private lookHeading() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).applyAxisAngle(UP, this.rig.rotation.y);
    return Math.hypot(f.x, f.z) > 0.05 ? Math.atan2(f.z, f.x) : this.heading;
  }

  // the right stick turns the view: a step at a push, or smoothly
  private stickTurn(dt: number) {
    const rx = this.input.pad.rx;
    if (settings.snapTurn) {
      if (Math.abs(rx) < 0.3) this.armed = true;
      else if (this.armed && Math.abs(rx) > 0.6) { this.armed = false; return Math.sign(rx) * SNAP; }
      return 0;
    }
    return rx * Math.abs(rx) * 1.6 * dt;
  }

  // before the mode's controls run: what they should hear from the controllers
  steer(dt: number, mode: VrMode) {
    if (!this.on) return;
    const pad = this.input.pad;
    if (mode !== this.mode) this.begin(mode);
    if (this.input.pressed(11)) this.ref.copy(this.local());   // the right stick pressed: this is the room's centre now
    if (mode === 'walk') {
      this.spin(this.stickTurn(dt));
      this.w.walker.yaw = this.lookHeading();
      pad.rx = 0; pad.ry = 0;
    } else if (mode === 'drive') {
      this.turn = wrapPi(this.turn + this.stickTurn(dt));
      pad.rx = 0; pad.ry = 0;
    } else if (mode === 'map') this.giant(dt);
  }

  private begin(mode: VrMode) {
    const was = this.mode;
    this.mode = mode;
    this.ref.copy(this.local());
    if (this.ref.y < 0.4) this.ref.y = 1.6;
    this.turn = 0;
    if (mode === 'map') {
      // up from where you were: a giant over that spot
      if (was) this.scale = 60;
      this.groundY = this.w.ground(this.head.x, this.head.z);
      this.setRig(this.heading, this.scale, this.head.x, this.head.z);
    } else {
      this.follow = mode === 'drive' ? this.w.car.heading : mode === 'fly' ? this.w.flyer.heading() : this.heading;
      this.followY = mode === 'drive' ? this.w.car.pos.y : this.w.flyer.pos.y;
      this.rig.scale.setScalar(1);
    }
  }

  // the rig turned to face `heading` at scale s, with the head over (x, z)
  private setRig(heading: number, s: number, x: number, z: number) {
    this.heading = heading;
    this.rig.rotation.set(0, -heading - Math.PI / 2, 0);
    this.rig.scale.setScalar(s);
    const l = this.local(), off = new THREE.Vector3(l.x, 0, l.z).applyAxisAngle(UP, this.rig.rotation.y).multiplyScalar(s);
    this.rig.position.x = x - off.x;
    this.rig.position.z = z - off.z;
  }

  // turn the rig about the head
  private spin(d: number) {
    if (!d) return;
    this.heading = wrapPi(this.heading + d);
  }

  // map mode: walk across the city, turn, grow and shrink
  private giant(dt: number) {
    const pad = this.input.pad, s0 = this.scale;
    this.scale = clamp(s0 * Math.exp(pad.ry * Math.abs(pad.ry) * 1.5 * dt), 1, 2500);
    const h = this.lookHeading(), speed = 1.8 * this.scale * (pad.held[10] ? 3 : 1);
    const fx = Math.cos(h), fz = Math.sin(h), fwd = -pad.ly, side = pad.lx, [x0, z0, x1, z1] = this.w.bounds;
    const x = clamp(this.head.x + (fx * fwd - fz * side) * speed * dt, x0, x1), z = clamp(this.head.z + (fz * fwd + fx * side) * speed * dt, z0, z1);
    this.setRig(wrapPi(this.heading + this.stickTurn(dt)), this.scale, x, z);
    this.head.x = x; this.head.z = z;
    // the city at hip height for a giant, the street under your feet at your own size
    const g = this.w.ground(x, z);
    this.groundY += (g - this.groundY) * (1 - Math.exp(-dt * 3));
    const table = TABLE * smoothstep(0.2, 1.2, Math.log10(this.scale));
    this.rig.position.y = this.groundY - table * this.scale;
    this.camera.far = Math.max(400, 45000 / this.scale);
  }

  // after the mode's controls ran: the rig where the walker, the car or the aircraft now is
  place(dt: number, mode: VrMode) {
    if (!this.on) return;
    const w = this.w, k = (r: number) => (dt > 0 ? 1 - Math.exp(-dt * r) : 1);
    let moving = 0;
    if (mode === 'walk') {
      const f = w.walker.feet, lift = clamp(1.55 - this.ref.y, 0, 1.2);   // seated: the eyes at standing height all the same
      this.rig.scale.setScalar(1);
      this.rig.rotation.set(0, -this.heading - Math.PI / 2, 0);
      const off = new THREE.Vector3(this.ref.x, 0, this.ref.z).applyAxisAngle(UP, this.rig.rotation.y);
      this.rig.position.set(f.x - off.x, f.y + lift, f.z - off.z);
      this.camera.far = 45000;
    } else if (mode === 'drive' || mode === 'fly') {
      const car = mode === 'drive';
      const pos = car ? w.car.pos : w.flyer.pos, hd = car ? w.car.heading : w.flyer.heading();
      const cam = car ? w.car.spec.cam : w.flyer.spec.cam;
      const back = (cam[0] || 1.8) * 0.85, up = (cam[1] || 0.5) * 0.9;
      this.follow += wrapPi(hd - this.follow) * k(car ? 3.5 : 2.5);
      this.followY += (pos.y - this.followY) * k(car ? 8 : 14);
      this.heading = wrapPi(this.follow + this.turn);
      this.rig.scale.setScalar(1);
      this.rig.rotation.set(0, -this.heading - Math.PI / 2, 0);
      const off = new THREE.Vector3(this.ref.x, 0, this.ref.z).applyAxisAngle(UP, this.rig.rotation.y);
      this.rig.position.set(pos.x - Math.cos(this.heading) * back - off.x, this.followY + up - this.ref.y, pos.z - Math.sin(this.heading) * back - off.z);
      this.camera.far = 45000;
      const speed = car ? Math.abs(w.car.speed) : w.flyer.vel.length();
      if (dt > 0) moving = Math.abs(speed - this.lastSpeed) / dt / 14;
      this.lastSpeed = speed;
    }
    // the vignette: closes as the world turns round you (not when you turn your own head) or lurches
    const yawRate = dt > 0 ? Math.abs(wrapPi(this.heading - this.lastYaw)) / dt : 0;
    this.lastYaw = this.heading;
    const want = settings.vignette && mode !== 'map' ? clamp(Math.max(smoothstep(0.12, 1.1, yawRate), smoothstep(0.3, 1.2, moving)), 0, 1) : 0;
    this.narrow += (want - this.narrow) * k(want > this.narrow ? 9 : 2.5);
    this.shade.visible = this.narrow > 0.02;
    (this.shade.material as THREE.ShaderMaterial).uniforms.uOpen.value = 1.5 - 0.95 * this.narrow;
    this.rig.updateMatrixWorld(true);
    this.board(mode);
  }

  // after the picture is drawn: where the head was in the world, for the tiles' level of detail and the weather
  sync() {
    if (!this.on) return;
    const xc = this.renderer.xr.getCamera(), e = this.eye;
    xc.matrixWorld.decompose(e.position, e.quaternion, e.scale);
    e.scale.setScalar(1);
    e.updateMatrixWorld(true);
    e.projectionMatrix.copy(xc.projectionMatrix);
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert();
    const p = xc.projectionMatrix.elements[5];
    if (p > 0.05) e.fov = (2 * Math.atan(1 / p) * 180) / Math.PI;
    const vp = xc.cameras[0]?.viewport;
    if (vp?.w) this.viewH = vp.w;
    if (this.mode !== 'map') this.head.copy(e.position);
    else this.head.y = e.position.y;
  }

  // the wrist's board, redrawn four times a second
  private board(mode: VrMode) {
    const now = performance.now(), b = this.wrist;
    if (now - b.t < 250 || !b.mesh.parent) return;
    b.t = now;
    const g = b.g, t = T(), W = 256;
    g.clearRect(0, 0, W, 352);
    g.fillStyle = 'rgba(22, 26, 30, 0.88)';
    g.beginPath(); g.roundRect(0, 0, W, 352, 22); g.fill();
    g.save();
    g.beginPath(); g.arc(W / 2, 112, 100, 0, Math.PI * 2); g.clip();
    g.drawImage(this.w.minimap, W / 2 - 100, 12, 200, 200);
    g.restore();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 26px system-ui, sans-serif';
    const name = { map: t.modeMap, walk: t.modeWalk, drive: t.modeDrive, fly: t.modeFly }[mode];
    const f = this.w.flyer;
    const value = mode === 'drive' ? `${Math.round(this.w.kmh())} ${t.kmh}` : mode === 'fly' ? `${Math.round(f.vel.length() * 3.6)} ${t.kmh} · ${Math.round(f.pos.y - this.w.ground(f.pos.x, f.pos.z))} m`
      : mode === 'map' ? `1 : ${Math.round(this.scale)}` : '';
    g.fillText(value ? `${name} · ${value}` : name, W / 2, 244, W - 16);
    g.font = '500 17px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.78)';
    const lines = mode === 'map' ? t.vrMap : mode === 'walk' ? t.vrWalk : mode === 'drive' ? t.vrDrive : t.vrFly;
    lines.split(' · ').slice(0, 4).forEach((l, i) => g.fillText(l, W / 2, 274 + i * 20, W - 16));
    b.tex.needsUpdate = true;
  }
}
