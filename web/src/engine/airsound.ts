// What flying sounds like, made on the spot with the Web Audio API (no recordings to fetch): the wind that rises with
// the speed, each aircraft's engine, the afterburner, the stall horn, and short sounds for a scrape, a splash, a crash,
// something flashing past and a stunt. From the seat it is all a little muffled. Nothing is created until somebody
// flies with the sound on, after a press of something (browsers allow no sound before), and it is silent while the game
// waits or the page is hidden. Settings > Flying: sound, or N.
import type { AircraftKind } from '../controls/aircraft';
import { clamp } from '../util';

export interface Heard { kind: AircraftKind; speed: number; vmax: number; power: number; burner: number; stall: number; load: number; inside: boolean }
export type Hit = 'bump' | 'splash' | 'boom' | 'whoosh' | 'trick' | 'stunt';

interface Engine { out: GainNode; set(h: Heard, t: number): void; stop(): void }

export class AirSound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private muffle!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private wind!: { gain: GainNode; band: BiquadFilterNode };
  private horn!: GainNode;
  private engine: Engine | null = null;
  private kind: AircraftKind | null = null;
  private touched = false;
  private level = 0;

  constructor() {
    const on = () => { this.touched = true; if (this.ctx?.state === 'suspended' && this.level > 0) void this.ctx.resume(); };
    for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, on, { capture: true, passive: true });
  }

  // a controller's button or a headset's trigger is a press too
  touch() { this.touched = true; }

  private start() {
    const c = new AudioContext();
    this.ctx = c;
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass'; this.muffle.frequency.value = 12000;
    const press = c.createDynamicsCompressor();
    this.muffle.connect(this.master).connect(press).connect(c.destination);
    const band = this.filter('bandpass', 500, 0.6), gain = this.gain(0);
    this.hiss().connect(band).connect(gain).connect(this.muffle);
    this.wind = { gain, band };
    this.horn = this.gain(0);
    const h = this.osc('square', 415), hl = this.filter('lowpass', 1600, 0.7);
    h.connect(hl).connect(this.horn).connect(this.muffle);
  }

  private gain(v: number) { const g = this.ctx!.createGain(); g.gain.value = v; return g; }
  private filter(type: BiquadFilterType, f: number, q = 0.7) { const b = this.ctx!.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  private osc(type: OscillatorType, f: number) { const o = this.ctx!.createOscillator(); o.type = type; o.frequency.value = f; o.start(); return o; }
  private hiss() { const s = this.ctx!.createBufferSource(); s.buffer = this.noise; s.loop = true; s.start(0, Math.random()); return s; }

  // ---------------------------------------------------------------- the engines
  private build(kind: AircraftKind): Engine {
    const c = this.ctx!, out = this.gain(0), all: AudioScheduledSourceNode[] = [];
    const osc = (type: OscillatorType, f: number) => { const o = this.osc(type, f); all.push(o); return o; };
    const hiss = () => { const s = this.hiss(); all.push(s); return s; };
    const to = (p: AudioParam, v: number, t: number, tau = 0.08) => p.setTargetAtTime(v, t, tau);
    out.connect(this.muffle);
    const stop = () => { out.gain.setTargetAtTime(0, c.currentTime, 0.05); setTimeout(() => { for (const n of all) n.stop(); out.disconnect(); }, 400); };
    if (kind === 'plane') {
      // a flat four and its propeller: a buzz with a rough edge, an octave under it
      const low = this.filter('lowpass', 700), a = osc('sawtooth', 80), b = osc('sawtooth', 81), s = osc('square', 40), gs = this.gain(0.5), rough = this.gain(0.25), gate = this.gain(0.8), lfo = osc('sine', 40);
      lfo.connect(rough).connect(gate.gain);
      a.connect(gate); b.connect(gate); s.connect(gs).connect(gate);
      gate.connect(low).connect(out);
      return { out, stop, set: (h, t) => {
        const f = 46 + 44 * h.power + 22 * (h.speed / h.vmax) + 8 * h.burner;
        to(a.frequency, f, t); to(b.frequency, f * 1.011, t); to(s.frequency, f / 2, t); to(lfo.frequency, f / 2, t);
        to(low.frequency, 420 + 900 * h.power + 700 * h.burner, t); to(out.gain, 0.075 + 0.1 * h.power + 0.03 * h.burner, t);
      } };
    }
    if (kind === 'jet') {
      // a roar, the compressor's whine over it, and the afterburner's thunder
      const roar = hiss(), rl = this.filter('lowpass', 700), rg = this.gain(0.3), fire = hiss(), fl = this.filter('lowpass', 170, 1.1), fg = this.gain(0), w = osc('triangle', 1400), w2 = osc('sine', 2100), wg = this.gain(0.02);
      roar.connect(rl).connect(rg).connect(out); fire.connect(fl).connect(fg).connect(out); w.connect(wg); w2.connect(wg); wg.connect(out);
      return { out, stop, set: (h, t) => {
        to(rl.frequency, 350 + 1300 * h.power, t, 0.2); to(rg.gain, 0.16 + 0.4 * h.power, t, 0.15); to(fg.gain, 1.7 * h.burner, t, 0.1);
        to(w.frequency, 900 + 1500 * h.power, t, 0.4); to(w2.frequency, 1380 + 2250 * h.power, t, 0.4); to(wg.gain, 0.012 + 0.016 * h.power, t); to(out.gain, 0.5, t);
      } };
    }
    if (kind === 'heli') {
      // the blades' slap over the turbine
      const chop = hiss(), cl = this.filter('lowpass', 620, 0.9), gate = this.gain(0.35), lfo = osc('sawtooth', 13), lg = this.gain(0.6), thump = osc('sine', 52), tg = this.gain(0.3), w = osc('triangle', 1150), wg = this.gain(0.012), lfo2 = this.gain(0.35);
      lfo.connect(lg).connect(gate.gain); lfo.connect(lfo2).connect(tg.gain);
      chop.connect(cl).connect(gate).connect(out); thump.connect(tg).connect(out); w.connect(wg).connect(out);
      return { out, stop, set: (h, t) => {
        to(lfo.frequency, 12.5 + 1.2 * h.power, t, 0.3); to(cl.frequency, 420 + 520 * Math.min(h.load, 2) * (0.5 + h.speed / h.vmax), t); to(w.frequency, 1050 + 260 * h.power, t, 0.3); to(out.gain, 0.3 + 0.2 * h.power, t);
      } };
    }
    // four little motors, never quite together
    const band = this.filter('bandpass', 1100, 0.8), os = [0, 1, 2, 3].map(() => osc('sawtooth', 220)), body = this.gain(0.4);
    for (const o of os) { o.connect(band); o.connect(body); }
    band.connect(out);
    const bl = this.filter('lowpass', 500); body.connect(bl).connect(out);
    return { out, stop, set: (h, t) => {
      const f = 150 + 330 * h.power + 70 * (h.speed / h.vmax);
      os.forEach((o, i) => to(o.frequency, f * (1 + [0, 0.013, -0.017, 0.028][i]), t, 0.04)); to(band.frequency, 800 + 1500 * h.power, t); to(out.gain, 0.05 + 0.07 * h.power, t);
    } };
  }

  // once a frame; null: nobody flies, or it is switched off
  update(h: Heard | null) {
    const on = !!h && this.touched && !document.hidden;
    this.level = on ? 1 : 0;
    if (!this.ctx) { if (!on) return; try { this.start(); } catch { this.touched = false; return; } }
    const c = this.ctx!, t = c.currentTime;
    this.master.gain.setTargetAtTime(on ? 0.55 : 0, t, on ? 0.15 : 0.05);
    if (!on || !h) {
      if (c.state === 'running' && this.master.gain.value < 0.002) void c.suspend();
      return;
    }
    if (c.state === 'suspended') void c.resume();
    if (h.kind !== this.kind || !this.engine) { this.engine?.stop(); this.engine = this.build(h.kind); this.kind = h.kind; }
    this.engine.set(h, t);
    const v = clamp(h.speed / h.vmax, 0, 1.3), big = h.kind === 'drone' ? 0.5 : 1;
    this.wind.gain.gain.setTargetAtTime((0.5 * v * v + 0.05 * Math.max(h.load - 1.5, 0) * v) * big, t, 0.1);
    this.wind.band.frequency.setTargetAtTime(260 + 900 * v + 90 * Math.max(h.load - 1, 0), t, 0.1);
    this.muffle.frequency.setTargetAtTime(h.inside && h.kind !== 'drone' ? 1500 : 12000, t, 0.1);
    this.horn.gain.setTargetAtTime(h.stall > 0.3 && (h.kind === 'plane' || (performance.now() % 240) < 130) ? 0.035 : 0, t, 0.015);
  }

  // a short one; k: how hard
  hit(what: Hit, k = 1) {
    const c = this.ctx;
    if (!c || !this.level) return;
    const t = c.currentTime, g = this.gain(0);
    g.connect(this.muffle);
    const burst = (type: BiquadFilterType, f0: number, f1: number, len: number, loud: number, attack = 0.005) => {
      const s = c.createBufferSource(), f = this.filter(type, f0, type === 'bandpass' ? 0.9 : 0.7);
      s.buffer = this.noise;
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + len);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(loud, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      s.connect(f).connect(g); s.start(t, Math.random(), len + 0.05); s.onended = () => g.disconnect();
    };
    const note = (f: number, at: number, len: number, loud: number) => {
      const o = c.createOscillator(), e = this.gain(0);
      o.type = 'triangle'; o.frequency.value = f;
      e.gain.setValueAtTime(0.0001, t + at); e.gain.linearRampToValueAtTime(loud, t + at + 0.01); e.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
      o.connect(e).connect(this.muffle); o.start(t + at); o.stop(t + at + len + 0.02); o.onended = () => e.disconnect();
    };
    if (what === 'bump') burst('lowpass', 900, 120, 0.28, 0.9 * k);
    else if (what === 'splash') burst('bandpass', 2400, 700, 0.5, 0.7 * k);
    else if (what === 'boom') burst('lowpass', 1400, 45, 1.5, 2.4 * k);
    else if (what === 'whoosh') burst('bandpass', 1700, 320, 0.45, 0.55 * k, 0.11);
    else if (what === 'trick') burst('bandpass', 500, 1500, 0.4, 0.4 * k, 0.16);
    else { g.disconnect(); note(660 * 2 ** (Math.min(k, 8) / 6), 0, 0.14, 0.07); note(990 * 2 ** (Math.min(k, 8) / 6), 0.07, 0.22, 0.07); }
  }
}
