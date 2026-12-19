// What a headset is given to draw. A standalone one (Quest: a phone's chip, drawing the city twice, once per eye,
// 72 times a second; three.js's WebGL renderer has no multiview) gets far less than a screen:
// - reach: no tiles further than this (metres; flying, more with the height), and the fog closes in there. The
//   coarsest level alone is the whole map, ~4 M triangles, and it was drawn everywhere, twice.
// - cull: with the rig scaled up (the map on a table) three.js's own culling is wrong (tiles.ts, setCull), and every
//   tile was drawn, behind you too; the tiles are culled against each eye's frustum instead.
// - budget, err: its own memory for tiles and level of detail. It had the iPhone's 60 MB, which the coarsest level
//   half fills: the rest was dropped and fetched again as the head turned.
// - hz, scale: the frame rate asked for and the share of the headset's recommended resolution drawn.
// - fade: tiles changing level dissolve in a screen-space pattern, which differs between the eyes: off, they swap.
// - near: the eyes' near plane; the far one follows the reach, for depth precision.
// The reach and the level of detail come from the setting VR: detail (DETAIL: low, medium, high), changed in the
// headset's menu. Each can also be tried on the headset from the address, which wins over the setting: ?vrreach=3000
// (0: the whole map), ?vrcull=0, ?vrbudget=200 (MB), ?vrerr=8 (pixels), ?vrhz=90, ?vrscale=1, ?vrfade=1, ?vrnear=0.05,
// or live from the remote devtools (window.__three.vrtune). Shadows and a frame-rate readout on the wrist are settings
// too (VR: shadows, VR: frame rate on the wrist).
import type { VrDetail } from './settings';

// measured in the emulator (a Quest 3, walking by the Parliament, triangles a frame for both eyes): low 2.8 M,
// medium 3.6 M, high 4.7 M; the whole map at the old settings was 5-12 M
export const DETAIL: Record<VrDetail, { reach: number; err: number }> = {
  low: { reach: 2000, err: 16 },
  medium: { reach: 2800, err: 11 },
  high: { reach: 4000, err: 5 },
};

export interface VrTune {
  reach: number;
  cull: boolean;
  budget: number;   // bytes; 0: as on this screen
  err: number;
  hz: number;       // 0: the headset's own
  scale: number;
  fade: boolean;
  near: number;
  fixed: { reach: boolean; err: boolean };   // given in the address: the setting doesn't move them
}

export function vrTune(qs: URLSearchParams, standalone: boolean): VrTune {
  const num = (k: string, d: number) => {
    const v = qs.get(k);
    return v !== null && v.trim() !== '' && Number.isFinite(+v) ? +v : d;
  };
  const flag = (k: string, d: boolean) => {
    const v = qs.get(k)?.toLowerCase();
    return v ? ['1', 'true', 'on', 'yes'].includes(v) : d;
  };
  return {
    reach: Math.max(num('vrreach', DETAIL.medium.reach), 0),
    cull: flag('vrcull', true),
    budget: Math.max(num('vrbudget', standalone ? 140 : 0), 0) * 1e6,
    err: Math.max(num('vrerr', DETAIL.medium.err), 0.5),
    hz: Math.max(num('vrhz', standalone ? 72 : 0), 0),
    scale: Math.min(Math.max(num('vrscale', standalone ? 0.85 : 1), 0.3), 1.5),
    fade: flag('vrfade', false),
    near: Math.min(Math.max(num('vrnear', 0.1), 0.01), 1),
    fixed: { reach: qs.has('vrreach'), err: qs.has('vrerr') },
  };
}

// the setting's reach and detail, where the address didn't give them
export function setDetail(tune: VrTune, level: VrDetail) {
  const d = DETAIL[level] ?? DETAIL.medium;
  if (!tune.fixed.reach) tune.reach = d.reach;
  if (!tune.fixed.err) tune.err = d.err;
}

// how far the tiles reach in a mode: flying, and over the map (the giant's eyes are as high as the scale makes them),
// further with the height over the ground; from 4 km up that is the whole map
export function reachFor(tune: VrTune, mode: string, height: number) {
  if (!tune.reach) return 0;
  return mode === 'fly' || mode === 'map' ? Math.min(tune.reach + 3 * Math.max(height, 0), 15000) : tune.reach;
}
