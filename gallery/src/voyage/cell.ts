import { Group, Vector3 } from 'three/webgpu';
import type { Universe } from '../core/universe';
import { type N, T } from '../render/tsl';

/** Lengths beyond which a move is a jump, not a flight. */
const JUMP = 30;

/**
 * A space that travels with you: origin at the eye, world axes, one unit per body length. What is
 * drawn in it is equally sharp in a hand's breadth and in a nanometre, because no large number ever
 * reaches the GPU.
 */
export class Cell {
  /** draw into this */
  readonly group = new Group();
  /** where something at rest was a frame ago, in the cell of that frame: p * zoom + shift */
  readonly uZoom: N = T.uniform(1);
  readonly uShift: N = T.uniform(new Vector3());
  readonly pos = new Vector3();
  size = 1;
  /** you have just been put somewhere else */
  jumped = true;
  private was = 0;
  private readonly before = new Vector3();

  constructor() {
    this.group.matrixAutoUpdate = this.group.matrixWorldAutoUpdate = false;
  }

  /** Call once the camera is in place. */
  place({ traveller, active, camera }: Universe): void {
    const { group, before, was } = this, { pos, size } = traveller, s = active.len(size);
    group.matrixWorld.makeScale(s, s, s).setPosition(camera.position);
    this.jumped = was === 0 || before.distanceTo(pos) > JUMP * Math.max(size, was) || Math.abs(Math.log(size / was)) > 1.5;
    this.uZoom.value = this.jumped ? 1 : size / was;
    if (this.jumped) this.uShift.value.set(0, 0, 0);
    else this.uShift.value.copy(pos).sub(before).divideScalar(was);
    before.copy(pos);
    this.was = this.size = size;
    this.pos.copy(pos);
  }

  /** A place in the world as this cell sees it. */
  toCell(world: Vector3, out: Vector3): Vector3 {
    return out.copy(world).sub(this.pos).divideScalar(this.size);
  }

  /** The next picture has nothing to do with the last one. */
  forget(): void {
    this.was = 0;
  }
}
