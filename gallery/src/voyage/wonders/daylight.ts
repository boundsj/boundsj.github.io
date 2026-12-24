import { Color, Vector3, Vector4 } from 'three/webgpu';
import { MM } from '../../data/layout';
import { smoothstep } from '../../flight/sdf';
import { type N, T } from '../../render/tsl';
import type { LegId } from '../keys';
import type { Route } from '../route';
import { Effect, type Painter, random3, type View } from './base';

const { Fn, If, float, floor, fract, hash, instanceIndex, int, length, mix, sin, smoothstep: fade, uniform, uniformArray, vec3 } = T;

/** Millimetres between two points of the thread, and how many strands it has. */
const STEP = 1.2, STRANDS = 3;
/** Lights that run along it, and seconds that it takes to draw itself. */
const RUNNERS = 1400, DRAWING = 9;
/** Seconds that the guiding light then takes for the whole way, again and again, and how big it is out there, metres. */
const LAP = 26, GUIDE = 7e-3;
const COLOURS: Partial<Record<LegId, string>> = {
  approach: '#7fc4ff', supply: '#ffb040', gallery: '#ffc85a', storage: '#ff8a3c', board: '#3fd8ff', city: '#a78bff', copper: '#ff5fa0', artery: '#ff6a3c', wheel: '#4fc3ff', fins: '#c9a0ff', out: '#9fd0ff',
};

/** Looking back at the closed machine, you see the way that you have come, right through the metal. */
export class Daylight extends Effect {
  /** where each of the places given lies along the thread, 0..1, and in metres */
  readonly marks: { at: Vector3; share: number }[];
  /** 0..1, how much of the thread is drawn, and how many of the places it has reached */
  drawn = 0;
  reached = 0;
  /** where the guiding light flies meanwhile, metres */
  readonly guide = { at: new Vector3(), size: GUIDE };
  private clock = 0;
  private readonly total: number;
  private readonly points: readonly number[];
  private readonly head: N = uniform(0);

  constructor(streaks: Painter, route: Route, places: readonly number[]) {
    super(route.bend('out', 2), route.length + 99, new Vector3(0, 48, 0), 6);
    const { u, head } = this, at = new Vector3(), last = new Vector3(1e6, 0, 0), points: number[] = [], colours: number[] = [], shares: number[] = [];
    const tint = new Color(), from = route.bend('approach', 1), to = route.bend('out', 3);
    let next = 0;
    for (let w = from; w <= to; w += 0.2) {
      while (next < places.length && places[next]! <= w) shares[next++] = points.length / 4;
      route.point(w, at);
      at.divideScalar(MM).sub(this.origin as Vector3);
      if (at.distanceTo(last) < STEP) continue;
      last.copy(at);
      points.push(at.x, at.y, at.z, 1);
      tint.set(COLOURS[route.leg(w)] ?? COLOURS.city!);
      colours.push(tint.r, tint.g, tint.b, 1);
    }
    const count = points.length / 4;
    this.marks = places.map((w, i) => {
      route.point(w, at);
      return { at: at.clone(), share: (shares[i] ?? count) / count };
    });
    const place: N = T.instancedArray(new Float32Array(points), 'vec4'), colour: N = T.instancedArray(new Float32Array(colours), 'vec4');
    // One place further along, and a little to the side of it, so that the strands wind round each other.
    const on = (n: N, strand: N): N => place.element(n).xyz.add(sin(vec3(float(n).mul(0.23), float(n).mul(0.19).add(2), float(n).mul(0.21).add(4)).add(strand.mul(2.1)).add(u.time.mul(0.5))).mul(0.55));
    const seen = (p: N): N => fade(1.2, 3.5, length(p));

    this.nodes.push(Fn(() => {
      const i = int(instanceIndex).toConst(), back = i.mod(int(2)).equal(int(1)).toConst(), strand = float(i.div(int(2)).mod(int(STRANDS))).toConst(), n = i.div(int(2 * STRANDS)).toConst();
      const passed = head.sub(float(n)).toConst();
      If(passed.greaterThan(0), () => {
        const a = this.near(on(n, strand)).toConst(), b = this.near(on(n.add(1), strand)).toConst();
        const fresh = passed.mul(-0.03).exp(), wave = sin(float(n).mul(0.045).sub(u.time.mul(1.6))).mul(0.5).add(0.5).pow(6);
        const light = mix(colour.element(n).xyz, vec3(1), fresh.mul(0.7)).mul(fresh.mul(9).add(wave.mul(1.6)).add(mix(1.5, 0.6, strand.div(STRANDS)))).mul(u.show).mul(seen(a));
        streaks.paint(back.select(a, b), back.select(b, a), float(-0.16).div(u.unit), light);
      });
    })().compute((count - 1) * STRANDS * 2).setName('voyage thread'));

    this.nodes.push(Fn(() => {
      const i = float(instanceIndex).toConst(), r = random3(i.add(77)).toConst();
      const x = fract(r.x.add(u.time.mul(mix(0.012, 0.03, r.y)))).mul(count - 3).toConst(), n = int(floor(x)).toConst();
      If(x.lessThan(head), () => {
        const swerve = r.sub(0.5).mul(1.6), p = this.near(mix(place.element(n).xyz, place.element(n.add(1)).xyz, fract(x)).add(swerve)).toConst(), q = this.near(place.element(n.add(2)).xyz.add(swerve)).toConst();
        const light = mix(colour.element(n).xyz, vec3(1), 0.35).mul(r.z.pow(4).mul(10).add(0.8)).mul(u.show).mul(seen(p));
        streaks.paint(mix(p, q, 0.9), p, r.z.pow(3).mul(-0.22).sub(0.07).div(u.unit), light);
      });
    })().compute(RUNNERS).setName('voyage runners'));

    // Every wonder on the way is a star, and flares up when the thread gets there.
    const stars: N = uniformArray(this.marks.map(({ at: p, share }) => {
      const m = p.clone().divideScalar(MM).sub(this.origin as Vector3);
      return new Vector4(m.x, m.y, m.z, share * count);
    }), 'vec4');
    this.nodes.push(Fn(() => {
      const star = stars.element(instanceIndex).toConst(), age = head.sub(star.w).toConst();
      If(age.greaterThan(0), () => {
        const p = this.near(star.xyz).toConst(), flare = age.mul(-0.02).exp(), beat = sin(u.time.mul(1.3).add(hash(instanceIndex).mul(6))).mul(0.25).add(1);
        streaks.paint(p, p, flare.mul(-2.4).sub(1.1).div(u.unit), vec3(1, 0.86, 0.66).mul(flare.mul(14).add(beat.mul(4))).mul(u.show));
      });
    })().compute(this.marks.length).setName('voyage stars'));
    this.total = count;
    this.points = points;
  }

  override tick(view: View): boolean {
    // Whoever comes back sees it drawn again.
    if (view.cell.jumped) this.clock = this.drawn = this.reached = 0;
    return super.tick(view);
  }

  protected override update({ dt }: View): void {
    // It begins once you are far enough away to see all of it.
    this.clock += dt * smoothstep(0.4, 1, this.strength);
    const t = Math.min(1, this.clock / DRAWING);
    this.drawn = t * t * (3 - 2 * t);
    this.head.value = this.drawn * (this.total + 80);
    this.reached = this.marks.filter((m) => this.head.value > m.share * this.total).length;
    const { points, total, guide } = this, x = Math.min(total - 1.001, (t < 1 ? this.drawn : ((this.clock - DRAWING) / LAP) % 1) * total), i = Math.floor(x) * 4, f = x % 1;
    const between = (k: number): number => points[i + k]! + (points[i + 4 + k]! - points[i + k]!) * f;
    guide.at.set(between(0), between(1), between(2)).add(this.origin as Vector3).multiplyScalar(MM);
  }
}
