import { Vector3 } from 'three/webgpu';
import type { Traveller } from '../core/universe';

/** seconds; short enough to feel attached to the controls, long enough to swallow one odd frame */
const SMOOTH = 0.05;
/** More than this in one frame is a cut in the film, not a movement. */
const CUT_LENGTHS = 4;
const CUT_FOLDS = 0.4;
/** seconds in which flight reaches the speed it is asked for (flight/controller.ts) */
const REACTION = 1 / 3;

/**
 * How you are moving, measured from where you are, so it is right no matter who moves you: the
 * tour, the keyboard or the wheel. Speeds are in your own lengths, which is how speed is felt.
 */
export class Motion {
  /**
   * Lengths per second the engine is asking for: the speed you have, plus what it takes to change
   * it. It answers with the key and not with the slow build-up of speed, and drops when you coast.
   */
  drive = 0;
  /** d(ln size)/dt: -1 shrinks you to 37% in a second, positive grows */
  growth = 0;
  private speed = 0;
  private size = 0;
  private readonly at = new Vector3();

  update(dt: number, t: Traveller): void {
    let speed = 0, growth = 0;
    if (this.size > 0) {
      const lengths = t.pos.distanceTo(this.at) / t.size, folds = Math.log(t.size / this.size);
      if (lengths < CUT_LENGTHS && Math.abs(folds) < CUT_FOLDS) {
        speed = lengths / dt;
        growth = folds / dt;
      }
    }
    this.at.copy(t.pos);
    this.size = t.size;
    const k = 1 - Math.exp(-dt / SMOOTH), gained = (speed - this.speed) * k;
    this.speed += gained;
    this.drive = Math.max(0, this.speed + (gained / dt) * REACTION);
    this.growth += (growth - this.growth) * k;
  }
}
