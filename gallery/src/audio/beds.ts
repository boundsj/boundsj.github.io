import type { Asset } from './bank';
import { Loop } from './loop';
import { AMBIENT_SIZE, type AmbientId } from './types';

/** Each world leans this far down in pitch while you shrink through one factor of ten, */
const SEMITONES_PER_DECADE = 1.1;
/** and its top end closes by this much on either side of its own scale. */
const OCTAVES_PER_DECADE = 1.4;
const REACH = 2.2;
/** Changing size bends everything for as long as it lasts: semitones, and octaves off the top. */
const BEND = 1.6;
const HUSH = 1.3;
/** seconds for one bed to give way to another, also after a jump across the world */
const SETTLE = 0.18;
/** These are only air. The others have notes in them. */
const AIR: ReadonlySet<AmbientId> = new Set(['studio', 'chassis']);

interface Bed { loop: Loop; home: number; share: number; air: boolean }

/** The sound of each scale, crossfaded at equal power along the logarithm of your size. */
export class Beds {
  private readonly beds: Bed[];

  constructor(ctx: BaseAudioContext, assets: Record<AmbientId, Asset>, out: AudioNode) {
    this.beds = (Object.keys(assets) as AmbientId[])
      .map((id) => ({ loop: new Loop(ctx, assets[id], { glide: 0.05 }).connect(out), home: Math.log10(AMBIENT_SIZE[id]), share: 0, air: AIR.has(id) }))
      .sort((a, b) => b.home - a.home);
  }

  /** `notes`: how much there may be of the beds that have notes in them, 0 while there is music. */
  update(dt: number, size: number, growth: number, notes = 1): void {
    const x = Math.log10(size), { beds } = this;
    let i = 0;
    while (i < beds.length - 2 && x < beds[i + 1]!.home) i++;
    const across = Math.min(1, Math.max(0, (beds[i]!.home - x) / (beds[i]!.home - beds[i + 1]!.home))) * (Math.PI / 2);

    const k = 1 - Math.exp(-dt / SETTLE);
    let power = 0;
    for (let b = 0; b < beds.length; b++) {
      const bed = beds[b]!;
      const want = b === i ? Math.cos(across) : b === i + 1 ? Math.sin(across) : 0;
      bed.share += (want - bed.share) * k;
      power += bed.share * bed.share;
    }

    const lean = Math.tanh(growth / 1.5);
    for (const bed of beds) {
      const off = Math.min(REACH, Math.max(-REACH, x - bed.home));
      // Dividing by the total keeps the power constant even halfway through a jump.
      bed.loop.set(
        (bed.share / Math.sqrt(power)) * (bed.air ? 1 : notes),
        2 ** ((off * SEMITONES_PER_DECADE + lean * BEND) / 12),
        19000 * 2 ** (-Math.abs(off) * OCTAVES_PER_DECADE - Math.abs(lean) * HUSH),
      );
    }
  }
}
