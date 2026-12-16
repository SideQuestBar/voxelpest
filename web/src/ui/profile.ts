// How the page is held right now, for the layout (style.css reads :root[data-input]):
//   mouse  a desk: everything a click away
//   pad    a controller in the hands, maybe a TV across the room: bigger, nothing to click, the buttons by name
//   touch  a phone or a tablet
// A stick moved or a button pressed makes it "pad"; the mouse, a key or a finger takes it back.
import type { Pad } from '../controls/input';
import { isTouch } from '../util';
import { active } from './cursor';

export type Profile = 'mouse' | 'pad' | 'touch';

export function inputProfile(onChange: (p: Profile) => void) {
  const root = document.documentElement, hands = (): Profile => (isTouch() ? 'touch' : 'mouse');
  let now: Profile = hands();
  root.dataset.input = now;
  const set = (p: Profile) => {
    if (p === now) return;
    now = p;
    root.dataset.input = p;
    onChange(p);
  };
  // a real move only: Chromium sends movement-less mousemoves when the page changes under a still pointer
  addEventListener('mousemove', (e) => { if (e.movementX || e.movementY) set(hands()); }, { passive: true });
  for (const ev of ['mousedown', 'touchstart', 'keydown', 'wheel']) addEventListener(ev, () => set(hands()), { passive: true, capture: true });
  matchMedia('(pointer: coarse)').addEventListener?.('change', () => { if (now !== 'pad') set(hands()); });
  return {
    get now() { return now; },
    // once a frame, after input.poll() and before anything mutes the controller
    poll(p: Pad) { if (now !== 'pad' && active(p)) set('pad'); },
  };
}
