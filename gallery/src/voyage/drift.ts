import * as THREE from 'three/webgpu';
import { LAMPS, type LampTable } from '../render/lamps';
import { smoke } from '../render/smoke';
import { type N, T } from '../render/tsl';
import type { Streaks } from '../sim/streaks';
import type { Cell } from './cell';
import { GLOW } from './lights';
import type { VoyagePilot } from './pilot';
import { RAYS, type Room } from './room';
import { newSpot, type Route } from './route';
import { random3 } from './wonders/base';

const {
  Fn, If, Loop, cos, exp, float, floor, fract, hash, instanceIndex, int, length, max, min, mix, mod, normalize, sin, smoothstep, sqrt, uniform, uniformArray, vec3, vec4,
} = T;

/** Half the edge of the box of dust around you, body lengths, and how far ahead of you its middle lies. */
const BOX = 8, FRONT = 0.62;
/** The stretch of the way on which the stream is drawn: behind you, ahead of you, and the distance of its nodes. */
const BEHIND = 5, SPAN = 40, GAP = 0.5, NODES = SPAN / GAP + 1;
const PER = 4 + RAYS / 4;
/** Most light that a speck of dust can take. */
const BRIGHTEST = 3;
/** Seconds that a sparkle of the guiding light lives, and how many places of the light are remembered for it. */
const LIFE = 1.7, PAST = 34;

const vectors = (n: number): THREE.Vector4[] => Array.from({ length: n }, () => new THREE.Vector4());

/**
 * What fills the air of the voyage: dust that lights up in the beams, the stream that runs through the
 * machine and takes you along, the guiding light with its tail of sparkles, and the lanterns.
 */
export class Drift {
  readonly dust: N;
  readonly stream: N;
  readonly tail: N;
  readonly bodies: N;
  private readonly nodes = vectors(NODES * PER);
  private readonly past = vectors(PAST);
  private readonly trail: THREE.Vector3[] = [];
  private since = 0;
  /** some of the dust has never been anywhere yet */
  private unborn = false;
  private readonly spot = newSpot();
  private readonly v = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly u = {
    dt: uniform(0), time: uniform(0), reset: uniform(1), ahead: uniform(new THREE.Vector3()), dust: uniform(1), fog: uniform(0.03), ambient: uniform(new THREE.Vector3()),
    base: uniform(0), travel: uniform(0), stream: uniform(1), born: uniform(0), spark: uniform(new THREE.Vector3()), size: uniform(1),
  };

  constructor(private readonly streaks: Streaks, private readonly cell: Cell, private readonly lamps: LampTable, most: { dust: number; stream: number }) {
    this.dust = this.dustNode(most.dust);
    this.stream = this.streamNode(most.stream);
    this.tail = this.tailNode(700);
    this.bodies = this.bodiesNode();
  }

  /** Light of all lamps on a speck of dust, and what little there is without them. Next to a lamp there is a limit, or a few specks there would look like popcorn. */
  private lit(p: N): N {
    const { lamps } = this, sum = vec3(this.u.ambient).toVar();
    Loop(lamps.count, ({ i }: { i: N }) => { sum.addAssign(lamps.at(i, p).light); });
    return sum.div(max(sum.x, max(sum.y, sum.z)).div(BRIGHTEST).max(1));
  }

  private dustNode(count: number): N {
    const { u, cell, streaks } = this, state = T.instancedArray(count, 'vec4');
    return Fn(() => {
      const i = float(instanceIndex).toConst(), m = state.element(instanceIndex), r = random3(i).toConst();
      const age = m.w.add(u.dt.div(r.x.mul(5).add(3))).toVar(), p = m.xyz.sub(cell.uShift).div(cell.uZoom).toVar();
      const fresh = u.reset.greaterThan(0.5).or(age.greaterThan(1));
      If(fresh, () => {
        const q = random3(i.add(floor(u.time.mul(60)).mod(9973).mul(61))).toConst();
        p.assign(q.sub(0.5).mul(2 * BOX));
        age.assign(u.reset.greaterThan(0.5).select(r.y, 0));
      });
      // What leaves the box on one side comes back on the other.
      const middle = u.ahead.mul(BOX * FRONT);
      p.assign(mod(p.sub(middle).add(BOX), 2 * BOX).sub(BOX).add(middle));
      const was = p.mul(cell.uZoom).add(cell.uShift).toConst();
      const swirl = sin(p.yzx.mul(0.7).add(r.mul(6.28)).add(u.time.mul(0.6))).mul(u.dt).mul(0.07);
      p.addAssign(swirl);
      m.assign(vec4(p, age));
      const away = length(p).toConst(), fade = smoothstep(0, 0.2, age).mul(smoothstep(1, 0.75, age)).mul(smoothstep(0.35, 1.3, away)).mul(smoothstep(BOX * 1.6, BOX * 0.9, away));
      If(fade.greaterThan(0.01), () => {
        const light = this.lit(p).mul(fade).mul(exp(away.mul(u.fog).negate())).mul(u.dust).mul(r.z.mul(r.z).mul(1.6).add(0.25));
        streaks.paint(p, p.add(was.sub(p).mul(0.55)), r.y.mul(r.y).mul(0.0075).add(0.0028), light);
      });
    })().compute(count).setName('voyage dust');
  }

  private streamNode(count: number): N {
    const { u, streaks } = this, table: N = uniformArray(this.nodes, 'vec4');
    const at = (n: N, k: number): N => table.element(n.mul(PER).add(k));
    return Fn(() => {
      const i = float(instanceIndex).toConst(), a = random3(i.add(3)).toConst(), b = random3(i.add(30011)).toConst();
      // Everything has its own pace, and all of it stays where it is when you do.
      const pace = mix(0.75, 1.3, b.x).toConst(), place = a.x.mul(SPAN * 7).add(u.travel.mul(pace)).toConst();
      const rel = mod(place.sub(u.base), SPAN).toConst(), x = rel.div(GAP).min(NODES - 1.001).toConst(), n = int(floor(x)).toConst(), f = fract(x).toConst();
      const here = at(n, 0).toConst(), next = at(n.add(1), 0).toConst(), ratio = mix(here.w, next.w, f).toConst();
      const turn = a.y.mul(Math.PI * 2).add(sin(u.time.mul(0.35).add(b.y.mul(6.28))).mul(0.5)).toConst();
      const ray = turn.div(Math.PI * 2).add(1).fract().mul(RAYS).toConst(), one = int(floor(ray)).mod(int(RAYS)).toConst(), two = one.add(1).mod(int(RAYS)).toConst();
      const reach = (k: N): N => table.element(n.mul(PER).add(int(4)).add(k.div(int(4)))).element(k.mod(int(4)));
      const room = mix(reach(one), reach(two), fract(ray)).min(4.5).toConst();
      const out = mix(0.42, 1.02, sqrt(b.z)).mul(room).add(0.12).mul(ratio).toConst();
      const side = mix(at(n, 1).xyz, at(n.add(1), 1).xyz, f).mul(cos(turn)).add(mix(at(n, 2).xyz, at(n.add(1), 2).xyz, f).mul(sin(turn))).toConst();
      const p = mix(here.xyz, next.xyz, f).add(side.mul(out)).toConst(), way = normalize(next.xyz.sub(here.xyz)).toConst();
      const away = length(p).toConst(), big = b.y.pow(6).toConst();
      // It comes in schools, not evenly.
      const school = smoothstep(0.42, 0.72, smoke(vec3(place.sub(u.travel.mul(0.9)).div(23), turn.mul(0.12), u.time.mul(0.01)))).mul(0.94).add(0.06);
      const ends = smoothstep(0, 4, rel).mul(smoothstep(SPAN, SPAN * 0.6, rel)).mul(smoothstep(0.35, 1.2, away.div(ratio)));
      const light = at(n, 3).xyz.mul(at(n, 1).w).mul(ends).mul(school).mul(u.stream).mul(mix(0.35, 1.6, a.z.pow(3))).mul(exp(away.mul(u.fog).mul(-0.7)));
      // Most are sparks; a few are as round and slow as the cells in a vein.
      const round = b.y.greaterThan(0.93).select(1, 0).toConst();
      streaks.paint(p, p.sub(way.mul(ratio).mul(mix(0.03, 0.2, a.z).mul(round.oneMinus()).add(0.03))), mix(mix(0.006, 0.016, big), 0.026, round).mul(ratio), light.mul(mix(1, 1.6, round)));
    })().compute(count).setName('voyage stream');
  }

  /** Sparkles stay behind where the light has passed. */
  private tailNode(count: number): N {
    const { u, streaks } = this, past: N = uniformArray(this.past, 'vec4');
    return Fn(() => {
      const i = float(instanceIndex).toConst(), r = random3(i.add(5)).sub(0.5).toConst(), h = hash(i.add(911)).toConst();
      const age = fract(u.time.div(LIFE).add(h)).toConst(), x = age.mul(LIFE).sub(u.born).div(LIFE / (PAST - 2)).add(1).clamp(0, PAST - 1.001).toConst(), n = int(floor(x)).toConst();
      const a = past.element(n).toConst(), b = past.element(n.add(1)).toConst();
      const loose = r.mul(age.mul(0.9).add(0.05)).add(vec3(0, age.mul(age).mul(-0.18), 0)).mul(u.size);
      const p = mix(a.xyz, b.xyz, fract(x)).add(loose).toConst();
      const glint = sin(u.time.mul(19).add(h.mul(40))).mul(0.5).add(0.5);
      const light = u.spark.mul(age.oneMinus().pow(2)).mul(glint.mul(0.8).add(0.2)).mul(smoothstep(0.4, 1.4, length(p)));
      If(a.w.mul(b.w).greaterThan(0.5), () => { streaks.paint(p, p.add(r.mul(0.03)), mix(0.012, 0.004, age).mul(u.size), light); });
    })().compute(count).setName('voyage tail');
  }

  /** Every lamp that is a ball of light has a body. */
  private bodiesNode(): N {
    const { lamps, streaks } = this;
    return Fn(() => {
      const place = lamps.rows.place.element(instanceIndex), shine = lamps.rows.shine.element(instanceIndex), aim = lamps.rows.aim.element(instanceIndex);
      If(int(instanceIndex).lessThan(lamps.count).and(aim.w.lessThan(-1)).and(aim.x.greaterThan(0)), () => {
        const p = place.xyz, light = shine.xyz.div(shine.w.mul(shine.w));
        const colour = light.div(max(light.x, max(light.y, light.z)).max(1e-4)), strength = light.x.add(light.y).add(light.z);
        streaks.paint(p, p, shine.w.mul(0.13), colour.mul(min(strength.mul(0.06), 14)).mul(smoothstep(0.25, 1, length(p))));
      });
    })().compute(LAMPS).setName('voyage lanterns');
  }

  setQuality(dust: number, stream: number): void {
    if (dust > this.dust.count) this.unborn = true;
    this.dust.count = dust;
    this.stream.count = stream;
  }

  /** Once per frame, after the camera is in place. */
  update(dt: number, time: number, route: Route, room: Room, pilot: VoyagePilot, spark: THREE.Vector3, sparkSize: number, air: { density: number; tint: THREE.Color }): N[] {
    const { u, cell, nodes, spot, v, past, trail, tint } = this;
    u.dt.value = dt;
    u.time.value = time % 3600;
    u.reset.value = cell.jumped || this.unborn ? 1 : 0;
    this.unborn = false;
    u.ahead.value.set(0, 0, -1).applyQuaternion(this.facing);
    u.fog.value = air.density;
    u.ambient.value.set(air.tint.r, air.tint.g, air.tint.b).multiplyScalar(2);

    // The stream: the way from a little behind you to far ahead, as this cell sees it.
    const from = Math.floor((pilot.u - BEHIND) / GAP) * GAP;
    u.base.value = from;
    u.travel.value += dt * 1.25 * GLOW[route.leg(pilot.u)].flow;
    for (let i = 0; i < NODES; i++) {
      const at = from + i * GAP, s = route.sample(at, spot), o = i * PER, look = GLOW[route.leg(s.u)], ratio = s.size / cell.size;
      const inside = at >= 0 && at <= route.length ? 1 : 0;
      cell.toCell(s.at, v);
      if (!inside) v.addScaledVector(s.ahead, (at - s.u) * ratio);
      nodes[o]!.set(v.x, v.y, v.z, ratio);
      nodes[o + 1]!.set(s.right.x, s.right.y, s.right.z, look.stream * inside);
      nodes[o + 2]!.set(s.up.x, s.up.y, s.up.z, 0);
      tint.set(look.streamColor);
      nodes[o + 3]!.set(tint.r, tint.g, tint.b, 0);
      for (let k = 0; k < RAYS; k++) nodes[o + 4 + (k >> 2)]!.setComponent(k & 3, room.limit(s.u, (k / RAYS) * 2 * Math.PI));
    }

    // The tail: where the light was, newest first.
    if (cell.jumped) trail.length = 0;
    this.since += dt;
    const every = LIFE / (PAST - 2);
    while (this.since >= every || !trail.length) {
      trail.unshift(spark.clone());
      this.since = trail.length === 1 ? 0 : this.since - every;
    }
    trail.length = Math.min(trail.length, PAST - 1);
    cell.toCell(spark, v);
    past[0]!.set(v.x, v.y, v.z, 1);
    for (let i = 1; i < PAST; i++) {
      const p = trail[i - 1];
      if (p) cell.toCell(p, v);
      past[i]!.set(v.x, v.y, v.z, p ? 1 : 0);
    }
    u.born.value = this.since;
    u.size.value = sparkSize / cell.size;
    return [this.dust, this.stream, this.tail, this.bodies];
  }

  /** where the camera looks; kept up to date by the stage */
  readonly facing = new THREE.Quaternion();

  /** how bright each of them is */
  set(dust: number, stream: number, spark: THREE.Color, strength: number): void {
    this.u.dust.value = dust;
    this.u.stream.value = stream;
    this.u.spark.value.set(spark.r, spark.g, spark.b).multiplyScalar(strength);
  }
}
