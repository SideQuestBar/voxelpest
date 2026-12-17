// What the visitor chose to see and how to steer, kept on this device (localStorage, one JSON under voxelpest-settings):
// the minimap and whether north stays up on it, place names, the speedometer, how many flight instruments, the pitch
// stick's direction, VR's comfort options, and whether to be among the other visitors. The menu's Settings page (ui/menu.ts, rows from main.ts) changes them;
// whoever shows something listens with onSetting.
import { storage } from './util';

export type Instruments = 'all' | 'basic' | 'off';
export type MapTone = 'auto' | 'light' | 'dark';

export interface Settings {
  minimap: boolean;
  northUp: boolean;          // the minimap keeps north up (else it turns with the view)
  mapTone: MapTone;          // the maps from above: light by day and dark at night, or always one of them
  names: boolean;            // place names over the map
  speed: boolean;            // the speedometer when driving
  instruments: Instruments;  // flying: the whole panel, the essential dials, or none
  assist: boolean;           // flying: it lifts itself over what is ahead
  sound: boolean;            // flying: the engine, the wind and the rest (engine/airsound.ts)
  stunts: boolean;           // flying: what was flown well is named and counted
  invert: boolean;           // flying: stick forward raises the nose
  seat: boolean;             // driving and flying seen from the seat, on a screen
  droneCam: boolean;         // the drone from its own camera, on a screen
  vrSeat: boolean;           // VR: from the seat (and the drone's camera)
  snapTurn: boolean;         // VR: the right stick turns in steps
  vignette: boolean;         // VR: the view narrows while the world turns or speeds up
  others: boolean;           // other people: seen, and seeing this visitor (net/multiplayer.ts)
}

const KEY = 'voxelpest-settings';
const DEFAULTS: Settings = { minimap: true, northUp: false, mapTone: 'auto', names: true, speed: true, instruments: 'all', assist: true, sound: true, stunts: true, invert: false, seat: false, droneCam: true, vrSeat: true, snapTurn: true, vignette: true, others: true };

function load(): Settings {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(storage(KEY) ?? '{}') as Record<string, unknown>;
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k];
    }
    if (!['all', 'basic', 'off'].includes(out.instruments)) out.instruments = 'all';
    if (!['auto', 'light', 'dark'].includes(out.mapTone)) out.mapTone = 'auto';
  } catch { /* a broken note: the defaults */ }
  return out;
}

const current = load();
const listeners: ((s: Settings, key: keyof Settings) => void)[] = [];

export const settings: Readonly<Settings> = current;

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (current[key] === value) return;
  current[key] = value;
  storage(KEY, JSON.stringify(current));
  for (const f of listeners) f(current, key);
}

export function onSetting(f: (s: Settings, key: keyof Settings) => void) { listeners.push(f); }
