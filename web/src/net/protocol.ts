// The wire format between the viewer and the multiplayer server (multiplayer/server.ts, which imports this file):
// small binary WebSocket messages, little-endian. No chat, no accounts, no text: a place in the voxel city, which way
// it faces, how fast it moves, what it is (a walker, a vehicle, an aircraft) and a tag: the numbers of a nickname's two
// words and of a colour (net/names.ts).
//
//   viewer -> server   STATE  36 bytes  u8 type, u8 kind, u8 flags, i8 aux, u32 t, f32 x y z, i16 quaternion × 4,
//                                       i16 velocity × 3, u16 tag
//   server -> viewer   HELLO   8 bytes  u8 type, u8 version, u16 id, u16 online, u16 playing
//                      STATE  38 bytes  the sender's 36 bytes as they came, then u16 id
//                      LEAVE   4 bytes  u8 type, u8 0, u16 id
//                      COUNT   6 bytes  u8 type, u8 0, u16 online, u16 playing
//   viewer -> server   WHO     2 bytes  u8 type, u8 0: who is here? (the list behind the bar's chip, ui/players.ts)
//   server -> viewer   ROSTER  4 + 5 n  u8 type, u8 0, u16 n, then u16 id, u16 tag, u8 kind of everybody connected
//                                       who has said anything yet, the asker among them
//
// t is the sender's own clock in milliseconds (performance.now(), wrapping at 2^32) at the moment the state was true:
// receivers place states on their own clock from it (net/peers.ts), so the network's uneven delays don't show.
// kind 0 (watching the map) has no body: x and z are what the map looks at, and only say whose news to send.
export const VERSION = 2;
export const MSG = { HELLO: 0, STATE: 1, LEAVE: 2, COUNT: 3, WHO: 4, ROSTER: 5 } as const;
export const STATE_LEN = 36, RELAY_LEN = 38, HELLO_LEN = 8, LEAVE_LEN = 4, COUNT_LEN = 6, WHO_LEN = 2, ROSTER_HEAD = 4, ROSTER_EACH = 5;

// what a visitor is, by number on the wire: never reorder, only add at the end
export const KINDS = ['watch', 'walk', 'taxi', 'trabant', 'police', 'super', 'bubi', 'bus', 'drone', 'plane', 'heli', 'jet'] as const;
export type NetKind = (typeof KINDS)[number];
export const WATCH = 0, WALK = 1;

// flags: braking (vehicles), the police car's lights, LOW (an aircraft's wheels down, a walker swimming); the high four
// bits count the sender's jumps (a new place, a respawn), which receivers don't glide across
export const FLAG = { BRAKE: 1, LIGHTS: 2, LOW: 4 } as const;
export const SEQ_SHIFT = 4;

// aux, a signed byte: a vehicle's steering angle (radians × 100), a walker's look up or down (radians × 80), an
// aircraft's throttle (× 127)
export const AUX = { steer: 100, pitch: 80, power: 127 } as const;

// States go out this often while something changes, and once a second while nothing does; a visitor not heard of for
// GONE_MS is gone
export const SEND_MS = 1000 / 30, IDLE_MS = 1000, GONE_MS = 3500;
// whoever watches the map hears of everybody on it, wherever they are, but only this often (the server thins it)
export const FAR_MS = 200;

// The server sends a visitor the news of the CELL-metre squares round theirs (3 × 3 of them): nobody receives the
// whole city's traffic. HYST: how far past a square's edge before it counts as left (no flapping along an edge)
export const CELL = 1024, HYST = 64, CELLS = 32, CELL_OFF = 8;
export const cellOf = (v: number) => Math.min(CELLS - 1, Math.max(0, Math.floor(v / CELL) + CELL_OFF));

export interface State {
  kind: number; flags: number; aux: number;
  t: number;                                  // ms, the sender's clock (u32)
  x: number; y: number; z: number;            // metres on the grid (three.js axes: y up)
  qx: number; qy: number; qz: number; qw: number;
  vx: number; vy: number; vz: number;         // m/s
  tag: number;                                // who: net/names.ts (u16)
}

export const blank = (): State => ({ kind: 0, flags: 0, aux: 0, t: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, tag: 0 });

const i16 = (v: number, k: number) => Math.max(-32767, Math.min(32767, Math.round(v * k)));
const Q = 32767, V = 100;

export function encodeState(dv: DataView, s: State) {
  dv.setUint8(0, MSG.STATE);
  dv.setUint8(1, s.kind);
  dv.setUint8(2, s.flags);
  dv.setInt8(3, Math.max(-127, Math.min(127, Math.round(s.aux))));
  dv.setUint32(4, s.t >>> 0, true);
  dv.setFloat32(8, s.x, true); dv.setFloat32(12, s.y, true); dv.setFloat32(16, s.z, true);
  dv.setInt16(20, i16(s.qx, Q), true); dv.setInt16(22, i16(s.qy, Q), true); dv.setInt16(24, i16(s.qz, Q), true); dv.setInt16(26, i16(s.qw, Q), true);
  dv.setInt16(28, i16(s.vx, V), true); dv.setInt16(30, i16(s.vy, V), true); dv.setInt16(32, i16(s.vz, V), true);
  dv.setUint16(34, s.tag & 65535, true);
}

// a STATE as sent (36 bytes) or as relayed (38: returns the sender's id; 0 otherwise)
export function decodeState(dv: DataView, s: State) {
  s.kind = dv.getUint8(1);
  s.flags = dv.getUint8(2);
  s.aux = dv.getInt8(3);
  s.t = dv.getUint32(4, true);
  s.x = dv.getFloat32(8, true); s.y = dv.getFloat32(12, true); s.z = dv.getFloat32(16, true);
  s.qx = dv.getInt16(20, true) / Q; s.qy = dv.getInt16(22, true) / Q; s.qz = dv.getInt16(24, true) / Q; s.qw = dv.getInt16(26, true) / Q;
  s.vx = dv.getInt16(28, true) / V; s.vy = dv.getInt16(30, true) / V; s.vz = dv.getInt16(32, true) / V;
  s.tag = dv.getUint16(34, true);
  return dv.byteLength >= RELAY_LEN ? dv.getUint16(STATE_LEN, true) : 0;
}
