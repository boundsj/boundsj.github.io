import type { Asset } from './bank';
import { TONIC } from './dsp';
import { Loop } from './loop';
import type { MusicId } from './types';

/** What there is to hear on the voyage right now, everything from 0 to 1. The voyage says how much (voyage/scorer.ts), this plays it. */
export interface Score {
  /** the music of the journey: how loud, how bright, and how fast time passes in it */
  theme: number;
  bright: number;
  pace: number;
  /** the music of the chip */
  city: number;
  shine: number;
  /** the coil, the current that rains into the chip, the storage, the steam in the heat pipe, and the wind of your own speed */
  coil: number;
  rain: number;
  library: number;
  steam: number;
  rush: number;
}

const SILENT: Readonly<Score> = { theme: 0, bright: 0, pace: 1, city: 0, shine: 0, coil: 0, rain: 0, library: 0, steam: 0, rush: 0 };
/** Seconds in which each of them follows, on the way up and on the way down. */
const EASE: Readonly<Record<keyof Score, readonly [number, number]>> = {
  theme: [1.6, 1.2], bright: [1.5, 1.5], pace: [0.25, 0.25], city: [0.1, 1.5], shine: [1.2, 1.2],
  coil: [0.6, 0.6], rain: [0.6, 0.8], library: [0.6, 0.8], steam: [0.5, 0.7], rush: [0.25, 0.4],
};
/** Seconds in which the machine's own notes give way to the music. */
const GIVE_WAY = 1.2;
const PARTS = Object.keys(SILENT) as (keyof Score)[];

/** The hum is drawn on this note (dsp.ts), and has to be in the key of the music here. */
const HUM = 55, MAINS = TONIC / 4;

/** What the lights of the city dance to, Hz. */
const BANDS = { low: [40, 140], middle: [200, 1400], high: [2200, 8000] } as const;
type Band = keyof typeof BANDS;
export type Levels = Record<Band, number>;
/** A band is judged by what it has been like lately: over how many seconds, how much it moves at least, in steps of the meter, and how far that swings the light. */
const LATELY = 3, LEAST = 3, SWING = 0.28;

/** Everything that is only heard on the voyage: two pieces of music and the sounds of its places. */
export class VoyageSound {
  /** how strong each band of the chip's music is, against how strong it has been lately: around 0.5, from 0 to 1 */
  readonly levels: Levels = { low: 0.5, middle: 0.5, high: 0.5 };
  private readonly now: Score = { ...SILENT };
  private readonly loops: Record<'theme' | 'city' | 'deep' | 'coil' | 'rain' | 'library' | 'steam' | 'rush', Loop>;
  private readonly meter: AnalyserNode;
  private readonly bins: Uint8Array<ArrayBuffer>;
  private readonly usual: Record<Band, { mean: number; move: number }> = { low: { mean: 130, move: 15 }, middle: { mean: 130, move: 10 }, high: { mean: 90, move: 10 } };

  constructor(private readonly ctx: BaseAudioContext, assets: { music: Record<MusicId, Asset>; steam: Asset; drops: Asset; deep: Asset; hum: Asset; flash: Asset; wind: Asset }, out: AudioNode, room: AudioNode) {
    const send = new GainNode(ctx, { gain: 0.25 });
    send.connect(room);
    this.meter = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0.45, minDecibels: -95, maxDecibels: -20 });
    this.bins = new Uint8Array(this.meter.frequencyBinCount);
    this.loops = {
      theme: new Loop(ctx, assets.music.voyage, { glide: 0.06 }).connect(out),
      city: new Loop(ctx, assets.music.city, { glide: 0.06, top: true }).connect(out, this.meter),
      deep: new Loop(ctx, assets.deep, { glide: 0.05 }).connect(out, this.meter),
      coil: new Loop(ctx, assets.hum, { glide: 0.06 }).connect(out, send),
      rain: new Loop(ctx, assets.drops, { glide: 0.06 }).connect(out, send),
      library: new Loop(ctx, assets.flash, { glide: 0.06 }).connect(out, send),
      steam: new Loop(ctx, assets.steam, { glide: 0.06 }).connect(out, send),
      rush: new Loop(ctx, assets.wind, { glide: 0.06 }).connect(out),
    };
  }

  /**
   * 1 while nobody is on the voyage, and 0 on it: how much there may be of the notes that the machine makes itself.
   * The hum of the chip and the ambience of the small scales were made to stand alone, and are not in the key of the music.
   */
  own = 1;

  /** Every frame; null when nobody is on the voyage. */
  update(dt: number, score: Readonly<Score> | null): void {
    const { now, loops } = this, want = score ?? SILENT;
    this.own += ((score ? 0 : 1) - this.own) * (1 - Math.exp(-dt / GIVE_WAY));
    for (const p of PARTS) now[p] += (want[p] - now[p]) * (1 - Math.exp(-dt / EASE[p][want[p] > now[p] ? 0 : 1]));
    // Where time stands still, the music is an octave lower and half as fast.
    loops.theme.set(now.theme, 0.5 + 0.5 * now.pace, 480 * 40 ** now.bright);
    loops.city.set(now.city, 1, 420 * 45 ** now.shine);
    // The recording has no low notes. These beat with it, because it is its own middle that opens them.
    loops.deep.set(now.city * (0.4 + 1.2 * this.levels.middle), 1, 130 * 2 ** (2 * now.shine));
    loops.coil.set(now.coil, MAINS / HUM, 160 * 2 ** (3.2 * now.coil));
    loops.rain.set(now.rain, 1, 15_000);
    loops.library.set(now.library, 1, 7000);
    loops.steam.set(now.steam, 1, 6000);
    loops.rush.set(now.rush ** 1.4, 0.8 + 0.5 * now.rush, 260 * 2 ** (3.6 * now.rush));
    if (now.city > 0.02) this.listen(dt);
  }

  private listen(dt: number): void {
    const { bins, levels, meter, usual } = this, per = meter.fftSize / this.ctx.sampleRate, k = 1 - Math.exp(-dt / LATELY);
    meter.getByteFrequencyData(bins);
    for (const band of Object.keys(BANDS) as Band[]) {
      const [low, high] = BANDS[band], from = Math.max(1, Math.round(low * per)), to = Math.max(from + 1, Math.round(high * per)), r = usual[band];
      let sum = 0;
      for (let i = from; i < to; i++) sum += bins[i]!;
      const x = sum / (to - from);
      r.mean += (x - r.mean) * k;
      r.move += (Math.abs(x - r.mean) - r.move) * k;
      levels[band] = Math.min(1, Math.max(0, 0.5 + (SWING * (x - r.mean)) / Math.max(LEAST, r.move)));
    }
  }
}
