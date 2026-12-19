// What the visitor chose to see and how to steer, kept on this device (localStorage, one JSON under voxelpest-settings):
// the minimap and whether north stays up on it, place names, the speedometer, how many flight instruments, the pitch
// stick's direction, VR's comfort options, whether to be among the other visitors, and the controller's hints. The menu's Settings page (ui/menu.ts, rows from main.ts) changes them;
// whoever shows something listens with onSetting. A few can also be given in the address (QUERY: ?hints=0), for this
// visit only: they are not saved unless changed in the menu.
import { storage } from './util';

export type Instruments = 'all' | 'basic' | 'off';
export type MapTone = 'auto' | 'light' | 'dark';
export type VrDetail = 'low' | 'medium' | 'high';

export interface Settings {
  minimap: boolean;
  northUp: boolean;          // the minimap keeps north up (else it turns with the view)
  mapTone: MapTone;          // the maps from above: light by day and dark at night, or always one of them
  names: boolean;            // place names over the map
  speed: boolean;            // the speedometer when driving
  instruments: Instruments;  // flying: the whole panel, the essential dials, or none
  assist: boolean;           // flying: it lifts itself over what is ahead
  sound: boolean;            // flying: the engine, the wind and the rest (engine/airsound.ts)
  invert: boolean;           // flying: stick forward raises the nose
  seat: boolean;             // driving and flying seen from the seat, on a screen
  droneCam: boolean;         // the drone from its own camera, on a screen
  vrSeat: boolean;           // VR: from the seat (and the drone's camera)
  snapTurn: boolean;         // VR: the right stick turns in steps
  vignette: boolean;         // VR: the view narrows while the world turns or speeds up
  vrDetail: VrDetail;        // VR: how far the city goes and how fine it stays (vrtune.ts)
  vrShadows: boolean;        // VR: the sun's shadows (a standalone headset keeps its frame rate better without)
  vrStats: boolean;          // VR: frames a second, the slowest frame and what is drawn, on the wrist
  others: boolean;           // other people: seen, and seeing this visitor (net/multiplayer.ts)
  hints: boolean;            // with a controller: what its buttons do, in the bottom right corner (ui/padhints.ts)
}

const KEY = 'voxelpest-settings';
const DEFAULTS: Settings = { minimap: true, northUp: false, mapTone: 'auto', names: true, speed: true, instruments: 'all', assist: true, sound: true, invert: false, seat: false, droneCam: true, vrSeat: true, snapTurn: true, vignette: true, vrDetail: 'medium', vrShadows: false, vrStats: false, others: true, hints: true };
// the settings the address can give, as ?key=1 / 0 (true, on / false, off): a desktop app's argument is one too
const QUERY: (keyof Settings)[] = ['hints'];

function load(): Settings {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(storage(KEY) ?? '{}') as Record<string, unknown>;
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k];
    }
    if (!['all', 'basic', 'off'].includes(out.instruments)) out.instruments = 'all';
    if (!['auto', 'light', 'dark'].includes(out.mapTone)) out.mapTone = 'auto';
    if (!['low', 'medium', 'high'].includes(out.vrDetail)) out.vrDetail = 'medium';
  } catch { /* a broken note: the defaults */ }
  return out;
}

function fromQuery(): Partial<Settings> {
  const out: Record<string, boolean> = {}, q = new URLSearchParams(location.search);
  for (const k of QUERY) {
    const v = q.get(k)?.toLowerCase();
    if (v && ['1', 'true', 'on', 'yes'].includes(v)) out[k] = true;
    else if (v && ['0', 'false', 'off', 'no'].includes(v)) out[k] = false;
  }
  return out;
}

const saved = load();   // what is kept on the device
const current: Settings = { ...saved, ...fromQuery() };
const listeners: ((s: Settings, key: keyof Settings) => void)[] = [];

export const settings: Readonly<Settings> = current;

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (current[key] === value) return;
  current[key] = value;
  saved[key] = value;
  storage(KEY, JSON.stringify(saved));
  for (const f of listeners) f(current, key);
}

export function onSetting(f: (s: Settings, key: keyof Settings) => void) { listeners.push(f); }
