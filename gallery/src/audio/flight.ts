import type { Asset } from './bank';
import { filter, Knob } from './knob';
import { Loop } from './loop';
import { dB } from './mix';
import type { Motion } from './motion';

/** Speed, in lengths per second, at which the engine is half way up. */
const CRUISE = 2;
/** Closing in by shrinking covers ground without any push: about this many lengths per fold of size. */
const GLIDE = 2.5;

/** The engine you fly with. It follows how you really move, so easing off is heard at once. */
export class Thruster {
  private readonly loop: Loop;
  private push = 0;
  private extra = 0;

  constructor(ctx: BaseAudioContext, asset: Asset, out: AudioNode, room: AudioNode) {
    const send = new GainNode(ctx, { gain: 0.12 });
    send.connect(room);
    this.loop = new Loop(ctx, asset, { glide: 0.018 }).connect(out, send);
  }

  update(dt: number, { drive, growth }: Motion, flying: boolean, boost: boolean): void {
    const own = flying ? Math.max(0, drive - GLIDE * Math.abs(growth)) : 0;
    const push = own / (own + CRUISE);
    // Quick to answer and slower to let go, like anything with mass in it.
    this.push += (push - this.push) * (1 - Math.exp(-dt / (push > this.push ? 0.03 : 0.12)));
    this.extra += ((boost ? push : 0) - this.extra) * (1 - Math.exp(-dt / 0.09));
    this.loop.set(this.push * (1 + 0.4 * this.extra), 0.72 + 0.5 * this.push + 0.28 * this.extra, 280 * 2 ** (4.6 * this.push + 1.2 * this.extra));
  }
}

const BANDS = 6;
const LOWEST = 85;
/** What the bands leave of the wind they are cut from has to be made up. */
const MAKEUP = 9;
/** Folds per second: below the first nothing is heard, at the second the sweep is half way up. */
const STILL = 0.06, BRISK = 1;

/**
 * Changing size. Six bands of wind, an octave apart, tied to your size itself: halve it and all of
 * them fall an octave. One that reaches the bottom has faded out by then and starts again at the
 * top, so a fall through eight orders of magnitude never runs out of room, and turning the wheel
 * back unwinds exactly what you heard.
 */
export class Sweep {
  private readonly wind: Loop;
  private readonly bands: { tune: Knob; focus: Knob; level: Knob; at: number }[];

  constructor(ctx: BaseAudioContext, asset: Asset, out: AudioNode, room: AudioNode) {
    const sum = new GainNode(ctx, { gain: dB(MAKEUP) }), send = new GainNode(ctx, { gain: 0.35 });
    sum.connect(out);
    sum.connect(send).connect(room);
    this.wind = new Loop(ctx, asset, { glide: 0.03 });
    this.bands = Array.from({ length: BANDS }, () => {
      const band = filter(ctx, { type: 'bandpass', frequency: LOWEST, Q: 6 }), level = new GainNode(ctx, { gain: 0 });
      this.wind.connect(band);
      band.connect(level).connect(sum);
      return { tune: new Knob(ctx, band.frequency, 0.015), focus: new Knob(ctx, band.Q, 0.05), level: new Knob(ctx, level.gain, 0.015), at: 0 };
    });
  }

  /** `support` lowers it while a recorded dive is carrying the moment. */
  update(size: number, { growth }: Motion, support: number): void {
    const rate = Math.max(0, Math.abs(growth) - STILL), force = rate / (rate + BRISK);
    this.wind.set(support * force ** 1.4, 1, 16000);
    if (force === 0) return;
    const turns = Math.log2(size) / BANDS;
    for (let i = 0; i < BANDS; i++) {
      const b = this.bands[i]!, u = i / BANDS + turns, at = u - Math.floor(u), hz = LOWEST * 2 ** (BANDS * at);
      if (Math.abs(at - b.at) > 0.5) b.tune.jump(hz);
      else b.tune.to(hz);
      b.at = at;
      b.level.to(Math.sin(Math.PI * at) ** 2);
      // Slow is a breath with a note in it, fast is mostly air.
      b.focus.to(9 - 5 * force);
    }
  }
}
