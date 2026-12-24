import { Vector3 } from 'three/webgpu';
import { type N, T } from '../../render/tsl';
import { PIPE } from '../keys';
import { PIPE_HALF } from '../room';
import { Effect, type Painter, random3 } from './base';

const { Fn, cos, exp, float, fract, instanceIndex, length, mix, sin, smoothstep, sqrt, vec3 } = T;

/** Where the water boils, and the cold end that the steam runs to, millimetres along the pipe. */
const HOT = 11.5, COLD = -27;

/** Steam on its way from the chip to the cold end of the pipe, and water creeping back along its walls. */
export class Vapour extends Effect {
  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(PIPE.x, PIPE.y, 0), 5);
    const { u } = this;
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i.add(7)).toConst(), b = random3(i.add(51000)).toConst();
      const turn = a.x.mul(Math.PI * 2), out = sqrt(a.y), pace = mix(0.22, 0.46, b.x).toConst();
      const at = (s: N): N => {
        const z = mix(HOT, COLD, s), curl = sin(z.mul(0.9).add(b.y.mul(6.28)).add(u.time.mul(1.3))).mul(0.2);
        return vec3(cos(turn).mul(out).mul(3.6).add(curl), sin(turn).mul(out).mul(0.68).add(curl.mul(0.5)), z);
      };
      const s = fract(u.time.mul(pace).add(a.z)).toConst(), now = at(s).toConst(), p = this.near(now).toConst();
      // It cools on the way, from the colour of the heat to that of the cold.
      const light = mix(vec3(1, 0.48, 0.2), vec3(0.38, 0.72, 1), smoothstep(7, -13, now.z)).mul(b.z.pow(3).mul(5).add(0.5));
      const gain = u.show.mul(smoothstep(0.5, 2.2, length(p))).mul(smoothstep(0, 0.05, s)).mul(exp(length(p).mul(-0.03)));
      streaks.paint(p, this.near(at(s.sub(pace.mul(0.032)).max(0))), mix(0.008, 0.017, b.y), light.mul(gain).mul(1.2));
    })().compute(3600).setName('voyage steam'));
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i.add(8100)).toConst(), b = random3(i.add(62000)).toConst(), below = a.x.greaterThan(0.42).select(-1, 1).toConst();
      const s = fract(u.time.mul(mix(0.02, 0.045, b.x)).add(a.z)).toConst(), z = mix(-17, 6, s), x = a.y.sub(0.5).mul(2 * (PIPE_HALF.x - PIPE_HALF.y)).add(sin(z.mul(1.7).add(b.y.mul(20))).mul(0.12));
      const p = this.near(vec3(x, below.mul(PIPE_HALF.y - 0.17), z)).toConst();
      streaks.paint(p, p.sub(vec3(0, 0, 0.1)), mix(0.016, 0.03, b.y), vec3(0.25, 0.62, 1).mul(b.z.pow(2).mul(4).add(0.8)).mul(u.show).mul(smoothstep(0, 0.1, s)).mul(smoothstep(1, 0.85, s)).mul(smoothstep(0.4, 1.4, length(p))));
    })().compute(900).setName('voyage water'));
  }
}
