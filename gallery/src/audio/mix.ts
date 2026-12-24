import type { AudioView } from '../ui/model';
import type { ShotId } from './types';

/**
 * The mix on one page. Loudness is in LUFS with every slider at its default. Recordings arrive at any
 * level; the bank measures each one and brings it here, so a replaced file never needs a new fader.
 */
export const dB = (x: number): number => 10 ** (x / 20);

/** Where a slider changes nothing. Squared, because loudness is not linear; the top is +3.9 dB. */
const NEUTRAL = 0.8;
export const fader = (v: number): number => (v / NEUTRAL) ** 2;
export const DEFAULT_VIEW: Readonly<AudioView> = { muted: false, master: NEUTRAL, voice: NEUTRAL, ambience: NEUTRAL, effects: NEUTRAL };

export const LOUDNESS = {
  voice: -19,
  bed: -32,
  /** at full thrust */
  thruster: -23,
  /** while changing size as fast as it goes */
  sweep: -25,
  /** the next three: beside the source, machine open, running flat out */
  blower: -23,
  hum: -27,
  flash: -32,
  /** the voyage: its music, the music of the chip and the bass under that, and what belongs to a place */
  theme: -22.5,
  city: -21,
  deep: -26,
  steam: -27,
  drops: -31,
} as const;

export interface ShotRule {
  /** LUFS of its loudest 400 ms */
  loudness: number;
  /** how many may sound at once; the oldest gives way */
  voices: number;
  /** seconds before it may start again */
  gap: number;
  /** random pitch, plus or minus semitones; 0 where a note has to stay in tune */
  vary: number;
  /** how much of it the room answers */
  room: number;
}

const swell: ShotRule = { loudness: -23, voices: 1, gap: 0.5, vary: 0, room: 0.25 };
export const SHOTS: Record<ShotId, ShotRule> = {
  shrink: { loudness: -20, voices: 1, gap: 0.5, vary: 0, room: 0.3 },
  grow: { loudness: -21, voices: 1, gap: 0.5, vary: 0, room: 0.3 },
  thruster: { loudness: -27, voices: 1, gap: 0.5, vary: 0.3, room: 0.1 },
  boost: { loudness: -23, voices: 2, gap: 0.2, vary: 0.8, room: 0.15 },
  open: { loudness: -23, voices: 1, gap: 0.3, vary: 0.2, room: 0.3 },
  'power-up': { ...swell },
  'swell-llm': swell, 'swell-render': swell, 'swell-prores': swell,
  // the interface itself: close, quiet and dry
  chime: { loudness: -27, voices: 2, gap: 0.1, vary: 0, room: 0 },
  confirm: { loudness: -31, voices: 2, gap: 0.08, vary: 0.15, room: 0 },
  focus: { loudness: -37, voices: 3, gap: 0.05, vary: 0.5, room: 0 },
  // the voyage: notes that must stay in tune, and what passes close by
  glass: { loudness: -24, voices: 2, gap: 4, vary: 0, room: 0.2 },
  blade: { loudness: -22, voices: 3, gap: 0.2, vary: 0.4, room: 0.35 },
  string: { loudness: -28, voices: 14, gap: 0, vary: 0, room: 0.5 },
  bell: { loudness: -28, voices: 12, gap: 0, vary: 0, room: 0.55 },
  bow: { loudness: -26, voices: 6, gap: 0.2, vary: 0, room: 0.5 },
  tick: { loudness: -31, voices: 2, gap: 0.3, vary: 0, room: 0.6 },
  thump: { loudness: -25, voices: 2, gap: 0.3, vary: 0, room: 0.2 },
};

/**
 * What happens under the voice. The bed drops a little everywhere and more in the band that carries
 * consonants, which clears the words without the room seeming to vanish.
 */
export const DUCK = {
  ambience: -7, effects: -5,
  presence: { hz: 2200, q: 0.5, dB: -5 },
  /** seconds to give way, and to come back */
  down: 0.12, up: 0.7,
  /** start before the first syllable */
  lead: 0.3,
  /** the bed stays down through shorter pauses than this, so it never pumps between sentences */
  hold: 2.4,
} as const;
