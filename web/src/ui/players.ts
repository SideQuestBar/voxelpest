// Who is here: the card behind the bar's chip (#online, this visitor's own nickname). Everybody connected, by
// nickname and colour, with what they are doing; from the map, pressing somebody out in the city flies the map to them.
// The list is the server's (net/multiplayer.ts's roster), asked for again every other second while the card is open.
import { T } from '../i18n';
import { AIRCRAFT } from '../controls/aircraft';
import { colourOf, nameOf } from '../net/names';
import { KINDS, WALK, WATCH } from '../net/protocol';

export interface Player { id: number; tag: number; kind: number }

const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as E;
const air = new Set<string>(AIRCRAFT);

export class Players {
  private readonly pop = $('#online-pop');
  private readonly btn = $<HTMLButtonElement>('#online');
  private readonly card = $('#players-card');
  private readonly list = $('#players-list');
  private timer = 0;
  private shown = '';

  // ask: for the list again; go: to somebody; can: whether going is on offer now (the map's view)
  constructor(private readonly on: { ask(): void; go(id: number): void; can(): boolean; me(): number }) {
    this.btn.onclick = () => this.open(!this.isOpen);
    document.addEventListener('pointerdown', (e) => {
      if (!this.card.hidden && !this.pop.contains(e.target as Node)) this.open(false);
    }, true);
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.card.hidden) return;
      const inside = this.card.contains(document.activeElement);
      this.open(false);
      if (inside) this.btn.focus();
    });
    this.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
      if (!b || b.disabled) return;
      this.on.go(+b.dataset.id!);
      this.open(false);
    });
  }

  get isOpen() { return !this.card.hidden; }

  open(on: boolean) {
    if (on === this.isOpen) return;
    this.card.hidden = !on;
    this.btn.setAttribute('aria-expanded', String(on));
    clearInterval(this.timer);
    if (!on) return;
    $('#players-title').textContent = T().who.title;
    this.shown = '';
    this.on.ask();
    this.timer = window.setInterval(() => this.on.ask(), 2000);
  }

  // the server's list: this visitor first, then those out in the city, then those over the map, each by name
  set(players: Player[]) {
    if (this.card.hidden) return;
    const t = T().who, me = this.on.me(), can = this.on.can();
    const rank = (p: Player) => (p.id === me ? 0 : p.kind !== WATCH ? 1 : 2);
    const rows = [...players].sort((a, b) => rank(a) - rank(b) || nameOf(a.tag).localeCompare(nameOf(b.tag)) || a.id - b.id);
    const key = `${can}|${t.title}|` + rows.map((p) => `${p.id}.${p.tag}.${p.kind}`).join();
    if (key === this.shown) return;   // nothing new: the list isn't rebuilt under a finger
    this.shown = key;
    this.list.replaceChildren(...rows.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = String(p.id);
      b.disabled = !can || p.kind === WATCH || p.id === me;
      const dot = document.createElement('i'), name = document.createElement('span'), what = document.createElement('small');
      dot.style.background = colourOf(p.tag);
      name.textContent = nameOf(p.tag);
      const doing = p.kind === WATCH ? t.watch : p.kind === WALK ? t.walk : air.has(KINDS[p.kind]) ? t.fly : t.drive;
      what.textContent = p.id === me ? `${t.you} · ${doing}` : doing;
      b.append(dot, name, what);
      if (!b.disabled) b.title = t.go;
      return b;
    }));
    $('#players-hint').textContent = can ? t.hintMap : t.hintOut;
  }
}
