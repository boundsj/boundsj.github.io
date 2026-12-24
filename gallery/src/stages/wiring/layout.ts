import { type Axis, DEVICE, METALS, type Metal, type Opening, PADS } from '../../data/wiring';

/**
 * Where every piece of copper in the canyon goes. Pure data in nanometres, the same on every run,
 * shared by both stages so that what one draws lies exactly where the other drew it.
 */

/** open: runs on out of sight. cut: sliced and polished. line: a rounded, printed line end. */
export const enum End { open, cut, line }

/** When a pulse passes the two ends of a piece, in seconds after it leaves the top of its net. */
export interface Signal { net: number; t0: number; t1: number }

export interface Bar {
  layer: number;
  axis: Axis;
  /** position across the run */
  u: number;
  s0: number;
  s1: number;
  w: number;
  y: number;
  h: number;
  e0: End;
  e1: End;
  signal: Signal | null;
}

export interface Pillar { layer: number; x: number; z: number; y: number; h: number; w: number; signal: Signal | null }

export interface Net {
  /** seconds until a pulse reaches the end */
  length: number;
  /** offset of this net's clock, seconds */
  phase: number;
  /** corners of the route with the time of passing: x, y, z, t */
  path: [number, number, number, number][];
  /** local wire width at each corner */
  width: number[];
}

export interface Wiring { bars: Bar[]; pillars: Pillar[]; nets: Net[]; tracks: Float32Array }

/** Small deterministic generator (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Side = -1 | 1;
const SIDES: Side[] = [-1, 1];
const cross = (a: Axis): Axis => (a === 'x' ? 'z' : 'x');
/** coordinate of one edge of an opening */
export const edge = (o: Opening, axis: Axis, side: Side): number => (axis === 'x' ? o.x + side * o.hx : o.z + side * o.hz);
/** the opening of the layer above, which is where this layer's terrace ends */
export const above = (m: Metal): Opening => METALS[m.index + 1]?.open ?? PADS.open;

export interface Track { k: number; u: number; w: number; strap: boolean }

/** Every so many tracks two of them merge into a wide power strap; on M0 they are the cell's rails. */
const STRAPS = [
  { every: 7, first: 3 }, null, null, { every: 14, first: 5 },
  { every: 9, first: 3 }, { every: 11, first: 2 }, { every: 8, first: 2 }, { every: 9, first: 4 },
  { every: 10, first: 3 }, { every: 9, first: 2 }, { every: 11, first: 4 }, { every: 10, first: 3 },
  { every: 8, first: 2 }, { every: 7, first: 3 }, null, null,
];
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** The tracks of a layer between two coordinates. */
export function tracksOf(m: Metal, from: number, to: number): Track[] {
  const out: Track[] = [];
  const strap = STRAPS[m.index];
  const cuts = [m.open, above(m)].flatMap((o) => SIDES.map((s) => edge(o, cross(m.axis), s)));
  const at = (k: number): number => (k + m.phase) * m.pitch;
  const wide = (k: number): boolean => {
    if (!strap || mod(k - strap.first, strap.every) !== 0) return false;
    const a = at(k), b = at(k + 1);
    return !cuts.some((c) => c > a && c < b);
  };
  for (let k = Math.ceil(from / m.pitch - m.phase); at(k) <= to; k++) {
    if (wide(k - 1)) continue;
    if (wide(k)) out.push({ k, u: at(k) + m.pitch / 2, w: m.index === 0 ? DEVICE.railWidth : m.pitch + m.w, strap: true });
    else out.push({ k, u: at(k), w: m.w, strap: false });
  }
  return out;
}

/** Table of tracks for the shader that looks into the insulator: 64 tracks, one row per layer and side. */
export const TRACK_COUNT = 64;

/** The layer where signals enter. The two above it only carry power. */
const TOP = 13;
const HOP = 0.05;
/** seconds a pulse needs to cross one terrace, whatever its size: speed scales with you */
export const CROSSING = 0.36;

class Builder {
  readonly bars: Bar[] = [];
  readonly pillars: Pillar[] = [];
  readonly nets: Net[] = [];
  /** layer/side/track already used by a net */
  private readonly taken = new Set<string>();
  /** stretches of terrace wire that belong to a net */
  private readonly held = new Map<string, [number, number][]>();
  private readonly rnd = random(0x5eed);

  bar(m: Metal, t: { u: number; w: number }, s0: number, s1: number, e0: End, e1: End, signal: Signal | null = null, axis = m.axis): void {
    if (s1 < s0) [s0, s1, e0, e1, signal] = [s1, s0, e1, e0, signal && { ...signal, t0: signal.t1, t1: signal.t0 }];
    this.bars.push({ layer: m.index, axis, u: t.u, s0, s1, w: t.w, y: m.z0, h: m.t, e0, e1, signal });
  }

  /**
   * A net comes down one side of the canyon in steps. On every other layer it crosses the terrace
   * towards the middle, reaches out over the edge and drops through a via on to the wire below,
   * which runs along the foot of the wall to where the next step starts.
   */
  net(radial: Axis, side: Side, lean: number, end: { u: number; s: number } | null): void {
    const { rnd } = this, id = this.nets.length;
    const path: Net['path'] = [], width: number[] = [];
    let t = 0;
    const lateral = cross(radial);
    const put = (r: number, y: number, v: number, w: number): void => {
      path.push(radial === 'x' ? [r, y, v, t] : [v, y, r, t]);
      width.push(w);
    };
    /** the wire along the foot of the wall on a layer that runs sideways */
    const foot = (m: Metal): Track => {
      const o = edge(m.open, radial, side), n = edge(above(m), radial, side);
      const all = tracksOf(m, Math.min(o, n), Math.max(o, n)).filter((c) => !c.strap && Math.abs(n - c.u) > c.w * 0.52);
      return all.reduce((a, b) => (b.u * side > a.u * side ? b : a));
    };
    /** the wire nearest to where this net would like to come down */
    const lane = (m: Metal): Track => {
      const a = edge(m.open, lateral, -1), b = edge(m.open, lateral, 1);
      const wish = end && m.index === 0 ? end.u : (a + b) / 2 + (lean * (b - a)) / 2;
      const all = tracksOf(m, a, b).filter((c) => !c.strap && c.u - c.w / 2 > a && c.u + c.w / 2 < b);
      return all.reduce((p, q) => (Math.abs(q.u - wish) < Math.abs(p.u - wish) ? q : p));
    };

    let at = 0, v = lane(METALS[TOP]!.axis === radial ? METALS[TOP]! : METALS[TOP - 1]!).u * 1.6;
    for (let i = TOP; i >= 0; i--) {
      const m = METALS[i]!, below = METALS[i - 1];
      const wallIn = edge(m.open, radial, side), wallOut = edge(above(m), radial, side);
      const pace = CROSSING / Math.abs(wallOut - wallIn), mid = m.z0 + m.t / 2;
      if (m.axis === radial) {
        const track = lane(m);
        const start = i === TOP ? wallOut + side * m.pitch * 0.3 : at;
        let stop = wallIn, style: End = End.cut;
        if (below) {
          stop = foot(below).u;
          style = End.line;
        } else if (end) {
          stop = end.s;
          style = End.line;
        }
        const t0 = t;
        put(start, mid, track.u, m.w);
        t += Math.abs(stop - start) * pace;
        put(stop, mid, track.u, m.w);
        const from = wallOut + side * m.pitch * 0.3, slope = (t - t0) / (stop - start);
        const tip = below || end ? stop - side * m.w * 0.55 : stop;
        const key = [i, side, track.k].join();
        if (!this.taken.has(key)) {
          this.bar(m, track, from, tip, End.open, style, { net: id, t0: t0 + (from - start) * slope, t1: t0 + (tip - start) * slope });
          this.taken.add(key);
          if (below) {
            const y = below.z0 + below.t, at = radial === 'x' ? { x: stop, z: track.u } : { x: track.u, z: stop };
            this.pillars.push({ layer: i - 1, ...at, y, h: m.z0 - y, w: below.via.w, signal: { net: id, t0: t + HOP, t1: t } });
          }
        }
        at = stop;
        v = track.u;
      } else {
        const track = foot(m);
        const to = below ? lane(below).u : v;
        const t0 = t;
        put(track.u, mid, v, m.w);
        t += Math.abs(to - v) * pace;
        put(track.u, mid, to, m.w);
        const reach = Math.sign(to - v || 1) * m.w * 0.9;
        const key = [i, side].join(), list = this.held.get(key) ?? [];
        this.held.set(key, list);
        const span: [number, number] = [Math.min(v, to) - m.w, Math.max(v, to) + m.w];
        if (!list.some(([a, b]) => a < span[1] && b > span[0])) {
          const slope = to === v ? 0 : (t - t0) / (to - v);
          this.bar(m, track, v - reach, to + reach, End.line, End.line, { net: id, t0: t0 - reach * slope, t1: t + reach * slope });
          list.push(span);
        }
        at = track.u;
        v = to;
      }
      t += HOP;
    }
    this.nets.push({ length: t, phase: rnd() * 8, path, width });
  }

  /** Everything on a layer that no net has claimed. */
  layer(m: Metal): void {
    const { rnd } = this, across = cross(m.axis), next = above(m);
    const hidden = m.pitch * 0.3;
    const uLo = edge(m.open, across, -1), uHi = edge(m.open, across, 1);
    const all = tracksOf(m, edge(next, across, -1) - m.pitch, edge(next, across, 1) + m.pitch);
    const power = m.index >= 14;

    for (const t of all) {
      if (t.u < uLo || t.u > uHi) continue;
      for (const side of SIDES) {
        if (this.taken.has([m.index, side, t.k].join())) continue;
        const inner = edge(m.open, m.axis, side), outer = edge(next, m.axis, side);
        const from = outer + side * hidden, dice = rnd();
        const solid = t.strap || power;
        if (!solid && dice < 0.07) continue;
        if (!solid && dice < 0.27) {
          const stop = inner + (outer - inner) * (0.2 + rnd() * 0.55);
          this.bar(m, t, from, stop, End.open, End.line);
          if (rnd() < 0.5) this.stub(m, t, stop + side * m.w * 0.75);
        } else if (!solid && dice < 0.36) {
          const gap = inner + (outer - inner) * (0.35 + rnd() * 0.35);
          this.bar(m, t, from, gap + side * m.w * 0.5, End.open, End.line);
          this.bar(m, t, gap - side * m.w * 0.5, inner, End.line, End.cut);
        } else this.bar(m, t, from, inner, End.open, End.cut);
        if (solid) this.array(m, t, inner, outer);
      }
    }
    for (const side of SIDES) {
      const a = edge(m.open, across, side), b = edge(next, across, side);
      this.terrace(m, all.filter((t) => (t.u - a) * side > 0 && (t.u - b) * side < m.pitch * 0.5), side, edge(next, m.axis, -1) - hidden, edge(next, m.axis, 1) + hidden);
    }
  }

  /** The wires that run along the foot of a wall: broken into pieces, some stepping to the next track. */
  private terrace(m: Metal, tracks: Track[], side: Side, lo: number, hi: number): void {
    const { rnd } = this, gap = m.w * 0.55, power = m.index >= 14;
    interface Break { s: number; left: number; right: number }
    const breaks = new Map<Track, Break[]>(tracks.map((t) => [t, []]));
    const outermost = tracks.filter((t) => !t.strap).reduce<Track | null>((a, b) => (!a || b.u * side > a.u * side ? b : a), null);
    const held = this.held.get([m.index, side].join()) ?? [];
    const free = (t: Track, s: number, room: number): boolean =>
      (t !== this.footOf(m, tracks, side) || !held.some(([a, b]) => s > a - room && s < b + room))
      && breaks.get(t)!.every((b) => Math.abs(b.s - s) > m.pitch * 2.2);

    if (!power) {
      for (let i = 0; i + 1 < tracks.length; i++) {
        const a = tracks[i]!, b = tracks[i + 1]!;
        if (a.strap || b.strap) continue;
        const n = Math.floor((hi - lo) / m.pitch / 14);
        for (let j = 0; j < n; j++) {
          const s = lo + (hi - lo) * rnd();
          if (!free(a, s, m.pitch * 2) || !free(b, s, m.pitch * 2)) continue;
          const flip = rnd() < 0.5, [p, q] = flip ? [b, a] : [a, b];
          breaks.get(p)!.push({ s, left: s + m.w / 2, right: s + m.w / 2 + gap });
          breaks.get(q)!.push({ s, left: s - m.w / 2 - gap, right: s - m.w / 2 });
          this.bar(m, { u: s, w: m.w }, Math.min(a.u, b.u), Math.max(a.u, b.u), End.open, End.open, null, cross(m.axis));
        }
      }
      for (const t of tracks) {
        if (t.strap) continue;
        for (let s = lo + m.pitch * (2 + rnd() * 9); s < hi; s += m.pitch * (4 + rnd() * 13)) {
          if (free(t, s, m.pitch)) breaks.get(t)!.push({ s, left: s - gap / 2, right: s + gap / 2 });
        }
      }
    }
    const foot = this.footOf(m, tracks, side);
    if (outermost && foot) for (const [a, b] of held) breaks.get(foot)!.push({ s: (a + b) / 2, left: a - gap * 0.4, right: b + gap * 0.4 });

    for (const t of tracks) {
      const list = breaks.get(t)!.sort((p, q) => p.s - q.s);
      let from = lo, e: End = End.open;
      for (const b of list) {
        if (b.left - from > m.w) this.bar(m, t, from, b.left, e, End.line);
        from = Math.max(from, b.right);
        e = End.line;
      }
      if (hi - from > m.w) this.bar(m, t, from, hi, e, End.open);
      if (t.strap || power) this.array(m, t, lo + hidden(m), hi - hidden(m));
    }
  }

  private footOf(m: Metal, tracks: Track[], side: Side): Track | null {
    const n = edge(above(m), cross(m.axis), side);
    return tracks.filter((t) => !t.strap && (n - t.u) * side > t.w * 0.52).reduce<Track | null>((a, b) => (!a || b.u * side > a.u * side ? b : a), null);
  }

  private stub(m: Metal, t: Track, s: number): void {
    const at = m.axis === 'x' ? { x: s, z: t.u } : { x: t.u, z: s };
    this.pillars.push({ layer: m.index, ...at, y: m.z0 + m.t, h: m.via.t, w: m.via.w, signal: null });
  }

  /** Vias where the straps of the layer above used to cross. */
  private array(m: Metal, t: Track, a: number, b: number): void {
    const { rnd } = this, up = METALS[m.index + 1];
    if (!up || m.index === 0) return;
    const n = Math.max(1, Math.floor(t.w / (m.via.w * 2.1)));
    for (const c of tracksOf(up, Math.min(a, b), Math.max(a, b))) {
      if (rnd() > (up.index >= 14 ? 0.8 : c.strap ? 0.9 : 0.16)) continue;
      for (let i = 0; i < n; i++) this.stub(m, { ...t, u: t.u + ((i + 0.5) / n - 0.5) * t.w * 0.92 }, c.u);
    }
  }

  tracks(): Float32Array {
    const data = new Float32Array(TRACK_COUNT * METALS.length * 2 * 4);
    for (const b of this.bars) {
      const m = METALS[b.layer]!;
      if (b.axis !== m.axis) continue;
      const next = above(m);
      for (const side of SIDES) {
        // Only copper that goes on into the wall can be seen inside it.
        const wall = edge(next, m.axis, side);
        if ((wall - b.s0) * (wall - b.s1) > 0) continue;
        for (let k = Math.round((b.u - b.w / 2) / m.pitch - m.phase); (k + m.phase - 0.5) * m.pitch < b.u + b.w / 2; k++) {
          const c = (k + m.phase) * m.pitch, i = k + TRACK_COUNT / 2;
          if (i < 0 || i >= TRACK_COUNT) continue;
          const o = ((m.index * 2 + (side > 0 ? 1 : 0)) * TRACK_COUNT + i) * 4;
          data[o] = Math.max(-0.5, (b.u - b.w / 2 - c) / m.pitch);
          data[o + 1] = Math.min(0.5, (b.u + b.w / 2 - c) / m.pitch);
          if (b.signal) {
            const f = (wall - b.s0) / (b.s1 - b.s0);
            data[o + 2] = b.signal.net + 1;
            data[o + 3] = b.signal.t0 + (b.signal.t1 - b.signal.t0) * f;
          }
        }
      }
    }
    return data;
  }
}
const hidden = (m: Metal): number => m.pitch * 0.3;

/** How far off the middle each net comes down. */
const LEANS = [-0.74, -0.27, 0.24, 0.7];

/** M0 ends of the two nets that drive the gates of the cell on the floor. */
export const GATE_NETS = { a: 1, b: 5 } as const;

let cached: Wiring | null = null;

export function wiring(): Wiring {
  if (cached) return cached;
  const b = new Builder();
  const lane0 = METALS[0]!.phase * METALS[0]!.pitch, gate = DEVICE.gatePitch;
  LEANS.forEach((lean, i) => b.net('x', -1, lean, i === GATE_NETS.a ? { u: lane0, s: 0 } : null));
  LEANS.forEach((lean, i) => b.net('x', 1, lean, i + 4 === GATE_NETS.b ? { u: lane0, s: gate } : null));
  for (const side of SIDES) for (const lean of LEANS) b.net('z', side, lean * 0.94, null);
  for (const m of METALS) b.layer(m);
  cached = { bars: b.bars, pillars: b.pillars, nets: b.nets, tracks: b.tracks() };
  return cached;
}
