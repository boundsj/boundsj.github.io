/**
 * Sound work that is too heavy for a frame, so it runs in a worker (dsp.worker.ts): measuring files,
 * closing loops, and computing the few sounds that are made of arithmetic rather than recordings.
 * Everything is plain arrays of samples at one rate, which the audio context is opened with too.
 */
export const RATE = 48_000;
export type Samples = Float32Array<ArrayBuffer>;

export interface Measure {
  /** loudness of the whole, quiet passages left out, in LUFS (ITU-R BS.1770) */
  integrated: number;
  /** loudest 400 ms, LUFS */
  loudest: number;
  /** highest sample */
  peak: number;
  /** seconds of silence at the front */
  head: number;
  /** seconds at which speech starts, stops, starts ... */
  speech: Samples;
}

const HOP = RATE / 10;
const lufs = (energy: number): number => -0.691 + 10 * Math.log10(energy / (4 * HOP) + 1e-12);

/** Energy in every tenth of a second, weighted as the ear weighs it (BS.1770 filters at 48 kHz). */
function hops(channels: Samples[]): Float64Array {
  const out = new Float64Array(Math.ceil(channels[0]!.length / HOP));
  for (const x of channels) {
    let a = 0, b = 0, c = 0, d = 0;
    for (let i = 0; i < x.length; i++) {
      const s = x[i]!;
      const y = 1.53512485958697 * s + a;
      a = -2.69169618940638 * s + 1.69065929318241 * y + b;
      b = 1.19839281085285 * s - 0.73248077421585 * y;
      const z = y + c;
      c = -2 * y + 1.99004745483398 * z + d;
      d = y - 0.99007225036621 * z;
      out[(i / HOP) | 0]! += z * z;
    }
  }
  return out;
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** `hold` is the longest pause, in seconds, that still counts as part of a sentence. */
export function measure(channels: Samples[], hold: number): Measure {
  const h = hops(channels);
  const blocks: number[] = [];
  for (let i = 0; i < Math.max(1, h.length - 3); i++) blocks.push(h[i]! + (h[i + 1] ?? 0) + (h[i + 2] ?? 0) + (h[i + 3] ?? 0));
  const loud = blocks.filter((e) => lufs(e) > -70);
  const gate = lufs(mean(loud)) - 10;
  const integrated = lufs(mean(loud.filter((e) => lufs(e) > gate)));

  let peak = 0;
  for (const x of channels) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  let head = channels[0]!.length;
  for (const x of channels) head = Math.min(head, Math.max(0, x.findIndex((s) => Math.abs(s) > peak * 0.01)));

  const speech: number[] = [];
  for (let i = 0; i < h.length; i++) {
    if (lufs(4 * h[i]!) < integrated - 18) continue;
    if (speech.length && i / 10 - speech.at(-1)! < hold) speech[speech.length - 1] = (i + 1) / 10;
    else speech.push(i / 10, (i + 1) / 10);
  }
  // Two milliseconds of run-up, so the attack itself is never cut.
  return { integrated, loudest: lufs(blocks.reduce((a, b) => Math.max(a, b), 0)), peak, head: Math.max(0, head / RATE - 0.002), speech: Float32Array.from(speech) };
}

/** Generated ambiences often fade in and out, and encoders pad with silence. Keep the even middle. */
function steady(channels: Samples[]): [number, number] {
  const block = RATE / 20, n = Math.floor(channels[0]!.length / block);
  const rms = Array.from({ length: n }, (_, b) => {
    let e = 0;
    for (const x of channels) for (let i = b * block; i < (b + 1) * block; i++) e += x[i]! * x[i]!;
    return Math.sqrt(e);
  });
  const floor = 0.6 * ([...rms].sort((a, b) => a - b)[n >> 1] ?? 0);
  const last = rms.findLastIndex((r) => r >= floor);
  return n < 2 ? [0, channels[0]!.length] : [rms.findIndex((r) => r >= floor) * block, (last + 1) * block];
}

/** The fold in time that makes the end of a loop most like its beginning, weighted to mid-crossfade. */
function likeness(x: Samples, head: number, tail: number, count: number, step: number): number {
  let ht = 0, hh = 0, tt = 0;
  for (let i = 0; i < count; i += step) {
    const w = Math.sin((Math.PI * i) / count), a = x[head + i]!, b = x[tail + i]!;
    ht += w * a * b;
    hh += w * a * a;
    tt += w * b * b;
  }
  return ht / Math.sqrt(hh * tt + 1e-20);
}

/**
 * Turn a recording into a loop without a seam. The end is laid over the beginning, at the overlap
 * where the two are most alike, so held notes stay in phase. How alike they are also sets the shape
 * of the crossfade: equal power for noise, equal gain for identical waves, so the level never dips.
 */
export function seamless(channels: Samples[]): { channels: Samples[]; alike: number } {
  const [from, to] = steady(channels);
  const fade = Math.floor(Math.min(1.5 * RATE, (to - from) / 4));
  const longest = to - from - fade;
  const mono = new Float32Array(to);
  for (const x of channels) for (let i = from; i < to; i++) mono[i]! += x[i]! / channels.length;

  // Coarse search on a 4 kHz copy, then to the sample. High notes are too short-lived to line up anyway.
  const K = RATE / 4000;
  const small = new Float32Array(Math.floor(to / K));
  for (let i = 0; i < small.length; i++) for (let k = 0; k < K; k++) small[i]! += mono[i * K + k]! / K;
  const head = Math.floor(from / K), count = Math.floor(fade / K), span = Math.min(4000, longest / K / 3);
  let length = longest, best = -1;
  for (let l = Math.floor(longest / K) - 1; l > longest / K - span; l--) {
    const r = likeness(small, head, head + l, count, 1);
    if (r > best) [best, length] = [r, l * K];
  }
  const centre = length;
  best = -1;
  for (let l = centre - K; l <= Math.min(longest, centre + K); l++) {
    const r = likeness(mono, from, from + l, fade, 5);
    if (r > best) [best, length] = [r, l];
  }

  const alike = Math.max(0, best);
  return {
    alike,
    channels: channels.map((x) => {
      const y = x.slice(from, from + length);
      for (let i = 0; i < fade; i++) {
        const u = ((i + 0.5) / fade) * (Math.PI / 2), a = Math.cos(u), b = Math.sin(u);
        y[i] = (y[i]! * b + x[from + length + i]! * a) / Math.sqrt(1 + 2 * alike * a * b);
      }
      return y;
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Computed sounds. Each is built as a spectrum on the grid of its own length, so every partial
// completes a whole number of cycles and the loop has no seam to hide.

const RING = 2 ** 18;
const binOf = (hz: number): number => Math.round((hz * RING) / RATE);

/** Small, fast and the same every time. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Inverse FFT in place, radix 2, unscaled. */
function inverse(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    [re[i], re[j]] = [re[j]!, re[i]!];
    [im[i], im[j]] = [im[j]!, im[i]!];
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((2 * Math.PI * k) / size), s = Math.sin((2 * Math.PI * k) / size);
      for (let i = k; i < n; i += size) {
        const j = i + half, x = re[j]! * c - im[j]! * s, y = re[j]! * s + im[j]! * c;
        re[j] = re[i]! - x;
        im[j] = im[i]! - y;
        re[i]! += x;
        im[i]! += y;
      }
    }
  }
}

type Spectrum = (hz: number, bin: number) => number;

/** A ring of sound with the given amplitude per bin and random phases. */
function ring(spectrum: Spectrum, rnd: () => number): Samples {
  const re = new Float64Array(RING), im = new Float64Array(RING);
  for (let k = 1; k < RING / 2; k++) {
    const a = spectrum((k * RATE) / RING, k), p = rnd() * 2 * Math.PI;
    re[k] = a * Math.cos(p);
    im[k] = a * Math.sin(p);
  }
  inverse(re, im);
  return Float32Array.from(re);
}

/** Straight lines between points of (Hz, dB), on a logarithmic frequency axis. */
function curve(...points: [hz: number, dB: number][]): (hz: number) => number {
  return (hz) => {
    const i = Math.max(1, points.findIndex((p) => p[0] >= hz));
    const [f0, a] = points[i - 1]!, [f1, b] = points[i]!;
    const t = Math.min(1, Math.max(0, Math.log(hz / f0) / Math.log(f1 / f0)));
    return 10 ** ((a + (b - a) * t) / 20);
  };
}

/** Speed at which the blower loop is drawn; playing it faster or slower moves everything together, as in a real fan. */
export const BLOWER_RPM = 2000;
/** estimate, from photographs of the impeller */
const BLADES = 67;

/** Air torn by blades: broad noise, a faint whistle where the blades pass, a flutter at the shaft. */
function blower(): Samples {
  const rnd = random(11);
  const air = curve([20, -40], [60, -15], [140, -5], [320, 0], [650, -1], [1100, -7], [2600, -14], [6000, -24], [12000, -36], [22000, -54]);
  const pass = (BLOWER_RPM / 60) * BLADES;
  // Blades are spaced unevenly on purpose, which smears the note into a band.
  const whistle = (hz: number, f: number): number => Math.exp(-(((hz / f - 1) / 0.012) ** 2));
  const x = ring((hz) => air(hz) * (1 + 2.6 * whistle(hz, pass) + 1.2 * whistle(hz, 2 * pass)), rnd);
  const shaft = binOf(BLOWER_RPM / 60), breath = Array.from({ length: 7 }, () => rnd() * 2 * Math.PI);
  for (let i = 0; i < RING; i++) {
    const w = (2 * Math.PI * i) / RING;
    let g = 1 + 0.1 * Math.cos(shaft * w) + 0.05 * Math.cos(2 * shaft * w);
    for (let k = 0; k < breath.length; k++) g += 0.035 * Math.cos((k + 1) * w + breath[k]!);
    x[i]! *= g;
  }
  return x;
}

/** Current under load: soft low partials that lean on each other and beat slowly, with a dry edge far above. */
function hum(): Samples {
  const rnd = random(23), base = binOf(55), weight = new Float64Array(RING / 2);
  for (let h = 1; h <= 18; h++) {
    // Neighbouring bins 0.18 Hz apart make each partial breathe over several seconds.
    for (let k = -3; k <= 3; k++) weight[h * base + k] = (h % 2 ? 1 : 0.7) * h ** -1.05 * Math.exp(-((k / 1.6) ** 2)) * (0.4 + rnd());
  }
  const edge = curve([700, -90], [1500, -62], [2600, -52], [4200, -56], [9000, -72], [22000, -100]);
  return ring((hz, k) => weight[k]! + edge(hz), rnd);
}

/** Pages coming off flash: thousands of tiny dry grains in uneven handfuls. */
function flash(): Samples {
  const rnd = random(37), x = new Float32Array(RING);
  for (let burst = 0; burst < 58; burst++) {
    const start = rnd() * RING, length = RATE * (0.03 + 0.12 * rnd() ** 2), loud = 0.25 + 0.75 * rnd() ** 2;
    for (let n = 0; n < length / 55; n++) {
      const at = Math.floor(start + length * rnd()), f = (2 * Math.PI * (3200 + 5200 * rnd())) / RATE;
      const a = loud * rnd() ** 3, decay = 14 + 30 * rnd();
      for (let i = 0; i < 160; i++) x[(at + i) % RING]! += a * Math.sin(f * i) * Math.exp(-i / decay);
    }
  }
  return x;
}

/** Equal energy in every octave: rushing air, and the raw material of the sweeps. */
const wind = (seed: number): Samples => ring((hz) => (hz < 30 || hz > 14000 ? 0 : 1 / Math.sqrt(hz)), random(seed));

/** The spectra above are in arbitrary units; samples should not be. */
function normal(x: Samples): Samples {
  const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return x.map((v) => (0.8 * v) / top);
}

/** D above middle C. The music of the voyage is in D, and so is every note that is made here. */
export const TONIC = 293.665;

/** A note put together from partials: how high and how loud each one is, and how fast it dies away. */
function note(seconds: number, attack: number, parts: readonly (readonly [hz: number, loud: number, fall: number])[]): Samples {
  const x = new Float32Array(Math.round(seconds * RATE)), up = attack * RATE, down = 0.25 * seconds * RATE;
  for (const [hz, loud, fall] of parts) {
    const w = (2 * Math.PI * hz) / RATE;
    for (let i = 0; i < x.length; i++) x[i]! += loud * Math.sin(w * i) * Math.exp((-fall * i) / RATE);
  }
  for (let i = 0; i < x.length; i++) x[i]! *= Math.sin(Math.min(1, i / up) * (Math.PI / 2)) ** 2 * Math.sin(Math.min(1, (x.length - i) / down) * (Math.PI / 2)) ** 2;
  return normal(x);
}

/** A string, plucked a fifth of the way along it. Stiffness puts its partials a little sharp, and the high ones go first. */
const string = (): Samples => note(4.5, 0.002, Array.from({ length: 22 }, (_, n) => {
  const k = n + 1;
  return [TONIC * k * Math.sqrt(1 + 1.1e-4 * k * k), Math.sin(k * Math.PI * 0.19) / k ** 1.2, 0.8 + 0.12 * k ** 1.5] as const;
}));

/** A small glass bell. Two partials that nearly agree let it shimmer. */
const bell = (): Samples => note(5, 0.004, ([[1, 1, 1], [1.004, 0.55, 1.1], [2.001, 0.34, 1.9], [2.76, 0.26, 3.2], [4.07, 0.16, 4.6], [5.43, 0.09, 7], [8.2, 0.05, 13]] as const).map(([k, a, d]) => [TONIC * k, a, d] as const));

/** The rim of a glass, rubbed with a wet finger. */
const bow = (): Samples => note(8, 1, ([[1, 1, 0.42], [1.0025, 0.7, 0.5], [2.001, 0.16, 0.8], [3.004, 0.05, 1.3]] as const).map(([k, a, d]) => [TONIC * k, a, d] as const));

/** One second of a clock, as you hear it with your ear against the case. */
const tick = (): Samples => note(0.2, 0.0004, [[2350, 1, 300], [3720, 0.7, 420], [6100, 0.4, 600], [980, 0.7, 90], [430, 0.5, 60]]);

/** Two soft beats, close together and very low, with just enough on top for small loudspeakers. */
function thump(): Samples {
  const x = new Float32Array(RATE);
  for (const [at, loud, from] of [[0, 1, 86], [0.27, 0.62, 74]] as const) {
    let turn = 0;
    for (let i = Math.round(at * RATE); i < x.length; i++) {
      const t = i / RATE - at;
      turn += (2 * Math.PI * (from * (0.52 + 0.48 * Math.exp(-t * 14)))) / RATE;
      x[i]! += loud * Math.min(1, t * 160) * Math.exp(-t * 11) * Math.tanh(1.9 * Math.sin(turn));
    }
  }
  return normal(x);
}

/** A shower of glass drops, high up and in the key of the music. Left and right have drops of their own. */
function drops(seed: number): Samples {
  const rnd = random(seed), x = new Float32Array(RING), scale = [0, 2, 4, 7, 9];
  for (let n = 0; n < 120; n++) {
    const start = Math.floor(rnd() * RING), step = Math.floor(rnd() * 11), hz = TONIC * 4 * 2 ** ((scale[step % 5]! + 12 * Math.floor(step / 5)) / 12);
    const loud = 0.12 + 0.88 * rnd() ** 3, fall = 7 + 22 * rnd(), length = Math.min(RING, Math.round((7 / fall) * RATE));
    for (const [k, a, d] of [[1, 1, 1], [2.76, 0.3, 2.4], [5.4, 0.1, 4]] as const) {
      const w = (2 * Math.PI * hz * k) / RATE;
      if (hz * k > 16_000) continue;
      for (let i = 0; i < length; i++) x[(start + i) % RING]! += loud * a * Math.sin(w * i) * Math.exp((-fall * d * i) / RATE) * Math.min(1, i / 60);
    }
  }
  return normal(x);
}

/** What the city stands on: two very low notes, A and D, that take turns and never stop. */
function deep(): Samples {
  const x = new Float32Array(4 * RING), n = x.length;
  for (const [hz, loud, turn] of [[TONIC * 0.1875, 1, 1], [TONIC / 4, 0.9, -1], [TONIC / 8, 0.7, -1]] as const) {
    for (const [k, share] of [[1, 1], [2, 0.5], [3, 0.24], [4, 0.12], [5, 0.06]] as const) for (const apart of [0, 3]) {
      // Whole waves only, so that the loop has no seam. Two that nearly agree make it breathe.
      const w = (2 * Math.PI * k * (Math.round((hz * n) / RATE) + apart)) / n;
      for (let i = 0; i < n; i++) x[i]! += loud * share * (0.5 + 0.5 * turn * Math.cos((2 * Math.PI * i) / n)) * Math.sin(w * i);
    }
  }
  // A little warmth on top, for loudspeakers that are too small for the rest.
  return normal(normal(x).map((v) => Math.tanh(1.8 * v)));
}

export const COMPUTED = {
  blower: () => [normal(blower())],
  hum: () => [normal(hum())],
  flash: () => [normal(flash())],
  wind: () => [normal(wind(41)), normal(wind(43))],
  drops: () => [drops(61), drops(67)],
  deep: () => [deep()],
  string: () => [string()],
  bell: () => [bell()],
  bow: () => [bow()],
  tick: () => [tick()],
  thump: () => [thump()],
} satisfies Record<string, () => Samples[]>;
export type ComputedId = keyof typeof COMPUTED;
