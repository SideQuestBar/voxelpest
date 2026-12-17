// The dials as textures: on the dashboards of the cabins (controls/cabins.ts), and for a headset, where nothing of the
// page shows (vr.ts). Three sheets: a vehicle's speedometer, the aircraft's row of instruments and the drone's OSD
// (the last two drawn by ui/flyhud.ts, as on the page). Twenty times a second, and only while somebody looks at them.
import * as THREE from 'three';
import type { Car } from '../controls/drive';
import type { Flyer } from '../controls/fly';
import type { VehicleKind } from '../controls/vehicles';
import { T } from '../i18n';
import type { FlyHud } from './flyhud';

// the speedometers' top mark, km/h, and the needle's colour
const FACE: Record<VehicleKind, [number, string, string]> = {
  taxi: [160, '#ff5a3c', '#eef2f4'], police: [200, '#ff5a3c', '#eef2f4'], trabant: [120, '#e04a2a', '#f4e9c8'], super: [340, '#ff8a1e', '#ffffff'],
  bubi: [40, '#96d21c', '#eef2f4'], bus: [100, '#ffae2a', '#eef2f4'],
};
const SANS = '"Helvetica Neue", Arial, "DejaVu Sans", sans-serif';

class Sheet {
  readonly canvas = document.createElement('canvas');
  readonly g: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;

  constructor(readonly w: number, readonly h: number) {
    this.canvas.width = w; this.canvas.height = h;
    this.g = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
  }
}

export class Dash {
  readonly speed = new Sheet(560, 240);
  readonly board = new Sheet(1280, 244);
  readonly osd = new Sheet(672, 420);
  private at = 0;

  constructor(private readonly car: Car, private readonly flyer: Flyer, private readonly hud: FlyHud) {}

  update(now: number, mode: 'drive' | 'fly') {
    const c = (mode === 'drive' ? this.car : this.flyer).cabin.dash;
    if (c) {
      const m = c.material as THREE.MeshBasicMaterial, map = mode === 'drive' ? this.speed.tex : this.board.tex;
      if (m.map !== map) { m.map = map; m.needsUpdate = true; }
    }
    if (now - this.at < 48) return;
    this.at = now;
    const s = mode === 'drive' ? this.speed : this.flyer.kind === 'drone' ? this.osd : this.board;
    s.g.clearRect(0, 0, s.w, s.h);
    if (mode === 'drive') this.dial(s);
    else this.hud.board(s.g, s.w, s.h);
    s.tex.needsUpdate = true;
  }

  private dial({ g, w, h }: Sheet) {
    const { kind, kmh } = this.car, [max, red, ink] = FACE[kind], r = h * 0.46, x = h * 0.52, y = h * 0.52, t = T();
    g.fillStyle = '#0d0f11'; g.beginPath(); g.roundRect(0, 0, w, h, 26); g.fill();
    const A = (v: number) => (0.75 + (Math.min(v, max) / max) * 1.5) * Math.PI;
    g.strokeStyle = '#3a4046'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, r, A(0), A(max)); g.stroke();
    const step = max > 250 ? 40 : max > 110 ? 20 : max > 60 ? 10 : 5;
    g.fillStyle = ink; g.strokeStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${h * 0.085}px ${SANS}`;
    for (let v = 0; v <= max; v += step / 2) {
      const a = A(v), big = v % step === 0, k = big ? 0.86 : 0.93;
      g.lineWidth = big ? 4 : 2;
      g.beginPath(); g.moveTo(x + Math.cos(a) * r * k, y + Math.sin(a) * r * k); g.lineTo(x + Math.cos(a) * r * 0.98, y + Math.sin(a) * r * 0.98); g.stroke();
      if (big) g.fillText(String(v), x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7);
    }
    const a = A(kmh);
    g.strokeStyle = red; g.lineWidth = 6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - Math.cos(a) * r * 0.14, y - Math.sin(a) * r * 0.14); g.lineTo(x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82); g.stroke();
    g.fillStyle = '#1d2125'; g.beginPath(); g.arc(x, y, r * 0.12, 0, Math.PI * 2); g.fill();
    // the figure, and what is lit: reverse, the brakes, the blue lights
    const cx = h + (w - h) * 0.52;
    g.fillStyle = ink; g.font = `700 ${h * 0.42}px ${SANS}`; g.fillText(String(Math.round(kmh)), cx, h * 0.4);
    g.font = `600 ${h * 0.11}px ${SANS}`; g.fillStyle = 'rgba(255,255,255,.6)'; g.fillText(t.kmh, cx, h * 0.67);
    g.font = `800 ${h * 0.12}px ${SANS}`;
    const lamp = (i: number, text: string, col: string, on: boolean) => { g.fillStyle = on ? col : 'rgba(255,255,255,.13)'; g.fillText(text, cx + (i - 1) * h * 0.3, h * 0.86); };
    lamp(0, 'R', '#ffffff', this.car.speed < -0.2);
    lamp(1, '(!)', '#ff4a3a', this.car.braking);
    lamp(2, '●', '#5a8bff', this.car.kind === 'police' && this.car.flashing);
  }
}
