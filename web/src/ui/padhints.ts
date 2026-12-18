// With a controller in the hands (ui/profile.ts) the page names its buttons: View beside the modes, LB and RB at the
// ends of the vehicles or aircraft, Menu on the menu's button (index.html's .pk marks), and in the bottom right corner
// what the sticks, triggers and buttons do in this mode, two to a row (Settings > Controller hints, or ?hints=0, turn
// them off). The help box has the whole list. Their height is --hints on the root: the speedometer stands over them.
import { onLang, T } from '../i18n';
import { $ } from '../util';
import type { Mode } from './ui';

const ICON = {
  view: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="8.5" height="6.5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="5.5" y="7" width="8.5" height="6.5" rx="1.2" fill="#14181c" stroke="currentColor" stroke-width="1.5"/></svg>',
  menu: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  up: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2h4v4h4v4h-4v4H6v-4H2V6h4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.6 2.6h2.8v3.8H6.6z" fill="currentColor"/></svg>',
};
type Key = 'A' | 'B' | 'X' | 'Y' | 'up' | 'R3' | 'LB' | 'RB' | 'LT' | 'RT' | 'LS' | 'RS' | 'view' | 'menu';
// a button as the controller shows it: the four face buttons in their colours, the rest as dark pills
export const padKey = (k: Key) => (k.length === 1 ? `<kbd class="pk round pb-${k}">${k}</kbd>` : `<kbd class="pk">${k in ICON ? ICON[k as 'view'] : k}</kbd>`);

export class PadHints {
  private readonly root = $('#padhints');
  private key = '';
  private mode: Mode = 'map';
  private extra = '';
  private shown = true;

  constructor() {
    new ResizeObserver(() => {
      const h = this.root.offsetHeight;
      if (h) document.documentElement.style.setProperty('--hints', `${h}px`);
      else document.documentElement.style.removeProperty('--hints');
    }).observe(this.root);
    for (const k of ['view', 'menu', 'lb', 'rb'] as const) {
      for (const e of document.querySelectorAll(`.pk-${k}`)) e.innerHTML = k in ICON ? ICON[k as 'view'] : k.toUpperCase();
    }
    onLang(() => { this.key = ''; this.set(this.mode, this.extra); });
  }

  get on() { return this.shown; }
  set on(v: boolean) { this.shown = v; this.root.classList.toggle('off', !v); }

  // extra: 'police' (the blue lights) when driving, 'rotor' (a drone or a helicopter: the triggers climb) when flying
  set(mode: Mode, extra = '') {
    const key = `${mode}|${extra}`;
    if (key === this.key) return;
    this.key = key; this.mode = mode; this.extra = extra;
    const p = T().pad, one = (keys: Key[], text: string) => `<span>${keys.map(padKey).join('')}${text}</span>`;
    const rows = mode === 'map' ? [one(['LS'], p.move), one(['RS'], p.turn), one(['LT', 'RT'], p.zoom)]
      : mode === 'walk' ? [one(['LS'], p.walk), one(['RS'], p.look), one(['A'], p.jump)]
        : mode === 'drive' ? [one(['RT'], p.gas), one(['LT'], p.brake), one(['A'], p.hand), one(['B'], p.boost), one(['Y'], p.road),
          ...(extra === 'police' ? [one(['X'], p.lights)] : [])]
          : [one(['LS'], p.steer), one(['LT', 'RT'], extra === 'rotor' ? p.climb : p.throttle), one(['A'], p.trick), one(['RS'], p.look), one(['Y'], p.air)];
    if (mode === 'drive' || mode === 'fly') rows.push(one(['R3'], p.view));
    rows.push(one(['up'], p.map));
    // two columns filled from the bottom right: an odd one out leaves its gap at the top left, away from the corner
    if (rows.length % 2) rows.unshift('<span class="gap"></span>');
    this.root.innerHTML = rows.join('');
  }
}
