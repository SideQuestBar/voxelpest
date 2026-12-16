// What the visitor chose to see and how to steer, kept on this device (localStorage, one JSON under voxelpest-settings):
// the minimap and whether north stays up on it, place names, the speedometer, how many flight instruments, the pitch
// stick's direction, VR's comfort options, and whether to be among the other visitors. The menu's Settings page (ui/menu.ts, rows from main.ts) changes them;
// whoever shows something listens with onSetting.
import { storage } from './util';

export type Instruments = 'all' | 'basic' | 'off';

export interface Settings {
  minimap: boolean;
  northUp: boolean;          // the minimap keeps north up (else it turns with the view)
  names: boolean;            // place names over the map
  speed: boolean;            // the speedometer when driving
  instruments: Instruments;  // flying: the whole panel, the essential dials, or none
  invert: boolean;           // flying: stick forward raises the nose
  snapTurn: boolean;         // VR: the right stick turns in steps
  vignette: boolean;         // VR: the view narrows while the world turns or speeds up
  others: boolean;           // other people: seen, and seeing this visitor (net/multiplayer.ts)
}

const KEY = 'voxelpest-settings';
const DEFAULTS: Settings = { minimap: true, northUp: false, names: true, speed: true, instruments: 'all', invert: false, snapTurn: true, vignette: true, others: true };

function load(): Settings {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(storage(KEY) ?? '{}') as Record<string, unknown>;
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k];
    }
    if (!['all', 'basic', 'off'].includes(out.instruments)) out.instruments = 'all';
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
