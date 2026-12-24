import type { Asset } from './bank';
import { filter, Knob } from './knob';

/** 70 dB down, on top of a level that was quiet to begin with. */
const INAUDIBLE = 3e-4;
/** seconds of silence before the source is let go; longer than any glide */
const LINGER = 1;

export interface LoopOptions {
  /** time constant of every change, seconds */
  glide: number;
  /** has a place between left and right */
  panned?: boolean;
  /** begins at its beginning whenever it is heard again, instead of anywhere */
  top?: boolean;
}

/**
 * An endless sound whose level, pitch and colour may change every frame. While it cannot be heard
 * its source is stopped, so a silent loop costs nothing on the audio thread.
 */
export class Loop {
  private source: AudioBufferSourceNode | null = null;
  private readonly tone: BiquadFilterNode;
  private readonly out: AudioNode;
  private readonly level: Knob;
  private readonly cutoff: Knob;
  private readonly side: Knob | null;
  private rate: Knob | null = null;
  private quietSince = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly asset: Asset, private readonly options: LoopOptions) {
    this.tone = filter(ctx, { type: 'lowpass', frequency: 1000, Q: -3 });
    const amp = new GainNode(ctx, { gain: 0 });
    this.level = new Knob(ctx, amp.gain, options.glide);
    this.cutoff = new Knob(ctx, this.tone.frequency, options.glide);
    this.tone.connect(amp);
    if (options.panned) {
      const pan = new StereoPannerNode(ctx);
      this.side = new Knob(ctx, pan.pan, options.glide);
      this.out = amp.connect(pan);
    } else {
      this.side = null;
      this.out = amp;
    }
  }

  connect(...to: AudioNode[]): this {
    for (const n of to) this.out.connect(n);
    return this;
  }

  /** Level is relative to the loudness the mix gives this sound; cutoff is in Hz; side runs from -1 to 1. */
  set(level: number, rate: number, cutoff: number, side = 0): void {
    const clip = this.asset.clip;
    if (!clip) return;
    if (level < INAUDIBLE) {
      this.level.to(0);
      if (!this.source) return;
      if (this.quietSince === 0) this.quietSince = this.ctx.currentTime;
      if (this.ctx.currentTime - this.quietSince > LINGER) this.sleep();
      return;
    }
    this.quietSince = 0;
    if (!this.source) {
      this.wake(clip.buffer, rate);
      this.cutoff.jump(cutoff);
      this.side?.jump(side);
    }
    this.level.to(level * clip.gain);
    this.rate!.to(rate);
    this.cutoff.to(cutoff);
    this.side?.to(side);
  }

  private wake(buffer: AudioBuffer, rate: number): void {
    this.source = new AudioBufferSourceNode(this.ctx, { buffer, loop: true, playbackRate: rate });
    this.rate = new Knob(this.ctx, this.source.playbackRate, this.options.glide);
    this.source.connect(this.tone);
    // Not always from the top, or every visit would open with the same second.
    this.source.start(0, this.options.top ? 0 : Math.random() * buffer.duration);
  }

  private sleep(): void {
    this.source!.stop();
    this.source!.disconnect();
    this.source = this.rate = null;
    this.quietSince = 0;
  }
}
