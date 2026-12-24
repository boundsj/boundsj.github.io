import { Vector3 } from 'three/webgpu';

/** Looking at a point from a direction and a distance. The one pose that survives a change of scale. */
export interface OrbitPose {
  /** absolute metres */
  at: Vector3;
  /** degrees around +Y, 0 = from the front (+Z), 90 = from +X */
  az: number;
  /** degrees above the horizon */
  el: number;
  /** metres */
  dist: number;
  roll: number;
  fov: number;
}

const RHO = 1.35;

/**
 * The smooth and efficient zoom-and-pan path of van Wijk and Nuij: pull back just far enough to
 * see both ends, travel, and close in, at constant apparent speed. Written with sinh/cosh ratios
 * that stay accurate over the ten orders of magnitude we cover.
 */
export class ZoomPath {
  readonly from: number;
  readonly to: number;
  /** perceived length; duration should be proportional to it */
  readonly length: number;
  private readonly u1: number;
  private readonly r0: number;
  private readonly sign: number;

  constructor(from: number, to: number, travel: number) {
    this.from = from;
    this.to = to;
    this.u1 = travel;
    if (travel > 1e-6 * Math.min(from, to)) {
      const k = RHO * RHO;
      const b0 = (to * to - from * from + k * k * travel * travel) / (2 * from * k * travel);
      const b1 = (to * to - from * from - k * k * travel * travel) / (2 * to * k * travel);
      this.r0 = -Math.asinh(b0);
      this.length = (-Math.asinh(b1) - this.r0) / RHO;
      this.sign = 0;
    } else {
      this.r0 = 0;
      this.sign = Math.sign(to - from);
      this.length = Math.abs(Math.log(to / from)) / RHO;
    }
  }

  /** s in 0..1 -> distance to the target, and how much of the way across we are (0..1) */
  sample(s: number): { dist: number; across: number } {
    const x = RHO * this.length * Math.min(1, Math.max(0, s));
    if (this.length === 0) return { dist: this.to, across: s };
    if (this.u1 <= 1e-6 * Math.min(this.from, this.to)) return { dist: this.from * Math.exp(this.sign * x), across: s };
    const c = Math.cosh(x + this.r0);
    return {
      dist: (this.from * Math.cosh(this.r0)) / c,
      across: Math.min(1, ((this.from / (RHO * RHO)) * Math.sinh(x)) / c / this.u1),
    };
  }
}

/** Where the camera is for a pose, absolute metres. */
export function eyeOf(p: OrbitPose, out = new Vector3()): Vector3 {
  const az = (p.az * Math.PI) / 180, el = (p.el * Math.PI) / 180;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(p.dist).add(p.at);
}
