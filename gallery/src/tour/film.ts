import { CUE_DEFAULTS } from '../data/cues';
import { QUOTES } from '../data/quotes';
import { NARRATION } from '../data/script';
import { DEFAULT_LOOK, type Look } from '../render/look';
import { PLANS } from './chapters';
import { CameraPath } from './path';
import { Timing, type VoiceClip, estimate } from './timing';
import type { CamKey, Chapter, SfxEvent } from './types';

/** One chapter as its author writes it: pictures against the narration. */
export interface ChapterPlan {
  /** as in data/script.ts */
  id: string;
  /** Key in data/quotes.ts. The recording leaves a silence for it; `after` says after which line, in case there is none. */
  quote?: { id: string; after: number };
  interactive?: boolean;
  shoot(t: Timing): Pick<Chapter, 'camera' | 'cues' | 'look' | 'sfx' | 'callouts'>;
}

export type VoiceClips = Readonly<Record<string, VoiceClip>>;

// Written by tools/audio.mjs. The film works without it, on estimated reading times.
const recorded = import.meta.glob<VoiceClips>('../data/voice.json', { eager: true, import: 'default' });
export const VOICE: VoiceClips = Object.values(recorded)[0] ?? {};

/** Seconds a change takes when an event does not say. */
const DEFAULT_SECONDS = 1.5;
/** Keys closer together than this are pushed apart, whatever a retimed voice does to them. */
const MIN_KEY_GAP = 0.1;

/** From rest to rest. Two of these overlapping by half add up to a constant speed. */
const swell = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x - Math.sin(2 * Math.PI * x) / (2 * Math.PI));

/** A value over time, made of moves that may overlap. Evaluated from scratch, so any moment can be jumped to. */
export class Track {
  private readonly moves: { t: number; by: number; seconds: number }[] = [];
  private goal: number;

  constructor(private readonly rest: number) {
    this.goal = rest;
  }

  /** Add moves in time order. */
  to(t: number, value: number, seconds = DEFAULT_SECONDS): this {
    this.moves.push({ t, by: value - this.goal, seconds });
    this.goal = value;
    return this;
  }

  at(t: number): number {
    let v = this.rest;
    for (const m of this.moves) {
      if (m.t > t) break;
      v += m.by * (m.seconds > 0 ? swell((t - m.t) / m.seconds) : 1);
    }
    return v;
  }
}

export interface FilmChapter extends Chapter {
  /** film time at which the chapter begins */
  start: number;
  /** Seconds into the chapter at which its title is due: at once, or after the quotation that opens it. */
  card: number;
}

/** A quotation this close to the start of a chapter opens it. */
const OPENING = 3;

/** All chapters on one clock. The camera path runs through chapter boundaries without stopping. */
export class Film {
  readonly chapters: readonly FilmChapter[];
  readonly duration: number;
  readonly path: CameraPath;
  /** the story channels and lens settings the film uses; it leaves all others alone */
  readonly cues: readonly { name: string; track: Track }[];
  readonly look: readonly { name: keyof Look; track: Track }[];
  readonly letterbox: Track;
  /** in film time */
  readonly sfx: readonly SfxEvent[];

  constructor(voice: VoiceClips = VOICE, plans: readonly ChapterPlan[] = PLANS) {
    let start = 0;
    this.chapters = plans.map((plan) => {
      const narration = NARRATION.find((n) => n.id === plan.id);
      if (!narration) throw new Error('no narration for chapter ' + plan.id);
      const { lines } = narration;
      const said = plan.quote && QUOTES[plan.quote.id];
      if (plan.quote && !said) throw new Error('unknown quote ' + plan.quote.id);
      const clip = voice[plan.id] ?? estimate(lines, said && { text: said.text, after: plan.quote!.after });
      const timing = new Timing(lines, clip);
      const chapter: FilmChapter = {
        ...plan.shoot(timing), id: plan.id, title: narration.title, duration: timing.duration, start,
        card: plan.quote && timing.quote && timing.quote.t0 < OPENING ? timing.quote.t1 : 0,
        voiceAt: 0, subtitles: timing.subtitles(), interactive: plan.interactive ?? false,
        ...(plan.quote && timing.quote ? { quote: { id: plan.quote.id, ...timing.quote } } : {}),
      };
      start += timing.duration;
      return chapter;
    });
    this.duration = start;
    this.path = new CameraPath(this.joinKeys());

    const cues = new Map<string, Track>();
    const look = new Map<keyof Look, Track>();
    const sfx: SfxEvent[] = [];
    for (const c of this.chapters) {
      for (const e of [...c.cues].sort((a, b) => a.t - b.t)) {
        let track = cues.get(e.name);
        if (!track) cues.set(e.name, track = new Track(CUE_DEFAULTS[e.name] ?? 0));
        track.to(c.start + e.t, e.value, e.seconds);
      }
      for (const { t, seconds, ...values } of [...c.look].sort((a, b) => a.t - b.t)) {
        for (const [name, value] of Object.entries(values) as [keyof Look, number][]) {
          let track = look.get(name);
          if (!track) look.set(name, track = new Track(DEFAULT_LOOK[name]));
          track.to(c.start + t, value, seconds);
        }
      }
      for (const e of c.sfx) sfx.push({ ...e, t: c.start + e.t });
    }
    this.cues = Array.from(cues, ([name, track]) => ({ name, track }));
    this.look = Array.from(look, ([name, track]) => ({ name, track }));
    this.sfx = sfx.sort((a, b) => a.t - b.t);
    this.letterbox = new Track(1).to(this.duration - 3, 0, 3);
  }

  /** Index of the chapter playing at a moment of the film. */
  chapterAt(time: number): number {
    let i = this.chapters.length - 1;
    while (i > 0 && this.chapters[i]!.start > time) i--;
    return i;
  }

  private joinKeys(): CamKey[] {
    const keys: CamKey[] = [];
    for (const c of this.chapters) {
      for (const k of c.camera) {
        const before = keys[keys.length - 1];
        const t = Math.max(c.start + k.t, (before?.t ?? -Infinity) + MIN_KEY_GAP);
        // Between two keys the camera always turns the short way round.
        const az = before ? k.az + Math.round((before.az - k.az) / 360) * 360 : k.az;
        keys.push({ ...k, t, az });
      }
    }
    return keys;
  }
}
