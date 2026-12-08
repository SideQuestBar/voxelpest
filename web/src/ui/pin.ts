// The pin on an address found by the search (addresses.ts): its name on a stem over the house's roof or the street.
// Tapping the name walks from the nearest street (from the map); the cross takes the pin away.
import * as THREE from 'three';
import { onLang, T } from '../i18n';
import { esc } from '../util';

export class Pin {
  private readonly el = document.createElement('div');
  private readonly at = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private on = false;
  x = 0;
  z = 0;

  constructor(private readonly walk: (x: number, z: number) => void) {
    this.el.id = 'addr-pin';
    this.el.style.display = 'none';
    document.getElementById('labels')!.after(this.el);
    onLang(() => this.el.querySelector('.x')?.setAttribute('aria-label', T().pinClose));
  }

  set(name: string, x: number, y: number, z: number) {
    this.el.innerHTML = `<span><button class="go">${esc(name)}</button><button class="x" aria-label="${esc(T().pinClose)}">×</button></span>`;
    this.el.querySelector<HTMLButtonElement>('.go')!.onclick = () => this.walk(this.x, this.z);
    this.el.querySelector<HTMLButtonElement>('.x')!.onclick = () => this.clear();
    this.x = x;
    this.z = z;
    this.at.set(x, y, z);
    this.on = true;
  }

  // the height, once the ground or the roof under it is known
  lift(y: number) { this.at.y = y; }

  clear() {
    this.on = false;
    this.el.style.display = 'none';
  }

  update(camera: THREE.PerspectiveCamera, w: number, h: number) {
    if (!this.on) return;
    const v = this.v.copy(this.at).project(camera);
    const ok = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    this.el.style.display = ok ? '' : 'none';
    if (ok) this.el.style.transform = `translate(${(((v.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - v.y) / 2) * h).toFixed(1)}px) translate(-50%, -100%)`;
  }
}
