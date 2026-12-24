import { Color, Vector3 } from 'three/webgpu';
import { type N, T } from '../../render/tsl';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, If, cos, float, floor, hash, instanceIndex, length, mix, sin, smoothstep, vec3 } = T;

/** The ring that the copper is wound on, millimetres: radius of its middle, and half its width and height with the wire. */
const RING = 8.3, HALF = { x: 4.9, y: 6.6 } as const;
/** Turns that a line of force takes round the ring on its way about it. */
const TURNS = 7;
const THERE = new Color('#2f8dff'), BACK = new Color('#ff8a2a');

/**
 * Mains current goes through one half of this ring and comes back through the other. The two fields
 * run against each other and cancel; what does not cancel is noise, and it stays here.
 */
export class Coil extends Effect {
  private readonly there = this.lamp('#2f8dff');
  private readonly back = this.lamp('#ff8a2a');

  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(-41.5, 20, -29.7), 12);
    const { u } = this;
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i).toConst(), b = random3(i.add(9001)).toConst();
      const way = i.mod(2).mul(2).sub(1).toConst(), gap = a.x.pow(1.6).mul(2.2).add(0.2).toConst(), pace = mix(0.22, 0.42, a.y).mul(way).toConst();
      const at = (t: N): N => {
        const phi = a.z.mul(Math.PI * 2).add(t.mul(pace)), theta = b.x.mul(Math.PI * 2).add(phi.mul(TURNS).mul(way));
        const r = cos(theta).mul(gap.add(HALF.x)).add(RING);
        return vec3(cos(phi).mul(r), sin(theta).mul(gap.add(HALF.y)), sin(phi).mul(r));
      };
      const h = at(u.time).toConst(), p = this.near(h).toConst(), q = this.near(at(u.time.sub(0.2))).toConst();
      // Each field swells while the other one gives way.
      const swell = sin(u.time.mul(1.1)).mul(way).mul(0.35).add(0.65);
      const color = mix(vec3(BACK.r, BACK.g, BACK.b), vec3(THERE.r, THERE.g, THERE.b), way.mul(0.5).add(0.5));
      const light = color.mul(swell).mul(b.y.pow(2).mul(5).add(0.7)).mul(u.show).mul(smoothstep(0.4, 1.6, length(p))).mul(smoothstep(2, 6, h.y));
      streaks.paint(p, q, mix(0.008, 0.02, b.z.pow(3)), light);
    })().compute(9000).setName('voyage coil'));
    this.nodes.push(Fn(() => {
      // The noise: short sparks that jump about between the turns of the wire.
      const i = float(instanceIndex).toConst(), step = float(floor(u.time.mul(14).add(i.mul(0.37)))).toConst(), r = random3(i.mul(31).add(step.mul(7)).mod(60000)).toConst(), s = random3(i.mul(17).add(step.mul(3)).add(777).mod(60000)).toConst();
      const phi = r.x.mul(Math.PI * 2), rad = r.y.mul(8).add(4.5), p = vec3(cos(phi).mul(rad), HALF.y + 0.15, sin(phi).mul(rad)).add(vec3(0, r.z.mul(0.5), 0)).toConst();
      const q = p.add(s.sub(0.5).mul(vec3(0.9, 0.5, 0.9)));
      If(hash(i.add(step.mul(13)).mod(60000)).greaterThan(0.6), () => { streaks.paint(this.near(p), this.near(q), 0.011, vec3(5, 6.5, 10).mul(u.show).mul(s.x.pow(3))); });
    })().compute(420).setName('voyage noise'));
  }

  protected override update({ slow }: View): void {
    const turn = (l: typeof this.there, a: number, c: Color, s: number): void => this.hang(l, Math.cos(a) * RING, HALF.y + 1.5, Math.sin(a) * RING, c, s);
    turn(this.there, slow * 0.9, THERE, 60 * (0.7 + 0.3 * Math.sin(slow * 1.1)));
    turn(this.back, -slow * 0.9 + 2, BACK, 60 * (0.7 - 0.3 * Math.sin(slow * 1.1)));
  }
}
