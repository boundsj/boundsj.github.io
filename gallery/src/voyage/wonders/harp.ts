import { Color, Vector3, Vector4 } from 'three/webgpu';
import { MM } from '../../data/layout';
import { type N, T } from '../../render/tsl';
import { GAP } from '../keys';
import { Effect, type Painter, type View } from './base';

const { Fn, If, exp, float, floor, fract, instanceIndex, int, length, mix, sin, smoothstep, uniformArray, vec3 } = T;

/** Distance of two fins, how many there are, and where their front edges are: from bottom to top, millimetres round the origin. */
const APART = 1.91, FINS = 69, LOW = -14.5, HIGH = 15.5;
/** Pieces that a string is drawn in, and strings drawn to either side of you. */
const PIECES = 46, SIDE = 20;
const DARK = new Color('#5f4bff'), MIDDLE = new Color('#ff5fb0'), BRIGHT = new Color('#ffc861');
/** The last string that you pass on the way in. */
const REACH = 30;
/** Between the two fins that you fly into: lines of light on both of them, millimetres apart, how far you see them, and how long the fins are. */
const LINES = 27, ABOVE = 0.6, LINE = 44, AHEAD = 46, DEEP = 70;

/** The edges of the cooling fins are strung like a harp, and the light that flies ahead of you plays it. */
export class Harp extends Effect {
  private readonly glow = this.lamp('#ffd27a');
  /** seconds since each string was plucked, four to a row */
  private readonly rows = Array.from({ length: Math.ceil(FINS / 4) }, () => new Vector4(99, 99, 99, 99));
  private readonly table: N = uniformArray(this.rows, 'vec4');
  private readonly first: N = T.uniform(0);
  private last = Number.NaN;
  /** what to do when string n of FINS sounds, 0 = the one at the left wall */
  onPluck: (n: number, share: number) => void = () => {};

  constructor(streaks: Painter, from: number, to: number) {
    super(from, to, new Vector3(GAP - APART / 2, 66.3, -20.35), 8);
    const { u, table, first } = this;
    this.nodes.push(Fn(() => {
      // Every piece is drawn in both directions: a streak fades towards its tail, a string does not.
      const i = int(instanceIndex).toConst(), back = float(i.mod(int(2))).toConst(), piece = float(i.div(int(2)).mod(int(PIECES))).toConst(), n = i.div(int(2 * PIECES)).add(int(first)).toConst();
      If(n.greaterThanEqual(int(0)).and(n.lessThan(int(FINS))), () => {
        const age = table.element(n.div(int(4))).element(n.mod(int(4))).toConst(), loud = age.mul(-1.05).exp().toConst(), share = float(n).div(FINS).toConst();
        const at = (k: N): N => {
          const y = k.div(PIECES).toConst(), tone = mix(34, 20, share);
          const swing = sin(y.mul(Math.PI)).mul(sin(u.time.mul(tone))).add(sin(y.mul(Math.PI * 3)).mul(sin(u.time.mul(tone.mul(1.7)))).mul(0.4)).mul(loud).mul(0.32);
          return vec3(float(n).mul(APART).add(swing), mix(LOW, HIGH, y), swing.abs().mul(0.4));
        };
        const p = this.near(at(piece.add(back.oneMinus()))).toConst(), q = this.near(at(piece.add(back))).toConst();
        const hue = float(n).div(REACH).clamp(0, 1).toConst(), rgb = (c: Color): N => vec3(c.r, c.g, c.b);
        const colour = mix(mix(rgb(DARK), rgb(MIDDLE), smoothstep(0, 0.55, hue)), rgb(BRIGHT), smoothstep(0.45, 1, hue));
        // A wave of light runs from where you touched it to both ends.
        const y = piece.div(PIECES).sub(0.5).abs().mul(2), run = smoothstep(0.24, 0, y.sub(age.mul(1.9)).abs());
        streaks.paint(p, q, loud.mul(0.016).add(0.01), colour.mul(loud.mul(6).add(run.mul(8)).add(0.28)).mul(u.show).mul(smoothstep(0.3, 1, length(p))));
      });
    })().compute(2 * PIECES * (2 * SIDE + 1)).setName('voyage harp'));
    this.nodes.push(Fn(() => {
      // What you have played runs on ahead of you, as arrows of light along both walls, to the way out.
      const i = int(instanceIndex).toConst(), back = i.mod(int(2)).equal(int(1)).toConst(), side = float(i.div(int(2)).mod(int(2))).mul(2).sub(1).toConst();
      const piece = float(i.div(int(4)).mod(int(LINE))).toConst(), row = float(i.div(int(4 * LINE))).sub((LINES - 1) / 2).toConst();
      const step = AHEAD / LINE, z = floor(u.eye.z.div(step)).sub(piece).add(2).mul(step).toConst();
      If(z.lessThan(-0.6).and(z.greaterThan(-DEEP)).and(u.eye.z.lessThan(4)), () => {
        const x = side.mul(0.745).add(APART / 2), at = (w: N): N => this.near(vec3(x, row.mul(ABOVE), w)), p = at(z).toConst(), q = at(z.sub(step)).toConst();
        const run = z.negate().add(row.abs().mul(0.85)).sub(u.time.mul(46)).div(23), wave = fract(run).pow(5), quiet = exp(row.abs().mul(-0.1));
        const share = z.negate().div(DEEP).toConst(), rgb = (c: Color): N => vec3(c.r, c.g, c.b);
        const colour = mix(mix(rgb(DARK), rgb(MIDDLE), smoothstep(0, 0.5, share)), rgb(BRIGHT), smoothstep(0.4, 1, share));
        const seen = smoothstep(0.5, 2.2, length(p)).mul(exp(length(p).mul(-0.022))).mul(smoothstep(-DEEP, -DEEP + 6, z));
        streaks.paint(back.select(p, q), back.select(q, p), 0.012, colour.mul(wave.mul(2.6).add(0.2)).mul(quiet).mul(seen).mul(u.show));
      });
    })().compute(4 * LINE * LINES).setName('voyage arrows'));
  }

  protected override update({ dt, cell, spark }: View): void {
    const x = (spark.x / MM - this.origin.x) / APART, z = spark.z / MM, here = (cell.pos.x / MM - this.origin.x) / APART;
    for (const r of this.rows) r.addScalar(dt);
    this.first.value = Math.round(here) - SIDE;
    const before = this.last;
    this.last = x;
    let newest = Infinity;
    if (z > this.origin.z && !cell.jumped && Number.isFinite(before) && Math.abs(x - before) < 6) {
      for (let n = Math.ceil(Math.min(x, before)); n <= Math.floor(Math.max(x, before)); n++) {
        if (n < 0 || n >= FINS || n === before) continue;
        this.rows[n >> 2]!.setComponent(n & 3, 0);
        this.onPluck(n, n / FINS);
      }
    }
    for (const r of this.rows) newest = Math.min(newest, r.x, r.y, r.z, r.w);
    this.hang(this.glow, x * APART, 0, 1.8, BRIGHT, 90 * Math.exp(-newest * 3));
  }
}
