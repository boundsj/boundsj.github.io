import { Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import type { CollisionWorld } from './collision';
import { Damped } from './controls';
import { smoothstep } from './sdf';

/** Where to look for a subject: the centre first, then around it. In halves of the picture height. */
const RAYS = [[0, 0], [0.2, 0], [0, 0.14], [-0.2, 0], [0, -0.14]] as const;
/** Body sizes: how far to look, and where to focus when there is nothing to be seen. */
const FAR = 60, NOTHING = 25;
/** Lens opening for a wide view and for a close one. */
const WIDE = 0.005, CLOSE = 0.016;

/** Keeps whatever you fly towards sharp, at the pace of a focus puller. */
export class Autofocus {
  /** what each ray last hit, metres */
  private readonly seen: number[] = RAYS.map(() => Infinity);
  private readonly pull = new Damped(7);
  private readonly dir = new Vector3();
  private turn = 0;

  /** Begin from the focus somebody else left behind. */
  start(focus: number): void {
    this.pull.reset(Math.log(focus));
    this.seen.fill(Infinity);
  }

  update(dt: number, { universe, look }: App, world: CollisionWorld): void {
    const { traveller: t } = universe, tan = Math.tan((t.fov * Math.PI) / 360);
    // The centre on every frame, the others in turn.
    this.turn = 1 + (this.turn % (RAYS.length - 1));
    for (const i of [0, this.turn]) {
      const [x, y] = RAYS[i]!;
      this.dir.set(x * tan, y * tan, -1).normalize().applyQuaternion(t.quat);
      this.seen[i] = world.trace(t.pos, this.dir, FAR * t.size);
    }
    const subject = this.seen[0]! < Infinity ? this.seen[0]! : Math.min(...this.seen, NOTHING * t.size);
    look.focus = Math.exp(this.pull.to(Math.log(Math.max(0.5 * t.size, subject)), dt));
    look.aperture = CLOSE + (WIDE - CLOSE) * smoothstep(2, 14, look.focus / t.size);
  }
}
