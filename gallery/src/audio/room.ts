import { filter, Knob } from './knob';

const LINES = 8;
/** Echo lengths relative to their mean. No two share a factor, so repeats never pile up into a ring. */
const SPREAD = [0.58, 0.69, 0.83, 0.94, 1.09, 1.21, 1.35, 1.52];
/** Sizes, in metres, at which the surroundings are a small dry room and a vast hall. */
const SMALL = 0.2, VAST = 5e-4;
/** mean echo in seconds, seconds to die away, and the top end that survives each bounce, for both */
const ECHO = [0.013, 0.08], DECAY = [0.35, 3.2], DAMP = [5200, 2600], LEVEL = [0.3, 1];

/** The same way along a curve whatever its units: 0 gives the first, 1 the second. */
const between = ([a, b]: number[], t: number): number => a! * (b! / a!) ** t;

/**
 * The space around you. A wall that stays where it is gets further away, counted in your own
 * lengths, as you shrink; the box that is dry at the desk is a hall to something the size of a
 * grain of sand. Eight echoes feed one another (a feedback delay network). Their lengths follow
 * your scale and glide there, so you hear the walls recede.
 */
export class Room {
  readonly input: GainNode;
  private readonly lines: { echo: Knob; back: Knob; damp: Knob }[] = [];
  private readonly level: Knob;
  private at = -1;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.input = new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' });
    const sides = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    const amp = new GainNode(ctx, { gain: LEVEL[0]! });
    this.level = new Knob(ctx, amp.gain, 0.3);
    // Each echo returns to itself minus the average of all: energy is shared out and none is added.
    const shared = new GainNode(ctx, { gain: -2 / LINES, channelCount: 1, channelCountMode: 'explicit' });
    for (let i = 0; i < LINES; i++) {
      const echo = new DelayNode(ctx, { maxDelayTime: 0.2, delayTime: ECHO[0]! * SPREAD[i]! });
      const damp = filter(ctx, { type: 'lowpass', frequency: DAMP[0]!, Q: -3 });
      const back = new GainNode(ctx, { gain: 0 });
      this.input.connect(echo).connect(damp).connect(back).connect(echo);
      back.connect(shared).connect(echo);
      damp.connect(sides, 0, i % 2);
      this.lines.push({ echo: new Knob(ctx, echo.delayTime, 0.25), back: new Knob(ctx, back.gain, 0.25), damp: new Knob(ctx, damp.frequency, 0.25) });
    }
    sides.connect(amp).connect(out);
  }

  update(size: number): void {
    const t = Math.min(1, Math.max(0, Math.log(SMALL / size) / Math.log(SMALL / VAST)));
    // Twenty-four parameters hang on this, so move them in steps; the glide hides the steps.
    if (Math.abs(t - this.at) < 0.01) return;
    this.at = t;
    const echo = between(ECHO, t), decay = between(DECAY, t), damp = between(DAMP, t);
    this.lines.forEach((l, i) => {
      const seconds = echo * SPREAD[i]!;
      l.echo.to(seconds);
      l.back.to(10 ** ((-3 * seconds) / decay));
      l.damp.to(damp);
    });
    this.level.to(between(LEVEL, t));
  }
}
