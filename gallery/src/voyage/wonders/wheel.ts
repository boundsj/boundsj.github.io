import { Color, Vector3 } from 'three/webgpu';
import { smoothstep as smooth } from '../../flight/sdf';
import { type N, T } from '../../render/tsl';
import { WHEEL } from '../keys';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, If, cos, exp, float, floor, fract, instanceIndex, int, length, mix, sin, smoothstep, uniform, vec3 } = T;

const DEG = Math.PI / 180;
/** Blades, angle between two of them, the gap that the way goes through, and how it bends outwards: degrees = BOW (r - INNER)^2.28. */
const BLADES = 67;
export const PITCH = 360 / BLADES;
const MINE = 74.9, INNER = 21.5, OUTER = 27.4, BOW = 0.124;
/** Gaps to either side of yours, which makes it all of them. */
const SIDES = (BLADES - 1) / 2;
/** Pieces that the edge of a blade is drawn in. */
const PIECES = 9;
const COLD = new Color('#5cc8ff'), DEEP = new Color('#7a6bff');

/** Air between the blades, with time almost standing still: every thread follows its own channel. From afar the whole wheel shines through the housing. */
export class Wheel extends Effect {
  private readonly glow = this.lamp('#5cc8ff');
  /** 0..1, how much of it can be seen through the metal, and near by */
  far = 0;
  private readonly uFar: N = uniform(0);
  private readonly uNear: N = uniform(0);

  /** `arrival`: from where to where the picture of the whole wheel gives way to the wheel itself, body lengths. */
  constructor(streaks: Painter, through: Painter, from: number, to: number, private readonly arrival: readonly [number, number]) {
    super(from, to, new Vector3(WHEEL.x, 62, WHEEL.z), 10);
    const { u, uFar, uNear } = this;
    /** degrees that the channel has turned by at a radius */
    const bend = (r: N): N => r.sub(INNER).max(0).pow(2.28).mul(BOW).min(24).add(r.sub(INNER).min(0).mul(-1.6));
    const place = (r: N, degrees: N, y: N): N => { const a = degrees.mul(DEG).toConst(); return vec3(cos(a).mul(r).negate(), y, sin(a).mul(r)); };
    const air = (painter: Painter, amount: N, look: (p: N) => N, count: number, name: string): N => Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i.add(90)).toConst(), b = random3(i.add(33000)).toConst();
      const gap = floor(a.x.mul(2 * SIDES + 1)).sub(SIDES).toConst(), high = mix(-4.6, 4.2, floor(a.y.mul(7)).add(b.x.mul(0.5)).div(7)).toConst(), beside = b.y.sub(0.5).mul(0.55).toConst();
      const at = (s: N): N => { const r = mix(15.5, 31, s); return place(r, gap.add(beside).mul(PITCH).add(MINE).add(bend(r)), high.add(sin(s.mul(5).add(b.z.mul(6))).mul(0.12))); };
      const pace = mix(0.1, 0.24, b.z).toConst(), s = fract(u.time.mul(pace).add(a.z)).toConst();
      const p = this.near(at(s)).toConst(), q = this.near(at(s.sub(0.035).max(0))).toConst();
      const light = mix(vec3(DEEP.r, DEEP.g, DEEP.b), vec3(COLD.r, COLD.g, COLD.b), b.x).mul(b.y.pow(4).mul(9).add(0.9)).mul(smoothstep(0, 0.12, s)).mul(smoothstep(1, 0.8, s));
      painter.paint(p, q, mix(0.007, 0.02, a.y.pow(4)), light.mul(look(gap)).mul(amount).mul(u.show).mul(smoothstep(0.35, 1.3, length(p))));
    })().compute(count).setName(name);
    this.nodes.push(air(streaks, uNear, (gap) => exp(gap.abs().mul(-0.05)), 7500, 'voyage wheel'));
    this.nodes.push(air(through, uFar, () => float(0.55), 4200, 'voyage wheel afar'));
    this.nodes.push(Fn(() => {
      // The lower edges of the blades, and a wave of light that goes round them.
      const i = int(instanceIndex).toConst(), back = i.mod(int(2)).equal(int(1)).toConst(), k = float(i.div(int(2)).mod(int(PIECES))).toConst(), n = float(i.div(int(2 * PIECES))).toConst();
      If(uFar.greaterThan(0.01), () => {
        const on = (x: N): N => { const r = mix(INNER, OUTER, x.div(PIECES)); return this.near(place(r, n.add(0.5).mul(PITCH).add(MINE).add(bend(r)), float(-5.4))); };
        const p = on(k).toConst(), q = on(k.add(1)).toConst(), wave = sin(n.mul((Math.PI * 4) / BLADES).sub(u.time.mul(2))).mul(0.5).add(0.5).pow(4);
        const light = mix(vec3(DEEP.r, DEEP.g, DEEP.b), vec3(COLD.r, COLD.g, COLD.b), wave).mul(wave.mul(1.7).add(0.32));
        through.paint(back.select(p, q), back.select(q, p), 0.02, light.mul(uFar).mul(u.show).mul(smoothstep(0.5, 2, length(p))));
      });
    })().compute(BLADES * PIECES * 2).setName('voyage blades'));
  }

  protected override update({ slow, pilot }: View): void {
    const [a, b] = this.arrival, here = smooth(a, b, pilot.u);
    this.uNear.value = here;
    this.uFar.value = this.far = this.strength * (1 - here);
    // A light turns inside the wheel and throws the shadows of the blades outwards.
    const turn = (MINE + 22 * Math.sin(slow * 0.6)) * DEG;
    this.hang(this.glow, -Math.cos(turn) * 15.5, 0.6, Math.sin(turn) * 15.5, COLD, 150);
  }
}
