import type { Score } from '../audio/voyage';
import type { ShotId } from '../audio/types';
import { smoothstep } from '../flight/sdf';
import { HEART } from './artery';
import type { LegId } from './keys';
import type { Voyage } from './voyage';

/** A sound that happens once. */
export interface Stroke { id: ShotId; gain: number; rate: number; pan: number }

type Music = Pick<Score, 'theme' | 'bright' | 'city' | 'shine'>;
const journey = (theme: number, bright: number): Music => ({ theme, bright, city: 0, shine: 0 });
const chip = (city: number, shine: number): Music => ({ theme: 0, bright: 0.3, city, shine });

/** The music, leg by leg. Between the atoms there is next to none: what you hear there is what they sing themselves. */
const LEGS: Readonly<Record<LegId, Music>> = {
  approach: journey(0.6, 0.3), supply: journey(0.85, 0.55), gallery: journey(0.95, 0.85), storage: journey(0.9, 0.75), board: journey(0.75, 0.5),
  city: chip(1, 1), wiring: chip(0.55, 0.3), crystal: journey(0.2, 0.03), climb: chip(0.6, 0.65), copper: chip(0.3, 0.2),
  artery: journey(0.5, 0.2), wheel: journey(0.85, 0.7), fins: journey(0.5, 0.55), out: journey(1.35, 1),
};

/** While the city sleeps: the same music, far away and muffled, and none at all just before you get there. */
const HUSHED = { theme: 0.5, bright: 0.02 } as const, HOLD = [15, 5] as const;

/** Steps from the D that every note is made at, in semitones. The strings of the harp from right to left, five to a chord; no two of them can clash. */
const TUNE = [
  -12, -5, 0, 4, 7, -15, -8, -3, 0, 4, -17, -10, -5, -3, 2,
  -12, -5, 0, 4, 9, -8, -3, 0, 4, 7, -5, 0, 4, 7, 12,
] as const;
/** The string of the harp that you come to first. */
const FIRST = 27;
/** What the two waves of light sing as they run through the crystal, and how long before its crest a wave is heard: a rubbed glass takes its time. */
const SONG = [[0, 7, 4, 9], [12, 19, 14, 16]] as const, EARLY = 0.2;
/** The stars of the last picture, in the order in which the thread reaches them. */
const STARS = [0, 4, 7, 9, 12, 14, 16, 19, 21, 24] as const;
/** These have a sound of their own when you get there. */
const OWN = new Set(['clock', 'city', 'crystal', 'harp', 'daylight']);

const pitch = (semitones: number): number => 2 ** (semitones / 12);
/** Low notes to the left and high ones to the right, as at a piano. */
const side = (semitones: number): number => Math.max(-0.6, Math.min(0.6, semitones / 26));

/** Decides what the voyage sounds like: how much there is of each sound where you are, and which notes are struck. */
export class Scorer {
  readonly score: Score = { theme: 0, bright: 0, pace: 1, city: 0, shine: 0, coil: 0, rain: 0, library: 0, steam: 0, rush: 0 };
  private readonly struck: Stroke[] = [];
  private later: { wait: number; stroke: Stroke }[] = [];
  private last = Number.NaN;
  private wonder: number | null = null;
  private asleep = false;
  private second = -1;
  private heart = -1;
  private stars = 0;
  private readonly waves = [0, 0];
  private readonly sung = [0, 0];

  constructor(private readonly voyage: Voyage) {}

  /** You have been put somewhere: whatever lies between here and there makes no sound. */
  reset(): void {
    this.last = Number.NaN;
    this.later = [];
    this.struck.length = 0;
    this.wonder = this.voyage.view.wonder;
    this.asleep = this.voyage.asleep;
    this.stars = this.voyage.effects?.daylight.reached ?? 0;
  }

  /** What was struck since the last time. */
  take(): Stroke[] {
    return this.struck.splice(0);
  }

  /** One string of the harp. */
  pluck(n: number): void {
    const tone = TUNE[(FIRST - n + 2 * TUNE.length) % TUNE.length]!;
    this.strike('string', { tone, gain: tone < 0 ? 1.1 : 0.9 });
  }

  /** Every frame, once the voyage knows where you are. `time` runs evenly, whatever the voyage does with it. */
  update(dt: number, time: number): void {
    const { voyage, score } = this, { leg, pilot: { u, speed }, asleep } = voyage;
    Object.assign(score, LEGS[leg]);
    if (asleep) Object.assign(score, HUSHED, { city: 0, theme: HUSHED.theme * (1 - smoothstep(voyage.waking - HOLD[0], voyage.waking - HOLD[1], u)) });
    score.pace = voyage.pace;
    score.coil = 0.55 * this.near('coil');
    score.rain = this.near('rain') * (0.35 + 0.65 * (voyage.effects?.rain.flood ?? 1));
    score.library = this.near('library');
    score.steam = this.near('artery');
    score.rush = Math.min(1, Math.abs(speed) / 11);
    this.events(time);
    this.last = u;
    for (const l of this.later) if ((l.wait -= dt) <= 0) this.struck.push(l.stroke);
    this.later = this.later.filter((l) => l.wait > 0);
  }

  private events(time: number): void {
    const { voyage } = this, { effects, leg, route, view, wonders } = voyage;
    // Through a hole, and past the blades.
    if (this.passes(route.bend('approach', 6))) this.strike('blade', { gain: 0.7, rate: 1.5 });
    if (this.passes(route.bend('artery', 0))) this.strike('blade', { gain: 0.6, rate: 1.25 });
    if (this.passes(route.bend('out', 0))) this.strike('blade', { gain: 0.8, rate: 1.4 });
    if (this.passes(route.bend('wheel', 5))) this.strike('blade', { gain: 0.9, rate: 0.8, pan: -0.5 });
    if (this.passes(route.bend('wheel', 7))) this.strike('blade', { gain: 1, rate: 0.55, pan: 0.4 });
    if (this.passes(route.bend('wheel', 11))) this.strike('blade', { gain: 0.9, rate: 0.8, pan: -0.3 });

    // A place with a name.
    if (view.wonder !== this.wonder) {
      this.wonder = view.wonder;
      const id = view.wonder === null ? null : wonders[view.wonder]!.id;
      if (id === 'crystal') this.strike('glass');
      else if (id && !OWN.has(id)) [7, 12].forEach((tone, i) => this.strike('bell', { tone, gain: 0.8, wait: 0.18 * i }));
    }
    // The lights go on.
    if (this.asleep && !voyage.asleep && leg === 'city') {
      this.strike('power-up', { gain: 1.3, rate: 0.75 });
      [-5, 2, 7, 14, 19].forEach((tone, i) => this.strike('bell', { tone, gain: 1, wait: 0.1 + 0.13 * i }));
    }
    this.asleep = voyage.asleep;

    // The clock ticks as long as it can be seen.
    const clock = effects?.clock;
    if (clock && clock.beat !== this.second) {
      this.second = clock.beat;
      if (clock.strength > 0.05) this.strike('tick', { gain: clock.strength, rate: clock.beat % 2 ? 1 : 0.86 });
    }
    const beat = Math.floor(time / HEART);
    if (beat !== this.heart) {
      this.heart = beat;
      if (this.score.steam > 0.05) this.strike('thump', { gain: this.score.steam });
    }
    // The waves of light in the crystal sing as they come over you.
    voyage.crystal.waves.forEach((at, i) => {
      const before = this.waves[i]!;
      this.waves[i] = at;
      if (voyage.crystal.inside < 0.5 || !(before > EARLY && at <= EARLY && before - at < 0.5)) return;
      const song = SONG[i]!, tone = song[this.sung[i]!++ % song.length]!;
      this.strike('bow', { tone, gain: i ? 0.7 : 1, pan: i ? 0.45 : -0.45 });
    });
    // The thread reaches a star.
    const reached = effects?.daylight.reached ?? 0;
    for (let i = this.stars; i < reached; i++) this.strike('bell', { tone: STARS[i % STARS.length]!, gain: 1.2 });
    this.stars = reached;
  }

  /** 0..1: how close you are to a wonder, 1 while you are in it. */
  private near(id: string): number {
    const { from, to } = this.voyage.wonders.find((w) => w.id === id)!, { u } = this.voyage.pilot;
    return smoothstep(from - 9, from, u) * (1 - smoothstep(to, to + 9, u));
  }

  private passes(at: number): boolean {
    return this.last < at && this.voyage.pilot.u >= at;
  }

  private strike(id: ShotId, { tone, gain = 1, rate = 1, pan, wait = 0 }: { tone?: number; gain?: number; rate?: number; pan?: number; wait?: number } = {}): void {
    const stroke = { id, gain, rate: tone === undefined ? rate : pitch(tone), pan: pan ?? (tone === undefined ? 0 : side(tone)) };
    if (wait > 0) this.later.push({ wait, stroke });
    else this.struck.push(stroke);
  }
}
