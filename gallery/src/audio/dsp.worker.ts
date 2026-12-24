import { COMPUTED, type ComputedId, type Measure, measure, type Samples, seamless } from './dsp';

/** What to do with a sound: measure it, close it into a loop first, or make it from nothing. */
export type Job = { id: number; hold: number } & ({ compute: ComputedId } | { channels: Samples[]; loop: boolean });
export interface Done { id: number; measure: Measure; channels: Samples[] | null }

// The project is typed for a window; in a worker `self` is the port to it.
const port = self as unknown as Worker;

port.onmessage = ({ data }: MessageEvent<Job>) => {
  const made = 'compute' in data ? COMPUTED[data.compute]() : data.loop ? seamless(data.channels).channels : null;
  const m = measure(made ?? ('channels' in data ? data.channels : []), data.hold);
  port.postMessage({ id: data.id, measure: m, channels: made } satisfies Done, [m.speech.buffer, ...(made ?? []).map((c) => c.buffer)]);
};
