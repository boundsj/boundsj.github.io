import { NARRATION } from '../data/script';
import type { Asset, Bank, Clip } from './bank';
import { Knob } from './knob';
import { DUCK, LOUDNESS } from './mix';

const ORDER = NARRATION.map((n) => n.id);
/** The film moved by more than this between two frames: a jump, not playback. Seconds. */
const JUMP = 0.15;
/** Calls in a row with the clock standing still before it counts as a pause. */
const HELD = 3;
/** Hand the clip to the audio thread this early, so its first sample is on time. */
const PREROLL = 0.35;
/** Voice and film are eased together over this long, and the film never runs more than a third fast or slow. */
const EASE = 0.25, STRETCH = 0.3;
/** Further apart than this, easing would take too long. */
const APART = 0.2;

/**
 * Speaks one clip per chapter and tells the film what time it is. The voice is the better clock of
 * the two: a dropped frame can be made up for, a dropped syllable cannot.
 */
export class Narrator {
  /** someone is speaking, or is about to */
  speaking = false;
  private readonly clips = new Map<string, Asset>();
  private id: string | null = null;
  private ctx: BaseAudioContext | null = null;
  private out: AudioNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private level: Knob | null = null;
  /** context time at which the first sample of the clip plays, or would have */
  private origin = 0;
  /** the film time of the last call, and what we answered */
  private asked = NaN;
  private told = NaN;
  private held = 0;
  private unasked = 0;

  constructor(private readonly bank: Bank) {
    this.prepare(ORDER[0]!);
  }

  connect(ctx: BaseAudioContext, out: AudioNode): void {
    this.ctx = ctx;
    this.out = out;
  }

  /** See AudioEngine.voice. `running` is false while the browser keeps the context suspended. */
  follow(id: string | null, t: number, running: boolean): number | null {
    this.unasked = 0;
    if (id !== this.id) {
      this.hush();
      this.id = id;
      this.told = NaN;
      this.prepare(id);
    }
    const step = t - this.told;
    const same = t === this.asked || step === 0;
    this.asked = this.told = t;
    const clip = id === null ? null : this.clips.get(id)?.clip;
    if (!clip || !running) return null;

    this.held = same ? this.held + 1 : 0;
    if (same) {
      if (this.held >= HELD) this.hush();
      return null;
    }
    // Speak only once the film is seen to run, so dragging the timeline does not stutter.
    if (!(step > 0 && step < JUMP) || t < -PREROLL || t >= clip.buffer.duration) {
      this.hush();
      return null;
    }
    if (!this.source) this.begin(clip, t);
    let ahead = this.heard() - this.origin - t;
    if (ahead < -APART) {
      // The film ran on while sound was blocked. It never goes back, so the voice skips.
      this.begin(clip, t);
      ahead = 0;
    }
    const limit = STRETCH * step;
    this.told = ahead > APART ? t + ahead : t + Math.max(-limit, Math.min(limit, (ahead * step) / EASE));
    return t >= 0 ? this.told : null;
  }

  /** Once per frame, after the tour had its turn. */
  update(): void {
    // Whoever stops asking has left the tour.
    if (++this.unasked > 2) this.hush();
    this.speaking = false;
    if (!this.source) return;
    const at = this.ctx!.currentTime - this.origin + DUCK.lead, spans = this.clips.get(this.id!)!.clip!.speech;
    for (let i = 0; i < spans.length; i += 2) if (at >= spans[i]! && at < spans[i + 1]! + DUCK.lead) this.speaking = true;
  }

  private begin(clip: Clip, t: number): void {
    this.hush();
    const ctx = this.ctx!, now = ctx.currentTime;
    // Loudspeakers lag behind the clock, wireless ones by a fifth of a second. Leave early to arrive in time.
    this.origin = Math.min(now - t, this.heard() - t);
    const source = new AudioBufferSourceNode(ctx, { buffer: clip.buffer });
    const fresh = this.origin >= now;
    const amp = new GainNode(ctx, { gain: fresh ? clip.gain : 0 });
    this.level = new Knob(ctx, amp.gain, 0.006);
    this.level.to(clip.gain);
    source.connect(amp).connect(this.out!);
    source.onended = () => amp.disconnect();
    if (fresh) source.start(this.origin);
    else source.start(now, now - this.origin);
    this.source = source;
  }

  private hush(): void {
    if (!this.source) return;
    this.level!.to(0, 0.02);
    this.source.stop(this.ctx!.currentTime + 0.16);
    this.source = this.level = null;
  }

  /** Context time of the sample that is leaving the loudspeakers right now. */
  private heard(): number {
    const ctx = this.ctx as AudioContext;
    if (!ctx.getOutputTimestamp) return ctx.currentTime;
    const { contextTime = 0, performanceTime = 0 } = ctx.getOutputTimestamp();
    const age = performance.now() - performanceTime;
    // Good to a tenth of a millisecond, but stale for a moment after a suspended context resumes.
    if (contextTime > 0 && age >= 0 && age < 100) return Math.min(ctx.currentTime, contextTime + age / 1000);
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
  }

  /** Keep this chapter and the next one decoded, and nothing else: a minute of speech is 12 MB. */
  private prepare(id: string | null): void {
    const keep = id === null ? [] : [id, ORDER[ORDER.indexOf(id) + 1]];
    for (const [name, asset] of this.clips) {
      if (keep.includes(name)) continue;
      this.bank.close(asset);
      this.clips.delete(name);
    }
    for (const name of keep) if (name && !this.clips.has(name)) this.clips.set(name, this.bank.open(`vo/${name}`, 'voice', LOUDNESS.voice));
  }
}
