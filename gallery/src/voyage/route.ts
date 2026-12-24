import { Vector3 } from 'three/webgpu';
import { FRAMES } from '../data/layout';
import { CameraPath, newPose, SIZE_RATIO } from '../tour/path';
import type { CamKey } from '../tour/types';
import { LEGS, type LegId, type Leg } from './keys';

/** Body lengths that a change of size by a factor of e feels like. */
const PER_FOLD = 2.5;
/** Body lengths between two entries of the table, and how many samples make one. */
export const STEP = 0.125;
const FINE = 8;
/** Body lengths that you look ahead. */
const AHEAD = 3.2;

/** One place on the route. Positions and size in absolute metres, directions of unit length. */
export interface Spot {
  /** body lengths from the start */
  u: number;
  at: Vector3;
  size: number;
  /** speed of the current, 1 = cruise */
  pace: number;
  /** the way on, and two directions across it that do not twist */
  ahead: Vector3;
  right: Vector3;
  up: Vector3;
  /** what is worth looking at */
  gaze: Vector3;
}

export const newSpot = (): Spot => ({
  u: 0, at: new Vector3(), size: 1, pace: 1, ahead: new Vector3(0, 0, -1), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), gaze: new Vector3(0, 0, -1),
});

const smooth = (t: number): number => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** How long the way between two bends feels: in body lengths, counting growth as well. */
function felt(distance: number, a: number, b: number): number {
  const folds = Math.log(b / a);
  const mean = Math.abs(folds) < 1e-6 ? a : (b - a) / folds;
  return Math.hypot(distance / mean, PER_FOLD * folds);
}

interface Node { at: Vector3; size: number; look: Vector3 | null; pace: number }

/**
 * The way through the machine as a curve with a size at every point. It is measured in body lengths,
 * because that is how it feels: a millimetre is a stride in the power supply and a journey in the wiring.
 */
export class Route {
  /** body lengths from end to end */
  readonly length: number;
  /** entries in the table; entry i lies i x STEP lengths from the start */
  readonly count: number;
  private readonly path: CameraPath;
  private readonly nodes: Node[] = [];
  /** the path's own time at each bend, and at each entry of the table */
  private readonly bendAt: number[] = [];
  private readonly clock: Float64Array;
  private readonly across: Float32Array;
  private readonly starts = new Map<LegId, number>();
  private readonly pose = newPose();

  constructor(legs: readonly Leg[] = LEGS) {
    const { nodes, bendAt } = this, first = new Map<LegId, number>(), keys: CamKey[] = [];
    let t = 0;
    for (const leg of legs) {
      const f = FRAMES[leg.frame];
      const abs = (p: readonly [number, number, number]): Vector3 => f.toAbs(new Vector3(...p).multiplyScalar(leg.unit));
      first.set(leg.id, nodes.length);
      for (const b of leg.bends) {
        const node: Node = { at: abs(b.at), size: b.size * leg.unit * f.unit, look: b.look ? abs(b.look) : null, pace: b.pace ?? 1 };
        const before = nodes.at(-1);
        if (before) t += felt(before.at.distanceTo(node.at), before.size, node.size);
        nodes.push(node);
        bendAt.push(t);
        keys.push({ t, frame: leg.frame, at: b.at.map((v) => v * leg.unit) as [number, number, number], az: 0, el: 0, dist: (b.size * leg.unit) / SIZE_RATIO, size: node.size });
      }
    }
    this.path = new CameraPath(keys);

    // Walk it in small steps to find out how long it feels.
    const steps = Math.ceil(t / STEP) * FINE, along = new Float64Array(steps + 1);
    const here = new Vector3(), last = new Vector3();
    let size = 0;
    for (let i = 0; i <= steps; i++) {
      const p = this.path.sample((i / steps) * t, this.pose);
      here.copy(p.at);
      if (i) along[i] = along[i - 1]! + felt(here.distanceTo(last), size, p.size);
      last.copy(here);
      size = p.size;
    }
    this.count = Math.floor(along[steps]! / STEP) + 1;
    this.length = (this.count - 1) * STEP;
    this.clock = new Float64Array(this.count);
    for (let i = 0, k = 0; i < this.count; i++) {
      while (k < steps - 1 && along[k + 1]! < i * STEP) k++;
      this.clock[i] = ((k + (i * STEP - along[k]!) / Math.max(1e-12, along[k + 1]! - along[k]!)) / steps) * t;
    }
    for (const [id, i] of first) this.starts.set(id, this.lengthAt(bendAt[i]!));

    // Carry one direction along the way without twisting it (double reflection, Wang et al. 2008).
    this.across = new Float32Array(this.count * 3);
    const ahead = new Vector3(), next = new Vector3(), right = new Vector3(), v = new Vector3(), r = new Vector3(), a = new Vector3();
    this.tangent(0, ahead);
    right.crossVectors(ahead, new Vector3(0, 1, 0)).normalize();
    this.point(0, last);
    for (let i = 0; i < this.count; i++) {
      if (i) {
        this.point(i * STEP, here);
        this.tangent(i * STEP, next);
        v.copy(here).sub(last).normalize();
        r.copy(right).addScaledVector(v, -2 * v.dot(right));
        a.copy(ahead).addScaledVector(v, -2 * v.dot(ahead));
        v.copy(next).sub(a);
        const l = v.lengthSq();
        right.copy(r);
        if (l > 1e-18) right.addScaledVector(v, (-2 / l) * v.dot(r));
        right.addScaledVector(next, -right.dot(next)).normalize();
        ahead.copy(next);
        last.copy(here);
      }
      this.across.set([right.x, right.y, right.z], i * 3);
    }
  }

  /** Where a leg begins, in body lengths. */
  start(id: LegId): number {
    return this.starts.get(id)!;
  }

  /** The bend nearest to a place, so that something can be tied to it. */
  bend(id: LegId, index: number): number {
    let i = 0;
    for (const leg of LEGS) {
      if (leg.id === id) return this.lengthAt(this.bendAt[i + index]!);
      i += leg.bends.length;
    }
    throw new Error('no such leg: ' + id);
  }

  /** Turn the path's own time into body lengths. */
  private lengthAt(t: number): number {
    const { clock } = this;
    let lo = 0, hi = clock.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (clock[mid]! <= t) lo = mid; else hi = mid; }
    return (lo + Math.min(1, Math.max(0, (t - clock[lo]!) / Math.max(1e-12, clock[hi]! - clock[lo]!)))) * STEP;
  }

  private timeAt(u: number): number {
    const x = Math.min(this.count - 1.000001, Math.max(0, u / STEP)), i = Math.floor(x);
    return mix(this.clock[i]!, this.clock[i + 1]!, x - i);
  }

  /** Position alone, metres; returns the size. */
  point(u: number, out: Vector3): number {
    const p = this.path.sample(this.timeAt(u), this.pose);
    out.copy(p.at);
    return p.size;
  }

  private readonly a = new Vector3();
  private readonly b = new Vector3();

  private tangent(u: number, out: Vector3): Vector3 {
    const h = 0.12, from = Math.max(0, Math.min(this.length - 2 * h, u - h));
    this.point(from, this.a);
    this.point(from + 2 * h, this.b);
    return out.copy(this.b).sub(this.a).normalize();
  }

  /** How the way bends: towards the inside of the bend, 1 / its radius in metres. */
  bending(u: number, out: Vector3): Vector3 {
    const h = 0.5, from = Math.max(h, Math.min(this.length - h, u));
    const before = this.tangent(from - h, new Vector3()), after = this.tangent(from + h, new Vector3());
    const far = this.point(from + h, this.a) && this.point(from - h, this.b) ? this.a.distanceTo(this.b) : 1;
    return out.copy(after).sub(before).divideScalar(Math.max(far, 1e-15));
  }

  /** Everything about a place on the way. */
  sample(u: number, out: Spot): Spot {
    const { nodes, bendAt, across, count } = this;
    u = Math.min(this.length, Math.max(0, u));
    out.u = u;
    out.size = this.point(u, out.at);
    this.tangent(u, out.ahead);
    const x = Math.min(count - 1.000001, u / STEP), i = Math.floor(x), f = x - i;
    out.right.set(
      mix(across[i * 3]!, across[i * 3 + 3]!, f), mix(across[i * 3 + 1]!, across[i * 3 + 4]!, f), mix(across[i * 3 + 2]!, across[i * 3 + 5]!, f),
    );
    out.right.addScaledVector(out.ahead, -out.right.dot(out.ahead)).normalize();
    out.up.crossVectors(out.right, out.ahead);

    // Between two bends: what each of them has to say, one fading into the other.
    const t = this.timeAt(u);
    let k = 0;
    while (k < nodes.length - 2 && bendAt[k + 1]! <= t) k++;
    const s = smooth(Math.min(1, Math.max(0, (t - bendAt[k]!) / Math.max(1e-12, bendAt[k + 1]! - bendAt[k]!))));
    out.pace = mix(nodes[k]!.pace, nodes[k + 1]!.pace, s);
    // Near the end there is less and less way to look along, so go on in the same direction.
    const further = Math.min(this.length, u + AHEAD);
    this.point(further, this.a);
    this.a.sub(out.at).addScaledVector(out.ahead, (u + AHEAD - further) * out.size + 0.4 * out.size).normalize();
    out.gaze.set(0, 0, 0);
    for (const [n, w] of [[nodes[k]!, 1 - s], [nodes[k + 1]!, s]] as const) {
      if (n.look) this.b.copy(n.look).sub(out.at).normalize(); else this.b.copy(this.a);
      out.gaze.addScaledVector(this.b, w);
    }
    if (out.gaze.lengthSq() < 1e-4) out.gaze.copy(this.a);
    out.gaze.normalize();
    return out;
  }

  /** The way back from a place, as somebody sees it who has turned round. */
  back({ u, at, ahead, size }: Spot, out: Vector3): Vector3 {
    const from = Math.max(0, u - AHEAD);
    this.point(from, out);
    return out.sub(at).addScaledVector(ahead, (u - AHEAD - from - 0.4) * size).normalize();
  }

  /** The leg that a place belongs to. */
  leg(u: number): LegId {
    let here: LegId = 'approach';
    for (const [id, from] of this.starts) if (from <= u + 1e-9) here = id;
    return here;
  }
}
