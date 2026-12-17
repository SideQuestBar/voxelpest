// The menu in a headset: a panel that hangs in the room where you opened it, worked by pointing either controller at
// it and pulling the trigger (a slider is dragged; the right stick turns the pages and zooms the map). Its pages: the
// places, the city's map, the date, the hour and the weather, how to get about (the modes, the vehicles and aircraft,
// from the seat or from behind), and the settings. Drawn on one canvas; every drawing notes what can be pressed where.
import * as THREE from 'three';
import type { Kind } from '../engine/weather';
import { T } from '../i18n';
import { clamp } from '../util';
import type { MapSheet, Spot, You } from './mapsheet';
import type { MenuRow } from './menu';
import type { Mode } from './ui';

export interface Choice { items: [string, string][]; current: string | null; choose(k: string): void }
export interface VrMenuHost {
  places(): [string, string][];
  place(key: string): void;
  bar(): void;
  mode(): Mode;
  setMode(m: Mode): void;
  vehicles(): Choice;
  aircraft(): Choice;
  first(): boolean;
  setFirst(on: boolean): void;
  days(): number;
  day(): number;
  setDay(d: number): void;
  dayName(): string;
  hour(): number;
  setHour(h: number): void;
  clock(): string;
  weather(): Kind;
  setWeather(k: Kind): void;
  snowy(): boolean;
  live(): boolean;
  setLive(on: boolean): void;
  settings: MenuRow[];
  sheet: MapSheet;
  you(): You;
  dots(): number[];
  go(m: Mode, s: Spot): void;
  recentre(): void;
  exit(): void;
}

type Page = 'places' | 'map' | 'time' | 'go' | 'settings';
interface Hit { x: number; y: number; w: number; h: number; press?(): void; slide?(fx: number, fy: number, start: boolean): void }

const W = 1440, H = 960, PX = 0.00082;   // canvas pixels, and metres of the room a pixel
const LEFT = 330, PAD = 34, X0 = LEFT + PAD, X1 = W - PAD, TOP = 108, FOOT = H - 34;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const CARD = '#171b1f', ITEM = '#262c32', LIT = '#3a434b', INK = '#f4f2ec', SOFT = 'rgba(244,242,236,.62)', GOLD = '#ffc948';
const WHEN: Kind[] = ['clear', 'cloudy', 'rain', 'snow'];

export class VrMenu {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly map = document.createElement('canvas');
  private readonly dot: THREE.Mesh;
  private page: Page = 'places';
  private sheetNo = 0;
  private sheets = 1;
  private hits: Hit[] = [];
  private at: [number, number] | null = null;   // where the pointer is, canvas pixels
  private over: Hit | null = null;
  private held: Hit | null = null;
  private armed = true;
  private drawn = 0;
  private dirty = true;

  constructor(private readonly on: VrMenuHost) {
    this.canvas.width = W; this.canvas.height = H;
    this.map.width = X1 - X0; this.map.height = FOOT - TOP - 92;
    this.g = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const over = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(W * PX, H * PX), new THREE.MeshBasicMaterial({ map: this.tex, ...over }));
    this.mesh.renderOrder = 20;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.dot = new THREE.Mesh(new THREE.CircleGeometry(0.008, 20), new THREE.MeshBasicMaterial({ color: GOLD, ...over }));
    this.dot.renderOrder = 22;
    this.dot.position.z = 0.002;
    this.mesh.add(this.dot);
  }

  get open() { return this.mesh.visible; }

  // in the room: in front of a head at (x, y, z) facing `yaw`
  show(head: THREE.Vector3, yaw: number) {
    const d = 1.15;
    this.mesh.position.set(head.x - Math.sin(yaw) * d, head.y - 0.12, head.z - Math.cos(yaw) * d);
    this.mesh.rotation.set(0, yaw, 0);
    this.mesh.rotateX(-0.1);
    this.mesh.visible = true;
    this.armed = false;         // the trigger that is down now is not for the menu
    this.held = this.over = null;
    this.dirty = true;
    const you = this.on.you(), s = this.on.sheet;
    s.x = you.x; s.z = you.z; s.mpp = 5; s.mark = null;
  }

  close() { this.mesh.visible = false; }

  // a ray in the room (origin, direction): where it meets the panel, metres along it; null beside it
  aim(o: THREE.Vector3, d: THREE.Vector3): number | null {
    const q = this.mesh.quaternion.clone().invert(), p = o.clone().sub(this.mesh.position).applyQuaternion(q), v = d.clone().applyQuaternion(q);
    if (v.z > -1e-4 || p.z < 0) return null;
    const t = -p.z / v.z, x = (p.x + v.x * t) / PX + W / 2, y = H / 2 - (p.y + v.y * t) / PX;
    if (!this.held && (x < 0 || y < 0 || x > W || y > H)) return null;
    this.at = [x, y];
    this.dot.position.x = clamp(p.x + v.x * t, -W * PX / 2, W * PX / 2);
    this.dot.position.y = clamp(p.y + v.y * t, -H * PX / 2, H * PX / 2);
    return t;
  }

  // once a frame while it is open, after aim(): the trigger of the hand that points, and the right stick
  update(now: number, dt: number, pointing: boolean, trigger: boolean, rx: number, ry: number) {
    this.dot.visible = pointing;
    if (!pointing && !this.held) this.at = null;
    const at = this.at, hit = at ? this.hits.findLast((h) => at[0] >= h.x && at[1] >= h.y && at[0] <= h.x + h.w && at[1] <= h.y + h.h) ?? null : null;
    if (hit !== this.over && !this.held) { this.over = hit; this.dirty = true; }
    if (!trigger) { this.armed = true; this.held = null; }
    else if (this.held?.slide && at) { this.slide(this.held, at, false); this.dirty = true; }
    else if (this.armed && hit) {
      this.armed = false;
      this.held = hit;
      if (hit.slide) this.slide(hit, at!, true);
      else hit.press?.();
      this.dirty = true;
      if (!this.open) return;
    }
    if (this.page === 'map') { if (ry) { this.on.sheet.zoom(Math.exp(ry * Math.abs(ry) * 1.8 * dt)); this.dirty = true; } }
    else if (Math.abs(rx) < 0.3 && Math.abs(ry) < 0.3) this.turned = false;
    else if (!this.turned && Math.max(Math.abs(rx), Math.abs(ry)) > 0.6) { this.turned = true; this.turn(Math.sign(Math.abs(rx) > Math.abs(ry) ? rx : ry)); }
    if (this.dirty || now - this.drawn > 500) { this.drawn = now; this.dirty = false; this.draw(); }
  }
  private turned = false;

  private slide(h: Hit, at: [number, number], start: boolean) { h.slide!(clamp((at[0] - h.x) / h.w, 0, 1), clamp((at[1] - h.y) / h.h, 0, 1), start); }
  private turn(d: number) { this.sheetNo = clamp(this.sheetNo + d, 0, this.sheets - 1); this.dirty = true; }

  // ---------------------------------------------------------------- drawing
  private box(x: number, y: number, w: number, h: number, fill: string, r = 16) {
    this.g.fillStyle = fill; this.g.beginPath(); this.g.roundRect(x, y, w, h, r); this.g.fill();
  }

  private text(s: string, x: number, y: number, size: number, col = INK, weight = 500, align: CanvasTextAlign = 'left', max = 1e4) {
    const g = this.g;
    g.font = `${weight} ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = col;
    const w = g.measureText(s).width;
    if (w > max) g.font = `${weight} ${Math.max(size * 0.62, (size * max) / w)}px ${FONT}`;
    g.fillText(s, x, y, max);
  }

  private button(x: number, y: number, w: number, h: number, label: string, press: () => void, o: { on?: boolean; size?: number; left?: boolean; fill?: string; off?: boolean; gold?: boolean } = {}) {
    const o0 = this.over, lit = !!o0 && o0.x === x && o0.y === y && o0.w === w;
    this.box(x, y, w, h, o.on ? INK : lit && !o.off ? LIT : o.fill ?? ITEM);
    if (lit && !o.off) { this.g.strokeStyle = GOLD; this.g.lineWidth = 3; this.g.stroke(); }
    const size = o.size ?? 27;
    this.text(label, o.left ? x + 22 : x + w / 2, y + h / 2 + 1, size, o.off ? 'rgba(244,242,236,.3)' : o.on ? CARD : o.gold ? GOLD : INK, 600, o.left ? 'left' : 'center', w - 36);
    if (!o.off) this.hits.push({ x, y, w, h, press });
  }

  private head(s: string, note = '') {
    this.text(s, X0, 58, 40, INK, 700);
    if (note) this.text(note, X1, 60, 25, SOFT, 500, 'right');
  }

  private draw() {
    const g = this.g, t = T();
    this.hits = [];
    g.clearRect(0, 0, W, H);
    this.box(0, 0, W, H, CARD, 44);
    this.box(0, 0, LEFT, H, '#101316', 44);
    this.text(t.title, 34, 58, 36, INK, 700);
    const pages: [Page, string][] = [['places', t.places], ['map', t.bigMapTab], ['time', t.vrTime], ['go', t.vrGo], ['settings', t.settings]];
    pages.forEach(([p, name], i) => this.button(22, TOP + i * 92, LEFT - 44, 78, name, () => { this.page = p; this.sheetNo = 0; if (p === 'map') this.on.sheet.wantStreets(); }, { on: p === this.page, left: true, size: 29 }));
    this.button(22, H - 290, LEFT - 44, 70, t.vrCentre, () => { this.on.recentre(); this.close(); }, { left: true, size: 25 });
    this.button(22, H - 208, LEFT - 44, 70, t.vrExit, () => { this.close(); this.on.exit(); }, { left: true, size: 25 });
    this.button(22, H - 126, LEFT - 44, 92, t.close, () => this.close(), { left: true, size: 29, gold: true });
    this.sheets = 1;
    ({ places: () => this.places(), map: () => this.city(), time: () => this.time(), go: () => this.go(), settings: () => this.settings() })[this.page]();
    this.tex.needsUpdate = true;
  }

  // a list over as many sheets as it takes, with its turners
  private grid(items: { label: string; press(): void; on?: boolean }[], cols: number, rows: number, y0 = TOP, h = 78) {
    const per = cols * rows, gap = 12, w = (X1 - X0 - gap * (cols - 1)) / cols;
    this.sheets = Math.max(1, Math.ceil(items.length / per));
    this.sheetNo = Math.min(this.sheetNo, this.sheets - 1);
    items.slice(this.sheetNo * per, (this.sheetNo + 1) * per).forEach((it, i) => this.button(X0 + (i % cols) * (w + gap), y0 + Math.floor(i / cols) * (h + gap), w, h, it.label, it.press, { on: it.on, left: cols > 1, size: 26 }));
    if (this.sheets < 2) return;
    this.button(X0, FOOT - 70, 150, 70, '◀', () => this.turn(-1), { off: this.sheetNo === 0 });
    this.button(X1 - 150, FOOT - 70, 150, 70, '▶', () => this.turn(1), { off: this.sheetNo === this.sheets - 1 });
    this.text(`${this.sheetNo + 1} / ${this.sheets}`, (X0 + X1) / 2, FOOT - 35, 27, SOFT, 600, 'center');
  }

  private places() {
    this.head(T().places);
    const go = (f: () => void) => () => { this.close(); f(); };
    this.grid([{ label: T().goBar, press: go(() => this.on.bar()) }, ...this.on.places().map(([k, label]) => ({ label, press: go(() => this.on.place(k)) }))], 3, 8);
  }

  private settings() {
    this.head(T().settings);
    const rows = this.on.settings.filter((r) => !r.show || r.show());
    this.grid(rows.map((r) => ({ label: `${r.label()}${r.value ? `: ${r.value()}` : ''}`, on: r.on?.(), press: () => { if (r.press) r.press(); else r.step?.(1); } })), 2, 8);
  }

  private go() {
    const t = T(), m = this.on.mode(), w = X1 - X0, gap = 12, q = (w - 3 * gap) / 4;
    this.head(t.vrGo);
    ([['map', t.modeMap], ['walk', t.modeWalk], ['drive', t.modeDrive], ['fly', t.modeFly]] as [Mode, string][])
      .forEach(([k, name], i) => this.button(X0 + i * (q + gap), TOP, q, 110, name, () => { this.close(); if (k !== m) this.on.setMode(k); }, { on: k === m, size: 31 }));
    const row = (y: number, title: string, c: Choice, cols: number) => {
      this.text(title, X0, y, 25, SOFT, 600);
      const cw = (w - gap * (cols - 1)) / cols;
      c.items.forEach(([k, name], i) => this.button(X0 + (i % cols) * (cw + gap), y + 28 + Math.floor(i / cols) * 88, cw, 76, name, () => { this.close(); c.choose(k); }, { on: k === c.current }));
    };
    row(282, t.vehicle, this.on.vehicles(), 3);
    row(530, t.aircraft, this.on.aircraft(), 4);
    this.text(t.vrFrom, X0, 690, 25, SOFT, 600);
    const f = this.on.first(), h2 = (w - gap) / 2;
    this.button(X0, 718, h2, 84, t.viewSeat, () => this.on.setFirst(true), { on: f });
    this.button(X0 + h2 + gap, 718, h2, 84, t.viewChase, () => this.on.setFirst(false), { on: !f });
    this.text(t.vrFromHint, X0, 850, 24, SOFT, 500, 'left', w);
  }

  private time() {
    const t = T(), g = this.g, w = X1 - X0, on = this.on, n = on.days();
    this.head(t.dateTime, `${on.dayName()} · ${on.clock()}`);
    const track = (y: number, f: number, label: string, paint: CanvasGradient | string, ticks: [number, string][], set: (f: number) => void, step: (d: number) => void) => {
      const bx = X0 + 96, bw = w - 192;
      this.button(X0, y, 80, 84, '−', () => step(-1), { size: 40 });
      this.button(X1 - 80, y, 80, 84, '+', () => step(1), { size: 40 });
      this.box(bx, y + 22, bw, 40, '#000', 20);
      g.fillStyle = paint; g.beginPath(); g.roundRect(bx, y + 22, bw, 40, 20); g.fill();
      for (const [k, s] of ticks) this.text(s, bx + 60 + k * (bw - 120), y + 92, 21, SOFT, 500, 'center');
      const x = bx + 60 + f * (bw - 120);
      this.box(x - 78, y + 4, 156, 76, INK, 20);
      this.text(label, x, y + 43, 28, CARD, 700, 'center', 140);
      this.hits.push({ x: bx, y, w: bw, h: 84, slide: (fx) => set(clamp((fx * bw - 60) / (bw - 120), 0, 1)) });
    };
    const year = g.createLinearGradient(X0 + 156, 0, X1 - 156, 0);
    ([[0, '#8d8a86'], [0.24, '#8d8a86'], [0.34, '#9ccb6a'], [0.5, '#4f8a3f'], [0.72, '#5d8f3f'], [0.82, '#d59a2e'], [0.9, '#8f5a33'], [1, '#8d8a86']] as [number, string][]).forEach(([k, c]) => year.addColorStop(k, c));
    track(TOP + 40, (on.day() - 1) / (n - 1), on.dayName(), year, t.months.map((m, i) => [(i + 0.5) / 12, m]), (f) => on.setDay(1 + Math.round(f * (n - 1))), (d) => on.setDay(((on.day() - 1 + d * 7 + n) % n) + 1));
    const light = g.createLinearGradient(X0 + 156, 0, X1 - 156, 0);
    ([[0, '#1c2440'], [0.2, '#28324d'], [0.27, '#d98a6a'], [0.35, '#f5d27a'], [0.5, '#f7df98'], [0.68, '#f5d27a'], [0.77, '#d98a6a'], [0.85, '#28324d'], [1, '#1c2440']] as [number, string][]).forEach(([k, c]) => light.addColorStop(k, c));
    track(TOP + 220, on.hour() / 24, on.clock(), light, [[0, '0'], [0.25, '6'], [0.5, '12'], [0.75, '18'], [1, '24']], (f) => on.setHour(Math.min(Math.round(f * 96) / 4, 23.75)), (d) => on.setHour((Math.round(on.hour() * 2 + d) / 2 + 24) % 24));
    this.text(t.weather, X0, 540, 25, SOFT, 600);
    const q = (w - 36) / 4;
    WHEN.forEach((k, i) => this.button(X0 + i * (q + 12), 568, q, 96, t[k], () => on.setWeather(k), { on: on.weather() === k, off: k === 'snow' && !on.snowy() && on.weather() !== 'snow', size: 29 }));
    this.button(X0, 716, w, 90, `${t.live}: ${t.vrLive}`, () => on.setLive(!on.live()), { on: on.live(), size: 27 });
  }

  // the map from above: drag it with the trigger, a pull without moving puts the pin, the row under it goes there
  private mapFrom: { x: number; y: number; moved: number } | null = null;
  private city() {
    const t = T(), s = this.on.sheet, w = this.map.width, h = this.map.height;
    if (s.draw(this.map.getContext('2d')!, w, h, 1, this.on.you(), this.on.dots(), 1.75)) this.dirty = true;
    this.g.save();
    this.g.beginPath(); this.g.roundRect(X0, TOP, w, h, 20); this.g.clip();
    this.g.drawImage(this.map, X0, TOP);
    this.g.restore();
    this.head(t.bigMapTab, t.vrMapHint);
    this.hits.push({ x: X0, y: TOP, w, h, slide: (fx, fy, start) => {
      const x = fx * w, y = fy * h;
      if (start) { this.mapFrom = { x, y, moved: 0 }; s.mark = s.pick(x, y, 10); return; }
      const f = this.mapFrom!;
      f.moved += Math.hypot(x - f.x, y - f.y);
      if (f.moved > 26) s.shift(x - f.x, y - f.y);
      f.x = x; f.y = y;
    } });
    const y = FOOT - 74, names: [Mode, string][] = [['map', t.modeMap], ['walk', t.modeWalk], ['drive', t.modeDrive], ['fly', t.modeFly]];
    this.text(s.mark ? s.mark.name || t.bmSpot : t.vrMapPin, X0, y + 37, 27, s.mark ? GOLD : SOFT, 600, 'left', 330);
    const x0 = X0 + 350, q = (X1 - x0 - 36) / 4;
    names.forEach(([m, name], i) => this.button(x0 + i * (q + 12), y, q, 74, name, () => { const k = s.mark; if (k) { this.close(); this.on.go(m, k); } }, { off: !s.mark }));
  }
}
