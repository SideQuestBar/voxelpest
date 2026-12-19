// VR (WebXR, immersive-vr): the same city and the same four modes in a headset.
//
// The page's own camera keeps being steered by the modes' controls as on a screen; the headset looks through a second
// camera inside a `rig`, and this file puts the rig where each mode wants the visitor:
// - map (vrmap.ts): a giant over the city, which lies round you like a model on a table. You take hold of it: a grip
//   held drags it along with the hand, both grips stretch and turn it, as two fingers do a map on a phone. Pointing
//   shows a ring on the ground and the places' names: a pull of the trigger goes there. The sticks move, turn and zoom.
// - walk: on your feet where the walker stands, walking the way you look; the right stick turns.
// - drive, fly: in the seat (controls/cabins.ts), fixed to the cabin as a driver is: the world tilts outside and the
//   dashboard holds still, which is what keeps it easy on the stomach. Or from behind, the horizon then always level.
//   The drone has no cabin: its view stays level and follows its heading. Pressing the right stick changes seats.
// Y opens the menu (ui/vrmenu.ts). The room's centre, and which way is ahead, are taken when a mode or a seat
// starts, and again from the menu, so leaning and looking about are your own.
// Comfort: turning in steps, a vignette that narrows the view while the world turns round you or speeds up (both in the
// settings), and the dark for the moment it takes to be somewhere else.
// The controllers stand in for a game controller (controls/input.ts: xrPad). On the left wrist: the minimap with its
// compass, the clock, the mode, the speed or the height, and which button does what. From behind, the dials hang low
// in front of you.
// Nothing here needs a headset to load: without WebXR `supported` stays false and no button shows.
import * as THREE from 'three';
import type { Car } from './controls/drive';
import type { Flyer } from './controls/fly';
import type { Input } from './controls/input';
import type { Walker } from './controls/walk';
import type { Label, V3, View } from './meta';
import type { Dash } from './ui/dash';
import { VrMenu, type VrMenuHost } from './ui/vrmenu';
import { settings } from './settings';
import { T } from './i18n';
import { clamp, smoothstep, wrapPi } from './util';
import { Giant, type Hand } from './vrmap';
import type { VrTune } from './vrtune';

export type VrMode = 'map' | 'walk' | 'drive' | 'fly';

export interface VrWorld {
  walker: Walker; car: Car; flyer: Flyer; dash: Dash;
  ground(x: number, z: number): number;                 // metres above the base
  bounds: [number, number, number, number];
  minimap: HTMLCanvasElement;
  labels: Label[];
  views: Record<string, View>;
  kmh(): number;
  clock(): string;
  land(x: number, z: number, heading: number): void;    // down to the street there, on foot
  menu: VrMenuHost;
  tune: VrTune;
  drawn(): string;                                      // what the last frame drew, for the wrist (setting vrStats)
}

const UP = new THREE.Vector3(0, 1, 0), BACK = -Math.PI / 2;   // a camera looks down its -z, headings count from +x
const SNAP = Math.PI / 6;

export class VR {
  supported = false;
  on = false;
  busy = false;              // somewhere else is being made ready: dark meanwhile
  readonly rig = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 45000);    // the headset's (three.js fills in the eyes)
  readonly eye = new THREE.PerspectiveCamera(90, 1, 0.1, 45000);       // where the head is in the world: for the tiles, the weather
  viewH = 1600;              // an eye's height in pixels
  reach = 0;                 // how far the tiles go (main.ts, vrtune.ts): the far plane follows, for depth precision
  private readonly perf = { n: 0, t: 0, worst: 0, fps: 0, ms: 0 };   // frames a second and the slowest, for the wrist
  private readonly frusta = [new THREE.Frustum(), new THREE.Frustum()];
  private readonly pm = new THREE.Matrix4();
  private readonly vm = new THREE.Matrix4();
  readonly menu: VrMenu;
  readonly giant: Giant;
  readonly hands: Hand[] = [];
  private follow = 0;        // from behind: the vehicle's heading, lagging
  private turn = 0;          // drive: the view turned from straight ahead
  private followY = 0;
  private mode: VrMode | null = null;
  private seat = false;      // in the seat, as last placed
  private armed = true;      // the right stick is back in the middle: the next push turns a step
  private readonly ref = new THREE.Vector3(0, 1.6, 0);   // the head's place in the room when the mode began
  private refYaw = 0;                                    // and the way it looked there
  private settle = 0;        // seconds in which those are still being taken: a session's first frames have no head
  private readonly head = new THREE.Vector3();           // in the world
  private lastYaw = 0;
  private lastSpeed = 0;
  private narrow = 0;
  private dark = 1;
  private leap: (() => void) | null = null;              // done once it is dark
  private handId = 1;                                    // the hand that points: the last whose trigger was pulled
  private latch = false;     // the trigger that closed the menu is still down
  private readonly shade: THREE.Mesh;
  private readonly front = new THREE.Group();            // in the room, in front of where you sit
  private readonly dials: Record<'speed' | 'board' | 'osd', THREE.Mesh>;
  private readonly note: { mesh: THREE.Mesh; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; until: number };
  private readonly wrist: { mesh: THREE.Mesh; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; t: number };
  private readonly stubs: THREE.Mesh[] = [];
  private session: XRSession | null = null;
  onChange: ((on: boolean) => void) | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer, scene: THREE.Scene, private readonly input: Input, private readonly w: VrWorld) {
    this.camera.near = w.tune.near;
    this.rig.add(this.camera);
    scene.add(this.rig);
    this.menu = new VrMenu(w.menu);
    this.rig.add(this.menu.mesh, this.front);
    // the vignette: a black sheet before the eyes with a hole in it
    const sm = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, uniforms: { uOpen: { value: 2 } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; uniform float uOpen; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(uOpen, uOpen + 0.22, length(vP) / 0.3)); }',
    });
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), sm);
    this.shade.position.z = -0.3;
    this.shade.renderOrder = 10;
    this.shade.frustumCulled = false;
    this.shade.visible = false;
    this.camera.add(this.shade);
    // the dials, from behind; the drone's OSD before the eyes
    const sheet = (map: THREE.Texture, width: number, ratio: number, x: number, y: number, z: number, tip: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(width, width / ratio), new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
      m.position.set(x, y, z);
      m.rotation.x = tip;
      m.renderOrder = 12;
      m.frustumCulled = false;
      m.visible = false;
      this.front.add(m);
      return m;
    };
    const d = w.dash;
    this.dials = { speed: sheet(d.speed.tex, 0.36, d.speed.w / d.speed.h, 0, -0.62, -1.15, -0.5), board: sheet(d.board.tex, 1.05, d.board.w / d.board.h, 0, -0.62, -1.2, -0.48),
      osd: sheet(d.osd.tex, 1.9, d.osd.w / d.osd.h, 0, 0, -2, 0) };
    // a line of text, low before you, for what the page says in its toasts
    const canvas = (cw: number, ch: number) => {
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      return { g: cv.getContext('2d')!, tex };
    };
    const n = canvas(1024, 96);
    this.note = { mesh: sheet(n.tex, 1.1, 1024 / 96, 0, -0.36, -1.5, -0.15), ...n, until: 0 };
    this.note.mesh.renderOrder = 18;
    // the wrist: a small board over the left controller
    const b = canvas(256, 384);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.165), new THREE.MeshBasicMaterial({ map: b.tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    board.renderOrder = 13;   // over the cabin's doors and knees
    board.position.set(0, 0.085, 0.035);
    board.rotation.x = -Math.PI / 4;
    board.frustumCulled = false;
    this.wrist = { mesh: board, ...b, t: 0 };
    // the hands: a stub where each controller is, the board on the left one, and the ray each points with
    const stub = new THREE.CylinderGeometry(0.018, 0.022, 0.11, 10).rotateX(-Math.PI / 2.6);
    const hand = new THREE.MeshBasicMaterial({ color: 0x2b3238, toneMapped: false });
    const beam = new THREE.CylinderGeometry(0.0016, 0.0028, 1, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    for (const i of [0, 1]) {
      const grip = renderer.xr.getControllerGrip(i), aim = renderer.xr.getController(i);
      const m = new THREE.Mesh(stub, hand);
      m.frustumCulled = false;
      grip.add(m);
      this.stubs.push(m);
      const ray = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ color: 0xffe7ad, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
      ray.renderOrder = 21;
      ray.frustumCulled = false;
      ray.visible = false;
      aim.add(ray);
      const h: Hand = { side: 'none', on: false, grip, aim, ray, trigger: false, squeeze: false };
      this.hands.push(h);
      aim.addEventListener('connected', (e) => {
        h.side = (e as unknown as { data?: XRInputSource }).data?.handedness ?? 'none';
        h.on = true;
        grip.visible = true;
        if (h.side === 'left') grip.add(board);
        if (h.side === 'right') this.handId = i;
      });
      aim.addEventListener('disconnected', () => { h.on = h.trigger = h.squeeze = false; grip.visible = ray.visible = false; });
      grip.visible = false;
      this.rig.add(grip, aim);
    }
    this.giant = new Giant(scene, this.rig, w);
    void navigator.xr?.isSessionSupported('immersive-vr').then((ok) => {
      this.supported = ok;
      if (ok) { renderer.xr.enabled = true; this.onChange?.(false); }
    }, () => {});
  }

  // map mode: metres of city to a metre of the room
  get scale() { return this.giant.scale; }

  // into the headset, over what the page looks at from where it does; must come from a click or a key (the browser
  // refuses otherwise): false if it didn't start
  async enter(pos: THREE.Vector3, target: THREE.Vector3) {
    if (this.on || !navigator.xr) return false;
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      this.renderer.xr.setReferenceSpaceType('local-floor');
      this.renderer.xr.setFoveation(1);   // the rim of the view at a lower resolution: a headset's chip needs it
      this.renderer.xr.setFramebufferScaleFactor(this.w.tune.scale);
      await this.renderer.xr.setSession(session);
      // a steady 72 rather than the headset's 90 or 120 the city can't keep up with
      const hz = this.w.tune.hz, s = session as XRSession & { supportedFrameRates?: Float32Array; updateTargetFrameRate?(r: number): Promise<void> };
      if (hz && s.supportedFrameRates?.includes(hz)) s.updateTargetFrameRate?.(hz).catch(() => {});
      this.session = session;
      this.input.xr = session;
      session.addEventListener('end', () => this.ended());
    } catch { return false; }
    this.on = true;
    this.mode = null;
    this.dark = 1;
    this.settle = 0.5;
    this.start = [pos.toArray() as V3, target.toArray() as V3];
    this.head.copy(pos);
    this.onChange?.(true);
    return true;
  }
  private start: [V3, V3] | null = null;

  exit() { void this.session?.end().catch(() => {}); }

  private ended() {
    this.on = false;
    this.session = null;
    this.input.xr = null;
    this.menu.close();
    this.giant.hide();
    this.shade.visible = false;
    this.rig.position.set(0, 0, 0); this.rig.rotation.set(0, 0, 0); this.rig.scale.setScalar(1);
    this.onChange?.(false);
  }

  // where you are and which way you look, for a change of mode
  where() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.eye.quaternion);
    return { x: this.head.x, z: this.head.z, heading: Math.hypot(f.x, f.z) > 0.05 ? Math.atan2(f.z, f.x) : 0 };
  }

  // a place of the page's camera, in map mode: there after a moment's dark, the city as far below as it was for it
  view(pos: V3, target: V3) { this.leapTo(() => this.giant.view(pos, target, this.ref, this.refYaw)); }

  // in the dark, so that nobody sees the world jump
  leapTo(f: () => void) { this.leap = f; }

  // something said, for two seconds (null: no more)
  say(text: string | null, secs = 2.2) {
    const n = this.note;
    if (!text) { n.until = 0; return; }
    n.until = performance.now() + secs * 1000;
    const g = n.g;
    g.clearRect(0, 0, 1024, 96);
    g.font = '600 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = Math.min(g.measureText(text).width + 60, 1020);
    g.fillStyle = 'rgba(22, 26, 30, .9)'; g.beginPath(); g.roundRect(512 - tw / 2, 10, tw, 76, 38); g.fill();
    g.fillStyle = '#fff'; g.fillText(text, 512, 50, 960);
    n.tex.needsUpdate = true;
  }

  // here is the room's middle now, and this way is ahead
  recentre() {
    this.ref.copy(this.camera.position);
    if (this.ref.y < 0.4) this.ref.set(0, 1.6, 0);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    if (Math.hypot(f.x, f.z) > 0.05) this.refYaw = Math.atan2(-f.x, -f.z);
    this.front.position.copy(this.ref);
    this.front.rotation.y = this.refYaw;
    this.turn = 0;
  }

  // the rig's turn that has the room's ahead look along a heading
  private facing(heading: number) { return -heading + BACK - this.refYaw; }

  private lookHeading() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).applyAxisAngle(UP, this.rig.rotation.y);
    return Math.hypot(f.x, f.z) > 0.05 ? Math.atan2(f.z, f.x) : -this.rig.rotation.y + BACK;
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

  toggleMenu() {
    if (this.menu.open) { this.menu.close(); return; }
    this.giant.letGo();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.menu.show(this.camera.position, Math.hypot(f.x, f.z) > 0.05 ? Math.atan2(-f.x, -f.z) : this.refYaw);
  }

  // before the mode's controls run: what they should hear from the controllers
  steer(dt: number, mode: VrMode) {
    if (!this.on) return;
    const pad = this.input.pad, now = performance.now();
    this.rig.updateMatrixWorld(true);
    for (const h of this.hands) {
      const src = [...(this.session?.inputSources ?? [])].find((s) => s.handedness === h.side && s.gamepad), was = h.trigger;
      h.trigger = !!src && (src.gamepad!.buttons[0]?.value ?? 0) > (was ? 0.35 : 0.6);
      h.squeeze = !!src && (src.gamepad!.buttons[1]?.value ?? 0) > (h.squeeze ? 0.35 : 0.6);
      if (h.trigger && !was && !this.menu.open) this.handId = this.hands.indexOf(h);
      h.ray.visible = false;
    }
    if (this.settle > 0) { this.settle -= dt; this.recentre(); if (mode === this.mode && mode === 'map' && this.start) this.giant.view(...this.start, this.ref, this.refYaw); }
    else this.start = null;
    if (mode !== this.mode) this.begin(mode);
    if (this.menu.open) { this.point(now, dt); this.latch = true; this.input.mute(); return; }
    // the trigger that chose something is no gas
    if (this.latch) { if (this.hands.some((h) => h.trigger)) { pad.lt = pad.rt = 0; } else this.latch = false; }
    if (mode === 'walk') {
      this.rig.rotation.y -= this.stickTurn(dt);
      this.w.walker.yaw = this.lookHeading();
      pad.rx = 0; pad.ry = 0;
    } else if (mode === 'drive') {
      this.turn = wrapPi(this.turn + this.stickTurn(dt));
      pad.rx = 0; pad.ry = 0;
    } else if (mode === 'map' && !this.leap) {
      const spot = this.giant.update(dt, this.camera, this.hands, this.handId, pad, this.stickTurn(dt), this.lookHeading(), this.latch);
      this.head.set(this.eye.position.x, this.eye.position.y, this.eye.position.z);
      if (spot?.view) { const v = this.w.views[spot.view]; if (v) this.view(v.pos, v.target); }
      if (this.input.pressed(0) && this.giant.aimed) this.w.land(this.giant.aimed.x, this.giant.aimed.z, this.lookHeading());
      if (this.input.pressed(1)) { const v = this.w.views.overview; if (v) this.view(v.pos, v.target); }
      // in the room's metres: as far as the tiles reach, else the whole map from anywhere over it
      this.camera.far = this.reach > 0 ? Math.max(5, (this.reach * 1.2) / this.scale) : Math.max(400, 20000 / this.scale);
    }
  }

  // the menu: whichever hand points at it
  private point(now: number, dt: number) {
    const o = new THREE.Vector3(), d = new THREE.Vector3(), order = [this.handId, 1 - this.handId];
    for (const i of order) {
      const h = this.hands[i];
      if (!h.on) continue;
      o.copy(h.aim.position); d.set(0, 0, -1).applyQuaternion(h.aim.quaternion);
      const t = this.menu.aim(o, d);
      if (t === null) continue;
      this.handId = i;
      h.ray.visible = true;
      h.ray.scale.set(1, 1, t);
      this.menu.update(now, dt, true, h.trigger, this.input.pad.rx, this.input.pad.ry);
      return;
    }
    const h = this.hands[this.handId];
    if (h?.on) { h.ray.visible = true; h.ray.scale.set(1, 1, 1.5); }
    this.menu.update(now, dt, false, !!h?.trigger, this.input.pad.rx, this.input.pad.ry);
  }

  private begin(mode: VrMode) {
    const was = this.mode;
    this.mode = mode;
    if (was !== null) this.recentre();
    this.dark = 1;
    this.narrow = 0;
    if (mode === 'map') {
      if (this.start && !was) this.giant.view(...this.start, this.ref, this.refYaw);
      else {
        // up from where you were: a giant over that spot, seen from a little behind it
        const { x, z, heading } = this.where(), g = this.w.ground(x, z);
        this.giant.view([x - Math.cos(heading) * 150, g + 120, z - Math.sin(heading) * 150], [x, g, z], this.ref, this.refYaw);
      }
      return;
    }
    this.giant.hide();
    this.rig.scale.setScalar(1);
    if (mode === 'walk') this.rig.rotation.set(0, this.facing(this.w.walker.yaw), 0);
    this.follow = mode === 'drive' ? this.w.car.heading : this.w.flyer.heading();
    this.followY = mode === 'drive' ? this.w.car.pos.y : this.w.flyer.pos.y;
    this.seat = mode === 'drive' ? this.w.car.first : this.w.flyer.first;
  }

  // after the mode's controls ran: the rig where the walker, the car or the aircraft now is
  place(dt: number, mode: VrMode) {
    if (!this.on) return;
    const w = this.w, rig = this.rig, k = (r: number) => (dt > 0 ? 1 - Math.exp(-dt * r) : 1);
    let moving = 0, yaw = 0, dial: keyof VR['dials'] | null = null;
    if (mode === 'walk') {
      const f = w.walker.feet, lift = clamp(1.55 - this.ref.y, 0, 1.2);   // seated: the eyes at standing height all the same
      rig.scale.setScalar(1);
      rig.rotation.set(0, rig.rotation.y, 0);
      const off = new THREE.Vector3(this.ref.x, 0, this.ref.z).applyAxisAngle(UP, rig.rotation.y);
      rig.position.set(f.x - off.x, f.y + lift, f.z - off.z);
      yaw = -rig.rotation.y;
    } else if (mode === 'drive' || mode === 'fly') {
      const car = mode === 'drive', v = car ? w.car : w.flyer, pos = v.pos, hd = car ? w.car.heading : w.flyer.heading();
      const drone = !car && w.flyer.kind === 'drone';
      if (v.first !== this.seat) { this.seat = v.first; this.recentre(); this.dark = 1; }
      rig.scale.setScalar(1);
      const level = !v.first || drone;
      // from behind (and for the drone) a heading that follows with a lag, and no more than that
      this.follow += wrapPi(hd - this.follow) * k(drone && v.first ? 7 : car ? 3.5 : 2.5);
      this.followY += (pos.y - this.followY) * k(car ? 8 : 14);
      if (level) {
        yaw = wrapPi(this.follow + this.turn);
        rig.quaternion.setFromAxisAngle(UP, this.facing(yaw));
        const [back, up] = v.spec.cam, d = v.first ? 0 : back * 0.85, over = v.first ? 0.05 : up * 0.9;
        const at = this.ref.clone().applyQuaternion(rig.quaternion);
        rig.position.set(pos.x - Math.cos(yaw) * d - at.x, (v.first ? pos.y : this.followY) + over - at.y, pos.z - Math.sin(yaw) * d - at.z);
        dial = car ? 'speed' : drone ? 'osd' : 'board';
      } else {
        // in the seat: the head's place in the room is the driver's in the cabin, and the room goes with the cabin
        const q = new THREE.Quaternion().setFromAxisAngle(UP, -this.turn + BACK - this.refYaw);
        rig.quaternion.copy(v.frame.quat).multiply(q);
        rig.position.copy(v.cabin.eye).applyQuaternion(v.frame.quat).add(v.frame.pos).sub(this.ref.clone().applyQuaternion(rig.quaternion));
        yaw = hd + this.turn;
      }
      const speed = car ? Math.abs(w.car.speed) : w.flyer.vel.length();
      if (dt > 0) moving = Math.abs(speed - this.lastSpeed) / dt / 14;
      this.lastSpeed = speed;
    }
    if (mode !== 'map') this.camera.far = this.reach > 0 ? this.reach * 1.2 : 45000;
    // frames a second and the slowest frame, over half-second spans
    const pf = this.perf;
    pf.n++; pf.t += dt; pf.worst = Math.max(pf.worst, dt);
    if (pf.t >= 0.5) { pf.fps = pf.n / pf.t; pf.ms = pf.worst * 1000; pf.n = 0; pf.t = 0; pf.worst = 0; }
    for (const [key, m] of Object.entries(this.dials)) m.visible = key === dial && !this.menu.open && (key !== 'board' || settings.instruments !== 'off') && (key !== 'speed' || settings.speed);
    // in a seat the hands are on the wheel already
    for (const m of this.stubs) m.visible = this.menu.open || dial !== null || mode === 'map' || mode === 'walk';
    this.note.mesh.visible = performance.now() < this.note.until;
    // the vignette: closes as the world turns round you (not when you turn your own head) or lurches; in a seat the
    // cabin does most of that work, and it may stay wider
    const yawRate = dt > 0 ? Math.abs(wrapPi(yaw - this.lastYaw)) / dt : 0;
    this.lastYaw = yaw;
    const seat = (mode === 'drive' || mode === 'fly') && this.seat ? 0.6 : 1;
    const want = !settings.vignette ? 0 : mode === 'map' ? this.giant.rush * 0.6 : clamp(Math.max(smoothstep(0.12, 1.1, yawRate), smoothstep(0.3, 1.2, moving)), 0, 1) * seat;
    this.narrow += (want - this.narrow) * k(want > this.narrow ? 9 : 2.5);
    // dark on the way to somewhere else
    const out = this.busy || !!this.leap || this.settle > 0.1;
    this.dark = clamp(this.dark + (out ? dt * 7 : -dt * 3.5), 0, 1);
    if (this.dark >= 1 && this.leap) { const f = this.leap; this.leap = null; f(); }
    this.shade.visible = this.narrow > 0.02 || this.dark > 0;
    (this.shade.material as THREE.ShaderMaterial).uniforms.uOpen.value = THREE.MathUtils.lerp(1.5 - 0.95 * this.narrow, -0.3, smoothstep(0, 1, this.dark));
    rig.updateMatrixWorld(true);
    this.board(mode);
  }

  // each eye's frustum as it was in the last frame, a little wider (the head turns meanwhile), for culling the tiles
  // ourselves (tiles.ts, cullTo); null before the first frame
  eyeFrusta(): THREE.Frustum[] | null {
    const cams = this.renderer.xr.getCamera().cameras;
    if (cams.length < 2) return null;
    for (let i = 0; i < 2; i++) {
      const c = cams[i];
      this.pm.copy(c.projectionMatrix);
      const e = this.pm.elements;
      e[0] *= 0.85; e[5] *= 0.85;   // about 10 degrees wider
      this.frusta[i].setFromProjectionMatrix(this.pm.multiply(this.vm.copy(c.matrixWorld).invert()));
    }
    return this.frusta;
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
    this.head.copy(e.position);
  }

  // the wrist's board, redrawn four times a second
  private board(mode: VrMode) {
    const now = performance.now(), b = this.wrist;
    if (now - b.t < 250 || !b.mesh.parent) return;
    b.t = now;
    const g = b.g, t = T(), W = 256;
    g.clearRect(0, 0, W, 384);
    g.fillStyle = 'rgba(22, 26, 30, 0.9)';
    g.beginPath(); g.roundRect(0, 0, W, 384, 22); g.fill();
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
    g.fillText(value ? `${name} · ${value}` : name, W / 2, 240, W - 16);
    g.font = '600 20px system-ui, sans-serif'; g.fillStyle = '#ffc948';
    g.fillText(this.w.clock(), W / 2, 268, W - 16);
    g.font = '500 17px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.8)';
    const lines = mode === 'map' ? t.vrMap : mode === 'walk' ? t.vrWalk : mode === 'drive' ? t.vrDrive : t.vrFly;
    lines.split(' · ').slice(0, settings.vrStats ? 3 : 5).forEach((l, i) => g.fillText(l, W / 2, 294 + i * 19, W - 16));
    if (settings.vrStats) {
      const pf = this.perf;
      g.font = '600 17px ui-monospace, monospace';
      g.fillStyle = pf.fps >= 68 ? '#8fe388' : pf.fps >= 50 ? '#ffc948' : '#ff7a6b';
      g.fillText(`${pf.fps.toFixed(0)} fps · worst ${pf.ms.toFixed(0)} ms`, W / 2, 354, W - 16);
      g.fillStyle = 'rgba(255,255,255,.8)';
      g.fillText(this.w.drawn(), W / 2, 373, W - 16);
    }
    b.tex.needsUpdate = true;
  }
}
