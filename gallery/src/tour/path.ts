import { Euler, Quaternion, Vector3 } from 'three/webgpu';
import { type OrbitPose, ZoomPath, eyeOf } from '../core/zoom';
import type { Traveller } from '../core/universe';
import { FRAMES } from '../data/layout';
import type { CamKey } from './types';

const DEG = Math.PI / 180;
const DEFAULT_FOV = 35;
/** traveller size as a share of the distance to the subject, unless a key says otherwise */
export const SIZE_RATIO = 0.4;

/** The camera at one instant. Positions are absolute metres. */
export interface CameraPose extends OrbitPose {
  size: number;
  /** the point held sharp */
  focusAt: Vector3;
  /** derived by aim(): where the camera is, how it is turned, and how far away the plane of focus is */
  eye: Vector3;
  quat: Quaternion;
  focus: number;
}

export const newPose = (): CameraPose => ({
  at: new Vector3(), az: 0, el: 0, dist: 1, roll: 0, fov: DEFAULT_FOV, size: SIZE_RATIO,
  focusAt: new Vector3(), eye: new Vector3(), quat: new Quaternion(), focus: 1,
});

/**
 * Looking at a point from a distance is an element of the group of moves and zooms. The straight
 * line between two such views is the zoom that keeps one point fixed on screen: distance changes by
 * a constant factor per second, and the target covers this share of its way after s of the time.
 */
const across = (span: number, s: number): number =>
  Math.abs(span) < 1e-9 ? s : Math.expm1(span * s) / Math.expm1(span);

/** Speed through a key between slopes a and b: zero at a turning point, never fast enough to overshoot. */
function limited(a: number, b: number, ha: number, hb: number): number {
  if (a * b <= 0) return 0;
  const wa = 2 * hb + ha, wb = hb + 2 * ha;
  const m = (wa + wb) / (wa / a + wb / b);
  return Math.sign(m) * Math.min(Math.abs(m), 2 * Math.abs(a), 2 * Math.abs(b));
}

/** Channels that move on their own. Size is kept as a logarithm. */
const AZ = 0, EL = 1, ROLL = 2, FOV = 3, SIZE = 4, SCALARS = 5;
/** One control point of the scale-aware curve: log distance, target xyz, focus xyz. */
const STRIDE = 7;
const ORDER = 5;

/**
 * The camera path. Every key is reached exactly. Speed and acceleration are continuous across keys,
 * measured the way the eye measures them: in distances to the subject, not in metres. So the same
 * curve is as smooth at 1 nm as it is at 0.5 m.
 *
 * Each segment is a fifth-order Bezier curve whose straight lines are the zooms described above.
 * Angles, lens and size are ordinary fifth-order Hermite curves with the same speed limit.
 */
export class CameraPath {
  readonly end: number;
  private readonly times: Float64Array;
  private readonly values: Float64Array;
  private readonly slopes: Float64Array;
  private readonly control: Float64Array;
  private readonly work = new Float64Array((ORDER + 1) * STRIDE);

  constructor(keys: readonly CamKey[]) {
    const n = keys.length;
    this.times = Float64Array.from(keys, (k) => k.t);
    this.end = this.times[n - 1]!;
    this.values = new Float64Array(n * SCALARS);
    this.slopes = new Float64Array(n * SCALARS);
    this.control = new Float64Array(Math.max(0, n - 1) * (ORDER + 1) * STRIDE);
    const node = new Float64Array(n * STRIDE);
    keys.forEach((k, i) => {
      const f = FRAMES[k.frame];
      const at = f.toAbs(new Vector3(...k.at));
      const focus = k.focus ? f.toAbs(new Vector3(...k.focus)) : at;
      const dist = k.dist * f.unit;
      node.set([Math.log(dist), at.x, at.y, at.z, focus.x, focus.y, focus.z], i * STRIDE);
      this.values.set([k.az, k.el, k.roll ?? 0, k.fov ?? DEFAULT_FOV, Math.log(k.size ?? dist * SIZE_RATIO)], i * SCALARS);
    });
    this.fitScalars(n);
    this.fitCurve(node, n);
  }

  /** Needs two keys or more. Outside their range the first or last one holds. */
  sample(t: number, out: CameraPose): CameraPose {
    const { times, control, work } = this;
    let lo = 0, hi = times.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid]! <= t) lo = mid; else hi = mid;
    }
    const h = Math.max(1e-9, times[hi]! - times[lo]!);
    const s = Math.min(1, Math.max(0, (t - times[lo]!) / h));

    out.az = this.scalar(AZ, lo, s, h);
    out.el = this.scalar(EL, lo, s, h);
    out.roll = this.scalar(ROLL, lo, s, h);
    out.fov = this.scalar(FOV, lo, s, h);
    out.size = Math.exp(this.scalar(SIZE, lo, s, h));

    // De Casteljau, with the fixed-point zoom in place of the straight line.
    const from = lo * (ORDER + 1) * STRIDE;
    for (let i = 0; i < work.length; i++) work[i] = control[from + i]!;
    for (let level = ORDER; level > 0; level--) {
      for (let i = 0; i < level; i++) {
        const a = i * STRIDE, b = a + STRIDE;
        const span = work[b]! - work[a]!;
        const w = across(span, s);
        work[a] = work[a]! + span * s;
        for (let c = 1; c < STRIDE; c++) work[a + c] = work[a + c]! + (work[b + c]! - work[a + c]!) * w;
      }
    }
    out.dist = Math.exp(work[0]!);
    out.at.set(work[1]!, work[2]!, work[3]!);
    out.focusAt.set(work[4]!, work[5]!, work[6]!);
    return out;
  }

  /** Fifth-order Hermite with no acceleration at either end. */
  private scalar(c: number, lo: number, s: number, h: number): number {
    const { values: v, slopes: m } = this;
    const a = lo * SCALARS + c, b = a + SCALARS;
    const s3 = s * s * s, s4 = s3 * s, s5 = s4 * s;
    return v[a]! + (v[b]! - v[a]!) * (10 * s3 - 15 * s4 + 6 * s5)
      + h * (m[a]! * (s - 6 * s3 + 8 * s4 - 3 * s5) + m[b]! * (7 * s4 - 4 * s3 - 3 * s5));
  }

  private fitScalars(n: number): void {
    const { times: t, values: v } = this;
    for (let i = 1; i < n - 1; i++) {
      const ha = t[i]! - t[i - 1]!, hb = t[i + 1]! - t[i]!;
      for (let c = 0; c < SCALARS; c++) {
        const k = i * SCALARS + c;
        this.slopes[k] = limited((v[k]! - v[k - SCALARS]!) / ha, (v[k + SCALARS]! - v[k]!) / hb, ha, hb);
      }
    }
  }

  /** Speeds are taken relative to the distance at the key, which makes both sides comparable. */
  private fitCurve(node: Float64Array, n: number): void {
    const { times: t } = this;
    const speed = new Float64Array(n * STRIDE);
    const secant = new Float64Array(Math.max(0, n - 1) * STRIDE);
    for (let i = 0; i < n - 1; i++) {
      const a = i * STRIDE, h = t[i + 1]! - t[i]!;
      const span = node[a + STRIDE]! - node[a]!;
      const relative = (Math.abs(span) < 1e-9 ? 1 : span / Math.expm1(span)) / (Math.exp(node[a]!) * h);
      secant[a] = span / h;
      for (let c = 1; c < STRIDE; c++) secant[a + c] = (node[a + STRIDE + c]! - node[a + c]!) * relative;
    }
    for (let i = 1; i < n - 1; i++) {
      const b = i * STRIDE, a = b - STRIDE;
      const ha = t[i]! - t[i - 1]!, hb = t[i + 1]! - t[i]!;
      speed[b] = limited(secant[a]!, secant[b]!, ha, hb);
      // Round corners instead of stopping at them: the direction is the mean of the two directions.
      for (const c of [1, 4]) {
        const la = Math.hypot(secant[a + c]!, secant[a + c + 1]!, secant[a + c + 2]!);
        const lb = Math.hypot(secant[b + c]!, secant[b + c + 1]!, secant[b + c + 2]!);
        const m = limited(la, lb, ha, hb) / 2;
        for (let k = c; m > 0 && k < c + 3; k++) speed[b + k] = m * (secant[a + k]! / la + secant[b + k]! / lb);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const h = (t[i + 1]! - t[i]!) / ORDER;
      const at = (j: number): Float64Array => this.control.subarray((i * (ORDER + 1) + j) * STRIDE, (i * (ORDER + 1) + j + 1) * STRIDE);
      const a = i * STRIDE, b = a + STRIDE;
      for (let j = 0; j < 3; j++) {
        coast(node, speed, a, j * h, at(j));
        coast(node, speed, b, -j * h, at(ORDER - j));
      }
    }
  }
}

/** Carry on from a key at constant apparent speed for some seconds. */
function coast(node: Float64Array, speed: Float64Array, at: number, seconds: number, out: Float64Array): void {
  const span = speed[at]! * seconds;
  const reach = Math.exp(node[at]!) * seconds * (Math.abs(span) < 1e-9 ? 1 : Math.expm1(span) / span);
  out[0] = node[at]! + span;
  for (let c = 1; c < STRIDE; c++) out[c] = node[at + c]! + speed[at + c]! * reach;
}

const wander = (t: number, seed: number): number =>
  0.5 * Math.sin(0.53 * t + seed) + 0.3 * Math.sin(0.83 * t + 2.3 * seed) + 0.2 * Math.sin(1.37 * t + 4.1 * seed);

/** A slow wander of about 0.15 percent of the distance, so the camera is never dead still. */
export function drift(p: CameraPose, t: number, amount = 0.0015): CameraPose {
  const turn = amount / DEG, slide = amount * 0.4 * p.dist;
  p.az += turn * wander(t, 1);
  p.el += turn * wander(t, 2.6);
  p.at.x += slide * wander(t, 4.2);
  p.at.y += slide * wander(t, 5.9);
  p.at.z += slide * wander(t, 7.7);
  return p;
}

const euler = new Euler(0, 0, 0, 'YXZ');

/** Work out position, rotation and focus distance from the orbit. */
export function aim(p: CameraPose): CameraPose {
  eyeOf(p, p.eye);
  p.quat.setFromEuler(euler.set(-p.el * DEG, p.az * DEG, p.roll * DEG));
  const { at, eye, focusAt } = p;
  const depth = ((eye.x - focusAt.x) * (eye.x - at.x) + (eye.y - focusAt.y) * (eye.y - at.y) + (eye.z - focusAt.z) * (eye.z - at.z)) / p.dist;
  p.focus = Math.max(0.05 * p.size, depth);
  return p;
}

/** Move a view towards an earlier one, along the zoom that keeps one point fixed. Turns the short way round. */
export function pullBack(p: CameraPose, from: CameraPose, share: number): CameraPose {
  const span = Math.log(from.dist / p.dist);
  const w = across(span, share);
  p.at.lerp(from.at, w);
  p.focusAt.lerp(from.focusAt, w);
  p.dist *= Math.exp(span * share);
  p.size *= Math.pow(from.size / p.size, share);
  p.az += share * (((((from.az - p.az) % 360) + 540) % 360) - 180);
  p.el += share * (from.el - p.el);
  p.roll += share * (from.roll - p.roll);
  p.fov += share * (from.fov - p.fov);
  return p;
}

/** Describe an arbitrary camera, focused at some distance, as a view of the point it would naturally look at. */
export function poseOf({ pos, quat, size, fov }: Traveller, focus: number): CameraPose {
  const p = newPose();
  euler.setFromQuaternion(quat);
  Object.assign(p, { az: euler.y / DEG, el: -euler.x / DEG, roll: euler.z / DEG, dist: size / SIZE_RATIO, size, fov });
  const back = eyeOf(p);
  p.at.copy(pos).sub(back);
  p.focusAt.copy(pos).addScaledVector(back, -focus / p.dist);
  return p;
}

/**
 * Keys for a move that goes far sideways at small scale: pull back just far enough to see both ends,
 * travel, close in. Returns the keys between the two given ones; `ease` 0 keeps constant speed, 1
 * starts and stops at rest.
 */
export function glide(from: CamKey, to: CamKey, steps = 8, ease = 0.7): CamKey[] {
  const fa = FRAMES[from.frame], fb = FRAMES[to.frame];
  const a = fa.toAbs(new Vector3(...from.at)), b = fa.toAbs(new Vector3(...from.focus ?? from.at));
  const c = fb.toAbs(new Vector3(...to.at)), d = fb.toAbs(new Vector3(...to.focus ?? to.at));
  const da = from.dist * fa.unit, db = to.dist * fb.unit;
  const ra = (from.size ?? da * SIZE_RATIO) / da, rb = (to.size ?? db * SIZE_RATIO) / db;
  const zoom = new ZoomPath(da, db, a.distanceTo(c));
  const mix = (x: number, y: number, s: number): number => x + (y - x) * s;
  return Array.from({ length: steps - 1 }, (_, i) => {
    const x = (i + 1) / steps;
    const s = mix(x, x * x * (3 - 2 * x), ease);
    const { dist, across: w } = zoom.sample(s);
    return {
      t: mix(from.t, to.t, x), frame: to.frame,
      at: fb.toLocal(a.clone().lerp(c, w)).toArray(), focus: fb.toLocal(b.clone().lerp(d, w)).toArray(),
      dist: dist / fb.unit, size: dist * ra * Math.pow(rb / ra, s),
      az: mix(from.az, to.az, s), el: mix(from.el, to.el, s),
      roll: mix(from.roll ?? 0, to.roll ?? 0, s), fov: mix(from.fov ?? DEFAULT_FOV, to.fov ?? DEFAULT_FOV, s),
    };
  });
}
