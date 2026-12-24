import { Vector3 } from 'three/webgpu';
import type { Asset } from './bank';
import { filter, Knob } from './knob';
import { dB, SHOTS } from './mix';
import type { Ear } from './space';
import type { ShotId } from './types';

export interface PlayOptions {
  /** on top of the level the mix gives it */
  gain?: number;
  /** playback speed, and pitch with it */
  rate?: number;
  /** a place inside the machine, absolute metres; you then hear it from where you are */
  at?: Vector3;
  /** -1 left to 1 right, for a sound without a place */
  pan?: number;
}

interface Shot { id: ShotId; source: AudioBufferSourceNode; level: Knob; since: number }

const MAX_SHOTS = 24;
const POINT = new Vector3();

/** One-shot effects: never twice quite the same, never too many at once. */
export class Shots {
  private readonly live: Shot[] = [];

  constructor(private readonly ctx: BaseAudioContext, private readonly assets: Record<ShotId, Asset>, private readonly ear: Ear, private readonly out: AudioNode, private readonly room: AudioNode) {}

  play(id: ShotId, { gain = 1, rate = 1, at, pan = 0 }: PlayOptions = {}): void {
    const { ctx, live } = this, clip = this.assets[id].clip, rule = SHOTS[id];
    if (!clip) {
      // Someone wants it now, so look again now rather than at the next slow retry.
      this.assets[id].due = Math.min(this.assets[id].due, this.assets[id].due === Infinity ? Infinity : 0);
      return;
    }
    const now = ctx.currentTime, twins = live.filter((s) => s.id === id);
    if (twins.length && now - twins.at(-1)!.since < rule.gap) return;
    if (twins.length >= rule.voices) this.release(twins[0]!, 0.03);
    if (live.length >= MAX_SHOTS) this.release(live[0]!, 0.03);

    const vary = Math.random() * 2 - 1;
    const source = new AudioBufferSourceNode(ctx, { buffer: clip.buffer, playbackRate: rate * 2 ** ((vary * rule.vary) / 12) });
    const amp = new GainNode(ctx, { gain: 0 }), side = new StereoPannerNode(ctx, { pan });
    let level = clip.gain * gain * dB(rule.vary ? Math.random() * 2 - 1 : 0);
    if (at) {
      this.ear.listen(at, POINT, this.ear.inside);
      level *= this.ear.gain;
      side.pan.value = this.ear.side;
      source.connect(filter(ctx, { type: 'lowpass', frequency: this.ear.cutoff, Q: -3 })).connect(amp);
    } else source.connect(amp);
    amp.connect(side).connect(this.out);
    if (rule.room > 0) side.connect(new GainNode(ctx, { gain: rule.room })).connect(this.room);

    // One millisecond is enough to hide a file that starts in the middle of a wave.
    const shot: Shot = { id, source, level: new Knob(ctx, amp.gain, 0.001), since: now };
    shot.level.to(level);
    source.onended = () => {
      amp.disconnect();
      side.disconnect();
      this.forget(shot);
    };
    source.start(0, clip.head);
    live.push(shot);
  }

  /** Fade out one effect, or all of them. */
  stop(id?: ShotId, seconds = 0.3): void {
    for (const s of [...this.live]) if (id === undefined || s.id === id) this.release(s, seconds / 4.6);
  }

  sounding(id: ShotId): boolean {
    return this.live.some((s) => s.id === id);
  }

  private release(s: Shot, seconds: number): void {
    s.level.to(0, seconds);
    s.source.stop(this.ctx.currentTime + 7 * seconds);
    this.forget(s);
  }

  private forget(s: Shot): void {
    const i = this.live.indexOf(s);
    if (i >= 0) this.live.splice(i, 1);
  }
}
