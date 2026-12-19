// Budapest in voxels: the viewer. A map to fly over, a walk at street level, a taxi (or a Trabant, a police car, a
// bicycle, a bus, a supercar) to drive and four aircraft to fly, at any hour of the day or live, rain or shine, in
// English or Hungarian, on a screen or in a VR headset (vr.ts). The rendering engine is in engine/, the ways of moving
// in controls/, the page round it in ui/.
import * as THREE from 'three';
import { Input, PAD } from './controls/input';
import { initAnalytics, track, trackSoon } from './analytics';
import { keepAlive, startLite } from './recover';
import { initPwa } from './pwa';
import { initOffline } from './offline';
import { Car } from './controls/drive';
import { Flyer } from './controls/fly';
import { lampLit } from './controls/kit';
import { outside } from './controls/seat';
import { MapControls } from './controls/orbit';
import { Walker } from './controls/walk';
import { loadSeasons } from './engine/foliage';
import { Relief } from './engine/relief';
import { makeMaterial } from './engine/material';
import { Sky } from './engine/sky';
import { Streets, type StreetKind } from './engine/streets';
import { Tiles } from './engine/tiles';
import { isKind, Weather, type Kind } from './engine/weather';
import { World } from './engine/world';
import { lang, onLang, setLang, T, viewName } from './i18n';
import { budapestHour, Live } from './live';
import { loadMeta, MAT, type Label, type V3, type View } from './meta';
import { budapestDay, dateOf, dayName, loadClimate, parseDay, snowy, yearDays } from './season';
import { desktop, mobileApp, noLinks, stripLinks } from './ui/desktop';
import { fullscreenButton } from './ui/fullscreen';
import { padCursor } from './ui/cursor';
import { inputProfile } from './ui/profile';
import { PadHints } from './ui/padhints';
import { Labels } from './ui/labels';
import { Locate } from './ui/locate';
import { Pin } from './ui/pin';
import type { Place } from './addresses';
import { Menu, type MenuRow } from './ui/menu';
import { Minimap } from './ui/minimap';
import { Promo } from './ui/promo';
import { Stats } from './ui/stats';
import { clock } from './ui/time';
import { Tutorial } from './ui/tutorial';
import { FlyHud, NAME as AIR_NAME } from './ui/flyhud';
import { AIRCRAFT, type AircraftKind } from './controls/aircraft';
import { KINDS as VEHICLES, type VehicleKind } from './controls/vehicles';
import { onSetting, setSetting, settings, type Instruments, type MapTone, type Settings, type VrDetail } from './settings';
import { VR } from './vr';
import { Multiplayer, multiplayerUrl, type Me } from './net/multiplayer';
import { Players } from './ui/players';
import { AUX } from './net/protocol';
import { AirSound } from './engine/airsound';
import { Feed } from './engine/feed';
import { BigMap } from './ui/bigmap';
import { Dash } from './ui/dash';
import { MapSheet, type Spot } from './ui/mapsheet';
import { Ui, type Mode } from './ui/ui';
import { NAME as VEHICLE_NAME, VehiclePicker } from './ui/vehicles';
import { $, clamp, isTouch } from './util';
import { reachFor, setDetail, vrTune } from './vrtune';
import './style.css';

declare global {
  interface Window {
    __ready?: boolean;
    __three?: Record<string, unknown>;
    // the loading screen (index.html)
    bvLoader?: { progress(p: number, text?: string): void; done(then?: () => void): void; fail(text: string): void };
  }
}

const qs = new URLSearchParams(location.search);
// ?ui=0 (or false / off; `ui=0` as an argument of the desktop app): nothing over the picture, for recordings and displays
if (['0', 'false', 'off'].includes(qs.get('ui') ?? '')) document.body.classList.add('noui');
if (qs.get('promo') === '0') document.body.classList.add('nopromo');
// iOS Safari ignores user-scalable=no: a pinch anywhere would zoom the page rather than the map
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
// no pull-to-refresh: a drag that starts on the title, the cards or the bar must not scroll (or reload) the page; the
// lists and dialogs that do scroll keep theirs. Buttons and links are left alone (style.css: touch-action none, so
// nothing scrolls from them either): a finger wobbles as it taps, and a cancelled touchmove can cost iOS the click
document.addEventListener('touchmove', (e) => {
  if (!(e.target as Element | null)?.closest?.('#places-list, #players-list, dialog, .am-list, #mc-panel, button, a')) e.preventDefault();
}, { passive: false });

const loader = window.bvLoader;
const failed = (e: unknown): never => { loader?.fail(T().loadFailed); throw e; };
loader?.progress(0.12, T().loadingMeta);
const meta = await loadMeta().catch(failed);
loader?.progress(0.2, T().loadingCity(0, 1));
// the canvas fills #app, the whole screen under the notch and the home bar (index.html: viewport-fit=cover); its size
// follows #app's, which follows the dynamic viewport (Safari's toolbar coming and going)
const app = $('#app');
let vw = app.clientWidth || innerWidth, vh = app.clientHeight || innerHeight;
const renderer = (() => {
  try {
    return new THREE.WebGLRenderer({ antialias: !isTouch(), powerPreference: 'high-performance', preserveDrawingBuffer: qs.has('shot') });
  } catch (e) { return failed(e); }
})();
// the last start died on this device: lighter this time (recover.ts); ?dpr=, ?shadow=, ?budget= (MB), ?err= to try by hand
const lite = startLite(qs, isTouch());
// a headset's own browser runs on a phone's chip, and draws everything twice: the phones' lighter picture there too
const headset = /OculusBrowser|Quest|Pico|Wolvic/i.test(navigator.userAgent);
const light = isTouch() || lite.level > 0 || headset;
// what VR draws: far less in a standalone headset (vrtune.ts; ?vrreach=, ?vrbudget= ... to try others on it)
const vrtune = vrTune(qs, headset);
setDetail(vrtune, settings.vrDetail);
renderer.setPixelRatio(Math.min(devicePixelRatio, +(qs.get('dpr') ?? (light ? lite.dpr : 2))));
renderer.setSize(vw, vh, false);
const shadowSize = +(qs.get('shadow') ?? (light ? lite.shadow : 4096));
renderer.shadowMap.enabled = shadowSize > 0;
renderer.shadowMap.type = THREE.PCFShadowMap;
// the shadow map is drawn when what it shows changed, not every frame (frame(), below)
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('#app').appendChild(renderer.domElement);
// a lost WebGL context (iOS takes it from a page left in the background): the tiles' data went to the GPU and
// nowhere else, so start again once the browser gives one back
renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); renderer.setAnimationLoop(null); track('contextlost'); });
renderer.domElement.addEventListener('webglcontextrestored', () => location.reload());
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, vw / vh, 0.3, 40000);

const { mat, fading, look, depth, lamps } = makeMaterial(meta, light);
lampLit(lamps);
const tiles = new Tiles(meta, mat, fading);
tiles.depth = depth;
if (meta.foliage) {  // trees that go bare: their trunks and branches, and what stands behind them, keep their faces
  tiles.see = Uint8Array.from(meta.palette, (p) => +(p[3] === MAT.LEAF));
}
// phones: a little coarser and quicker to forget tiles. An iPhone reloads a page that takes too much memory, and the
// map with its trees and seasons did while moving round
if (light) { tiles.err = 2.9 * lite.err; tiles.keepMs = 4000; tiles.recycle = 16; tiles.budget = lite.budget * 1e6; }
if (qs.has('err')) tiles.err = +qs.get('err')!;
if (qs.has('budget')) tiles.budget = +qs.get('budget')! * 1e6;
scene.add(tiles.group);
const world = new World(tiles, meta);
const sky = new Sky(scene, look, meta, shadowSize);
const weather = new Weather(scene, isTouch());
const input = new Input($('#touch'));
const map = new MapControls(camera, renderer.domElement, input);
// the ground everywhere, coarsely (and the city from above, for the minimap), read from the coarsest tiles
const relief = new Relief(tiles, meta);
const groundAt = (x: number, z: number) => world.groundAt(x, z) ?? relief.groundAt(x, z) ?? 8;
map.floor = groundAt;
map.bounds = [-400, -400, meta.W * meta.vox + 400, meta.D * meta.vox + 400];
const walker = new Walker(camera, world, input, renderer.domElement);
const car = new Car(scene, camera, world, input, renderer.domElement, weather.levels);
const sound = new AirSound();   // what flying sounds like
const flyer = new Flyer(scene, camera, world, input, renderer.domElement, sound);
flyer.north = meta.theta_deg * Math.PI / 180;
flyer.bounds = [-400, -400, meta.W * meta.vox + 400, meta.D * meta.vox + 400];
flyer.farGround = (x, z) => relief.groundAt(x, z);

// ---------------------------------------------------------------- state
let mode: Mode = 'map';
let hour = qs.has('hour') ? +qs.get('hour')! : 12;
let day = parseDay(qs.get('date')) ?? budapestDay();
let switching = false;

// what the analytics record of the time and the date chosen: 14:30 and its hour, 11-10 and its month
const two = (n: number) => String(n).padStart(2, '0');
const timeData = () => ({ time: `${two(Math.floor(hour) % 24)}:${two(Math.round((hour % 1) * 60) % 60)}`, hour: Math.floor(hour) % 24 });
const dateData = () => { const d = dateOf(day); return { date: `${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`, month: d.getUTCMonth() + 1 }; };
const ui = new Ui(meta, {
  mode: (m) => setMode(m),
  place: (k) => goView(k),
  address: (p) => goAddress(p),
  bar: () => goBar(),
  hour: (h) => { manual(); hour = h; ui.setHour(h); trackSoon('time', timeData(), 8000); },
  date: (d) => { manual(); setDay(d); trackSoon('date', dateData(), 8000); },
  weather: (k) => { manual(); setWeather(k); track('weather', { weather: k }); },
  live: (on) => { setLive(on); track('live', { on }); },
  tutorial: () => { tutorial.show(mode); track('help', { tab: mode }); },
  menu: () => menu.toggle(),
  pick: () => menu.show('pick'),
});
ui.setHour(hour);
// live unless the URL sets the hour or the weather (?snow=1 from older links), or says live=0
const wq = qs.get('weather') ?? (qs.get('snow') === '1' ? 'snow' : null);
const live = new Live((r) => setWeather(r.kind, r.cover, !window.__ready));
let liveMinute = -1;
setWeather(isKind(wq) ? wq : 'clear', undefined, true);
setLive(qs.get('live') !== '0' && !qs.has('hour') && !isKind(wq) && !qs.has('date'));
setDay(day);
void loadClimate().then(() => setDay(day));
void loadSeasons(meta, look.season).then((ph) => ui.setCity(ph?.city));

function setWeather(k: Kind, cover?: number, now = false) {
  weather.set(k, cover, now);
  ui.setWeather(k);
  ui.offerSnow(snowy(day) || k === 'snow');
}
// the date drives the sun, the trees and the lawns; snow only around dates it can fall (live weather is what it is)
function setDay(d: number) {
  day = clamp(Math.round(d), 1, yearDays());
  sky.day = day;
  look.season.day.value = day;
  ui.setDay(day);
  if (!snowy(day) && weather.kind === 'snow' && !live.on) setWeather('rain');
  else ui.offerSnow(snowy(day) || weather.kind === 'snow');
}
function setLive(on: boolean) {
  live.set(on);
  ui.setLive(on);
  liveMinute = -1;
  if (on) liveClock();
}
const manual = () => { if (live.on) setLive(false); };
function liveClock() {
  hour = budapestHour();
  const m = Math.floor(hour * 60);
  if (m !== liveMinute) {  // the card shows the minute begun, as a clock does; Budapest's date turns at its midnight
    liveMinute = m;
    if (budapestDay() !== day) setDay(budapestDay());
    ui.setHour(m / 60);
  }
}
const labels = new Labels($('#labels'), meta.labels, (l) => goLabel(l));
const hints = new PadHints();
// what the settings switch on and off (settings.ts; the minimap and the instruments listen for themselves)
function applySettings() {
  labels.on = settings.names;
  document.body.classList.toggle('no-speed', !settings.speed);
  hints.on = settings.hints;
}
onSetting((_, key) => { applySettings(); track('setting', { key, on: settings[key] === true || settings[key] === 'all' }); });
applySettings();
const promo = new Promo(meta.sidequest, () => { track('bar', { from: 'map' }); goBar(); });
const tutorial = new Tutorial(() => input.pad.on);
const stats = qs.get('fps') === '1' ? new Stats() : null;
// the website's full-screen button; the desktop app has its own full screen, in its menu
const fs = desktop || mobileApp ? null : fullscreenButton($<HTMLButtonElement>('#fs-btn'), (text) => ui.toast(text));
// the menu (the controller's Menu button; Esc in the desktop app). Time & weather's rows: label, value, ◀ ▶, A
const KINDS: Kind[] = ['clear', 'cloudy', 'rain', 'snow'];
const timeRows: MenuRow[] = [
  // a week a press, round the year
  { label: () => T().date, value: () => dayName(day), step: (d) => { manual(); setDay(((day - 1 + 7 * d + yearDays()) % yearDays()) + 1); trackSoon('date', dateData()); } },
  { label: () => T().menuHour, value: () => clock(hour), step: (d) => stepHour(d) },
  { label: () => T().weather, value: () => T()[weather.kind], step: (d) => {
    manual();
    const kinds = snowy(day) ? KINDS : KINDS.slice(0, 3);  // no snow on dates it can't fall
    setWeather(kinds[(Math.max(kinds.indexOf(weather.kind), 0) + d + kinds.length) % kinds.length]);
    trackSoon('weather', { weather: weather.kind }, 1500);
  } },
  { label: () => T().live, on: () => live.on, press: () => { setLive(!live.on); track('live', { on: live.on }); } },
];
function stepHour(d: number) {
  manual();
  hour = ((d > 0 ? Math.floor(hour + 1e-6) + 1 : Math.ceil(hour - 1e-6) - 1) + 24) % 24;
  ui.setHour(hour);
  trackSoon('time', timeData());
}
// Settings: the language, what shows over the picture, how the stick flies, VR's comfort
const flip = (key: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings], label: () => string, show?: () => boolean): MenuRow =>
  ({ label, on: () => settings[key], press: () => setSetting(key, !settings[key]), show });
const INSTR: Instruments[] = ['all', 'basic', 'off'], TONES: MapTone[] = ['auto', 'light', 'dark'];
const DETAILS: VrDetail[] = ['low', 'medium', 'high'];
function reNick() { if (net) { net.rename(); ui.setNick(net.name, net.colour); } }
const settingRows: MenuRow[] = [
  { label: () => T().language, value: () => (lang() === 'hu' ? 'Magyar' : 'English'), step: () => setLang(lang() === 'hu' ? 'en' : 'hu') },
  flip('minimap', () => T().setMinimap),
  flip('northUp', () => T().setNorthUp),
  { label: () => T().setMapTone, value: () => T().tone[settings.mapTone],
    step: (d) => setSetting('mapTone', TONES[(TONES.indexOf(settings.mapTone) + d + TONES.length) % TONES.length]) },
  flip('names', () => T().names),
  flip('speed', () => T().setSpeed),
  flip('hints', () => T().setHints, () => input.pad.on),
  { label: () => T().setInstruments, value: () => T().instr[settings.instruments],
    step: (d) => setSetting('instruments', INSTR[(INSTR.indexOf(settings.instruments) + d + INSTR.length) % INSTR.length]) },
  flip('assist', () => T().setAssist),
  flip('sound', () => T().setSound),
  flip('invert', () => T().setInvert),
  flip('seat', () => T().setSeat, () => !vr.on),
  flip('droneCam', () => T().setDroneCam, () => !vr.on),
  flip('vrSeat', () => T().setVrSeat, () => vr.supported),
  flip('others', () => T().setOthers, () => !!net),
  // this visitor's nickname among them; pressing draws another, with another colour
  { label: () => T().setNick, value: () => net?.name ?? '', press: reNick, step: reNick, show: () => !!net && settings.others },
  flip('snapTurn', () => T().setSnap, () => vr.supported),
  flip('vignette', () => T().setVignette, () => vr.supported),
  { label: () => T().setVrDetail, value: () => T().detail[settings.vrDetail], show: () => vr.supported,
    step: (d) => setSetting('vrDetail', DETAILS[(DETAILS.indexOf(settings.vrDetail) + d + DETAILS.length) % DETAILS.length]) },
  flip('vrShadows', () => T().setVrShadows, () => vr.supported),
  flip('vrStats', () => T().setVrStats, () => vr.supported),
];
const menu = new Menu(desktop, fs, {
  places: () => ui.placeKeys().map((k) => [k, viewName(meta.views[k])]),
  place: (k) => goView(k),
  bar: () => { track('bar', { from: 'menu' }); goBar(); },
  map: () => bigmap.show(),
  help: () => { tutorial.show(mode); track('help', { tab: mode, from: 'menu' }); },
  about: () => ui.about(),
  rows: timeRows,
  settings: settingRows,
  // the vehicle when driving, the aircraft when flying: on a phone this is where they are chosen
  pick: () => (mode === 'drive' ? { title: T().vehicle, items: VEHICLES.map((k) => [k, T()[VEHICLE_NAME[k]]] as [string, string]), current: car.kind,
    choose: (k) => vehicles.pick(k as VehicleKind) }
    : mode === 'fly' ? { title: T().aircraft, items: AIRCRAFT.map((k) => [k, T()[AIR_NAME[k]]] as [string, string]), current: flyer.kind,
      choose: (k) => flyHud.pick(k as AircraftKind) } : null),
  vr: { supported: () => vr.supported, on: () => vr.on, toggle: () => toggleVr() },
  pad: () => input.pad.on,
});
if (noLinks) stripLinks();
// the dot for where you are: the map flies over it from the side it's seen from; tapping it walks from the street
const locate = new Locate(meta, scene, {
  ground: async (x, z) => {
    const s = tiles.levels[tiles.levels.length - 1], L = tiles.N * s * meta.vox;
    await tiles.ready(s, Math.floor(x / L), Math.floor(z / L));
    return world.groundAt(x, z) ?? 8;
  },
  fly: (x, y, z, r) => {
    if (mode !== 'map') return;
    const d = new THREE.Vector3().subVectors(camera.position, map.ctl.target).setY(0).normalize(), k = Math.max(160, r * 3);
    map.flyTo([x + d.x * k, y + k * 0.75, z + d.z * k], [x, y, z]);
  },
  walk: (x, z) => { void setMode('walk', { x, z, heading: Math.atan2(z - camera.position.z, x - camera.position.x) }); },
  toast: (t) => ui.toast(t),
});
// an address from the search: a pin over it; the map flies there from the side it is seen from, a walker, driver or
// pilot goes to the street nearest to it
const pin = new Pin((x, z) => { if (mode === 'map') void setMode('walk', { x, z, heading: Math.atan2(z - camera.position.z, x - camera.position.x) }); });
function goAddress(p: Place) {
  track('address', { house: p.house });   // that one was chosen, never which
  const y = groundAt(p.x, p.z);
  pin.set(p.name, p.x, y, p.z);
  redraw = true;
  // the roof, when the pin stands in a house: known once the finest tile under it is in
  const s = tiles.levels[tiles.levels.length - 1], L = tiles.N * s * meta.vox;
  void tiles.ready(s, Math.floor(p.x / L), Math.floor(p.z / L)).then(() => {
    if (pin.x !== p.x || pin.z !== p.z) return;
    const col = world.column(p.x, p.z);
    let top = world.groundAt(p.x, p.z) ?? y;
    if (col) for (let k = 0; k < col.length; k += 3) top = Math.max(top, col[k + 1]);
    pin.lift(top);
    redraw = true;
  });
  if (mode !== 'map') {
    const h = here();
    void setMode(mode, { x: p.x, z: p.z, heading: Math.atan2(p.z - h.z, p.x - h.x) });
    return;
  }
  const d = new THREE.Vector3().subVectors(camera.position, map.ctl.target).setY(0).normalize(), k = p.house ? 170 : 330;
  map.flyTo([p.x + d.x * k, y + k * 0.8, p.z + d.z * k], [p.x, y, p.z]);
}
const vehicles = new VehiclePicker(car, input, (text) => ui.toast(text));
const flyHud = new FlyHud(flyer, input, (text) => ui.toast(text));
const dash = new Dash(car, flyer, flyHud);
// the minimap, with its compass; a click on it opens the map of the city over the whole screen (ui/bigmap.ts)
const minimap = new Minimap(relief, meta, { open: () => bigmap.show() });
const mapDots = () => (net?.active ? net.peers.dots(dots) : []);
const mapYou = () => ({ x: mini.x, z: mini.z, heading: mini.heading, arrow: mini.arrow });
const bigmap = new BigMap(new MapSheet(relief, meta), relief, { mode: () => mode, you: mapYou, dots: mapDots, go: (m, spot) => goSpot(m, spot) });
// a spot chosen on it: the map flies over it (a place as its view has it), the others go to the nearest street, or
// into the air above
function goSpot(m: Mode, spot: Spot) {
  track('bigmap-go', { mode: m });
  const v = spot.view ? meta.views[spot.view] : undefined, h = here(), y = groundAt(spot.x, spot.z);
  const heading = Math.atan2(spot.z - h.z, spot.x - h.x);
  if (m !== 'map') { void setMode(m, v ? towards(v) : { x: spot.x, z: spot.z, heading }); return; }
  const over: [V3, V3] = v ? [v.pos, v.target] : [[spot.x - Math.cos(heading) * 260, y + 210, spot.z - Math.sin(heading) * 260], [spot.x, y, spot.z]];
  if (mode === 'map') { if (vr.on) vr.view(...over); else map.flyTo(...over); return; }
  void setMode('map', { x: spot.x, z: spot.z, heading }).then(() => { if (mode === 'map') { if (vr.on) vr.view(...over); else map.flyTo(...over); } });
}
// driving and flying from the seat or from behind: one choice for a screen, one for a headset; the drone's on a screen
// is its own, since it is flown from its camera unless told otherwise
const seatKey = () => (vr.on ? 'vrSeat' : mode === 'fly' && flyer.kind === 'drone' ? 'droneCam' : 'seat');
function setSeat(on: boolean) { setSetting(seatKey(), on); track('seat', { on, vr: vr.on }); }
const viewBtn = $<HTMLButtonElement>('#view-btn');
function seats() {
  car.first = vr.on ? settings.vrSeat : settings.seat;
  flyer.first = vr.on ? settings.vrSeat : flyer.kind === 'drone' ? settings.droneCam : settings.seat;
  viewBtn.setAttribute('aria-pressed', String(settings[seatKey()]));
}
viewBtn.onclick = (e) => { setSeat(!settings[seatKey()]); if (e.detail) viewBtn.blur(); };
const viewText = () => { viewBtn.title = T().viewBtn; viewBtn.setAttribute('aria-label', T().viewBtn); };
onLang(viewText);
viewText();
// VR (vr.ts): the headset looks through its own camera in a rig that follows the modes
const vr = new VR(renderer, scene, input, {
  walker, car, flyer, dash, ground: groundAt, bounds: [0, 0, meta.W * meta.vox, meta.D * meta.vox], minimap: minimap.canvas, kmh: () => car.kmh,
  labels: meta.labels, views: meta.views, clock: () => `${dayName(day)} · ${clock(hour)}`,
  tune: vrtune,
  drawn: () => `${(renderer.info.render.triangles / 1e6).toFixed(1)} M tris · ${renderer.info.render.calls} draws · ${Math.round(tiles.bytes / 1e6)} MB`,
  land: (x, z, heading) => { void setMode('walk', { x, z, heading }); },
  menu: {
    places: () => ui.placeKeys().map((k) => [k, viewName(meta.views[k])]),
    place: (k) => goView(k),
    bar: () => { track('bar', { from: 'vr' }); goBar(); },
    mode: () => mode, setMode: (m) => { void setMode(m); },
    vehicles: () => ({ items: VEHICLES.map((k) => [k, T()[VEHICLE_NAME[k]]] as [string, string]), current: mode === 'drive' ? car.kind : null,
      choose: (k) => { vehicles.pick(k as VehicleKind); if (mode !== 'drive') void setMode('drive'); } }),
    aircraft: () => ({ items: AIRCRAFT.map((k) => [k, T()[AIR_NAME[k]]] as [string, string]), current: mode === 'fly' ? flyer.kind : null,
      choose: (k) => { flyHud.pick(k as AircraftKind); if (mode !== 'fly') void setMode('fly'); } }),
    first: () => settings.vrSeat, setFirst: (on) => setSetting('vrSeat', on),
    days: () => yearDays(), day: () => day, setDay: (d) => { manual(); setDay(d); trackSoon('date', dateData()); }, dayName: () => dayName(day, true),
    hour: () => hour, setHour: (h) => { manual(); hour = h; ui.setHour(h); trackSoon('time', timeData()); }, clock: () => clock(hour),
    weather: () => weather.kind, setWeather: (k) => { manual(); setWeather(k); track('weather', { weather: k }); }, snowy: () => snowy(day),
    live: () => live.on, setLive: (on) => { setLive(on); track('live', { on }); },
    settings: settingRows, sheet: new MapSheet(relief, meta), you: mapYou, dots: mapDots, go: (m, spot) => goSpot(m, spot),
    recentre: () => vr.recentre(), exit: () => vr.exit(),
  },
});
ui.said = (text, secs) => { if (vr.on) vr.say(text, secs); };
// the sound's button, beside the aircraft
const soundBtn = $<HTMLButtonElement>('#sound-btn');
soundBtn.onclick = (e) => { setSetting('sound', !settings.sound); if (e.detail) soundBtn.blur(); };
const soundText = () => { soundBtn.setAttribute('aria-pressed', String(settings.sound)); soundBtn.title = T().soundBtn; soundBtn.setAttribute('aria-label', T().soundBtn); };
onSetting(soundText);
onLang(soundText);
soundText();
const vrBtn = $<HTMLButtonElement>('#vr-btn');
// the sun's shadows in the headset only when asked (settings.vrShadows): another pass over the city, every frame
// while driving or flying. Turning them off or on changes the light count, and three.js recompiles every program: so
// only at the way in and out, while the headset is dark, and when the setting changes.
const vrShadows = () => {
  const cast = shadowSize > 0 && (!vr.on || settings.vrShadows);
  if (sky.sun.castShadow !== cast) { sky.sun.castShadow = cast; renderer.shadowMap.needsUpdate = true; }
};
onSetting((s, key) => {
  if (key === 'vrShadows') vrShadows();
  if (key === 'vrDetail') { setDetail(vrtune, s.vrDetail); if (vr.on) { tiles.err = vrtune.err; tiles.tight = 1; } }
});
let screenTiles: { err: number; budget: number } | null = null;
vr.onChange = (on) => {
  vrBtn.hidden = !vr.supported;
  vrBtn.classList.toggle('on', on);
  minimap.forced = on;
  // two pictures a frame: the headset's own level of detail and memory for tiles (vrtune.ts), and tiles swap level
  // rather than dissolve
  if (on && !screenTiles) {
    screenTiles = { err: tiles.err, budget: tiles.budget };
    tiles.err = vrtune.err;
    if (vrtune.budget > 0) tiles.budget = vrtune.budget;
    tiles.tight = 1;
  } else if (!on && screenTiles) {
    tiles.err = screenTiles.err; tiles.budget = screenTiles.budget; tiles.tight = 1; screenTiles = null;
    tiles.reach = 0;
    fit();
  }
  tiles.setDissolve(!on || vrtune.fade);
  vrShadows();
  // every program the scene will want, now while the headset is dark: a first exhaust puff or vehicle compiled in the
  // middle of a ride was a freeze on a headset's chip (the shadows' change recompiles them all anyway)
  if (on) renderer.compileAsync(scene, camera).catch(() => {});
  else questStart();
  if (on) { walker.unlock(); menu.close(); tutorial.close(); bigmap.close(); }
  track('vr', { on });
};
async function toggleVr() {
  if (vr.on) { vr.exit(); return true; }
  return vr.enter(camera.position, map.ctl.target);
}
vrBtn.onclick = () => { void toggleVr().then((ok) => { if (!ok) ui.toast(T().vrRefused); }); };
// The Quest app (quest/: the site as an immersive PWA in the Meta Horizon Store) opens it at ?quest=1: straight into
// the headset. The tap on the app's icon is the user activation requestSession needs, if it is still fresh once
// WebXR says it is there; else the next click or key.
const questApp = qs.has('quest');
let questTried = false;
function questStart() {
  if (!questApp || questTried || !vr.supported || vr.on) return;
  questTried = true;
  void toggleVr().then((ok) => {
    if (ok) return;
    ui.toast(T().vrClickToEnter);
    const once = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') return;
      removeEventListener('click', once, true);
      removeEventListener('keydown', once, true);
      if (!vr.on) void toggleVr().then((ok2) => { if (!ok2) ui.toast(T().vrRefused); });
    };
    addEventListener('click', once, true);
    addEventListener('keydown', once, true);
  });
}

// ---------------------------------------------------------------- other people (net/multiplayer.ts)
// Whoever walks, drives or flies is seen by the others near them, and everybody is counted in the bar's chip. Only with
// a server's address in the build (MULTIPLAYER_URL), and until the Settings' "Other people" is switched off
const netUrl = multiplayerUrl(qs);
const net = netUrl ? new Multiplayer(netUrl, scene, renderer, camera) : null;
const me: Me = { kind: 'watch', pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), aux: 0, brake: false, lights: false, low: false };
const UP = new THREE.Vector3(0, 1, 0), dots: number[] = [];
if (net) {
  net.onCount = (online, playing) => { ui.setOnline(online, playing); if (!online) players.open(false); };
  net.onRoster = (all) => players.set(all);
  ui.setNick(net.name, net.colour);
  onSetting((s, key) => { if (key === 'others') net.set(s.others); });
}
// the list behind the chip: from the map, pressing somebody out in the city flies there (where they were last heard of)
const players = new Players({
  ask: () => net?.who(),
  me: () => net?.id ?? 0,
  can: () => mode === 'map',
  go: (id) => {
    const p = net?.peers.all.get(id);
    if (!p || !p.count || mode !== 'map') return;
    const y = groundAt(p.pos.x, p.pos.z);
    const d = new THREE.Vector3().subVectors(camera.position, map.ctl.target).setY(0).normalize(), k = 170;
    map.flyTo([p.pos.x + d.x * k, y + k * 0.8, p.pos.z + d.z * k], [p.pos.x, y, p.pos.z]);
    track('player');
  },
});
// this visitor, as the others are told
function tellMe() {
  me.brake = me.lights = me.low = false;
  me.aux = 0;
  if (mode === 'walk') {
    me.kind = 'walk';
    me.pos.copy(walker.feet);
    me.quat.setFromAxisAngle(UP, -walker.yaw);
    me.vel.set(walker.hv.x, walker.vy, walker.hv.y);
    me.aux = walker.pitch * AUX.pitch;
    me.low = walker.swimming;
  } else if (mode === 'drive') {
    me.kind = car.kind;
    me.pos.copy(car.pos);
    me.quat.copy(car.quat);
    me.vel.copy(car.vel);
    me.aux = car.steer * AUX.steer;
    me.brake = car.braking;
    me.lights = car.flashing && car.kind === 'police';
  } else if (mode === 'fly') {
    me.kind = flyer.kind;
    me.pos.copy(flyer.pos);
    me.quat.copy(flyer.q);
    me.vel.copy(flyer.vel);
    me.aux = flyer.power * AUX.power;
    me.low = flyer.gearDown;
  } else {
    // over the map: nobody to see, but the others are shown round what it looks at
    me.kind = 'watch';
    const at = vr.on ? vr.where() : map.ctl.target;
    me.pos.set(at.x, 0, at.z);
    me.vel.set(0, 0, 0);
  }
  return me;
}

// ---------------------------------------------------------------- places
// a spot at street level in front of what a camera looks at: part of the way back towards the camera
function before(pos: V3 | THREE.Vector3, target: V3 | THREE.Vector3) {
  const [px, pz] = Array.isArray(pos) ? [pos[0], pos[2]] : [pos.x, pos.z];
  const [tx, tz] = Array.isArray(target) ? [target[0], target[2]] : [target.x, target.z];
  const d = Math.hypot(px - tx, pz - tz), k = Math.min(0.35 * d, 120) / Math.max(d, 1e-3);
  return { x: tx + (px - tx) * k, z: tz + (pz - tz) * k, heading: Math.atan2(tz - pz, tx - px) };
}

// on foot or by car towards a view: from its camera if that stands indoors, else in front of what it looks at; the
// Parliament and Kossuth tér from the square by the flag, facing the Parliament (meta.spawn)
function towards(v: View): At {
  const sp = meta.spawn;
  if (sp && (v === meta.views.parliament || v === meta.views.kossuth)) return { x: sp.x, z: sp.z, heading: sp.heading, exact: true };
  if (!v.walk) return before(v.pos, v.target);
  return { x: v.pos[0], z: v.pos[2], y: v.pos[1], heading: Math.atan2(v.target[2] - v.pos[2], v.target[0] - v.pos[0]), exact: true };
}

function goView(key: string) {
  track('place', { place: key });
  const v = meta.views[key];
  if (!v) return;
  if (mode !== 'map') {
    void setMode(mode, towards(v));
    return;
  }
  if (vr.on) vr.view(v.pos, v.target);
  else map.flyTo(v.pos, v.target);
}

function goLabel(l: Label) {
  const v = Object.entries(meta.views).find(([, w]) => w.label === l.en || w.label_hu === l.name || viewName(w) === l.name);
  if (v) return goView(v[0]);
  if (mode !== 'map') return;
  const t: V3 = [l.x + 0.5, l.g + Math.min((l.z - l.g) * 0.5, 40), l.y + 0.5];
  const d = new THREE.Vector3().subVectors(camera.position, map.ctl.target).setY(0).normalize();
  map.flyTo([t[0] + d.x * 330, t[1] + 220, t[2] + d.z * 330], t);
}

// in front of the bar: on foot a few steps back from the door, across the pavement, looking at its front; by car on
// the street outside
function atBar(m: Mode): At | undefined {
  const bar = meta.sidequest;
  if (!bar) return undefined;
  const h = bar.heading ?? 0, [dx, dz] = bar.door ?? [bar.x, bar.y];
  if (m === 'drive') return { x: dx, z: dz, heading: h + Math.PI / 2 };
  return { x: dx - Math.cos(h) * 7, z: dz - Math.sin(h) * 7, heading: h, exact: true, look: [bar.x, bar.y] };
}

function goBar() {
  if (!meta.sidequest) return;
  if (mode === 'map') {
    const v = meta.views.sidequest;
    if (v && vr.on) vr.view(v.pos, v.target);
    else if (v) map.flyTo(v.pos, v.target);
    return;
  }
  void setMode(mode, atBar(mode));
}

// ---------------------------------------------------------------- finding a place to stand or drive
const streets = new Streets(tiles, meta);
relief.classes = streets.cls;

async function groundLoaded(x: number, z: number, r: number) {
  const s = tiles.levels[tiles.levels.length - 1], L = tiles.N * s * meta.vox, waits: Promise<void>[] = [];
  for (let tx = Math.floor((x - r) / L); tx <= Math.floor((x + r) / L); tx++) {
    for (let ty = Math.floor((z - r) / L); ty <= Math.floor((z + r) / L); ty++) {
      if (tx >= 0 && ty >= 0 && tx < tiles.dims[s].nx && ty < tiles.dims[s].ny) waits.push(tiles.ready(s, tx, ty));
    }
  }
  await Promise.all(waits);
}

// The nearest spot within R m of (x, z) to start on foot (a pavement, square, footway or road), by bike (a road, cycle
// lane or pavement) or by car (a carriageway), on the street network: never in a building, on a roof, in the river or
// in a closed courtyard (engine/streets.ts). Needs the finest tiles round it: `await groundLoaded(x, z, r)` first.
function streetSpot(x: number, z: number, kind: StreetKind, R = 80) {
  return streets.spot(x, z, kind, R);
}
const findSpot = (x: number, z: number, road: boolean, R = 120) => streetSpot(x, z, road ? 'road' : 'foot', R);
// on foot a pavement; a vehicle where it may go (the bike also on cycle lanes and pavements)
const kindFor = (m: Mode): StreetKind => (m === 'walk' ? 'foot' : car.spec.ground);

// along the road: the direction in which it runs furthest, the nearer the wished one the better
function roadHeading(x: number, z: number, wish: number) {
  let best = wish, score = -1;
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * 2 * Math.PI;
    let n = 0;
    while (n < 40 && streets.isRoad(world.topPalette(x + Math.cos(a) * n, z + Math.sin(a) * n))) n++;
    const s = n + 6 * Math.cos(a - wish);
    if (s > score) { score = s; best = a; }
  }
  return best;
}

function here() {
  if (vr.on && mode === 'map') return vr.where();
  if (mode === 'walk') return { x: walker.feet.x, z: walker.feet.z, heading: walker.yaw };
  if (mode === 'drive') return { x: car.pos.x, z: car.pos.z, heading: car.heading };
  if (mode === 'fly') return { x: flyer.pos.x, z: flyer.pos.z, heading: flyer.heading() };
  return before(camera.position, map.ctl.target);
}

// leaving the map: the street nearest to the point it looks at, facing the way it looks; from far out, the bar
function mapStart(m: Mode): At | undefined {
  if (vr.on) return vr.where();
  const t = map.ctl.target, c = camera.position;
  if (c.distanceTo(t) > 1500) return atBar(m);
  return { x: t.x, z: t.z, heading: Math.atan2(t.z - c.z, t.x - c.x) };
}

// y: a height to stand below, for a spot indoors
type At = { x: number; z: number; heading: number; exact?: boolean; look?: [number, number]; y?: number };
let pending: [Mode, At | undefined] | null = null;

async function setMode(m: Mode, at?: At) {
  if (switching) { pending = [m, at]; return; }  // the last request wins, once the current switch is done
  if (m === mode && !at) return;
  switching = true;
  // from the map, walks and drives start on the street nearest to what it looks at (from far out, at the bar);
  // between walking and driving you stay where you are
  if (!at && mode === 'map') at = mapStart(m);
  const p = at ?? here(), from = mode;
  const was = mode === 'walk' ? walker.feet.y : mode === 'drive' ? car.pos.y : null;
  try {
    // every mode starts with a level camera, whatever the last one left: an aircraft banks the view with it
    camera.up.set(0, 1, 0);
    outside(camera);
    if (m !== 'fly') { flyer.show(false, 0); flyHud.show(false); }
    if (m === 'map') {
      ui.hint(null);
      walker.unlock();
      car.show(false, 0);
      tiles.setFocus(0, 0, 0);
      mode = 'map';
      camera.fov = 40;
      camera.updateProjectionMatrix();
      const y = was ?? world.groundAt(p.x, p.z) ?? 10;
      map.enabled = true;
      map.jump([p.x - Math.cos(p.heading) * 60, y + 45, p.z - Math.sin(p.heading) * 60], [p.x, y, p.z]);
      map.flyTo([p.x - Math.cos(p.heading) * 260, y + 190, p.z - Math.sin(p.heading) * 260], [p.x, y, p.z], 1400);
    } else if (m === 'fly') {
      // airborne over where you were (from the map, over what it looks at), flying the way you looked
      ui.hint(T().loading);
      tiles.setFocus(p.x, p.z, 140);
      await groundLoaded(p.x, p.z, 60);
      ui.hint(null);
      map.enabled = false;
      walker.unlock();
      car.show(false, 0);
      mode = 'fly';
      flyer.place(p.x, world.groundAt(p.x, p.z) ?? 0, p.z, p.heading);
      flyer.show(true, sky.night);
      flyHud.show(true);
    } else {
      ui.hint(T().loading);
      tiles.setFocus(p.x, p.z, 90);
      await groundLoaded(p.x, p.z, 60);
      const open = (x: number, z: number) => {  // open ground right there (not a roof, a post or the river)
        const f = world.floor(x, z, 1e4, 0), g = world.groundAt(x, z);
        return f && g !== null && f.mat !== MAT.WATER && Math.abs(f.top - g) < 1.2 ? { x, z, y: f.top } : null;
      };
      const indoors = (x: number, z: number, y: number) => {  // the floor under a spot inside, not far below it
        const f = world.floor(x, z, y, 0);
        return f && f.mat !== MAT.WATER && f.top > y - 3 ? { x, z, y: f.top } : null;
      };
      let spot = (m === 'walk' && at?.y !== undefined ? indoors(p.x, p.z, at.y) : null)
        ?? (at?.exact && m === 'walk' ? open(p.x, p.z) ?? findSpot(p.x, p.z, false, 6) : null) ?? streetSpot(p.x, p.z, kindFor(m), 120);
      if (!spot) {  // in the river, say: further out
        await groundLoaded(p.x, p.z, 200);
        spot = streetSpot(p.x, p.z, kindFor(m), 200);
      }
      ui.hint(null);
      if (!spot) return;
      map.enabled = false;
      mode = m;
      if (m === 'walk') {
        car.show(false, 0);
        const yaw = at?.look ? Math.atan2(at.look[1] - spot.z, at.look[0] - spot.x) : p.heading;
        walker.place(spot.x, spot.y, spot.z, yaw);
        if (at?.look) walker.pitch = 0.12;
        camera.fov = 72;
        if (!isTouch() && !input.pad.on) ui.hint(T().clickToWalk);
      } else {
        walker.unlock();
        const h = roadHeading(spot.x, spot.z, p.heading);
        car.place(spot.x, spot.y, spot.z, h);
        car.show(true, sky.night);
        camera.fov = 62;
      }
      camera.updateProjectionMatrix();
    }
  } finally {
    switching = false;
    ui.setMode(mode);
    // (not in a headset: the help box would have the controllers to itself, unseen)
    if (mode === m && m !== 'map' && !vr.on && !document.body.classList.contains('noui')) tutorial.first(m);
    if (mode !== from) track('mode', { mode });
    if (pending) {
      const [pm, pa] = pending;
      pending = null;
      void setMode(pm, pa);
    }
  }
}

car.onReset = () => {
  const l = car.lastSafe(), spot = streetSpot(l.x, l.z, car.spec.ground, 80) ?? streetSpot(l.x, l.z, car.spec.ground, 200);
  if (spot) car.place(spot.x, spot.y, spot.z, roadHeading(spot.x, spot.z, l.h));
  // no street found (its tiles not in yet): back where it last drove, rather than falling on and asking every frame
  else car.place(l.x, Math.max(l.y, world.groundAt(l.x, l.z) ?? 0), l.z, l.h);
};
// fallen through the map (a hole in the ground, a tile's seam): the lowest floors, underpasses and the quays, are
// above the base, so anything FELL under it has nothing below; back to the nearest street to where it last stood
const FELL = -6;
const stood = { x: 0, z: 0, set: false };
let rescued = -1e9;
function rescue() {
  const under = mode === 'walk' ? walker.feet.y <= FELL : mode === 'drive' && car.pos.y < FELL;
  // the search for a street floods hundreds of metres of columns: not every frame while something keeps falling
  if (under && performance.now() - rescued < 1000) return;
  if (under) rescued = performance.now();
  if (mode === 'walk') {
    const f = walker.feet;
    if (f.y > FELL) {
      const fl = world.floor(f.x, f.z, f.y, 0.6);
      if (fl && fl.mat !== MAT.WATER && f.y - fl.top < 0.1) Object.assign(stood, { x: f.x, z: f.z, set: true });
      return;
    }
    const [x, z] = stood.set ? [stood.x, stood.z] : [f.x, f.z];
    const spot = streetSpot(x, z, 'foot', 80) ?? streetSpot(x, z, 'foot', 200);
    if (spot) walker.place(spot.x, spot.y, spot.z, walker.yaw);
    else walker.place(x, (world.groundAt(x, z) ?? 0) + 0.1, z, walker.yaw);
  } else if (mode === 'drive' && car.pos.y < FELL) car.onReset?.();
}

renderer.domElement.addEventListener('click', () => {
  if (mode === 'walk' && !isTouch()) { walker.lock(); ui.hint(null); }
});
document.addEventListener('pointerlockchange', () => {
  if (mode === 'walk' && !switching && !document.pointerLockElement && !isTouch() && !input.pad.on) ui.hint(T().clickToWalk);
});
input.onPad = (on) => {
  if (on) track('controller');
  ui.setPad(on);
  if (on && mode === 'walk') ui.hint(null);
  tutorial.refresh();
};

// the controller's buttons that work in every mode: View cycles the modes, Menu opens the menu (places, time and
// weather, the bar, help), which then has the controller to itself for the frame
const MODES: Mode[] = ['map', 'walk', 'drive', 'fly'];
const cursor = padCursor();
// how the page is held (a mouse, a controller, fingers): style.css lays it out for each; with a controller the page
// names its buttons
const room = { key: '', at: 0 };
const profile = inputProfile(() => { room.key = ''; redraw = true; });
// The room the page's pieces take round the flight instruments and the drone's OSD, measured when the layout may have
// changed (and once a second: a card opening, the language)
function measure(now: number) {
  const key = `${vw}|${vh}|${mode}|${profile.now}|${settings.minimap}`;
  if (key === room.key && now - room.at < 1000) return;
  room.key = key; room.at = now;
  const rect = (sel: string) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && r.width && r.height ? r : null; };
  const top = rect('#top'), mm = settings.minimap ? rect('#minimap') : null, tabs = rect('#modebar');
  const tall = !!tabs && tabs.top > vh / 2;   // an upright phone: the modes are a tab bar at the bottom
  const low = mm && mm.top > vh / 2 ? mm : null, i = flyHud.inset;
  i.top = (top?.bottom ?? 40) + 6;
  i.right = mm && !low ? mm.width + 12 : 0;
  i.left = low ? low.right : 0;
  i.bottom = tall ? vh - tabs.top + 8 : 12;
  i.side = 0;
  // (the data's credit has the bottom right corner)
  if (!tall) for (const r of [low, rect('#credits'), rect('#touch .stick'), rect('#touch .pedals')]) if (r) i.side = Math.max(i.side, (r.left < vw / 2 ? r.right : vw - r.left) + 10);
  flyHud.scale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
}
// the chip that names what is driven or flown, where the row of them doesn't fit
let picked = '';
function showPick() {
  const key = `${mode}|${car.kind}|${flyer.kind}|${lang()}`;
  if (key === picked) return;
  picked = key;
  if (mode === 'drive') ui.setPick(car.kind, T()[VEHICLE_NAME[car.kind]]);
  else if (mode === 'fly') ui.setPick(flyer.kind, T()[AIR_NAME[flyer.kind]]);
  else ui.setPick(null);
}
function padButtons(dt: number) {
  if (!input.pad.on) return;
  if (vr.on) {
    if (input.pressed(PAD.MENU)) vr.toggleMenu();
    else if (input.pressed(PAD.RS) && !vr.menu.open && (mode === 'drive' || mode === 'fly')) setSeat(!settings.vrSeat);
    return;
  }
  if (bigmap.open) {
    bigmap.pad(input, dt);
    input.mute();
    return;
  }
  if (menu.open) {
    menu.pad(input);
    input.mute();
    return;
  }
  if (tutorial.open) {
    if (input.pressed(PAD.A) || input.pressed(PAD.B)) tutorial.close();
    const tab = (input.pressed(PAD.RIGHT) || input.pressed(PAD.RB) ? 1 : 0) - (input.pressed(PAD.LEFT) || input.pressed(PAD.LB) ? 1 : 0);
    if (tab) tutorial.step(tab);
    input.mute();
    return;
  }
  if (input.pressed(PAD.VIEW)) void setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
  if (input.pressed(PAD.MENU)) menu.show();
  if (input.pressed(PAD.UP)) bigmap.show();
  if (input.pressed(PAD.RS) && (mode === 'drive' || mode === 'fly')) setSeat(!settings[seatKey()]);
}
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'text') return;
  if (e.code === 'Digit1') void setMode('map');
  if (e.code === 'Digit2') void setMode('walk');
  if (e.code === 'Digit3') void setMode('drive');
  if (e.code === 'Digit4') void setMode('fly');
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || menu.open) return;
  if (e.code === 'KeyM') bigmap.toggle();
  if (e.code === 'KeyN' && mode === 'fly') { setSetting('sound', !settings.sound); ui.toast(settings.sound ? T().soundOn : T().soundOff); }
  if (e.code === 'KeyC' && (mode === 'drive' || mode === 'fly')) setSeat(!settings[seatKey()]);
});
function fit() {
  const w = app.clientWidth, h = app.clientHeight;
  if (!w || !h || (w === vw && h === vh) || renderer.xr.isPresenting) return;
  vw = w; vh = h;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  redraw = true;
}
new ResizeObserver(fit).observe(app);
addEventListener('resize', fit);

// ---------------------------------------------------------------- start
const first = meta.views[qs.get('view') ?? ''] ?? meta.views.overview;
map.jump(first.pos, first.target);
ui.setMode('map');
let last = performance.now(), shown = false, sunUp = -1;
// What was last drawn. The shadow map is drawn again only when the sun, its square or the tiles changed (or something
// in it moves: a vehicle, an aircraft). And a still map with nothing going on is drawn 30 times a second, not 60 or
// 120: only the water moves then, and a phone left on the map stays cool.
const IDLE_MS = 26, ACTIVE_MS = 1000;
const mini = { x: 0, z: 0, heading: 0, radius: 500, arrow: false }, vrFocus = new THREE.Vector3();
const drawn = { tiles: -1, season: -1, still: false, cam: new Float64Array(16), at: 0 };
let active = performance.now(), redraw = true;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'touchmove']) {
  addEventListener(ev, () => { active = performance.now(); }, { capture: true, passive: true });
}

function frame(now: number) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  look.time.value += dt;
  input.poll();
  cursor(input.pad);
  profile.poll(input.pad);
  hints.set(mode, mode === 'drive' ? (car.kind === 'police' ? 'police' : '') : mode === 'fly' && (flyer.kind === 'drone' || flyer.kind === 'heli') ? 'rotor' : '');
  showPick();
  padButtons(dt);
  seats();
  // the sticks, triggers and buttons don't move the map or the vehicle behind the menu
  if (menu.open) input.mute();
  // and the game stands still behind it: nobody walks, drives or flies on (the picture, the sky and the weather go on)
  const paused = vr.on ? vr.menu.open : menu.open || bigmap.open;
  vr.busy = switching || !shown;   // dark while a mode loads, and in the Quest app until the city is in
  let focus: THREE.Vector3, radius: number;
  vr.steer(dt, mode);
  if (mode === 'map' && vr.on) {
    const at = vr.where();
    focus = vrFocus.set(at.x, groundAt(at.x, at.z), at.z);
    radius = Math.max(150, vr.scale * 2.5);
    mini.x = at.x; mini.z = at.z; mini.heading = at.heading; mini.radius = clamp(vr.scale * 4, 250, 6500); mini.arrow = true;
  } else if (mode === 'map') {
    if (!bigmap.open) map.update(dt);
    focus = map.ctl.target;
    radius = camera.position.distanceTo(focus) * 0.9;
    mini.x = focus.x; mini.z = focus.z; mini.heading = Math.atan2(focus.z - camera.position.z, focus.x - camera.position.x);
    mini.radius = clamp(radius, 250, 6500); mini.arrow = false;
  } else if (mode === 'walk') {
    if (!paused) { walker.update(dt); rescue(); }
    tiles.setFocus(walker.feet.x, walker.feet.z, 70);
    focus = walker.feet;
    radius = 90;
    mini.x = focus.x; mini.z = focus.z; mini.heading = walker.yaw; mini.radius = 170; mini.arrow = true;
  } else if (mode === 'fly') {
    if (!paused) flyer.update(dt);
    flyHud.poll();
    flyer.show(true, sky.night);
    // low down the finest tiles reach as far ahead as it looks (the faster, the further)
    const v = flyer.vel, ahead = flyer.pos.y < 260 ? 0.9 : 0;
    tiles.setFocus(flyer.pos.x + v.x * ahead, flyer.pos.z + v.z * ahead, 140 + Math.hypot(v.x, v.z) * ahead);
    focus = flyer.pos;
    radius = 160;
    mini.x = focus.x; mini.z = focus.z; mini.heading = flyer.heading(); mini.arrow = true;
    mini.radius = { drone: 280, heli: 650, plane: 900, jet: 2200 }[flyer.kind];
    measure(now);
  } else {
    if (!paused) { car.update(dt); rescue(); }
    vehicles.poll();
    car.show(true, sky.night);
    tiles.setFocus(car.pos.x, car.pos.z, 110 + Math.abs(car.speed) * 1.5);   // the faster, the further ahead
    ui.speed(car.kmh);
    focus = car.pos;
    radius = 130;
    mini.x = focus.x; mini.z = focus.z; mini.heading = car.heading; mini.radius = 230 + car.kmh * 1.1; mini.arrow = true;
  }
  if (input.pad.on) sound.touch();
  sound.update(mode === 'fly' && !paused && settings.sound ? flyer.heard() : null);
  vr.place(dt, mode);
  camera.updateMatrixWorld();
  // in the headset: what the head sees, not the page's camera
  const view = vr.on ? vr.eye : camera;
  // the others: told where this visitor is now, and placed where they are
  if (net?.active) net.frame(now, dt, tellMe(), sky.night, view.position);
  // light by day, dark once the sun is well down (and not to and fro about the moment)
  relief.setTheme(settings.mapTone !== 'auto' ? settings.mapTone : sky.night > (relief.theme === 'dark' ? 0.02 : 0.12) ? 'dark' : 'light');
  minimap.update(mini, net?.active ? net.peers.dots(dots) : undefined);
  bigmap.update();
  if (vr.on ? mode === 'drive' || mode === 'fly' : (mode === 'drive' && car.first) || (mode === 'fly' && flyer.first && flyer.kind !== 'drone')) dash.update(now, mode === 'drive' ? 'drive' : 'fly');
  // a headset: tiles only so far (flying, further the higher), and with the city on a table, culled per eye
  const giant = vr.on && vr.rig.scale.x > 1.01;
  const over = mode === 'fly' ? flyer.pos.y - groundAt(flyer.pos.x, flyer.pos.z) : mode === 'map' ? vr.eye.position.y - groundAt(vr.eye.position.x, vr.eye.position.z) : 0;
  tiles.reach = vr.reach = vr.on ? reachFor(vrtune, mode, over) : 0;
  tiles.setCull(!giant);
  tiles.update(view, vr.on ? vr.viewH : vh);
  tiles.cullTo(giant && vrtune.cull ? vr.eyeFrusta() : null);
  if (live.on) liveClock();
  weather.update(dt, view, vw, vh, renderer.getPixelRatio(), sky.night, look);
  sky.set(hour, weather.levels, renderer);
  // where the tiles end, the fog has closed in
  if (tiles.reach > 0) { const f = scene.fog as THREE.FogExp2; f.density = Math.max(f.density, 1.7 / tiles.reach); }
  const still = mode === 'map' || mode === 'walk';  // nothing that casts a shadow moves
  let moved = sky.follow(focus, radius, still);
  if (+sky.sun.visible !== sunUp) { sunUp = +sky.sun.visible; moved = true; tiles.warm(renderer, camera, scene); }
  const seasonNow = look.season.day.value + 1000 * look.season.on.value;
  if (moved || !still || !drawn.still || tiles.changed !== drawn.tiles || seasonNow !== drawn.season) {
    renderer.shadowMap.needsUpdate = moved = true;
    drawn.tiles = tiles.changed;
    drawn.season = seasonNow;
    drawn.still = still;
  }
  const cm = camera.matrixWorld.elements;
  for (let i = 0; i < 16; i++) if (cm[i] !== drawn.cam[i]) { drawn.cam[i] = cm[i]; moved = true; }
  sky.dome.position.copy(view.position);
  labels.update(camera, vw, vh, mode === 'map' ? 1 : 0.3, (mode === 'drive' && car.first) || (mode === 'fly' && flyer.first && !flyer.fpv) ? vh * 0.58 : vh);
  promo.update(camera, vw, vh);
  locate.update(camera, vw, vh);
  pin.update(camera, vw, vh);
  if (shown) ui.tiles(tiles.loading, tiles.meshed);
  else loader?.progress(0.2 + 0.8 * (tiles.meshed / Math.max(tiles.meshed + tiles.loading, 1)), T().loadingCity(tiles.meshed, tiles.meshed + tiles.loading));
  if (redraw || moved || vr.on || mode !== 'map' || !shown || now - drawn.at >= IDLE_MS || now - active < ACTIVE_MS || tiles.loading > 0 || tiles.fades > 0
    || weather.levels.rain > 0 || weather.levels.snow > 0 || net?.peers.moving) {
    redraw = false;
    drawn.at = now;
    draw();
  }
  if (mode === 'fly' && !vr.on) flyHud.draw();
  stats?.frame(now, renderer.info, tiles, ` · lite ${lite.level}` + (net?.online ? `\nnet ${net.online} online · ${net.peers.all.size} near · ${net.peers.lag.toFixed(0)} ms behind` : '') + (lite.crashed ? `\nlast start died after ${lite.crashed.secs} s: ${lite.crashed.mode}, ${lite.crashed.mb} MB` : ''));
  if (!shown && tiles.shown > 0 && tiles.loading < 4) {
    shown = true;
    window.__ready = true;
    initAnalytics();
    if (!mobileApp) {  // the app is installed and has the map already
      initPwa($<HTMLButtonElement>('#install-btn'));
      initOffline($('#offline'));
    }
    keepAlive(() => ({ mode, mb: Math.round(tiles.bytes / 1e6), tiles: tiles.shown }));
    void relief.load();
    if (lite.crashed) {
      console.warn('the last start died', lite.crashed, 'lite', lite.level);
      track('crash', { level: lite.level, mode: lite.crashed.mode, mb: Math.min(lite.crashed.mb, 1000), secs: Math.min(lite.crashed.secs, 1000), tiles: lite.crashed.tiles });
      if (lite.level > 0) ui.toast(T().lighter);
    }
    track('start', { lang: lang(), input: isTouch() ? 'touch' : 'mouse', app: !!desktop || mobileApp || questApp, mode });
    net?.set(settings.others);   // the others, once the city is up
    onLang((l) => track('lang', { lang: l }));
    const m = qs.get('mode'), v = meta.views[qs.get('view') ?? ''];
    const walking = m === 'walk' || m === 'drive' || m === 'fly';
    if (walking) void setMode(m, v ? towards(v) : undefined);
    const then = () => { if (!walking && !document.body.classList.contains('noui')) tutorial.auto(); };
    if (loader) loader.done(then);
    else then();
  }
}
renderer.setAnimationLoop(frame);

// the drone is seen through its analogue video feed (engine/feed.ts)
let feed: Feed | null = null;
function draw() {
  if (vr.on) { renderer.render(scene, vr.camera); vr.sync(); return; }
  if (mode === 'fly' && flyer.fpv && !qs.has('nofeed')) (feed ??= new Feed()).render(renderer, scene, camera, look.time.value, flyer.breakup);
  else renderer.render(scene, camera);
}

window.__three = {
  renderer, scene, camera, tiles, world, sky, car, walker, vehicles, flyer, flyHud, vr, vrtune, relief, minimap, settings, setSetting,
  lod: { get loading() { return tiles.loading; }, get shown() { return tiles.shown; }, update: () => tiles.update(camera, vh, true) },
  render: draw,
  setMode, goBar, frame, bigmap, map, tutorial, menu, streetSpot, groundLoaded, look, net, profile,
  jump: (k: string) => { const v = meta.views[k]; if (v) map.jump(v.pos, v.target); },
  weather, live,
  setHour: (h: number) => { manual(); hour = h; ui.setHour(h); },
  setDay: (d: number) => { manual(); setDay(d); }, day: () => day, season: look.season,
  setWeather: (k: Kind, now = true) => { manual(); setWeather(k, undefined, now); },
  setSnow: (on: boolean, now = true) => { manual(); setWeather(on ? 'snow' : 'clear', undefined, now); },
  setLive,
};
