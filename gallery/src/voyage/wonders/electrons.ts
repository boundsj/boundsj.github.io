import { Vector3 } from 'three/webgpu';
import { FRAMES } from '../../data/layout';
import { type N, T } from '../../render/tsl';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, float, floor, fract, instanceIndex, length, mix, mod, smoothstep, uniform, vec3 } = T;

/** Half the box around you that they live in, body lengths. */
const BOX = 7;

/** Loose electrons on their way through the crystal, from one kick to the next. */
export class Electrons extends Effect {
  private readonly at: N = uniform(new Vector3());

  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(), 5);
    const { u, at } = this;
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i.add(3)).toConst(), pace = mix(1.6, 3.4, a.x).toConst();
      const place = (t: N): N => {
        // Straight on for a moment, then somewhere else: that is what resistance is.
        const n = t.mul(1.7).add(a.y.mul(9)), k = floor(n), f = fract(n), from = random3(i.mul(13).add(k.mul(7)).mod(60000)), to = random3(i.mul(13).add(k.add(1).mul(7)).mod(60000));
        return a.mul(2 * BOX).add(vec3(t.mul(pace).negate(), 0, 0)).add(mix(from, to, f).sub(0.5).mul(1.5));
      };
      const p = mod(place(u.time).sub(at).add(BOX), 2 * BOX).sub(BOX).toConst(), v = place(u.time).sub(place(u.time.sub(0.09))).toConst();
      const away = length(p).toConst();
      streaks.paint(p, p.sub(v), 0.022, vec3(0.35, 0.95, 1).mul(a.z.mul(7).add(3)).mul(u.show).mul(smoothstep(0.5, 1.6, away)).mul(smoothstep(BOX, BOX * 0.7, away)));
    })().compute(340).setName('voyage electrons'));
  }

  protected override update({ cell }: View): void {
    // Where you are in their box, worked out in doubles.
    const box = 2 * BOX, { pos, size } = cell, { origin } = FRAMES.nano, wrap = (v: number): number => (((v / size) % box) + box) % box;
    (this.at.value as Vector3).set(wrap(pos.x - origin.x), wrap(pos.y - origin.y), wrap(pos.z - origin.z));
  }
}
