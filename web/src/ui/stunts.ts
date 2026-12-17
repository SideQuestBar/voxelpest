// The stunts' words over the picture (controls/stunts.ts counts them): what was just flown and its points, the run's
// multiplier, and what the run came to when it ends, with the best one kept on this device.
import type { Feat, Stunts } from '../controls/stunts';
import type { AirSound } from '../engine/airsound';
import { T } from '../i18n';
import { settings } from '../settings';
import { esc, h, storage } from '../util';

const KEY = 'voxelpest-stunts';

export class StuntShow {
  private readonly root = h('div', { id: 'stunt', 'aria-live': 'polite' });
  private timer = 0;
  private best = Math.max(0, parseInt(storage(KEY) ?? '0', 10) || 0);

  // say: the same for a headset, which sees nothing of the page
  constructor(stunts: Stunts, sound: AirSound, say: (text: string) => void) {
    document.body.appendChild(this.root);
    stunts.on = (feat, where, points, times) => {
      if (!settings.stunts) return;
      const name = this.name(feat, where), n = `+${points}${times > 1 ? ` ×${times}` : ''}`;
      this.show(`<b>${esc(name)}</b><span>${n}</span>`, 1900, '');
      say(`${name}  ${n}`);
      sound.hit(feat === 'gap' || feat === 'shave' || feat === 'under' ? 'whoosh' : 'stunt', feat === 'gap' || feat === 'shave' || feat === 'under' ? 1 : times);
    };
    stunts.end = (points, crashed) => {
      if (!settings.stunts) return;
      if (crashed) { this.show(`<b>${esc(T().stunt.lost)}</b><span>−${points}</span>`, 1500, 'lost'); return; }
      const record = points > this.best;
      // a single low pass is nothing to announce
      if (points < 200 && !record) { this.hide(); return; }
      if (record) { this.best = points; storage(KEY, String(points)); }
      const text = record ? T().stunt.record : T().stunt.run;
      this.show(`<b>${esc(text)}</b><span>${points}</span>${record ? '' : `<small>${esc(T().stunt.best(this.best))}</small>`}`, 2600, record ? 'record' : 'sum');
      say(`${text}: ${points}`);
      if (record) sound.hit('stunt', 8);
    };
  }

  hide() { this.root.classList.remove('on'); }

  private name(feat: Feat, where: string) {
    const t = T().stunt;
    return feat === 'under' ? (where ? t.under(where) : t.arch) : t[feat];
  }

  private show(html: string, ms: number, kind: string) {
    const e = this.root;
    e.className = '';
    void e.offsetWidth;      // the same words again pop again
    e.innerHTML = html;
    e.className = `on ${kind}`;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), ms);
  }
}
