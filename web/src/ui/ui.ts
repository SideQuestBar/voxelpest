// The page round the map: the mode switch (map, walk, drive, fly), the language switch, the search for places and
// addresses, the time of day and the weather (ui/time.ts), the chip for the vehicle or aircraft where their row doesn't
// fit, the tiles still loading, the speedometer, the about box. style.css lays it out for a mouse, a controller or
// fingers (ui/profile.ts).
import { addressesReady, loadAddresses, searchAddresses, type Place } from '../addresses';
import { changelogHtml } from './changelog';
import { appVersion } from './desktop';
import { lang, onLang, setLang, T, viewName, type Lang } from '../i18n';
import type { Kind } from '../engine/weather';
import type { Meta, View } from '../meta';
import { $, esc, isTouch } from '../util';
import { TimeCard } from './time';

export type Mode = 'map' | 'walk' | 'drive' | 'fly';

const viewOf = (views: [string, View][], k: string) => views.find(([key]) => key === k)![1];

export interface UiHandlers {
  mode(m: Mode): void;
  place(key: string): void;
  address(p: Place): void;
  bar(): void;
  hour(h: number): void;
  date(d: number): void;
  weather(k: Kind): void;
  live(on: boolean): void;
  tutorial(): void;
  menu(): void;
  pick(): void;   // the list of vehicles or aircraft
}

export class Ui {
  private mode: Mode = 'map';
  private pad = false;
  private toastTimer = 0;
  private readonly views: [string, View][];
  private readonly online = $('#online');
  private onlineNow: [number, number] = [0, 0];
  private readonly time: TimeCard;
  private readonly tileFill = $('#tilebar i');
  private readonly tileText = $('#status .txt');
  private busy = false;
  private burst = 0;
  private idleSince = 0;
  private lastTiles = '';
  about: () => void = () => {};
  said: ((text: string | null, secs?: number) => void) | null = null;   // a headset shows it too (vr.ts)

  constructor(meta: Meta, private readonly on: UiHandlers) {
    this.views = Object.entries(meta.views).filter(([k]) => k !== 'sidequest');
    for (const b of document.querySelectorAll<HTMLButtonElement>('#modes button')) b.onclick = () => {
      // pressed at once: walking and driving start once the streets round the spot have loaded
      if (b.getAttribute('aria-pressed') !== 'true') b.classList.add('going');
      on.mode(b.dataset.mode as Mode);
    };
    for (const b of document.querySelectorAll<HTMLButtonElement>('#lang button')) b.onclick = () => setLang(b.dataset.lang as Lang);
    this.time = new TimeCard({ hour: on.hour, date: on.date, weather: on.weather, live: on.live, opened: () => this.closePlaces() });
    $('#pick-btn').onclick = (e) => { on.pick(); if (e.detail) (e.currentTarget as HTMLElement).blur(); };
    $('#bar-go').onclick = () => { on.bar(); this.closePlaces(); };
    $('#tut-btn').onclick = () => on.tutorial();
    $('#menu-btn').onclick = (e) => { on.menu(); if (e.detail) (e.currentTarget as HTMLElement).blur(); };
    const toggle = $('#places-toggle'), panel = $('#places-panel'), search = $<HTMLInputElement>('#places-search');
    toggle.onclick = () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) {
        this.time.open(false);
        if (!isTouch()) search.focus();
      }
    };
    search.oninput = () => this.list(search.value);
    // the addresses come the first time the box is used (600 KB), and the list is drawn again once they are in
    search.onfocus = () => { void loadAddresses().then((ok) => { if (ok && search.value) this.list(search.value); }); };
    search.onkeydown = (e) => {
      if (e.key === 'Enter') document.querySelector<HTMLButtonElement>('#places-list button')?.click();
    };
    document.addEventListener('pointerdown', (e) => { if (!panel.hidden && !$('#places').contains(e.target as Node)) this.closePlaces(); }, true);
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || panel.hidden) return;
      const inside = $('#places').contains(document.activeElement);
      this.closePlaces();
      if (inside) toggle.focus();
    });
    const about = $<HTMLDialogElement>('#about');
    $('#credits').onclick = () => about.showModal();
    this.about = () => about.showModal();
    about.onclick = (e) => { if (e.target === about) about.close(); };
    $('#about-close').onclick = () => about.close();
    void appVersion().then((v) => { $('#version').textContent = `v${v}`; });
    const log = $<HTMLDialogElement>('#changelog');
    $('#changelog-btn').onclick = () => {
      const box = $('#changelog-text');
      if (!box.firstChild) box.innerHTML = changelogHtml();
      log.showModal();
      box.scrollTop = 0;
    };
    log.onclick = (e) => { if (e.target === log) log.close(); };
    $('#changelog-close').onclick = () => log.close();
    this.text();
    onLang(() => this.text());
  }

  private closePlaces() {
    $('#places-panel').hidden = true;
    $('#places-toggle').setAttribute('aria-expanded', 'false');
  }

  private list(q = '') {
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const n = norm(q);
    const ul = $('#places-list');
    ul.innerHTML = '';
    const order = this.placeKeys();
    const items = order.map((k) => [k, viewOf(this.views, k)] as const)
      .filter(([, v]) => !n || norm(v.label).includes(n) || norm(v.label_hu ?? '').includes(n));
    for (const [k, v] of items) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.textContent = viewName(v);
      b.onclick = () => { this.on.place(k); this.closePlaces(); };
      li.appendChild(b);
      ul.appendChild(li);
    }
    // then streets and house numbers (addresses.ts), from two letters on
    if (n.length < 2) return;
    if (!addressesReady()) { void loadAddresses().then((ok) => { if (ok && $<HTMLInputElement>('#places-search').value === q) this.list(q); }); return; }
    const found = searchAddresses(q);
    if (found.length) {
      const head = document.createElement('li');
      head.className = 'pl-head';
      head.textContent = T().addresses;
      ul.appendChild(head);
    } else if (!items.length) {
      const none = document.createElement('li');
      none.className = 'pl-none';
      none.textContent = T().noPlace;
      ul.appendChild(none);
    }
    for (const p of found) {
      const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
      b.className = 'pl-addr';
      b.textContent = p.name;
      s.textContent = p.note;
      b.appendChild(s);
      b.onclick = () => { this.on.address(p); this.closePlaces(); };
      li.appendChild(b);
      ul.appendChild(li);
    }
  }

  private text() {
    const t = T();
    for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) {
      const v = t[e.dataset.t as keyof typeof t];
      if (typeof v === 'string') e.textContent = v;
    }
    $<HTMLInputElement>('#places-search').placeholder = t.search;
    this.setOnline(...this.onlineNow);
    $('#about-text').innerHTML = `${t.aboutHtml}<p class="legal">${t.credits}</p>`;
    $('#tut-btn').setAttribute('aria-label', t.tutAgain);
    $('#tut-btn').title = t.tutAgain;
    for (const [id, label] of [['#menu-btn', t.menu], ['#vr-btn', t.vrEnter]] as const) { $(id).setAttribute('aria-label', label); $(id).title = label; }
    document.title = `${t.title} ${t.titleTail}`;
    $('#credits').textContent = t.creditsShort;
    $('#places-toggle').setAttribute('aria-label', t.places);
    $('#pick-btn').title = t.pickTitle;
    for (const b of document.querySelectorAll<HTMLButtonElement>('#lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang()));
    this.list($<HTMLInputElement>('#places-search').value);
    this.setMode(this.mode);
    this.lastTiles = '';
  }

  setMode(m: Mode) {
    this.mode = m;
    document.body.dataset.mode = m;
    for (const b of document.querySelectorAll<HTMLButtonElement>('#modes button')) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === m));
      b.classList.remove('going');
    }
    const touch = isTouch();
    $('#touch').hidden = !touch || m === 'map';
    $('#touch').dataset.mode = m;
    $('#hud').hidden = m !== 'drive';
  }

  setPad(on: boolean) {
    if (on === this.pad) return;
    this.pad = on;
    this.setMode(this.mode);
    if (on) this.toast(T().padOn);
  }

  toast(text: string) {
    const e = $('#toast');
    e.textContent = text;
    e.hidden = false;
    this.said?.(text);
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { e.hidden = true; }, 2200);
  }

  // the places in the Places list's order, for the menu (ui/menu.ts)
  placeKeys() {
    return [...this.views].sort((a, b) => (a[0] === 'overview' ? -1 : b[0] === 'overview' ? 1 : viewName(a[1]).localeCompare(viewName(b[1]), lang())))
      .map(([k]) => k);
  }

  setHour(h: number) { this.time.show(h); }
  peekHour() { this.time.peek(); }
  setDay(d: number) { this.time.showDay(d); }
  setCity(city: { leaf: number; colour: number; fall: number } | undefined) { this.time.setCity(city); }
  offerSnow(ok: boolean) { this.time.offerSnow(ok); }
  get timeOpen() { return this.time.isOpen; }
  setWeather(k: Kind) { this.time.setWeather(k); }
  setLive(on: boolean) { this.time.setLive(on); }

  // the chip for what is driven or flown: its picture (the one on its button in the row) and its name
  setPick(key: string | null, name = '') {
    const b = $('#pick-btn');
    b.hidden = !key;
    if (!key || b.dataset.key === `${key}|${name}`) return;
    b.dataset.key = `${key}|${name}`;
    const svg = document.querySelector(`#picker button[data-vehicle="${key}"] svg, #picker button[data-aircraft="${key}"] svg`);
    $('.ico', b).replaceChildren(...(svg ? [svg.cloneNode(true)] : []));
    $('b', b).textContent = name;
  }

  // this visitor's nickname and colour among the others (net/names.ts), in the chip
  setNick(name: string, colour: string) {
    $('em', this.online).textContent = name;
    this.online.style.setProperty('--me', colour);
  }

  // how many are here (net/multiplayer.ts), this visitor among them, and how many of them are out in the city rather
  // than over the map; 0: not connected, no chip
  setOnline(online: number, playing: number) {
    this.onlineNow = [online, playing];
    this.online.parentElement!.hidden = online < 1;
    $('b', this.online).textContent = String(online);
    const text = T().online(online, playing);
    this.online.title = text;
    this.online.setAttribute('aria-label', text);
  }

  // tiles on their way: a chip at the bottom in the middle, with how much of this batch has arrived along its edge; it
  // fades once nothing has been loading for a moment
  tiles(loading: number, meshed: number) {
    if (loading > 0) {
      this.idleSince = 0;
      if (!this.busy) {
        this.busy = true;
        this.burst = meshed;
        this.tileFill.style.transition = 'none';
        this.tileFill.style.transform = 'scaleX(0)';
        void this.tileFill.offsetWidth;
        this.tileFill.style.transition = '';
        document.body.classList.add('tiles-loading');
      }
    } else if (this.busy) {
      const now = performance.now();
      if (!this.idleSince) this.idleSince = now;
      else if (now - this.idleSince > 400) {
        this.busy = false;
        document.body.classList.remove('tiles-loading');
      }
    }
    const key = `${loading}/${meshed}`;
    if (key === this.lastTiles) return;
    this.lastTiles = key;
    const got = meshed - this.burst;
    this.tileFill.style.transform = `scaleX(${loading ? Math.max(0.06, got / (got + loading)) : 1})`;
    if (loading) this.tileText.textContent = T().loadingTiles(loading);
  }

  speed(kmh: number) { $('#speed').textContent = String(Math.round(kmh)); }

  hint(text: string | null) {
    const e = $('#hint');
    e.hidden = !text;
    if (text) e.innerHTML = esc(text);
    this.said?.(text, 30);
  }
}
