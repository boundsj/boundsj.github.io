import { Color, Vector3 } from 'three/webgpu';
import { T } from '../../render/tsl';
import { Effect, type Painter, type View } from './base';

const { Fn, If, exp, float, floor, hash, instanceIndex, length, mix, mod, normalize, sin, smoothstep, vec2, vec3 } = T;

/** Strings of cells below the flash chips: how many along x and z, how far apart, and the cells on each. Millimetres. */
const NX = 27, NZ = 19, APART = 0.98, CELLS = 34, PITCH = 0.15;
const ONE = new Color('#ff9a4a'), ZERO = new Color('#2a4dff');

/**
 * What is stored, as a curtain of beads. In flash memory the cells really do sit one above the other
 * on strings, by the hundred. A bead is bright for a one and dark for a zero, and the curtain parts for you.
 */
export class Library extends Effect {
  private readonly reader = this.lamp('#ff9a4a');

  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(64.6, 29.05, 66.8), 9);
    const { u } = this, count = NX * NZ * CELLS;
    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), cell = i.mod(CELLS).toConst(), string = floor(i.div(CELLS)).toConst(), ix = string.mod(NX).toConst(), iz = floor(string.div(NX)).toConst();
      const base = vec2(ix.sub((NX - 1) / 2), iz.sub((NZ - 1) / 2)).mul(APART).toConst(), h = hash(string.add(13)).toConst();
      const depth = cell.add(0.7).mul(PITCH).toConst();
      // A read passes through all strings at one height, again and again.
      const sweep = mod(u.time.mul(9), 46).sub(20).toConst(), page = mod(floor(u.time.mul(9).div(46)).mul(11).add(5), CELLS).toConst();
      const front = base.x.add(base.y.mul(0.35)).sub(sweep).toConst(), read = exp(front.mul(front).mul(-0.9)).toConst(), chosen = smoothstep(1.4, 0, cell.sub(page).abs()).toConst();
      const bit = hash(i.add(floor(u.time.mul(0.21).add(h)).mul(CELLS * 3)).mod(60000)).greaterThan(0.52).select(1, 0).toConst();
      const sway = vec2(sin(u.time.mul(0.9).add(h.mul(6.28)).add(depth.mul(0.5))), sin(u.time.mul(0.7).add(h.mul(17)))).mul(depth.mul(0.012)).toConst();
      const p = vec3(base.x.add(sway.x), depth.negate(), base.y.add(sway.y)).toVar();
      // The curtain parts.
      const off = p.xz.sub(u.eye.xz).toConst(), d = length(off).div(u.unit).toConst();
      const push = exp(d.mul(d).mul(-0.42)).mul(1.35).mul(u.unit).mul(smoothstep(0, 0.6, depth));
      p.xz.addAssign(normalize(off.add(vec2(1e-4, 0))).mul(push));
      const q = this.near(p).toConst(), glint = hash(i.mul(3).mod(60000)).pow(5);
      const light = mix(vec3(ZERO.r, ZERO.g, ZERO.b).mul(0.35), vec3(ONE.r, ONE.g, ONE.b).mul(glint.mul(3.4).add(0.75)), bit).toVar();
      light.addAssign(mix(vec3(0.6, 0.8, 2), vec3(9, 7, 4.5), bit).mul(read).mul(chosen.mul(2.4).add(0.12)));
      streaks.paint(q.add(vec3(0, 0.03, 0)), q.sub(vec3(0, 0.03, 0)), mix(0.012, 0.024, bit).add(chosen.mul(read).mul(0.02)), light.mul(u.show).mul(smoothstep(0.3, 1, length(q))));
      // What was read climbs its string.
      If(cell.lessThan(1), () => {
        const age = front.negate().div(9).toConst(), y = page.mul(PITCH).negate().add(age.mul(4.5)).toConst();
        If(front.lessThan(0).and(y.lessThan(0)), () => {
          const s = this.near(vec3(p.x, y, p.z)).toConst();
          streaks.paint(s, s.sub(vec3(0, 0.45, 0)), 0.02, vec3(ONE.r, ONE.g, ONE.b).mul(12).mul(u.show).mul(exp(age.mul(-1.2))));
        });
      });
    })().compute(count).setName('voyage library'));
  }

  protected override update({ slow }: View): void {
    const sweep = ((slow * 9) % 46) - 20;
    this.hang(this.reader, Math.min(13, Math.max(-13, sweep)), -2.4, 0, ONE, 130 * Math.max(0, 1 - Math.abs(sweep) / 20));
  }
}
