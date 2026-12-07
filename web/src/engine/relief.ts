// The map seen from straight above, read from the tiles themselves (no extra data): each column's top voxel in its
// palette colour, shaded a little by the step to its neighbour so roofs and hills read. Two uses:
// - the whole map at the coarsest level (8 m cells; ~2 MB of tiles the overview loads anyway): `overview`, a picture
//   for the minimap from far out, and the ground's height everywhere (`groundAt`), for where no fine tile is loaded:
//   the map's pivot, an aircraft over a part of the city that is still loading;
// - tiles of a finer level on demand (`tile`), for the minimap at street level; a few dozen are kept.
import { MAT, type Meta } from '../meta';
import { C } from './streets';
import type { Tiles } from './tiles';

// the minimap's tones
export const TONE = { land: [58, 61, 66], block: [84, 88, 94], road: [158, 161, 165], track: [116, 119, 124], water: [70, 104, 134], green: [66, 96, 70] };

async function gunzip(bytes: ArrayBuffer) {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

interface Top { rgba: Uint8ClampedArray; ground: Uint8Array }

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
  private readonly fine = new Map<string, { cv: HTMLCanvasElement | null; t: number }>();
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
    this.mats = Uint8Array.from(meta.palette, (p) => p[3]);
    this.classes = Uint8Array.from(meta.palette, (p) => (p[3] === MAT.WATER ? C.WATER : C.PAVE));
  }

  // a tile's columns from above: colours (N × N, RGBA) and the ground's bytes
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
    const rgba = new Uint8ClampedArray(N * N * 4), ground = new Uint8Array(N * N), cls = this.classes, mats = this.mats;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y + 1) * S + (x + 1), o = (y * N + x) * 4, k0 = off[i], k1 = off[i + 1];
      ground[y * N + x] = gr[i];
      if (k1 === k0) continue;
      const top = runs[(k1 - 1) * 3 + 2], low = runs[k0 * 3 + 2], c = cls[top], m = mats[top];
      const h = (runs[(k1 - 1) * 3] + runs[(k1 - 1) * 3 + 1]) * s * this.meta.vox - gr[i];
      let t = TONE.land;
      if (c === C.WATER) t = TONE.water;
      else if (c === C.ROAD || c === C.CYCLE) t = TONE.road;
      else if (c === C.TRACK) t = TONE.track;
      else if (h > 3 && m !== MAT.LEAF) t = TONE.block;
      else {
        const g = m === MAT.LEAF ? cls[low] : c, gm = m === MAT.LEAF ? mats[low] : m;
        t = g === C.WATER ? TONE.water : g === C.ROAD || g === C.CYCLE ? TONE.road : g === C.TRACK ? TONE.track
          : gm === MAT.GRASS || gm === MAT.LEAF || (m === MAT.LEAF && g === C.SOFT) ? TONE.green : TONE.land;
      }
      rgba[o] = t[0]; rgba[o + 1] = t[1]; rgba[o + 2] = t[2]; rgba[o + 3] = 255;
    }
    return { rgba, ground };
  }

  // the whole map at the coarsest level, a few tiles at a time; call once the map is up
  async load() {
    if (this.started) return;
    this.started = true;
    const d = this.tiles.dims[this.top], N = this.tiles.N, g = this.overview.getContext('2d')!;
    const todo: [number, number][] = [];
    for (let ty = 0; ty < d.ny; ty++) for (let tx = 0; tx < d.nx; tx++) todo.push([tx, ty]);
    const work = async () => {
      for (let job = todo.shift(); job; job = todo.shift()) {
        const [tx, ty] = job, t = await this.decode(this.top, tx, ty).catch(() => null);
        if (!t) continue;
        g.putImageData(new ImageData(t.rgba as Uint8ClampedArray<ArrayBuffer>, N, N), tx * N, ty * N);
        for (let y = 0; y < N && ty * N + y < this.rows; y++) for (let x = 0; x < N && tx * N + x < this.cols; x++) {
          const i = (ty * N + y) * this.cols + tx * N + x;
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

  // a tile of level s from above (N × N pixels of s × vox metres), or null while it is on its way
  tile(s: number, tx: number, ty: number): HTMLCanvasElement | null {
    const d = this.tiles.dims[s];
    if (!d || tx < 0 || ty < 0 || tx >= d.nx || ty >= d.ny) return null;
    const key = `${s}/${tx}_${ty}`, now = performance.now();
    let e = this.fine.get(key);
    if (!e) {
      e = { cv: null, t: now };
      this.fine.set(key, e);
      const slot = e, N = this.tiles.N;
      void this.decode(s, tx, ty).then((t) => {
        if (!t || !this.fine.has(key)) return;
        const cv = document.createElement('canvas');
        cv.width = cv.height = N;
        cv.getContext('2d')!.putImageData(new ImageData(t.rgba as Uint8ClampedArray<ArrayBuffer>, N, N), 0, 0);
        slot.cv = cv;
        this.version++;
      }, () => { this.fine.delete(key); });
      if (this.fine.size > 40) {  // the least recently drawn go
        const old = [...this.fine.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, this.fine.size - 32);
        for (const [k] of old) this.fine.delete(k);
      }
    }
    e.t = now;
    return e.cv;
  }
}
