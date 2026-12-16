// Other people in the city: whoever walks, drives or flies is seen by the others near them, as a walker, their vehicle
// or their aircraft, and everybody is counted. This file is the viewer's side put together: the connection (link.ts),
// what this visitor tells the server (here), and the others drawn (peers.ts, avatars.ts). The server is
// multiplayer/server.ts, at the address the build was given (VITE_MULTIPLAYER_URL: MULTIPLAYER_URL in web.env);
// without one there is no multiplayer, and nothing connects anywhere. ?multiplayer=0 turns it off for a visit, the
// Settings' "Other people" for good.
//
// What is sent: where this visitor is in the voxel city, which way it faces and moves, and as what (protocol.ts).
// Nothing about the device or the person, and never the real place ui/locate.ts may know.
import * as THREE from 'three';
import { Link } from './link';
import { Peers } from './peers';
import { colourOf, keepTag, myTag, nameOf, randomTag } from './names';
import { ROSTER_EACH, ROSTER_HEAD } from './protocol';
import { FLAG, IDLE_MS, KINDS, SEND_MS, SEQ_SHIFT, STATE_LEN, WATCH, blank, encodeState, type NetKind, type State } from './protocol';

const env = import.meta.env;

// the server's address: wss://play.example.com (https:// is read as wss://); in development also ?multiplayer=ws://…
export function multiplayerUrl(qs: URLSearchParams): string | null {
  const q = qs.get('multiplayer');
  if (q !== null && ['0', 'false', 'off'].includes(q)) return null;
  const raw = env.DEV && q && /^wss?:\/\//.test(q) ? q : String(env.VITE_MULTIPLAYER_URL ?? '').trim();
  if (!raw) return null;
  const url = raw.replace(/^http/, 'ws');
  // a page served over https may only open wss:// (but for localhost)
  if (location.protocol === 'https:' && url.startsWith('ws://') && !/^ws:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) return null;
  return /^wss?:\/\//.test(url) ? url : null;
}

// what main.ts fills in each frame: this visitor now
export interface Me {
  kind: NetKind;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  aux: number;       // protocol AUX: the steering angle, the look up or down, or the throttle, already scaled
  brake: boolean; lights: boolean; low: boolean;
}

export class Multiplayer {
  readonly peers: Peers;
  online = 0;        // connected, this visitor among them; 0: not connected
  playing = 0;       // of them, out in the city
  onCount: ((online: number, playing: number) => void) | null = null;
  // everybody connected (id, names.ts's tag, protocol's kind), when the server answers `who()`
  onRoster: ((all: { id: number; tag: number; kind: number }[]) => void) | null = null;
  private readonly link: Link;
  private readonly buf = new ArrayBuffer(STATE_LEN);
  private readonly dv = new DataView(this.buf);
  private readonly s: State = blank();
  private readonly sent: State = blank();
  private readonly was = new THREE.Vector3();
  private sentAt = -1e9;
  private seq = 0;
  private on = false;
  tag = myTag();     // this visitor's nickname and colour (names.ts)

  constructor(url: string, scene: THREE.Scene, renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    this.peers = new Peers(scene, renderer, camera);
    this.link = new Link(url, {
      state: (dv, at) => this.peers.state(dv, at),
      leave: (id) => this.peers.leave(id),
      count: (online, playing) => this.count(online, playing),
      roster: (dv, n) => this.onRoster?.(Array.from({ length: n }, (_, i) => {
        const o = ROSTER_HEAD + ROSTER_EACH * i;
        return { id: dv.getUint16(o, true), tag: dv.getUint16(o + 2, true), kind: dv.getUint8(o + 4) };
      })),
      down: () => { this.peers.clear(); this.sentAt = -1e9; this.count(0, 0); },
    });
    // hidden: no frames, so no states; say so, rather than stand frozen in the street
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.sent.kind !== WATCH) { this.s.kind = WATCH; this.s.t = performance.now(); this.push(performance.now()); }
    });
  }

  get active() { return this.on; }
  get id() { return this.link.id; }
  who() { this.link.ask(); }
  get name() { return nameOf(this.tag); }
  get colour() { return colourOf(this.tag); }
  // another nickname and colour
  rename() { this.tag = keepTag(randomTag()); this.sentAt = Math.min(this.sentAt, performance.now() - IDLE_MS); }
  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (on) this.link.start(); else this.link.stop();
  }

  private count(online: number, playing: number) {
    this.online = online; this.playing = playing;
    this.onCount?.(online, playing);
  }

  private push(now: number) {
    encodeState(this.dv, this.s);
    this.link.send(this.buf);
    Object.assign(this.sent, this.s);
    this.sentAt = now;
  }

  // once a frame: this visitor told (30 times a second while anything changes, once a second otherwise), the others
  // placed for the picture. now: the frame's time (performance.now()'s clock); eye: where the picture is seen from
  frame(now: number, dt: number, me: Me, night: number, eye: THREE.Vector3) {
    if (!this.on) return;
    if (this.link.open) this.tell(now, dt, me);
    this.peers.update(now, dt, night, eye, me.kind === 'watch');   // over the map: a pin on each
  }

  private tell(now: number, dt: number, me: Me) {
    const s = this.s, o = this.sent, kind = KINDS.indexOf(me.kind);
    // a jump: further in a frame than the speed explains (a new place, a respawn, back on the road)
    if (kind !== WATCH && o.kind !== WATCH && me.pos.distanceTo(this.was) > me.vel.length() * dt * 3 + 3) this.seq = (this.seq + 1) & 15;
    this.was.copy(me.pos);
    s.kind = kind;
    s.flags = (me.brake ? FLAG.BRAKE : 0) | (me.lights ? FLAG.LIGHTS : 0) | (me.low ? FLAG.LOW : 0) | (this.seq << SEQ_SHIFT);
    s.aux = Math.round(me.aux);
    s.tag = this.tag;
    s.t = now;
    s.x = me.pos.x; s.y = me.pos.y; s.z = me.pos.z;
    s.qx = me.quat.x; s.qy = me.quat.y; s.qz = me.quat.z; s.qw = me.quat.w;
    s.vx = me.vel.x; s.vy = me.vel.y; s.vz = me.vel.z;
    const since = now - this.sentAt;
    if (kind === WATCH) {
      // watching the map: only where it looks, when that has moved on, so the server knows whose news to send
      if (o.kind !== WATCH || since > 60_000 || (since > 500 && Math.hypot(s.x - o.x, s.z - o.z) > 100)) this.push(now);
      return;
    }
    const same = kind === o.kind && s.flags === o.flags && s.aux === o.aux && s.tag === o.tag
      && Math.abs(s.x - o.x) < 1e-3 && Math.abs(s.y - o.y) < 1e-3 && Math.abs(s.z - o.z) < 1e-3
      && Math.abs(s.qx - o.qx) + Math.abs(s.qy - o.qy) + Math.abs(s.qz - o.qz) + Math.abs(s.qw - o.qw) < 2e-4
      && Math.abs(s.vx - o.vx) + Math.abs(s.vy - o.vy) + Math.abs(s.vz - o.vz) < 0.02;
    // (the frame nearest to the interval: at 60 frames a second every other one, at 35 every one, not every other)
    if (kind !== o.kind || since >= (same ? IDLE_MS : SEND_MS - Math.min(dt * 500, SEND_MS / 2))) this.push(now);
  }
}
