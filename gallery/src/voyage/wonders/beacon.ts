import { Color, Vector3 } from 'three/webgpu';
import { PORE } from '../keys';
import { Effect, type View } from './base';

const WARM = new Color('#ff8a3c');

/** A light in the mouth of the pore, so that the way out of the chip can be seen from afar. */
export class Beacon extends Effect {
  private readonly glow = this.lamp('#ff8a3c');

  constructor(from: number, to: number) {
    super(from, to, new Vector3(...PORE.from), 9);
  }

  protected override update({ time }: View): void {
    this.hang(this.glow, -0.02, 0.55, 0.3, WARM, 34 + 8 * Math.sin(time * 1.3));
  }
}
