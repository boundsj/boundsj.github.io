/** File names under runtime/audio, without extension. */
export const AMBIENT = ['studio', 'chassis', 'board', 'die', 'nano'] as const;
export type AmbientId = (typeof AMBIENT)[number];

export const SFX = ['shrink', 'grow', 'thruster', 'boost', 'chime', 'focus', 'confirm', 'open', 'swell-llm', 'swell-render', 'swell-prores', 'power-up', 'glass', 'blade'] as const;
export type SfxId = (typeof SFX)[number];

/** Sounds that happen once and are computed (dsp.ts) instead of recorded. The first three are notes, made at the D above middle C. */
export const NOTES = ['string', 'bell', 'bow', 'tick', 'thump'] as const;
export type ShotId = SfxId | (typeof NOTES)[number];

/** What plays on the voyage: through the whole of it, and in the chip. */
export const MUSIC = ['voyage', 'city'] as const;
export type MusicId = (typeof MUSIC)[number];

/** Traveller sizes (m) at which each bed is loudest; neighbours crossfade in log space. */
export const AMBIENT_SIZE: Record<AmbientId, number> = { studio: 0.15, chassis: 8e-3, board: 1.5e-3, die: 1.2e-4, nano: 3e-8 };
