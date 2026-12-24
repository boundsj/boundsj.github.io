import { Quaternion, Vector3 } from 'three/webgpu';
import { FRAMES } from '../data/layout';
import { smoothstep } from './sdf';
import { facing } from './trip';

/**
 * The way down into the wiring, as the film takes it: what to look at, and from which side, for
 * every body size. Metres; then nanometres from the foot of the transistors; then degrees. Any side
 * will do up to the last step, where one cut end of a fin shows its crystal.
 */
const WAY: readonly (readonly [size: number, x: number, y: number, z: number, az: number, el: number])[] = [
  [8.4e-5, 0, 8000, 0, 36, 66],
  [1.2e-5, 0, 5000, 0, 34, 58],
  [3.8e-6, 0, 2000, 0, 26, 50],
  [1.3e-6, 0, 800, 0, 18, 48],
  [3.8e-7, 0, 250, 0, 22, 50],
  [1.08e-7, 0, 50, 6, 36, 47],
  [3.6e-8, 0, 50, 26, 56, 28],
  [9.6e-9, 0, 54, 28, 68, 18],
  [3e-9, 0, 56, 28, 72, 14],
];
/** Distance to what you look at, in body sizes. */
const DISTANCE = 2.5;

/** By which size each thing has come right: the target in the middle, the distance, the elevation, the side. */
const CENTRED = 1.5e-6, NEAR = 1.5e-6, TILTED = 3e-6, TURNED = 6e-8;
/** After that, whatever is still off fades over this many e-folds. */
const SOFT = 0.7;
/** It begins as the surface opens, for those who are near enough, in body sizes, and look that way, in radians. */
const FROM = [2e-4, 9e-5] as const, REACH = [16, 28] as const, VIEW = [1.9, 2.6] as const;

const RAD = Math.PI / 180;
const wrap = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);

interface Station { at: Vector3; az: number; el: number }
const station = (): Station => ({ at: new Vector3(), az: 0, el: 0 });

/** Points scale with you, so they go linearly with size; angles go with its logarithm. */
function along(size: number, out: Station): Station {
  let i = 1;
  while (i < WAY.length - 1 && WAY[i]![0] > size) i++;
  const [s0, x0, y0, z0, az0, el0] = WAY[i - 1]!, [s1, x1, y1, z1, az1, el1] = WAY[i]!;
  const s = Math.min(s0, Math.max(s1, size)), k = (s0 - s) / (s0 - s1), a = Math.log(s0 / s) / Math.log(s0 / s1);
  out.at.set(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, z0 + (z1 - z0) * k).multiplyScalar(1e-9).add(FRAMES.micro.origin);
  out.az = az0 + (az1 - az0) * a;
  out.el = el0 + (el1 - el0) * a;
  return out;
}

/** What is left of a deviation after shrinking by `folds` e-folds from this size, if it is to be gone by `by`. */
const left = (size: number, by: number, folds: number): number => Math.exp(-folds / Math.max(SOFT, Math.log(size / by)));

/**
 * Leads whoever shrinks above the wiring to the one thing worth seeing at the end of it. Where you
 * are is taken apart into side, elevation, distance and how far the target is off the middle of the
 * picture; each of these deviations from the way fades as you get smaller, so you swing round the
 * target and never lose sight of it.
 */
export class Descent {
  /** where the eye should be after the step last asked for */
  readonly eye = new Vector3();
  /** and its distance to what it looks at, metres */
  distance = 0;

  private readonly here = station();
  private readonly next = station();
  private readonly off = new Quaternion();
  private readonly look = new Quaternion();
  private readonly q = new Quaternion();

  /**
   * One step from `size` to the smaller `to`. Turns `attitude` and returns how much it leads, 0..1:
   * mix `eye` into your own idea of the new position by that much.
   * @param free 0..1: how much the player leaves to us
   */
  lead(pos: Vector3, attitude: Quaternion, size: number, to: number, free: number): number {
    const begun = 1 - smoothstep(FROM[1], FROM[0], size);
    if (begun * free === 0) return 0;
    const { here, next, eye, off, look, q } = this;
    const v = eye.copy(pos).sub(along(size, here).at), r = v.length();
    if (r > REACH[1] * size || r === 0) return 0;
    const el = Math.asin(v.y / r) / RAD, az = Math.hypot(v.x, v.z) > 1e-3 * r ? Math.atan2(v.x, v.z) / RAD : here.az;
    off.copy(facing(az, el, 0, look)).invert().multiply(attitude);
    const astray = 2 * Math.acos(Math.min(1, Math.abs(off.w)));
    const w = begun * free * (1 - smoothstep(REACH[0], REACH[1], r / size)) * (1 - smoothstep(VIEW[0], VIEW[1], astray));
    if (w === 0) return 0;

    const folds = Math.log(size / to);
    along(to, next);
    const side = (next.az + wrap(az - here.az) * left(size, TURNED, folds)) * RAD;
    const rise = (next.el + (el - here.el) * left(size, TILTED, folds)) * RAD;
    this.distance = to * DISTANCE * (r / (size * DISTANCE)) ** left(size, NEAR, folds);
    eye.set(Math.sin(side) * Math.cos(rise), Math.sin(rise), Math.cos(side) * Math.cos(rise)).multiplyScalar(this.distance).add(next.at);
    off.slerp(q.identity(), 1 - left(size, CENTRED, folds));
    attitude.slerp(facing(side / RAD, rise / RAD, 0, look).multiply(off), w);
    return w;
  }
}
