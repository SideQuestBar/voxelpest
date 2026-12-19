// Budapest in voxels, together: the server that lets the viewer's visitors see each other, and counts them.
//
// A relay, as thin as it can be. Every visitor sends its state (web/src/net/protocol.ts: 36 bytes, 30 times a second
// while it moves) and the server passes it on at once, untouched but for the sender's id at the end: it doesn't wait
// for a tick, so it adds no delay of its own, and it never reads the clock in a state, which is the sender's. The city
// is cut into squares of 1024 m; a visitor is sent the news of its own square and the eight round it (Bun's native
// publish / subscribe, a topic per square), so the traffic follows how many people are near, not how many are online.
// Whoever comes near is first sent where everybody there last was. Whoever watches the map (no body of their own) also
// hears of everybody on it, however far, five times a second each: enough to see them move from above, and the traffic
// to the many who only watch stays a sixth of a neighbour's. Nothing is stored, nothing is logged about anyone.
//
//   bun multiplayer/server.ts                 ws://localhost:8787, and GET /status -> {"online":3,"playing":2}
//
// Settings, from the environment (multiplayer/multiplayer.env.example): PORT, HOST, ALLOWED_ORIGINS, MAX_CLIENTS,
// MAX_PER_IP, TRUST_PROXY, TLS_CERT + TLS_KEY (else plain ws://, for a proxy that does the TLS).
import type { ServerWebSocket } from 'bun';
import { CELL, CELL_OFF, CELLS, COUNT_LEN, FAR_MS, HELLO_LEN, HYST, LEAVE_LEN, MSG, KINDS, RELAY_LEN, ROSTER_EACH, ROSTER_HEAD, SEQ_SHIFT, STATE_LEN, VERSION, WATCH, WHO_LEN, cellOf } from '../web/src/net/protocol';

const env = process.env;
const PORT = +(env.PORT ?? 8787), HOST = env.HOST ?? '0.0.0.0';
const MAX_CLIENTS = Math.min(+(env.MAX_CLIENTS ?? 2000), 65000), MAX_PER_IP = +(env.MAX_PER_IP ?? 12);
const TRUST_PROXY = ['1', 'true', 'yes'].includes((env.TRUST_PROXY ?? '').toLowerCase());
// the pages allowed to connect, by origin (https://map.example.com, comma-separated); empty or *: any
const ORIGINS = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter((s) => s && s !== '*');
// a visitor sends 30 states a second; twice that is let through, the rest dropped, and three such seconds end it
const MAX_RATE = 64, STRIKES = 3;

interface Client {
  id: number;
  ip: string;
  kind: number;              // protocol KINDS; 0: watching the map (no body)
  cx: number; cz: number;    // its square, -1 before its first state
  state: Uint8Array | null;  // its last state as relayed, for whoever comes near
  far: number;               // when its state last went to the map's watchers, and whether it is one of them
  watching: boolean;
  tag: number;               // its nickname and colour (the viewer's names.ts), -1 before its first state
  asked: number;             // when it last asked who is here
  n: number; sec: number; strikes: number;   // messages this second
}
type Socket = ServerWebSocket<Client>;

const ALL = 'all', FAR = 'far';
const topics = Array.from({ length: CELLS * CELLS }, (_, i) => `c${i}`);
const cells: Set<Socket>[] = Array.from({ length: CELLS * CELLS }, () => new Set());   // who stands in each square
const bodies = new Set<Socket>();   // whoever is out in the city
const everyone = new Set<Socket>();
const free: number[] = [];
let nextId = 1, online = 0, playing = 0, counted = '';
const perIp = new Map<string, number>();

const u16 = (type: number, len: number, a: number, b = 0) => {
  const m = new Uint8Array(len), dv = new DataView(m.buffer);
  m[0] = type;
  dv.setUint16(2, a, true);
  if (len >= 6) dv.setUint16(4, b, true);
  return m;
};
const hello = (id: number) => {
  const m = new Uint8Array(HELLO_LEN), dv = new DataView(m.buffer);
  m[0] = MSG.HELLO; m[1] = VERSION;
  dv.setUint16(2, id, true); dv.setUint16(4, online, true); dv.setUint16(6, playing, true);
  return m;
};

// the squares a visitor hears: its own and the eight round it
function* around(cx: number, cz: number) {
  for (let z = Math.max(cz - 1, 0); z <= Math.min(cz + 1, CELLS - 1); z++) {
    for (let x = Math.max(cx - 1, 0); x <= Math.min(cx + 1, CELLS - 1); x++) yield z * CELLS + x;
  }
}

// into the square of (x, z), once it is HYST past the old one's edge: the topics follow, and the newly heard squares'
// people are sent as they last were
function move(ws: Socket, x: number, z: number) {
  const c = ws.data;
  if (c.cx >= 0) {
    const ox = (c.cx - CELL_OFF) * CELL, oz = (c.cz - CELL_OFF) * CELL;
    if (x > ox - HYST && x < ox + CELL + HYST && z > oz - HYST && z < oz + CELL + HYST) return;
  }
  const nx = cellOf(x), nz = cellOf(z);
  if (nx === c.cx && nz === c.cz) return;
  const old = new Set(c.cx >= 0 ? around(c.cx, c.cz) : []);
  const now = new Set(around(nx, nz));
  if (c.cx >= 0) cells[c.cz * CELLS + c.cx].delete(ws);
  for (const i of old) if (!now.has(i)) ws.unsubscribe(topics[i]);
  for (const i of now) {
    if (old.has(i)) continue;
    ws.subscribe(topics[i]);
    for (const other of cells[i]) if (other !== ws && other.data.state) ws.send(other.data.state);
  }
  c.cx = nx; c.cz = nz;
  cells[nz * CELLS + nx].add(ws);
}

function gone(c: Client, publish: (topic: string, m: Uint8Array) => unknown) {
  if (c.kind === WATCH) return;
  c.kind = WATCH;
  c.state = null;
  playing--;
  const m = u16(MSG.LEAVE, LEAVE_LEN, c.id);
  if (c.cx >= 0) publish(topics[c.cz * CELLS + c.cx], m);
  publish(FAR, m);
}

// watching the map: everybody on it, as they last were, then their news as it is thinned for the watchers
function watch(ws: Socket, on: boolean) {
  const c = ws.data;
  if (c.watching === on) return;
  c.watching = on;
  if (!on) { ws.unsubscribe(FAR); return; }
  ws.subscribe(FAR);
  for (const other of bodies) if (other !== ws && other.data.state) ws.send(other.data.state);
}

function roster() {
  const m = new Uint8Array(ROSTER_HEAD + ROSTER_EACH * everyone.size), dv = new DataView(m.buffer);
  let n = 0;
  for (const { data: c } of everyone) {
    if (c.tag < 0) continue;
    const o = ROSTER_HEAD + ROSTER_EACH * n++;
    dv.setUint16(o, c.id, true); dv.setUint16(o + 2, c.tag, true); m[o + 4] = c.kind;
  }
  m[0] = MSG.ROSTER;
  dv.setUint16(2, n, true);
  return m.subarray(0, ROSTER_HEAD + ROSTER_EACH * n);
}

function addressOf(req: Request, direct: string | undefined) {
  if (TRUST_PROXY) {
    const h = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0];
    if (h) return h.trim();
  }
  return direct ?? '';
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const tls = env.TLS_CERT && env.TLS_KEY ? { cert: Bun.file(env.TLS_CERT), key: Bun.file(env.TLS_KEY) } : undefined;

const server = Bun.serve<Client>({
  port: PORT,
  hostname: HOST,
  tls,
  fetch(req, srv) {
    const url = new URL(req.url);
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      if (url.pathname === '/status') return Response.json({ online, playing, max: MAX_CLIENTS }, { headers: cors });
      if (url.pathname === '/') return new Response('Budapest in voxels: multiplayer\n', { headers: cors });
      return new Response('not found\n', { status: 404 });
    }
    const origin = (req.headers.get('origin') ?? '').replace(/\/+$/, '');
    if (ORIGINS.length && !ORIGINS.includes(origin)) return new Response('origin not allowed\n', { status: 403 });
    if (online >= MAX_CLIENTS) return new Response('full\n', { status: 503 });
    const ip = addressOf(req, srv.requestIP(req)?.address);
    if ((perIp.get(ip) ?? 0) >= MAX_PER_IP) return new Response('too many connections\n', { status: 429 });
    const data: Client = { id: 0, ip, kind: WATCH, cx: -1, cz: -1, state: null, far: 0, watching: false, tag: -1, asked: -1e9, n: 0, sec: 0, strikes: 0 };
    return srv.upgrade(req, { data }) ? undefined : new Response('upgrade failed\n', { status: 400 });
  },
  websocket: {
    maxPayloadLength: 64,
    // a dead connection goes after this long without an answer to Bun's pings
    idleTimeout: 30,
    sendPings: true,
    perMessageDeflate: false,
    publishToSelf: false,
    // a visitor that can't keep up (a train in a tunnel) is let go rather than fed a growing queue of old news: it
    // connects again and starts from now
    backpressureLimit: 96 * 1024,
    closeOnBackpressureLimit: true,
    open(ws) {
      const c = ws.data;
      c.id = free.pop() ?? nextId++;
      online++;
      perIp.set(c.ip, (perIp.get(c.ip) ?? 0) + 1);
      ws.subscribe(ALL);
      everyone.add(ws);
      ws.send(hello(c.id));
    },
    message(ws, msg) {
      const c = ws.data;
      if (typeof msg === 'string') return;
      const who = msg.byteLength === WHO_LEN && msg[0] === MSG.WHO;
      if (!who && (msg.byteLength !== STATE_LEN || msg[0] !== MSG.STATE)) return;
      const sec = Math.floor(performance.now() / 1000);
      if (sec !== c.sec) {
        if (c.n > MAX_RATE) { if (++c.strikes >= STRIKES) { ws.close(1008, 'too fast'); return; } } else c.strikes = 0;
        c.sec = sec; c.n = 0;
      }
      if (++c.n > MAX_RATE) return;
      if (who) {
        // who is here, once a second at most: everybody who has said who they are
        const at = performance.now();
        if (at - c.asked < 1000) return;
        c.asked = at;
        ws.send(roster());
        return;
      }
      const kind = msg[1];
      if (kind >= KINDS.length) return;
      const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
      const x = dv.getFloat32(8, true), y = dv.getFloat32(12, true), z = dv.getFloat32(16, true);
      if (!(Math.abs(x) < 1e5 && Math.abs(y) < 1e5 && Math.abs(z) < 1e5)) return;   // (NaN fails too)
      move(ws, x, z);
      c.tag = msg[34] | (msg[35] << 8);
      if (kind === WATCH) { bodies.delete(ws); gone(c, (t, m) => ws.publish(t, m)); watch(ws, true); return; }
      watch(ws, false);
      if (c.kind === WATCH) { playing++; bodies.add(ws); }
      const out = (c.state ??= new Uint8Array(RELAY_LEN));
      // to the map's watchers at once when it is news (another body, a jump to another place), else now and then
      const now = performance.now();
      const news = kind !== c.kind || msg[2] >> SEQ_SHIFT !== out[2] >> SEQ_SHIFT;
      c.kind = kind;
      out.set(msg);
      out[STATE_LEN] = c.id & 255; out[STATE_LEN + 1] = c.id >> 8;
      ws.publish(topics[c.cz * CELLS + c.cx], out);
      if (news || now - c.far >= FAR_MS - 8) { c.far = now; ws.publish(FAR, out); }
    },
    close(ws) {
      const c = ws.data;
      bodies.delete(ws);
      everyone.delete(ws);
      gone(c, (t, m) => server.publish(t, m));
      if (c.cx >= 0) cells[c.cz * CELLS + c.cx].delete(ws);
      online--;
      const n = (perIp.get(c.ip) ?? 1) - 1;
      if (n > 0) perIp.set(c.ip, n); else perIp.delete(c.ip);
      // the id rests a while before it is given out again: its last LEAVE must be old news by then
      const id = c.id;
      setTimeout(() => free.push(id), 10_000);
    },
    // a handler that throws costs that one visitor its connection (it comes back), not everybody theirs: without this
    // the error would be uncaught and end the process
    error(err, ws) {
      console.error(`multiplayer: ${err?.message ?? err}`);
      ws.close(1011, 'server error');
    },
  },
});

// how many are here, told to everybody when it changes, once a second at most
setInterval(() => {
  const key = `${online}/${playing}`;
  if (key === counted) return;
  counted = key;
  server.publish(ALL, u16(MSG.COUNT, COUNT_LEN, online, playing));
}, 1000);

console.log(`multiplayer: ${tls ? 'wss' : 'ws'}://${server.hostname}:${server.port}` + (ORIGINS.length ? `, for ${ORIGINS.join(', ')}` : ', for any origin'));
// on the way down every visitor is told 1001 (going away), and the viewer reconnects; stop() resolves once all are closed
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void server.stop(true).finally(() => process.exit(0)); });
