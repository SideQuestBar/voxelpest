// The minimap: the city from above round where you are (or round what the map looks at), in a round window (framed
// like the page's chips: style.css; bottom left with a mouse or a controller, under the tools on touch screens) with a
// compass on its rim. It turns with the view, so ahead is up, unless the settings keep north up; the N on the rim shows
// north either way (the grid is turned 41.5° from it: meta.theta_deg). From far out it shows the coarse overview, at
// street level the tiles of a finer level over it (engine/relief.ts). Drawn only when something changed.
// Light by day, dark by night (the settings can keep it one way). A click on it opens the big map (ui/bigmap.ts).
import { COLOURS } from '../net/names';
import type { Meta } from '../meta';
import type { Relief } from '../engine/relief';
import { onSetting, settings } from '../settings';
import { onLang, T } from '../i18n';
import { $ } from '../util';

// the lines and marks over the light and the dark map
const INK = {
  dark: { page: '#2b2e32', edge: 'rgba(255, 255, 255, .28)', you: '#fff', rim: '#14171a', tick: 'rgba(255, 255, 255, .8)', shade: '20, 23, 26', deep: 0.5 },
  light: { page: '#dcd7cb', edge: 'rgba(29, 35, 40, .35)', you: '#1d2328', rim: '#fff', tick: 'rgba(29, 35, 40, .7)', shade: '60, 56, 46', deep: 0.22 },
};

const FINE = 4;   // the level drawn at street level: 2 m cells

export interface MiniView {
  x: number; z: number;      // the middle, metres on the grid
  heading: number;           // the way you face or look, as a grid angle (atan2(dz, dx))
  radius: number;            // metres from the middle to the rim
  arrow: boolean;            // you are a vehicle or a walker (an arrow), not a point the map looks at (a ring)
}

export class Minimap {
  readonly canvas = $<HTMLCanvasElement>('#minimap canvas');
  private readonly root = $('#minimap');
  private readonly g = this.canvas.getContext('2d')!;
  private readonly north: number;   // north as a grid angle
  private last = '';
  private up = 0;                   // the grid angle that is up on the picture
  private shown = true;
  forced = false;                   // drawn although hidden (VR shows the canvas on the wrist)

  constructor(private readonly relief: Relief, private readonly meta: Meta, on: { open(): void }) {
    this.north = (meta.theta_deg * Math.PI) / 180 - Math.PI / 2;
    this.root.addEventListener('click', () => on.open());
    const sync = () => {
      this.shown = settings.minimap;
      this.root.hidden = !this.shown;
      document.body.classList.toggle('has-minimap', this.shown);
      this.last = '';
    };
    onSetting(sync);
    sync();
    const text = () => { this.root.title = T().bigMapOpen; this.root.setAttribute('aria-label', T().bigMapOpen); };
    onLang(text);
    text();
  }

  // dots: the other visitors (net/peers.ts): x, z in metres and the number of their colour (net/names.ts), each
  update(v: MiniView, dots?: number[]) {
    if (!this.shown && !this.forced) return;
    this.up = settings.northUp ? this.north : v.heading;
    const css = this.canvas.clientWidth || 168, dpr = Math.min(devicePixelRatio || 1, 2), size = Math.round(css * dpr);
    const u = dpr * Math.min(Math.max(css / 168, 0.8), 2);   // the marks grow with it on a big screen
    const k = size / 2 / v.radius;   // pixels a metre
    // the same picture to the pixel: nothing to do
    const key = `${size}|${Math.round(v.x * k)}|${Math.round(v.z * k)}|${Math.round(this.up * 300)}|${Math.round(v.heading * 120)}|${Math.round(v.radius)}|${+v.arrow}|${this.relief.version}|${this.relief.theme}|${dots?.length ? dots.map((d, i) => (i % 3 === 2 ? d : Math.round(d * k))).join() : ''}`;
    if (key === this.last) return;
    this.last = key;
    const c = this.canvas, g = this.g, h = size / 2, ink = INK[this.relief.theme];
    if (c.width !== size) c.width = c.height = size;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath(); g.arc(h, h, h, 0, Math.PI * 2); g.clip();
    g.fillStyle = ink.page; g.fillRect(0, 0, size, size);
    const phi = -Math.PI / 2 - this.up, W = this.meta.W * this.meta.vox, D = this.meta.D * this.meta.vox;
    g.translate(h, h); g.rotate(phi); g.scale(k, k); g.translate(-v.x, -v.z);
    const ov = this.relief.overview, cell = this.relief.cell;
    g.imageSmoothingEnabled = true;
    g.drawImage(ov, 0, 0, ov.width * cell, ov.height * cell);
    // street level: the finer tiles round the middle, over the overview until they are in
    const s = FINE, L = this.meta.tiles.N * s * this.meta.vox;
    if (1 / k < 5 && this.meta.tiles.levels.some((l) => l.s === s)) {
      g.imageSmoothingEnabled = 1 / k > 2.2;
      const r = v.radius + 4;
      for (let ty = Math.floor((v.z - r) / L); ty <= Math.floor((v.z + r) / L); ty++) {
        for (let tx = Math.floor((v.x - r) / L); tx <= Math.floor((v.x + r) / L); tx++) {
          const cv = this.relief.tile(s, tx, ty);
          if (cv) g.drawImage(cv, tx * L, ty * L, L + 0.5 / k, L + 0.5 / k);
        }
      }
    }
    // the map's edge
    g.strokeStyle = ink.edge; g.lineWidth = 1.5 / k; g.strokeRect(0, 0, W, D);
    // the others: a dot each in their colour, a constant size on the picture
    if (dots?.length) {
      g.strokeStyle = ink.rim; g.lineWidth = (1.6 * u) / k;
      for (let i = 0; i < dots.length; i += 3) {
        g.fillStyle = COLOURS[dots[i + 2]];
        if (Math.hypot(dots[i] - v.x, dots[i + 1] - v.z) > v.radius) continue;
        g.beginPath(); g.arc(dots[i], dots[i + 1], (3.6 * u) / k, 0, Math.PI * 2); g.stroke(); g.fill();
      }
    }
    g.restore();
    // you: an arrow the way you face, or a ring for the point the map looks at with a tick the way it looks
    const a = v.heading + phi;
    g.save();
    g.translate(h, h); g.rotate(a);
    if (v.arrow) {
      g.beginPath(); g.moveTo(8 * u, 0); g.lineTo(-6 * u, 5.5 * u); g.lineTo(-3 * u, 0); g.lineTo(-6 * u, -5.5 * u); g.closePath();
      g.fillStyle = ink.you; g.strokeStyle = ink.rim; g.lineWidth = 2.4 * u; g.lineJoin = 'round'; g.stroke(); g.fill();
    } else {
      g.strokeStyle = ink.rim; g.lineWidth = 3.6 * u; g.beginPath(); g.arc(0, 0, 5 * u, 0, Math.PI * 2); g.moveTo(5 * u, 0); g.lineTo(11 * u, 0); g.stroke();
      g.strokeStyle = ink.you; g.lineWidth = 1.8 * u; g.stroke();
    }
    g.restore();
    // the rim and the compass: ticks at east, south and west, N in its red chip at north
    // a soft dark edge inside the frame, so the picture sits in it
    const rim = g.createRadialGradient(h, h, h - 12 * u, h, h, h);
    rim.addColorStop(0, `rgba(${ink.shade}, 0)`); rim.addColorStop(1, `rgba(${ink.shade}, ${ink.deep})`);
    g.fillStyle = rim; g.beginPath(); g.arc(h, h, h, 0, Math.PI * 2); g.fill();
    g.strokeStyle = `rgba(${ink.shade}, .55)`; g.lineWidth = 1.2 * u;
    g.beginPath(); g.arc(h, h, h - 0.6 * u, 0, Math.PI * 2); g.stroke();
    const n = this.north + phi;
    g.strokeStyle = ink.tick; g.lineWidth = 1.6 * u; g.lineCap = 'round';
    for (let q = 1; q < 4; q++) {
      const t = n + (q * Math.PI) / 2;
      g.beginPath(); g.moveTo(h + Math.cos(t) * (h - 3 * u), h + Math.sin(t) * (h - 3 * u)); g.lineTo(h + Math.cos(t) * (h - 9 * u), h + Math.sin(t) * (h - 9 * u)); g.stroke();
    }
    const nx = h + Math.cos(n) * (h - 11 * u), ny = h + Math.sin(n) * (h - 11 * u);
    g.fillStyle = '#b5513f'; g.beginPath(); g.arc(nx, ny, 8 * u, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 1.4 * u; g.stroke();
    g.fillStyle = '#fff'; g.font = `800 ${Math.round(10.5 * u)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', nx, ny + 0.5 * u);
  }
}
