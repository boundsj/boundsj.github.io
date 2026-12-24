import { type ComputedId, type Measure, RATE, type Samples } from './dsp';
import type { Done, Job } from './dsp.worker';
import { DUCK, dB } from './mix';

export interface Clip {
  buffer: AudioBuffer;
  /** brings this recording to the loudness the mix asks for */
  gain: number;
  /** seconds of silence to skip at the front */
  head: number;
  /** seconds at which speech starts, stops, starts ... */
  speech: Samples;
}

/** loop: closed into a ring. shot: judged by its loudest moment. voice: by the whole. computed: made here. note: both made here and a shot. */
export type Kind = 'loop' | 'shot' | 'voice' | 'computed' | 'note';

/** A sound that may not exist yet. Hold on to it and look at `clip` whenever you need it. */
export class Asset {
  clip: Clip | null = null;
  /** when to ask for it, ms; Infinity once it is here or on its way */
  due = 0;
  /** how long to wait after the next miss */
  patience = 3000;

  constructor(readonly name: string, readonly kind: Kind, readonly loudness: number) {}
}

const PARALLEL = 3;
const MAX_PATIENCE = 60_000;
/** Do not amplify hiss: a file more than this below its target stays quiet. */
const MAX_BOOST = 24;

/**
 * Fetches, decodes, measures and keeps sounds. Nothing here needs a running audio context, so files
 * load behind the title screen, before the browser allows any sound. A file that is missing or
 * half written is not an error: it is asked for again, less and less often, until it turns up.
 */
export class Bank {
  private readonly assets = new Set<Asset>();
  private readonly decoder = new OfflineAudioContext(1, 1, RATE);
  private readonly worker = new Worker(new URL('./dsp.worker.ts', import.meta.url), { type: 'module', name: 'audio' });
  private readonly waiting = new Map<number, (d: Done) => void>();
  private busy = 0;
  private jobs = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Done>) => {
      this.waiting.get(data.id)?.(data);
      this.waiting.delete(data.id);
    };
  }

  /** `name` is a path under runtime/audio without extension, or the id of a computed sound. */
  open(name: string, kind: Kind, loudness: number): Asset {
    const a = new Asset(name, kind, loudness);
    this.assets.add(a);
    this.pump();
    return a;
  }

  /** Forget a sound and free its samples. */
  close(a: Asset): void {
    a.clip = null;
    this.assets.delete(a);
  }

  /** Start whatever is due. Call it every frame; it is a short walk over a small set. */
  pump(): void {
    if (this.busy >= PARALLEL) return;
    const now = performance.now();
    for (const a of this.assets) {
      if (a.due > now) continue;
      void this.load(a);
      if (this.busy >= PARALLEL) return;
    }
  }

  /** Resolves when every sound asked for so far has arrived or turned out to be missing. */
  async settled(): Promise<void> {
    while (this.busy > 0) await new Promise((r) => setTimeout(r, 10));
  }

  dispose(): void {
    this.worker.terminate();
    this.waiting.clear();
    for (const a of this.assets) this.close(a);
  }

  private async load(a: Asset): Promise<void> {
    a.due = Infinity;
    this.busy++;
    try {
      const clip = await (a.kind === 'computed' || a.kind === 'note' ? this.compute(a) : this.fetch(a));
      if (this.assets.has(a)) a.clip = clip;
    } catch {
      a.due = performance.now() + a.patience;
      a.patience = Math.min(MAX_PATIENCE, a.patience * 1.6);
    } finally {
      this.busy--;
      this.pump();
    }
  }

  private async compute(a: Asset): Promise<Clip> {
    const done = await this.send({ compute: a.name as ComputedId });
    return clipOf(a, toBuffer(done.channels!), done.measure);
  }

  private async fetch(a: Asset): Promise<Clip> {
    const res = await fetch(`${import.meta.env.BASE_URL}audio/${a.name}.mp3`, { priority: 'low' });
    // A single-page server answers an unknown path with the page itself and a cheerful 200.
    if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error('missing');
    const decoded = await this.decoder.decodeAudioData(await res.arrayBuffer());
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c).slice() as Samples);
    const done = await this.send({ channels, loop: a.kind === 'loop' }, channels.map((c) => c.buffer));
    return clipOf(a, done.channels ? toBuffer(done.channels) : decoded, done.measure);
  }

  private send(job: { compute: ComputedId } | { channels: Samples[]; loop: boolean }, transfer: Transferable[] = []): Promise<Done> {
    const id = this.jobs++;
    this.worker.postMessage({ id, hold: DUCK.hold, ...job } satisfies Job, transfer);
    return new Promise((resolve) => this.waiting.set(id, resolve));
  }
}

function toBuffer(channels: Samples[]): AudioBuffer {
  const b = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: RATE });
  channels.forEach((x, c) => b.copyToChannel(x, c));
  return b;
}

function clipOf(a: Asset, buffer: AudioBuffer, m: Measure): Clip {
  // A mono recording ends up in both speakers, which the meter cannot know. Computed sounds are
  // panned instead, and that keeps their energy the same.
  const doubled = buffer.numberOfChannels === 1 && a.kind !== 'computed' && a.kind !== 'note' ? 3 : 0;
  const now = (a.kind === 'shot' || a.kind === 'note' ? m.loudest : m.integrated) + doubled;
  // One stray peak must not reach full scale on its own.
  const gain = Math.min(dB(Math.min(MAX_BOOST, a.loudness - now)), dB(-1) / Math.max(1e-6, m.peak));
  return { buffer, gain, head: a.kind === 'shot' ? m.head : 0, speech: m.speech };
}
