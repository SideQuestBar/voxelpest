// The map seen from straight above, read from the tiles themselves (no extra data): each column's top voxel in its
// palette colour, shaded a little by the step to its neighbour so roofs and hills read. Two uses:
// - the whole map at the coarsest level (8 m cells; ~2 MB of tiles the overview loads anyway): `overview`, a picture
//   for the minimap from far out, and the ground's height everywhere (`groundAt`), for where no fine tile is loaded:
//   the map's pivot, an aircraft over a part of the city that is still loading;
// - tiles of a finer level on demand (`tile`), for the minimap at street level; a few dozen are kept.
import { MAT, type Meta } from '../meta';
import { C } from './streets';
import type { Tiles } from './tiles';

// what a column is on the map, and the tones of each: dark for the night, light for the day
const K = { NONE: 0, LAND: 1, BLOCK: 2, ROAD: 3, TRACK: 4, WATER: 5, GREEN: 6 };
export type Theme = 'dark' | 'light';
const TONES: Record<Theme, [number, number, number][]> = {
  dark: [[0, 0, 0], [58, 61, 66], [84, 88, 94], [158, 161, 165], [116, 119, 124], [70, 104, 134], [66, 96, 70]],
  light: [[0, 0, 0], [233, 229, 220], [205, 198, 186], [255, 255, 255], [178, 172, 163], [158, 197, 222], [190, 216, 174]],
};

async function gunzip(bytes: ArrayBuffer) {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

interface Top { kinds: Uint8Array; ground: Uint8Array }

export class Relief {
  readonly overview = document.createElement('canvas');
  readonly cell: number;          // metres per pixel of the overview
  version = 0;                    // goes up when a picture arrives: time to draw again
  complete = false;
  private readonly cols: number;
  private readonly rows: number;
  private readonly ground: Uint8Array;
  private readonly have: Uint8Array;   // which overview cells are in
  private readonly top: number;        // the coarsest level
  private readonly fine = new Map<string, { cv: HTMLCanvasElement | null; kinds: Uint8Array | null; t: number }>();
  private readonly kinds: Uint8Array;  // the overview's
  keep = 40;                           // finer tiles kept (the big map takes more)
  theme: Theme = 'dark';
  private started = false;
  private readonly mats: Uint8Array;   // each palette entry's material
  classes: Uint8Array;                 // and its kind of surface (engine/streets.ts's `cls`; main.ts sets it)

  constructor(private readonly tiles: Tiles, private readonly meta: Meta) {
    this.top = tiles.levels[0];
    this.cell = this.top * meta.vox;
    this.cols = Math.ceil(meta.W / this.top);
    this.rows = Math.ceil(meta.D / this.top);
    this.overview.width = this.cols;
    this.overview.height = this.rows;
    this.ground = new Uint8Array(this.cols * this.rows);
    this.have = new Uint8Array(this.cols * this.rows);
    this.kinds = new Uint8Array(this.cols * this.rows);
    this.mats = Uint8Array.from(meta.palette, (p) => p[3]);
    this.classes = Uint8Array.from(meta.palette, (p) => (p[3] === MAT.WATER ? C.WATER : C.PAVE));
  }

  // day or night tones: everything drawn so far is coloured again
  setTheme(t: Theme) {
    if (t === this.theme) return;
    this.theme = t;
    this.paint(this.overview, this.kinds, this.cols, this.rows);
    for (const e of this.fine.values()) if (e.cv && e.kinds) this.paint(e.cv, e.kinds, this.tiles.N, this.tiles.N);
    this.version++;
  }

  private paint(cv: HTMLCanvasElement, kinds: Uint8Array, w: number, h: number, x = 0, y = 0) {
    const im = new ImageData(w, h), d = im.data, tones = TONES[this.theme];
    for (let i = 0; i < w * h; i++) {
      const k = kinds[i], t = tones[k];
      if (k) { d[i * 4] = t[0]; d[i * 4 + 1] = t[1]; d[i * 4 + 2] = t[2]; d[i * 4 + 3] = 255; }
    }
    cv.getContext('2d')!.putImageData(im, x, y);
  }

  // a tile's columns from above: what each is (N × N) and the ground's bytes
  private async decode(s: number, tx: number, ty: number): Promise<Top | null> {
    const zipped = await this.tiles.raw(s, tx, ty);
    if (!zipped) return null;
    const buf = await gunzip(zipped), N = this.tiles.N, S = N + 2, n2 = S * S;
    const counts = new Uint16Array(buf, 0, n2), gr = new Uint8Array(buf, n2 * 2, n2);
    const off = new Uint32Array(n2 + 1);
    for (let i = 0; i < n2; i++) off[i + 1] = off[i] + counts[i];
    const runs = new Uint16Array(buf, n2 * 3, off[n2] * 3);
    // A plain map, a few flat tones as a car game's minimap has them: water, roads, tracks, green, buildings and
    // the rest of the ground. A column is a building (or a deck) if its top stands 3 m over the ground and isn't a
    // tree's; a road or a track if its top is one (a bridge's deck too); else what its ground is: so a street under
    // trees stays a street and a park a park
    const kinds = new Uint8Array(N * N), ground = new Uint8Array(N * N), cls = this.classes, mats = this.mats;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y + 1) * S + (x + 1), k0 = off[i], k1 = off[i + 1];
      ground[y * N + x] = gr[i];
      if (k1 === k0) continue;
      const top = runs[(k1 - 1) * 3 + 2], low = runs[k0 * 3 + 2], c = cls[top], m = mats[top];
      const h = (runs[(k1 - 1) * 3] + runs[(k1 - 1) * 3 + 1]) * s * this.meta.vox - gr[i];
      let t = K.LAND;
      if (c === C.WATER) t = K.WATER;
      else if (c === C.ROAD || c === C.CYCLE) t = K.ROAD;
      else if (c === C.TRACK) t = K.TRACK;
      else if (h > 3 && m !== MAT.LEAF) t = K.BLOCK;
      else {
        const g = m === MAT.LEAF ? cls[low] : c, gm = m === MAT.LEAF ? mats[low] : m;
        t = g === C.WATER ? K.WATER : g === C.ROAD || g === C.CYCLE ? K.ROAD : g === C.TRACK ? K.TRACK
          : gm === MAT.GRASS || gm === MAT.LEAF || (m === MAT.LEAF && g === C.SOFT) ? K.GREEN : K.LAND;
      }
      kinds[y * N + x] = t;
    }
    return { kinds, ground };
  }

  // the whole map at the coarsest level, a few tiles at a time; call once the map is up
  async load() {
    if (this.started) return;
    this.started = true;
    const d = this.tiles.dims[this.top], N = this.tiles.N;
    const todo: [number, number][] = [];
    for (let ty = 0; ty < d.ny; ty++) for (let tx = 0; tx < d.nx; tx++) todo.push([tx, ty]);
    const work = async () => {
      for (let job = todo.shift(); job; job = todo.shift()) {
        const [tx, ty] = job, t = await this.decode(this.top, tx, ty).catch(() => null);
        if (!t) continue;
        this.paint(this.overview, t.kinds, N, N, tx * N, ty * N);
        for (let y = 0; y < N && ty * N + y < this.rows; y++) for (let x = 0; x < N && tx * N + x < this.cols; x++) {
          const i = (ty * N + y) * this.cols + tx * N + x;
          this.kinds[i] = t.kinds[y * N + x];
          this.ground[i] = t.ground[y * N + x];
          this.have[i] = 1;
        }
        this.version++;
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    this.complete = true;
  }

  // the ground (metres above the base) from the overview, smoothed between its cells; null where it isn't in yet
  groundAt(x: number, z: number): number | null {
    const fx = x / this.cell - 0.5, fy = z / this.cell - 0.5;
    const x0 = Math.max(0, Math.min(this.cols - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(this.rows - 1, Math.floor(fy)));
    const x1 = Math.min(this.cols - 1, x0 + 1), y1 = Math.min(this.rows - 1, y0 + 1);
    if (!this.have[y0 * this.cols + x0]) return null;
    const ax = Math.max(0, Math.min(1, fx - x0)), ay = Math.max(0, Math.min(1, fy - y0)), G = this.ground, C = this.cols;
    const top = G[y0 * C + x0] * (1 - ax) + G[y0 * C + x1] * ax, bot = G[y1 * C + x0] * (1 - ax) + G[y1 * C + x1] * ax;
    return top * (1 - ay) + bot * ay;
  }

  // whether a tile has been asked for already
  has(s: number, tx: number, ty: number) { return this.fine.has(`${s}/${tx}_${ty}`); }

  // a tile of level s from above (N × N pixels of s × vox metres), or null while it is on its way
  tile(s: number, tx: number, ty: number): HTMLCanvasElement | null {
    const d = this.tiles.dims[s];
    if (!d || tx < 0 || ty < 0 || tx >= d.nx || ty >= d.ny) return null;
    const key = `${s}/${tx}_${ty}`, now = performance.now();
    let e = this.fine.get(key);
    if (!e) {
      e = { cv: null, kinds: null, t: now };
      this.fine.set(key, e);
      const slot = e, N = this.tiles.N;
      void this.decode(s, tx, ty).then((t) => {
        if (!t || !this.fine.has(key)) return;
        const cv = document.createElement('canvas');
        cv.width = cv.height = N;
        slot.kinds = t.kinds;
        this.paint(cv, t.kinds, N, N);
        slot.cv = cv;
        this.version++;
      }, () => { this.fine.delete(key); });
      if (this.fine.size > this.keep) {  // the least recently drawn go
        const old = [...this.fine.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, this.fine.size - Math.floor(this.keep * 0.8));
        for (const [k] of old) this.fine.delete(k);
      }
    }
    e.t = now;
    return e.cv;
  }
}
