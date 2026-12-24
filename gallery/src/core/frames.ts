import { Vector3 } from 'three/webgpu';

/**
 * The whole world shares one coordinate system in METRES, kept in JavaScript doubles:
 *   origin = centre of the footprint on the desk, +X right as you face the front,
 *   +Y up, +Z towards the front.
 * A double resolves 1e-17 m at 0.1 m from the origin, so a single space covers desk to atom.
 *
 * GPUs work in 32-bit floats, so each picture is drawn in a local FRAME whose unit suits the
 * traveller's current size. Frames differ only by origin and unit; axes never rotate.
 */
export type FrameId = 'macro' | 'board' | 'die' | 'micro' | 'nano';

export class Frame {
  constructor(
    readonly id: FrameId,
    /** metres per local unit */
    readonly unit: number,
    /** absolute position of the local origin, metres */
    readonly origin: Vector3,
    /** traveller size (m) below which this frame takes over from the coarser one */
    readonly enterSize: number,
    /** distance (m) from the origin within which it may take over */
    readonly reach: number,
  ) {}

  toLocal(abs: Vector3, out = new Vector3()): Vector3 {
    return out.copy(abs).sub(this.origin).divideScalar(this.unit);
  }

  toAbs(local: Vector3, out = new Vector3()): Vector3 {
    return out.copy(local).multiplyScalar(this.unit).add(this.origin);
  }

  /** metres -> local units */
  len(metres: number): number {
    return metres / this.unit;
  }
}
