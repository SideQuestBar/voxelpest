// The relay against real WebSockets: a server on a spare port, a few visitors.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { MSG, RELAY_LEN, STATE_LEN, blank, decodeState, encodeState, type State } from '../web/src/net/protocol';

const PORT = 18787 + Math.floor(Math.random() * 1000);
// its own settings, whatever the environment holds (the publish script runs this with the deployment's exported)
const SETTINGS = { PORT: String(PORT), HOST: '127.0.0.1', MAX_PER_IP: '50', MAX_CLIENTS: '100', ALLOWED_ORIGINS: '', TRUST_PROXY: '', TLS_CERT: '', TLS_KEY: '' };
let proc: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  proc = Bun.spawn(['bun', `${import.meta.dir}/server.ts`], { env: { ...process.env, ...SETTINGS }, stdout: 'ignore', stderr: 'inherit' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/status`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error('the server did not start');
});
afterAll(() => proc.kill());

class Visitor {
  readonly got: DataView[] = [];
  id = 0;
  private constructor(readonly ws: WebSocket) {}
  static open(): Promise<Visitor> {
    return new Promise((ok, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`), v = new Visitor(ws);
      ws.binaryType = 'arraybuffer';
      ws.onerror = () => fail(new Error('no connection'));
      ws.onmessage = (e) => {
        const dv = new DataView(e.data as ArrayBuffer);
        if (dv.getUint8(0) === MSG.HELLO) { v.id = dv.getUint16(2, true); ok(v); } else v.got.push(dv);
      };
    });
  }
  say(kind: number, x: number, z: number, more: Partial<State> = {}) {
    const dv = new DataView(new ArrayBuffer(STATE_LEN));
    encodeState(dv, { ...blank(), kind, x, y: 12.5, z, t: 1000, ...more });
    this.ws.send(dv.buffer);
  }
  of(type: number) { return this.got.filter((d) => d.getUint8(0) === type); }
}
const settle = () => Bun.sleep(120);
const status = () => fetch(`http://127.0.0.1:${PORT}/status`).then((r) => r.json()) as Promise<{ online: number; playing: number }>;

test('a state survives the wire', () => {
  const dv = new DataView(new ArrayBuffer(RELAY_LEN)), s = blank(), out = blank();
  Object.assign(s, { kind: 4, flags: 0x35, aux: -57, t: 4_000_000_123, x: 4321.125, y: 17.5, z: 8000.75, qx: 0.5, qy: -0.5, qz: 0.5, qw: 0.5, vx: 61.25, vy: -3.5, vz: -88, tag: 54321 });
  encodeState(dv, s);
  dv.setUint16(STATE_LEN, 777, true);
  expect(decodeState(dv, out)).toBe(777);
  for (const k of Object.keys(s) as (keyof State)[]) expect(out[k]).toBeCloseTo(s[k], 3);
});

test('neighbours hear each other, with the sender\'s id; far ones do not', async () => {
  const [a, b, far] = await Promise.all([Visitor.open(), Visitor.open(), Visitor.open()]);
  expect(new Set([a.id, b.id, far.id]).size).toBe(3);
  a.say(1, 3000, 3000); b.say(2, 3100, 3050); far.say(1, 8000, 8000);
  await settle();
  a.got.length = b.got.length = far.got.length = 0;
  a.say(1, 3001, 3000, { vx: 4.2, aux: 33, t: 2000 });
  await settle();
  const m = b.of(MSG.STATE);
  expect(m.length).toBe(1);
  expect(m[0].byteLength).toBe(RELAY_LEN);
  const s = blank();
  expect(decodeState(m[0], s)).toBe(a.id);
  expect(s).toMatchObject({ kind: 1, x: 3001, z: 3000, aux: 33, t: 2000 });
  expect(s.vx).toBeCloseTo(4.2, 2);
  expect(a.of(MSG.STATE).length).toBe(0);     // not its own
  expect(far.of(MSG.STATE).length).toBe(0);
  expect(await status()).toMatchObject({ online: 3, playing: 3 });
  for (const v of [a, b, far]) v.ws.close();
  await settle();
});

test('whoever comes near is sent who is there; whoever goes is announced', async () => {
  const [a, b] = await Promise.all([Visitor.open(), Visitor.open()]);
  a.say(3, 1000, 1000);
  b.say(0, 7000, 7000);                       // watching the map, far away
  await settle();
  // whoever watches the map is sent everybody on it, however far
  const s = blank(), far = b.of(MSG.STATE);
  expect(far.length).toBe(1);
  expect(decodeState(far[0], s)).toBe(a.id);
  expect(s.kind).toBe(3);
  b.got.length = 0;
  b.say(0, 1200, 900);                        // the map moved over a: its square's news too, from where a last was
  await settle();
  const m = b.of(MSG.STATE);
  expect(m.length).toBe(1);
  expect(decodeState(m[0], s)).toBe(a.id);
  // a watcher has no body: a hears nothing of b
  expect(a.of(MSG.STATE).length).toBe(0);
  expect(await status()).toMatchObject({ online: 2, playing: 1 });
  a.say(0, 1000, 1000);                       // a goes back to the map
  await settle();
  expect(new Set(b.of(MSG.LEAVE).map((d) => d.getUint16(2, true)))).toEqual(new Set([a.id]));   // (by its square and as a watcher)
  b.got.length = 0;
  a.say(1, 1000, 1000);
  await settle();
  a.ws.close();
  await settle();
  expect(b.of(MSG.LEAVE).length).toBeGreaterThan(0);
  b.ws.close();
  await settle();
});

test('a watcher far away hears of everybody, thinned; a neighbour hears it all', async () => {
  const [a, near, far, body] = await Promise.all([Visitor.open(), Visitor.open(), Visitor.open(), Visitor.open()]);
  a.say(2, 2000, 2000); near.say(0, 2100, 2000); far.say(0, 8000, 8000); body.say(1, 8000, 8000);
  await settle();
  await Bun.sleep(250);
  near.got.length = far.got.length = body.got.length = 0;
  for (let i = 1; i <= 12; i++) { a.say(2, 2000 + i, 2000, { t: 1000 + i * 33 }); await Bun.sleep(33); }
  await settle();
  const times = (v: Visitor) => new Set(v.of(MSG.STATE).map((d) => d.getUint32(4, true)));
  expect(times(near).size).toBe(12);
  expect(times(far).size).toBeGreaterThanOrEqual(2);
  expect(times(far).size).toBeLessThanOrEqual(4);
  expect(body.of(MSG.STATE).length).toBe(0);  // out in the city itself: only its neighbours
  a.say(2, 5000, 5000, { t: 2000, flags: 1 << 4 });   // a jump: told at once
  await settle();
  expect(times(far).has(2000)).toBe(true);
  far.got.length = 0;
  a.ws.close();
  await settle();
  expect(far.of(MSG.LEAVE).length).toBe(1);
  for (const v of [near, far, body]) v.ws.close();
  await settle();
});

test('who is here: everybody who has said who they are, once a second', async () => {
  const [a, b, quiet] = await Promise.all([Visitor.open(), Visitor.open(), Visitor.open()]);
  a.say(3, 1000, 1000, { tag: 4242 }); b.say(0, 7000, 7000, { tag: 77 });
  await settle();
  const ask = new Uint8Array([MSG.WHO, 0]);
  b.ws.send(ask); b.ws.send(ask);
  await settle();
  const r = b.of(MSG.ROSTER);
  expect(r.length).toBe(1);
  expect(r[0].getUint16(2, true)).toBe(2);
  const rows = [0, 1].map((i) => [r[0].getUint16(4 + 5 * i, true), r[0].getUint16(6 + 5 * i, true), r[0].getUint8(8 + 5 * i)]);
  expect(rows).toContainEqual([a.id, 4242, 3]);
  expect(rows).toContainEqual([b.id, 77, 0]);
  for (const v of [a, b, quiet]) v.ws.close();
  await settle();
});

test('the count is told to everybody', async () => {
  const a = await Visitor.open();
  await Bun.sleep(1100);
  a.got.length = 0;
  const b = await Visitor.open();
  await Bun.sleep(1200);
  const c = a.of(MSG.COUNT);
  expect(c.length).toBeGreaterThan(0);
  expect(c[c.length - 1].getUint16(2, true)).toBe(2);
  a.ws.close(); b.ws.close();
  await settle();
  expect((await status()).online).toBe(0);
});

test('junk is ignored, a flood is cut off', async () => {
  const [a, b] = await Promise.all([Visitor.open(), Visitor.open()]);
  a.say(1, 500, 500); b.say(1, 500, 520);
  await settle();
  b.got.length = 0;
  a.ws.send(new Uint8Array(5));
  a.ws.send('hello');
  a.say(99, 500, 500);
  a.say(1, NaN, 500);
  await settle();
  expect(b.of(MSG.STATE).length).toBe(0);
  let closed = false;
  a.ws.onclose = () => { closed = true; };
  const t0 = Date.now();
  while (!closed && Date.now() - t0 < 6000) { for (let i = 0; i < 300; i++) a.say(1, 500, 500); await Bun.sleep(50); }
  expect(closed).toBe(true);
  expect(b.of(MSG.STATE).length).toBeLessThan(64 * 8);
  b.ws.close();
}, 10_000);
