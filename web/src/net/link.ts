// The connection to the multiplayer server: one WebSocket, binary. It comes back by itself (after 1 s, then longer, up
// to 30 s; at once when the network or the page returns), and lets go a minute after the page is hidden, so a tab left
// in the background isn't counted among those here.
import { COUNT_LEN, HELLO_LEN, LEAVE_LEN, MSG, RELAY_LEN, ROSTER_EACH, ROSTER_HEAD, VERSION, WHO_LEN } from './protocol';

export interface LinkEvents {
  state(dv: DataView, at: number): void;   // somebody's state, and when it arrived (performance.now())
  leave(id: number): void;
  count(online: number, playing: number): void;
  roster(dv: DataView, n: number): void;   // everybody connected: n of ROSTER_EACH bytes from ROSTER_HEAD on
  down(): void;                            // the connection went: everybody with it
}

const HIDDEN_MS = 60_000;

export class Link {
  open = false;
  id = 0;
  private ws: WebSocket | null = null;
  private wanted = false;
  private wait = 1000;
  private timer = 0;
  private hidden = 0;

  constructor(private readonly url: string, private readonly on: LinkEvents) {
    addEventListener('online', () => this.soon(0));
    document.addEventListener('visibilitychange', () => {
      clearTimeout(this.hidden);
      if (document.hidden) this.hidden = window.setTimeout(() => this.drop(), HIDDEN_MS);
      else this.soon(0);
    });
  }

  start() { this.wanted = true; this.soon(0); }
  stop() { this.wanted = false; this.drop(); }

  // one state out; never behind a queue: if the last ones haven't left yet, this one is already old news
  send(buf: ArrayBuffer) {
    if (this.open && this.ws!.bufferedAmount < 1024) this.ws!.send(buf);
  }

  // who is here? (answered with a roster)
  ask() {
    if (!this.open) return;
    const m = new Uint8Array(WHO_LEN);
    m[0] = MSG.WHO;
    this.ws!.send(m);
  }

  private soon(ms: number) {
    clearTimeout(this.timer);
    if (!this.wanted || this.ws || document.hidden) return;
    this.timer = window.setTimeout(() => this.connect(), ms);
  }

  private drop() {
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = ws.onmessage = ws.onerror = null; ws.close(); }
    if (this.open) { this.open = false; this.on.down(); }
  }

  private connect() {
    if (!this.wanted || this.ws || document.hidden) return;
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { return; }   // a bad address: no multiplayer
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = (e) => {
      const at = performance.now();
      if (!(e.data instanceof ArrayBuffer) || e.data.byteLength < 4) return;
      const dv = new DataView(e.data), type = dv.getUint8(0), n = dv.byteLength;
      if (type === MSG.STATE && n === RELAY_LEN) this.on.state(dv, at);
      else if (type === MSG.LEAVE && n === LEAVE_LEN) this.on.leave(dv.getUint16(2, true));
      else if (type === MSG.COUNT && n === COUNT_LEN) this.on.count(dv.getUint16(2, true), dv.getUint16(4, true));
      else if (type === MSG.ROSTER && n >= ROSTER_HEAD && n === ROSTER_HEAD + ROSTER_EACH * dv.getUint16(2, true)) this.on.roster(dv, dv.getUint16(2, true));
      else if (type === MSG.HELLO && n === HELLO_LEN) {
        // a server that speaks another version: this page is older or newer than it, and stays by itself
        if (dv.getUint8(1) !== VERSION) { this.stop(); return; }
        this.id = dv.getUint16(2, true);
        this.open = true;
        this.wait = 1000;
        this.on.count(dv.getUint16(4, true), dv.getUint16(6, true));
      }
    };
    ws.onclose = () => {
      this.ws = null;
      if (this.open) { this.open = false; this.on.down(); }
      this.soon(this.wait * (0.7 + 0.6 * Math.random()));
      this.wait = Math.min(this.wait * 2, 30_000);
    };
  }
}
