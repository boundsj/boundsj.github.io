import { Color, Vector3 } from 'three/webgpu';
import { smoothstep as smooth } from '../../flight/sdf';
import { smoke } from '../../render/smoke';
import { type N, T } from '../../render/tsl';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, If, abs, cos, exp, float, floor, fract, instanceIndex, length, max, mix, mod, select, sin, smoothstep, uniform, vec2, vec3 } = T;

const GOLD = new Color('#ffab3d');
/** The lid of the power supply, and the board above it. Millimetres round the origin. */
const FLOOR = -1.75, BOARD = 2.6;
/** Side of the square of rain around you, millimetres, and how fast it falls upwards. */
const FIELD = 30, SPEED = 13;
/** Pieces of a ring. */
const RING = 26;
/** Drops around you at most, and drops in the curtain along the edge of the clamp below the chip, where all of it is wanted. */
const DROPS = 9000, CURTAIN = 5000;

/** Where the ceiling is lower than the board: the clamp below the chip, and the tins over the converters. */
const ceiling = (x: N, z: N): N => {
  const inside = (ax: number, bx: number, az: number, bz: number): N => x.greaterThan(ax).and(x.lessThan(bx)).and(z.greaterThan(az)).and(z.lessThan(bz));
  return select(inside(-26.5, 26.5, -28.5, 28.5), -1.35, select(inside(-60, -33, -17, 17).or(inside(33, 60, -17, 17)).or(inside(-24, 23, -53, -31)), 0.5, BOARD));
};

/** Current on its way up from the power supply. It rains upwards here, and every drop makes a ring where it goes in. */
export class Rain extends Effect {
  private readonly left = this.lamp('#ffab3d');
  private readonly middle = this.lamp('#ffd9a0');
  /** 0..1, from a drizzle to a downpour */
  flood = 0;
  private readonly uFlood: N = uniform(0);

  /** `swell`: where it starts to pour, where it is at its heaviest from and to, and where it is over, body lengths. */
  constructor(streaks: Painter, from: number, to: number, private readonly swell: readonly [number, number, number, number]) {
    super(from, to, new Vector3(0, 33, 0), 12);
    const { u } = this, flood = this.uFlood, gold = vec3(GOLD.r, GOLD.g, GOLD.b), white = vec3(1, 0.86, 0.6);
    /** place of drop i in its n-th fall, wrapped into the square around you */
    const spot = (i: N, n: N): N => mod(random3(i.mul(7).add(n.mul(977)).mod(1e5)).xz.mul(FIELD).sub(u.eye.xz).add(FIELD / 2), FIELD).sub(FIELD / 2).add(u.eye.xz);
    const gust = (at: N): N => smoothstep(0.34, 0.62, smoke(vec3(at.x.div(17).sub(u.time.mul(0.22)), at.y.div(17), u.time.mul(0.06)))).mul(1.5).add(0.12);
    const time = (i: N): { n: N; age: N } => { const t = u.time.mul(mix(0.55, 0.9, random3(i.add(61)).x)).add(random3(i.add(61)).y.mul(31)); return { n: floor(t), age: fract(t).div(mix(0.55, 0.9, random3(i.add(61)).x)) }; };
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), t = time(i), n = t.n.toConst(), age = t.age.toConst(), curtain = i.greaterThanEqual(DROPS).toConst();
      const r = random3(i.mul(3).add(n.mul(577)).mod(1e5)).toConst();
      const at = select(curtain, vec2(mix(-28, 28, r.x), r.y.pow(1.6).mul(3.4).add(28.8)), spot(i, n)).toConst(), top = ceiling(at.x, at.y).toConst();
      const y = age.mul(SPEED).mul(select(curtain, 1.35, 1)).add(FLOOR).toConst(), b = random3(i.add(4001)).toConst(), long = mix(0.35, 1, b.x).mul(flood.mul(0.6).add(0.8));
      const falls = random3(i.add(17001)).x.lessThan(select(curtain, flood.mul(1.2).sub(0.2), flood.mul(0.8).add(0.2)));
      If(falls.and(y.sub(long).lessThan(top)), () => {
        const p = this.near(vec3(at.x, y.min(top), at.y)).toConst(), q = this.near(vec3(at.x, y.sub(long).max(FLOOR), at.y));
        const edge = smoothstep(FIELD / 2, FIELD / 2 - 4, max(abs(at.x.sub(u.eye.x)), abs(at.y.sub(u.eye.z))));
        const heavy = select(curtain, 1.3, max(gust(at), flood.mul(0.7)));
        streaks.paint(p, q, mix(0.009, 0.02, b.y.pow(3)), mix(gold, white, b.y).mul(b.z.pow(2).mul(5).add(0.8)).mul(heavy).mul(edge).mul(u.show).mul(smoothstep(0.35, 1.3, length(p))));
      });
    })().compute(DROPS + CURTAIN).setName('voyage rain'));
    this.nodes.push(Fn(() => {
      // Rings, for the first few hundred drops.
      const i = float(instanceIndex).toConst(), drop = floor(i.div(RING)).toConst(), t = time(drop), n = t.n.toConst(), at = spot(drop, n).toConst(), top = ceiling(at.x, at.y).toConst();
      const age = t.age.sub(top.sub(FLOOR).div(SPEED)).toConst(), far = age.mul(1.9).toConst();
      If(age.greaterThan(0).and(age.lessThan(0.9)), () => {
        const a = i.mod(RING).mul((Math.PI * 2) / RING).toConst(), on = (w: N): N => this.near(vec3(at.x.add(cos(w).mul(far)), top.sub(0.07), at.y.add(sin(w).mul(far))));
        const p = on(a.add((Math.PI * 2.1) / RING)).toConst();
        streaks.paint(p, on(a), 0.008, gold.mul(exp(age.mul(-4.2))).mul(4).mul(gust(at)).mul(u.show).mul(smoothstep(0.35, 1.3, length(p))));
      });
    })().compute(RING * 850).setName('voyage ripples'));
  }

  protected override update({ slow, cell, pilot }: View): void {
    const [a, b, c, d] = this.swell;
    this.uFlood.value = this.flood = smooth(a, b, pilot.u) * (1 - smooth(c, d, pilot.u));
    // One light travels with the gusts, the other one waits below the chip.
    const { x, z } = cell.pos, s = (slow * 0.22) % 1;
    this.hang(this.left, x * 1e3 - 9 + 22 * s, -0.6, z * 1e3 + 3 * Math.sin(slow), GOLD, 70 * Math.sin(s * Math.PI));
    this.hang(this.middle, Math.sin(slow * 0.5) * 12, -1.5, 30.5, GOLD, 40 + 80 * this.flood);
  }
}
