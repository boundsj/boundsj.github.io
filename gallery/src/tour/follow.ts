import { Damped } from '../flight/controls';
import type { CameraPose } from './path';

/** What a pose is made of, with lengths as logarithms: position x3, focus x3, distance, size, and four angles. */
const CHANNELS = 12;
/** Per second. It is most of the way there after 4 / PACE. */
const PACE = 1.7;

/** A camera that goes wherever it is told to look next. The view may change at any moment; the camera never jerks. */
export class Follower {
  private readonly springs = Array.from({ length: CHANNELS }, () => new Damped(PACE));
  private readonly goal = new Float64Array(CHANNELS);

  /** Begin at a pose, standing still. */
  reset(p: CameraPose): void {
    this.read(p);
    this.springs.forEach((s, i) => s.reset(this.goal[i]!));
  }

  /** Replace a pose by where the camera is on its way there. */
  step(p: CameraPose, dt: number): void {
    this.read(p);
    const v = this.springs.map((s, i) => s.to(this.goal[i]!, dt));
    p.at.set(v[0]!, v[1]!, v[2]!);
    p.focusAt.set(v[3]!, v[4]!, v[5]!);
    p.dist = Math.exp(v[6]!);
    p.size = Math.exp(v[7]!);
    p.el = v[8]!;
    p.roll = v[9]!;
    p.fov = v[10]!;
    p.az = v[11]!;
  }

  private read({ at, focusAt, dist, size, el, roll, fov, az }: CameraPose): void {
    this.goal.set([at.x, at.y, at.z, focusAt.x, focusAt.y, focusAt.z, Math.log(dist), Math.log(size), el, roll, fov, az]);
  }
}
