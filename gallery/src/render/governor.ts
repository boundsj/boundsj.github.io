import type { RenderStack } from './stack';

/** One move of the internal scale: small enough that the picture does not visibly change. */
const STEP = 0.025;
/** After falling behind, aim for a frame that takes this share of the time there is. */
const ROOM = 0.85;
/** Part of the frame that depends on the internal resolution; the rest costs the same at any scale. */
const SCALES = 0.7;
/** Every late picture adds one to the strain, which halves in about 45 pictures. Three in a row or one in 25 is too much. */
const FADE = 0.985, STRAINED = 2.6;
/** Pictures until a change shows, on time before the next step up, and before trying again what has failed. */
const SETTLE = 12, CALM = 60, RETRY = 600;
/** GPU timings to look back on; the median of these ignores lone spikes. */
const SAMPLES = 7;
/** Time between two refreshes of a display, ms: believed at most and at least. The most is assumed at first. */
const SLOWEST = 1000 / 60, FASTEST = 1000 / 240;
/** Refreshes watched before changing one's mind about the display. */
const WATCH = 90;

/**
 * Holds the frame rate by trading internal resolution, between the limits the stack allows.
 *
 * What counts is whether pictures come late. The time the GPU takes cannot tell, because with
 * little to do it slows its clock until it looks busy. Only when it is overloaded is that time
 * true, and then it says how far to go down. When a fast display is out of reach even at the
 * lowest scale, every second or third refresh gets a picture, down to 60 a second.
 */
export class Governor {
  private readonly times: number[] = [];
  private readonly gaps = new Float64Array(WATCH);
  private watched = 0;
  private refresh = SLOWEST;
  /** refreshes for each picture */
  private every = 1;
  private strain = 0;
  /** pictures shown since the last move */
  private since = 0;
  /** a scale that was too much, pictures until that may be tried again, and how long it is next time */
  private ceiling = Infinity;
  private hold = 0;
  private patience = RETRY;
  /** the last move was such a second try */
  private daring = false;
  private last = 0;
  private drawn = 0;

  constructor(private readonly stack: Pick<RenderStack, 'internalScale' | 'setInternalScale' | 'scales'>) {}

  /** The preset has changed, and with it what a frame costs. */
  reset(): void {
    this.every = 1;
    this.ceiling = Infinity;
    this.hold = 0;
    this.patience = RETRY;
    this.moved(false);
  }

  /** Once per refresh, with its time in ms: whether to draw now. */
  due(now: number): boolean {
    this.watch(now - this.last);
    this.last = now;
    return now - this.drawn > this.refresh * (this.every - 0.5);
  }

  /** Once per picture, with the time of its refresh. */
  frame(now: number): void {
    const time = this.refresh * this.every, late = now - this.drawn > time + this.refresh * 0.5;
    this.drawn = now;
    if (this.hold > 0) this.hold--;
    if (++this.since < SETTLE) return;
    this.strain = this.strain * FADE + (late ? 1 : 0);
    if (this.strain > STRAINED) this.lower(time);
    else if (this.since > CALM && this.strain < 0.5) this.raise();
  }

  /** A finished GPU measurement, ms. */
  sample(ms: number): void {
    this.times.push(ms);
    if (this.times.length > SAMPLES) this.times.shift();
  }

  private lower(time: number): void {
    const { internalScale: now, scales: [low] } = this.stack;
    const ms = [...this.times].sort((a, b) => a - b)[this.times.length >> 1] ?? 0;
    this.strain = 0;
    // Something else holds it up, and fewer pixels would not help.
    if (ms < time * 0.7) return;
    const lowest = now <= low + 1e-4;
    if (lowest && time + this.refresh > SLOWEST * 1.05) return;
    // Failing soon after a second try means that nothing has become easier.
    this.patience = this.daring && this.since < 4 * CALM ? Math.min(this.patience * 2, 16 * RETRY) : RETRY;
    this.hold = this.patience;
    if (lowest) {
      this.every++;
      this.ceiling = Infinity;
      this.moved(false);
      return;
    }
    this.ceiling = now;
    // The scale at which this frame would have taken only the time there is.
    const fitting = now * Math.sqrt(Math.max(0, (time * ROOM) / ms - 1 + SCALES) / SCALES);
    this.move(Math.max(low, Math.min(now - STEP, fitting)), false);
  }

  private raise(): void {
    const { internalScale: now, scales: [low, high] } = this.stack;
    if (this.every > 1 && this.hold === 0) {
      this.every--;
      this.move(low, true);
      return;
    }
    const next = Math.min(high, now + STEP), again = next >= this.ceiling - 1e-4;
    if (next > now + 1e-4 && !(again && this.hold > 0)) this.move(next, again);
  }

  private move(scale: number, daring: boolean): void {
    this.stack.setInternalScale(scale);
    this.moved(daring);
  }

  private moved(daring: boolean): void {
    this.daring = daring;
    this.since = this.strain = 0;
    this.times.length = 0;
  }

  /** Learn the refresh rate from the callbacks. */
  private watch(gap: number): void {
    this.gaps[this.watched++] = gap;
    if (this.watched < WATCH) return;
    this.watched = 0;
    this.gaps.sort();
    // A late callback makes the next gap short, so a few short ones prove nothing.
    const typical = this.gaps[WATCH >> 2]!;
    if (typical < this.refresh * 0.9 || typical > this.refresh * 1.2) this.refresh = Math.min(SLOWEST, Math.max(FASTEST, typical));
  }
}
