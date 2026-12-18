// The map from above over the whole screen: a click or a tap on the minimap opens it, M on the keyboard, the D-pad up
// on a controller, or the menu. Drag and scroll (or pinch) it; a click puts a pin down, on a place's name if there is
// one under it, and the bar at the bottom goes there: over the map, on foot, driving or flying. A double click goes at
// once, the way you are moving now. With a controller the left stick moves it under a cross in the middle, the
// triggers zoom, A goes, X picks another way of going, B closes it; the name of what is under the cross stands under
// it (in the bar it moved the whole bar, centred, at every change). Whoever drives or flies waits meanwhile.
import { track } from '../analytics';
import { PAD, type Input } from '../controls/input';
import { onLang, T } from '../i18n';
import { $, h } from '../util';
import { MapSheet, type Spot, type You } from './mapsheet';
import { padKey } from './padhints';
import type { Mode } from './ui';

export interface BigMapHost {
  mode(): Mode;
  you(): You;
  dots(): number[];
  go(mode: Mode, s: Spot): void;
}
const MODES: Mode[] = ['map', 'walk', 'drive', 'fly'];

export class BigMap {
  private readonly root = h('div', { id: 'bigmap', role: 'dialog', 'aria-modal': 'true', hidden: '' }, `<canvas tabindex="0"></canvas><i class="bm-cross" aria-hidden="true"></i><b class="bm-here" aria-live="polite"></b>
    <button class="bm-close tool square" type="button"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
    <div class="bm-zoom"><button class="tool square" type="button" data-z="0.6">+</button><button class="tool square" type="button" data-z="1.667">−</button></div>
    <div class="bm-bar"><b></b><div class="seg" role="group"></div><button class="bm-go primary" type="button"></button></div><p class="bm-hint"></p>`);
  private readonly canvas = $<HTMLCanvasElement>('canvas', this.root);
  private readonly g = this.canvas.getContext('2d')!;
  private how: Mode = 'map';
  private dirty = true;
  private last = '';
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private moved = 0;
  private tapped = { t: 0, x: 0, y: 0 };

  constructor(readonly sheet: MapSheet, private readonly relief: { version: number }, private readonly on: BigMapHost) {
    document.body.appendChild(this.root);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      if (!this.fingers.size) this.moved = 0;
      this.fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => this.drag(e));
    const up = (e: PointerEvent) => {
      if (!this.fingers.delete(e.pointerId) || this.fingers.size || e.type === 'pointercancel') return;
      if (this.moved < (e.pointerType === 'mouse' ? 4 : 10)) this.tap(e.offsetX, e.offsetY, e.pointerType !== 'mouse');
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { this.sheet.zoom(Math.exp(e.deltaY * 0.0016), e.offsetX, e.offsetY); this.dirty = true; e.preventDefault(); }, { passive: false });
    $('.bm-close', this.root).onclick = () => this.close();
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-z]')) b.onclick = () => { this.sheet.zoom(+b.dataset.z!); this.dirty = true; };
    $('.bm-go', this.root).onclick = () => this.go();
    // keys stay here: the city's own (controls/input.ts, main.ts) listen on the window
    this.root.addEventListener('keydown', (e) => { if (this.key(e)) e.preventDefault(); e.stopPropagation(); });
    new ResizeObserver(() => { this.dirty = true; }).observe(this.root);
    onLang(() => { if (this.open) this.text(); });
  }

  get open() { return !this.root.hidden; }

  show() {
    if (this.open) return;
    document.exitPointerLock?.();
    const you = this.on.you();
    this.how = this.on.mode();
    this.sheet.x = you.x; this.sheet.z = you.z;
    this.sheet.mpp = this.how === 'map' || this.how === 'fly' ? 5 : 2.2;
    this.sheet.mark = null;
    this.sheet.wantStreets();
    this.root.hidden = false;
    document.body.classList.add('bigmap-open');
    this.dirty = true;
    this.text();
    this.here();
    this.canvas.focus({ preventScroll: true });
    track('bigmap');
  }

  close() {
    if (!this.open) return;
    this.root.hidden = true;
    this.fingers.clear();
    document.body.classList.remove('bigmap-open');
  }

  toggle() { if (this.open) this.close(); else this.show(); }

  private text() {
    if (this.open) this.here();
    const t = T(), name: Record<Mode, string> = { map: t.modeMap, walk: t.modeWalk, drive: t.modeDrive, fly: t.modeFly };
    this.root.setAttribute('aria-label', t.bigMap);
    $('.bm-close', this.root).title = t.close;
    $('.bm-close', this.root).setAttribute('aria-label', t.close);
    const seg = $('.seg', this.root);
    seg.replaceChildren(...MODES.map((m) => {
      const b = document.createElement('button'), svg = document.querySelector(`#modes button[data-mode="${m}"] svg`);
      if (svg) b.appendChild(svg.cloneNode(true));
      b.append(h('span', {}, name[m]));
      b.title = name[m];
      b.setAttribute('aria-pressed', String(m === this.how));
      b.onclick = () => { this.how = m; this.text(); };
      return b;
    }));
    $('.bm-go', this.root).innerHTML = `${padKey('A')}<span>${t.bmGo}</span>`;
    $('.bm-hint', this.root).innerHTML = `<span class="only-pad">${padKey('LS')}${t.pad.move} ${padKey('LT')}${padKey('RT')}${t.pad.zoom} ${padKey('X')}${t.bmHow} ${padKey('B')}${t.close}</span><span class="no-pad">${t.bmHint}</span>`;
    this.bar();
  }

  // the bar says where the pin is
  private bar() {
    const m = this.sheet.mark;
    this.root.classList.toggle('marked', !!m);
    $('.bm-bar b', this.root).textContent = m ? m.name || T().bmSpot : '';
  }

  private drag(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const all = [...this.fingers.values()], two = all.length > 1 ? all.find((o) => o !== f)! : null, x = e.offsetX, y = e.offsetY;
    this.moved += Math.hypot(x - f.x, y - f.y);
    if (two) {
      const was = Math.hypot(f.x - two.x, f.y - two.y), now = Math.hypot(x - two.x, y - two.y);
      this.sheet.shift((x - f.x) / 2, (y - f.y) / 2);
      if (was > 8 && now > 8) this.sheet.zoom(was / now, (x + two.x) / 2, (y + two.y) / 2);
      this.moved = 1e3;
    } else if (this.moved > 3) this.sheet.shift(x - f.x, y - f.y);
    f.x = x; f.y = y;
    this.dirty = true;
  }

  private tap(x: number, y: number, touch: boolean) {
    const now = performance.now(), again = now - this.tapped.t < 350 && Math.hypot(x - this.tapped.x, y - this.tapped.y) < 24;
    this.tapped = { t: now, x, y };
    if (again && this.sheet.mark) return this.go();
    this.sheet.mark = this.sheet.pick(x, y, touch ? 10 : 4);
    this.dirty = true;
    this.bar();
  }

  private go() {
    const s = this.sheet.mark ?? this.sheet.pick(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 8);
    if (!s) return;
    this.close();
    this.on.go(this.how, s);
  }

  private key(e: KeyboardEvent) {
    const s = 60, d = ({ ArrowUp: [0, s], KeyW: [0, s], ArrowDown: [0, -s], KeyS: [0, -s], ArrowLeft: [s, 0], KeyA: [s, 0], ArrowRight: [-s, 0], KeyD: [-s, 0] } as Record<string, number[]>)[e.code];
    if (d) this.sheet.shift(d[0], d[1]);
    else if (e.key === '+' || e.key === '=' || e.code === 'KeyE') this.sheet.zoom(0.7);
    else if (e.key === '-' || e.code === 'KeyQ') this.sheet.zoom(1 / 0.7);
    else if (e.key === 'Escape' || e.code === 'KeyM') this.close();
    else if (e.key === 'Enter' && e.target === this.canvas) this.go();
    else return false;
    this.dirty = true;
    return true;
  }

  // the controller, once a frame while it is open (main.ts mutes it for the city afterwards)
  pad(i: Input, dt: number) {
    const p = i.pad;
    if (i.pressed(PAD.B) || i.pressed(PAD.UP)) return this.close();
    if (i.pressed(PAD.A)) { this.sheet.mark = null; return this.go(); }
    if (i.pressed(PAD.X)) { this.how = MODES[(MODES.indexOf(this.how) + 1) % MODES.length]; this.text(); }
    const v = 900 * dt, z = p.lt - p.rt + (p.held[PAD.LB] ? 1 : 0) - (p.held[PAD.RB] ? 1 : 0);
    if (p.lx || p.ly) { this.sheet.shift(-p.lx * Math.abs(p.lx) * v, -p.ly * Math.abs(p.ly) * v); this.dirty = true; }
    if (z) { this.sheet.zoom(Math.exp(z * 1.8 * dt)); this.dirty = true; }
    if (p.lx || p.ly || z) this.here();
  }

  // what is under the cross (a controller's)
  private here() {
    const s = this.sheet.pick(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 8), el = $('.bm-here', this.root), t = s?.name || T().bmSpot;
    if (el.textContent !== t) el.textContent = t;
  }

  // drawn when something on it changed
  update() {
    if (!this.open) return;
    const dots = this.on.dots(), you = this.on.you();
    const key = `${this.relief.version}|${Math.round(you.x)}|${Math.round(you.z)}|${dots.map((d) => Math.round(d)).join()}`;
    if (!this.dirty && key === this.last) return;
    this.last = key;
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth, hh = c.clientHeight;
    if (!w || !hh) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
    const type = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
    // the first time it may not be wider than the map
    if (this.sheet.mpp > this.sheet.widest && this.sheet.widest > 1) this.sheet.zoom(1);
    this.dirty = this.sheet.draw(this.g, w, hh, dpr, you, dots, type);
  }
}
