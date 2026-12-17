// The city as a flat map, north up, at any scale: what the full-screen map (ui/bigmap.ts) and the map in a headset's
// menu (ui/vrmenu.ts) draw. The ground is the minimap's (engine/relief.ts: light by day, dark by night), the finer
// tiles coming in over the overview; over it the places to go to, the names of the bigger places and, close in, the
// streets', the others out in the city and you.
import { loadAddresses, streetNames } from '../addresses';
import { COLOURS } from '../net/names';
import type { Relief } from '../engine/relief';
import { onLang, placeName, viewName } from '../i18n';
import type { Meta } from '../meta';
import { clamp } from '../util';

export interface Spot { name: string; x: number; z: number; view?: string }
export interface You { x: number; z: number; heading: number; arrow: boolean }
interface Name extends Spot { far: number; w: number }
interface Drawn { spot: Spot; box: [number, number, number, number] }

const INK = {
  light: { page: '#dcd7cb', text: '#1d2328', halo: 'rgba(250,247,241,.92)', street: '#5d5a52', place: '#a33f2e', you: '#1d2328', rim: '#ffffff', edge: 'rgba(29,35,40,.35)' },
  dark: { page: '#1f2226', text: '#f2f1ec', halo: 'rgba(20,23,26,.88)', street: '#c3c6c9', place: '#ffc948', you: '#ffffff', rim: '#14171a', edge: 'rgba(255,255,255,.3)' },
};
const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export class MapSheet {
  x: number;          // the middle, grid metres, and metres a CSS pixel
  z: number;
  mpp = 6;
  readonly W: number;
  readonly D: number;
  mark: Spot | null = null;
  private readonly turn: number;      // the grid's angle on the page: north is up
  private names: Name[] = [];
  private streets: Name[] = [];
  private drawn: Drawn[] = [];
  private w = 1;
  private h = 1;

  constructor(private readonly relief: Relief, private readonly meta: Meta) {
    this.W = meta.W * meta.vox;
    this.D = meta.D * meta.vox;
    this.x = this.W / 2; this.z = this.D / 2;
    this.turn = -(meta.theta_deg * Math.PI) / 180;
    this.list();
    onLang(() => this.list());
  }

  private list() {
    const views = Object.entries(this.meta.views).filter(([k, v]) => k !== 'overview' && k !== 'sidequest_inside' && !v.walk);
    const seen = new Set<string>(), key = (s: string) => s.toLowerCase();
    this.names = views.map(([k, v]) => ({ name: viewName(v), x: v.target[0], z: v.target[2], view: k, far: 1e9, w: 0 }));
    for (const n of this.names) seen.add(key(n.name));
    for (const l of this.meta.labels) {
      const name = placeName(l);
      if (seen.has(key(name))) continue;
      seen.add(key(name));
      this.names.push({ name, x: l.x + 0.5, z: l.y + 0.5, far: l.far / 420, w: 0 });
    }
  }

  // the streets' names: the address index, fetched when a map is first opened
  wantStreets() {
    void loadAddresses().then((ok) => { if (ok && !this.streets.length) this.streets = streetNames().map((s) => ({ ...s, far: 1.5, w: 0 })); });
  }

  // the whole map on the sheet
  get widest() {
    const c = Math.abs(Math.cos(this.turn)), s = Math.abs(Math.sin(this.turn));
    return Math.max((this.W * c + this.D * s) / this.w, (this.W * s + this.D * c) / this.h) * 1.04;
  }

  zoom(k: number, px = this.w / 2, py = this.h / 2) {
    const [x, z] = this.at(px, py);
    this.mpp = clamp(this.mpp * k, 0.35, Math.max(this.widest, 4));
    const [x2, z2] = this.at(px, py);
    this.pan(x - x2, z - z2);
  }

  pan(dx: number, dz: number) {
    this.x = clamp(this.x + dx, 0, this.W);
    this.z = clamp(this.z + dz, 0, this.D);
  }

  // by pixels of the page
  shift(px: number, py: number) {
    const c = Math.cos(-this.turn), s = Math.sin(-this.turn);
    this.pan(-(px * c - py * s) * this.mpp, -(px * s + py * c) * this.mpp);
  }

  at(px: number, py: number): [number, number] {
    const c = Math.cos(-this.turn), s = Math.sin(-this.turn), a = (px - this.w / 2) * this.mpp, b = (py - this.h / 2) * this.mpp;
    return [this.x + a * c - b * s, this.z + a * s + b * c];
  }

  private to(x: number, z: number): [number, number] {
    const c = Math.cos(this.turn), s = Math.sin(this.turn), a = (x - this.x) / this.mpp, b = (z - this.z) / this.mpp;
    return [this.w / 2 + a * c - b * s, this.h / 2 + a * s + b * c];
  }

  inside(x: number, z: number) { return x >= 0 && z >= 0 && x <= this.W && z <= this.D; }

  // what is under a point of the page: a name drawn there, else the bare spot; null outside the map
  pick(px: number, py: number, slack = 4): Spot | null {
    for (const d of this.drawn) {
      const [x0, y0, x1, y1] = d.box;
      if (px >= x0 - slack && px <= x1 + slack && py >= y0 - slack && py <= y1 + slack) return d.spot;
    }
    const [x, z] = this.at(px, py);
    return this.inside(x, z) ? { name: '', x, z } : null;
  }

  // k: canvas pixels a CSS pixel; type: the lettering's size; true while finer tiles are on their way
  draw(g: CanvasRenderingContext2D, w: number, h: number, k: number, you: You, dots: number[], type = 1): boolean {
    this.w = w; this.h = h;
    const ink = INK[this.relief.theme], { relief, meta } = this, m = this.mpp;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = ink.page; g.fillRect(0, 0, w, h);
    g.save();
    g.translate(w / 2, h / 2); g.rotate(this.turn); g.scale(1 / m, 1 / m); g.translate(-this.x, -this.z);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(relief.overview, 0, 0, relief.overview.width * relief.cell, relief.overview.height * relief.cell);
    // finer tiles as the scale asks for them, the middle first, a few asked for at a time
    const per = m / k, s = per > 5.2 ? 0 : per > 2.4 ? 8 : per > 0.95 ? 4 : 2;
    let waiting = false;
    if (s && meta.tiles.levels.some((l) => l.s === s)) {
      const L = meta.tiles.N * s * meta.vox, R = (Math.hypot(w, h) / 2) * m + L * 0.71, all: [number, number, number][] = [];
      for (let ty = Math.max(0, Math.floor((this.z - R) / L)); ty * L < Math.min(this.z + R, this.D); ty++) {
        for (let tx = Math.max(0, Math.floor((this.x - R) / L)); tx * L < Math.min(this.x + R, this.W); tx++) {
          const [px, py] = this.to((tx + 0.5) * L, (ty + 0.5) * L), r = (L / m) * 0.71;
          if (px > -r && py > -r && px < w + r && py < h + r) all.push([Math.hypot(px - w / 2, py - h / 2), tx, ty]);
        }
      }
      all.sort((a, b) => a[0] - b[0]);
      relief.keep = Math.max(40, Math.min(Math.round(all.length * 1.5), 420));
      let ask = 10;
      for (const [, tx, ty] of all) {
        if (!relief.has(s, tx, ty) && ask-- <= 0) { waiting = true; continue; }
        const cv = relief.tile(s, tx, ty);
        if (cv) g.drawImage(cv, tx * L, ty * L, L + 0.4 * m, L + 0.4 * m); else waiting = true;
      }
    }
    g.strokeStyle = ink.edge; g.lineWidth = 1.5 * m; g.strokeRect(0, 0, this.W, this.D);
    g.restore();

    // the names: the places first, none over another
    this.drawn = [];
    const F = 12.5 * type, boxes = this.drawn;
    g.textBaseline = 'middle'; g.lineJoin = 'round';
    const put = (n: Name, font: string, size: number, col: string, dot: boolean) => {
      const [px, py] = this.to(n.x, n.z);
      if (px < -80 || py < -20 || px > w + 80 || py > h + 20) return;
      g.font = font;
      n.w ||= g.measureText(n.name).width / size;
      const tw = n.w * size, off = dot ? 8 * type : 0, x0 = dot ? px + off : px - tw / 2;
      const box: Drawn['box'] = [dot ? px - 5 * type : x0, py - size * 0.62, x0 + tw, py + size * 0.62];
      if (boxes.some(({ box: b }) => box[0] < b[2] + 5 && box[2] > b[0] - 5 && box[1] < b[3] + 2 && box[3] > b[1] - 2)) return;
      boxes.push({ spot: { name: n.name, x: n.x, z: n.z, view: n.view }, box });
      if (dot) {
        g.beginPath(); g.arc(px, py, 4 * type, 0, Math.PI * 2);
        g.fillStyle = ink.place; g.strokeStyle = ink.rim; g.lineWidth = 1.6 * type; g.stroke(); g.fill();
      }
      g.textAlign = 'left'; g.strokeStyle = ink.halo; g.lineWidth = size * 0.26;
      g.strokeText(n.name, x0, py + 0.5); g.fillStyle = col; g.fillText(n.name, x0, py + 0.5);
    };
    for (const n of this.names) {
      if (n.view) put(n, `650 ${F}px ${SANS}`, F, ink.text, true);
      else if (m < n.far) put(n, `500 ${F * 0.92}px ${SANS}`, F * 0.92, ink.text, false);
    }
    if (m < 1.9) for (const n of this.streets) put(n, `500 ${F * 0.84}px ${SANS}`, F * 0.84, ink.street, false);

    // the others, the chosen spot, and you
    for (let i = 0; i < dots.length; i += 3) {
      const [px, py] = this.to(dots[i], dots[i + 1]);
      g.beginPath(); g.arc(px, py, 5 * type, 0, Math.PI * 2);
      g.fillStyle = COLOURS[dots[i + 2]]; g.strokeStyle = ink.rim; g.lineWidth = 2.5 * type; g.stroke(); g.fill();
    }
    if (this.mark) {
      const [px, py] = this.to(this.mark.x, this.mark.z), r = 8 * type;
      g.fillStyle = '#b5513f'; g.strokeStyle = '#ffffff'; g.lineWidth = 2 * type;
      g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px - r, py - r * 1.3, px - r, py - r * 2);
      g.arc(px, py - r * 2, r, Math.PI, 0); g.quadraticCurveTo(px + r, py - r * 1.3, px, py); g.closePath(); g.stroke(); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(px, py - r * 2, r * 0.38, 0, Math.PI * 2); g.fill();
    }
    const [ux, uy] = this.to(you.x, you.z), u = 1.35 * type;
    g.save(); g.translate(ux, uy); g.rotate(you.heading + this.turn);
    g.fillStyle = ink.you; g.strokeStyle = ink.rim; g.lineJoin = 'round';
    if (you.arrow) {
      g.beginPath(); g.moveTo(9 * u, 0); g.lineTo(-7 * u, 6.5 * u); g.lineTo(-3.5 * u, 0); g.lineTo(-7 * u, -6.5 * u); g.closePath();
      g.lineWidth = 3 * u; g.stroke(); g.fill();
    } else {
      const ring = () => { g.beginPath(); g.arc(0, 0, 6 * u, 0, Math.PI * 2); g.moveTo(6 * u, 0); g.lineTo(13 * u, 0); g.stroke(); };
      g.lineWidth = 4.4 * u; ring(); g.strokeStyle = ink.you; g.lineWidth = 2.2 * u; ring();
    }
    g.restore();
    return waiting;
  }
}
