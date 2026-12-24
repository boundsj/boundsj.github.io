import { Color, Vector3 } from 'three/webgpu';
import { type N, T } from '../../render/tsl';
import { DIAL } from '../keys';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, If, cos, exp, float, instanceIndex, int, length, mix, select, sin, smoothstep, uniform, vec3 } = T;

/** Radius of the dial, how far below its middle the floor is, and how fast a second travels over the floor and along the way. Millimetres. */
const RADIUS = 2.25, FLOOR = -0.95, SPREAD = 15, RUN = 11;
/** Specks that make a ripple on the floor, and how many make the ring that comes towards you. */
const RIPPLE = 2000, RING = 1400;
const GOLD = new Color('#ffc163');

/** The coin cell keeps the time of day while there is no other power, so here is the time of day. */
export class Clock extends Effect {
  private readonly glow = this.lamp('#ffc163');
  private readonly hands: N = uniform(new Vector3());
  /** seconds since the last full second, and which one that was */
  private readonly since: N = uniform(0);
  private readonly second: N = uniform(0);
  /** the second that has just begun, for the sound */
  beat = -1;

  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(...DIAL));
    const { u, hands, since, second } = this;
    // It hangs across the way, which runs towards +z here: right is towards -x as you see it.
    const on = (a: N, r: N, z: N = float(0)): N => vec3(sin(a).mul(r).negate(), cos(a).mul(r), z);
    const clear = (p: N): N => smoothstep(0.3, 1.4, length(p));
    this.nodes.push(Fn(() => {
      const i = int(instanceIndex).toConst(), tick = i.lessThan(int(60)).toConst(), n = float(i).toConst(), five = i.mod(int(5)).equal(int(0)).toConst();
      const hand = i.sub(int(60)).toConst();
      const angle = select(tick, n.mul((Math.PI * 2) / 60), select(hand.equal(int(0)), hands.x, select(hand.equal(int(1)), hands.y, hands.z))).toConst();
      const inner = select(tick, select(five, 0.84, 0.92), 0.1).mul(RADIUS).toConst(), outer = select(tick, float(1), select(hand.equal(int(0)), 0.52, select(hand.equal(int(1)), 0.78, 0.86))).mul(RADIUS).toConst();
      const now = tick.and(i.equal(int(second))).toConst();
      const flash = exp(since.mul(-3));
      const white = vec3(1.5, 2.3, 3.4), gold = vec3(GOLD.r, GOLD.g, GOLD.b);
      const light = select(now, gold.mul(flash.mul(18).add(5)), select(tick, white.mul(select(five, 1.6, 0.55)), select(hand.equal(int(2)), gold.mul(7), white.mul(2.4)))).mul(u.show);
      const thick = select(tick, select(five, 0.026, 0.015), select(hand.equal(int(2)), 0.015, 0.042));
      const p = this.near(on(angle, outer)).toConst(), q = this.near(on(angle, inner)).toConst();
      streaks.paint(p, q, thick, light.mul(clear(p.add(q).mul(0.5))));
    })().compute(63).setName('voyage dial'));
    this.nodes.push(Fn(() => {
      // Every second runs over the floor as a ripple, and as a ring along the way in both directions.
      const i = float(instanceIndex).toConst(), r = random3(i.add(500)).toConst(), ripple = i.lessThan(RIPPLE).toConst(), age = since.add(i.mod(2)).toConst();
      const phi = r.y.mul(Math.PI * 2).toConst(), far = age.mul(SPREAD).add(r.x.pow(3).mul(-2.2)).max(0).toConst();
      const flat = vec3(cos(phi).mul(far), float(FLOOR).add(r.y.mul(37).fract().mul(0.12)), sin(phi).mul(far));
      const way = i.mod(4).lessThan(2).select(-1, 1).toConst(), z = age.mul(RUN).add(r.x.pow(4).mul(-1.1)).max(0).toConst();
      const tube = on(phi, float(RADIUS).add(age.mul(0.12)), z.mul(way));
      const p = select(ripple, flat, tube).toConst(), q = select(ripple, vec3(p.x.mul(0.985), p.y, p.z.mul(0.985)), p.sub(vec3(0, 0, way.mul(0.16)))).toConst();
      const light = mix(vec3(GOLD.r, GOLD.g, GOLD.b), vec3(0.3, 0.6, 1), smoothstep(0, 1.6, age)).mul(exp(age.mul(-1.9))).mul(r.z.pow(2).mul(9).add(1)).mul(select(ripple, 1, 0.8)).mul(u.show);
      const place = this.near(p).toConst();
      If(select(ripple, far, z).greaterThan(0.4), () => { streaks.paint(place, this.near(q), 0.012, light.mul(smoothstep(0.3, 1.2, length(place)))); });
    })().compute(RIPPLE + RING).setName('voyage seconds'));
  }

  protected override update(_: View): void {
    const now = new Date(), s = now.getSeconds(), ms = now.getMilliseconds() / 1000;
    // The hand jumps, and settles at once, as it does in a station.
    const spring = 1 - Math.exp(-ms * 16) * Math.cos(ms * 34);
    const minutes = now.getMinutes() + s / 60;
    (this.hands.value as Vector3).set(((now.getHours() % 12) + minutes / 60) / 12, minutes / 60, (s - 1 + spring) / 60).multiplyScalar(Math.PI * 2);
    this.since.value = ms;
    this.second.value = s;
    this.beat = s;
    this.hang(this.glow, 0, 0.3, 0.6, GOLD, 9 + 40 * Math.exp(-ms * 4.5));
  }
}
