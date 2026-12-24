import * as THREE from 'three/webgpu';
import type { Quality } from '../core/quality';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { BUS } from '../data/palette';
import solids from '../data/solids.json';
import { type N, T } from '../render/tsl';
import { blendEmissive } from './streaks';

const {
  Fn, If, Return, abs, atomicAdd, atomicStore, cameraNear, cameraProjectionMatrix, clamp, cos, exp, float, floor, fract, hash, instanceIndex, int,
  length, max, min, mix, modelViewMatrix, positionGeometry, pow, round, screenSize, select, sin, smoothstep, sqrt, storage, uint, uniform, varying,
  vec2, vec3, vec4,
} = T;

// Everything below is worked out in millimetres in the machine's own axes and only turned into the
// stage's centimetres when a thread is written.

const { grille, intake, fins, blower, housing } = solids;
const PITCH = (fins.x[1]! - fins.x[0]!) / (fins.count - 1);
const GAPS = fins.count - 1;
/** half the width of the air between two fins that threads may use */
const CLEAR = (PITCH - fins.thickness) / 2 - 0.2;
const FIN_FRONT = fins.z[1]!, FIN_REAR = fins.z[0]!;
/** The lowest three rows of the grille face the rubber lip under the fins, not the fins. */
const ROWS = grille.rows - 3;
const COLUMNS = grille.half * 2 + 1;

const ease = (x: number, a: number, b: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- guides: the way from the foot to the fins, prepared once on the CPU

const SECTIONS = 64;
const DEG = Math.PI / 180;
/** A tube of air: a and b, both -1..1, pick a line in its cross-section, t runs along it from 0 to 1. */
type Tube = (a: number, b: number, t: number) => THREE.Vector3;
type Triple = readonly [number, number, number];
/** centre, then half the width and half the thickness of the tube there */
type Ring = readonly [centre: Triple, wide: Triple, thick: Triple];

/** Quadratic B-spline weights at x, for three neighbours around the nearest knot. Never overshoots. */
function knots(x: number, last: number): [number, number][] {
  const i = Math.round(x), f = x - i + 0.5;
  const at = (k: number): number => Math.min(last, Math.max(0, k));
  return [[at(i - 1), (1 - f) ** 2 / 2], [at(i), 0.75 - (f - 0.5) ** 2], [at(i + 1), f ** 2 / 2]];
}

const loft = (rings: readonly Ring[]): Tube => (a, b, t) => {
  const p = new THREE.Vector3(), last = rings.length - 1;
  for (const [k, w] of knots(t * last, last)) {
    const [c, u, v] = rings[k]!;
    p.x += w * (c[0] + a * u[0] + b * v[0]);
    p.y += w * (c[1] + a * u[1] + b * v[1]);
    p.z += w * (c[2] + a * u[2] + b * v[2]);
  }
  return p;
};

/** Up past the side of the logic board and the blower, over its top and in towards the axis. */
function sideTube(side: number, z: number, half: number): Tube {
  const { axis } = blower, x0 = Math.sqrt(78.9 ** 2 - z * z), slope = z / 78.9, across = x0 / 78.9;
  const upright = (x: number, y: number, thick: number): Ring => [[side * x, y, z], [0, 0, half], [side * thick, 0, 0]];
  const turn: Triple = [-side * slope * half, 0, across * half], out: Triple = [side * across * 0.9, 0, slope * 0.9];
  const near = z + (axis[1]! - z) * 0.35, nearer = z + (axis[1]! - z) * 0.7;
  return loft([
    [[side * x0, 9.4, z], turn, out], [[side * x0, 13, z], turn, out],
    upright(Math.max(83.5, x0), 21, 1.6), upright(87.8, 30, 1.8), upright(90, 38, 2.8), upright(90.3, 46, 2.8),
    upright(91, 60, 2.4), upright(91, 78, 2.4),
    [[side * 89.6, 87.6, z], [0, 0, half], [side * 1.8, 1.8, 0]],
    [[side * 80, 88.2, near], [0, 0, half * 0.7], [0, 2.5, 0]],
    [[side * 70, 88.2, nearer], [0, 0, half * 0.4], [0, 2.5, 0]],
  ]);
}

/** Up in front of the blowers. Some goes over the top, some turns in under them. */
function frontTube(x: number, half: number, over: boolean): Tube {
  const wide: Triple = [half, 0, 0], side = Math.sign(x), goal = side * blower.axis[0]!;
  const zFoot = Math.min(77.8, Math.sqrt(85 ** 2 - x * x));
  const start: Ring[] = [
    [[x, 9.3, zFoot], wide, [0, 0, 0.8]], [[x, 13, zFoot + 0.4], wide, [0, 0, 1]], [[x, 22, 83.5], wide, [0, 0, 2.4]],
    [[x, 32, 85], wide, [0, 0, 5]],
  ];
  const upper: Ring[] = [
    [[x, 44, 86.5], wide, [0, 0, 5]], [[x, 56, 88], wide, [0, 0, 3.6]], [[x, 78, 88], wide, [0, 0, 3.4]],
    [[x, 87.6, 86.5], wide, [0, 1.8, 1.8]], [[x + (goal - x) * 0.3, 88.2, 76], wide, [0, 2.5, 0]], [[x + (goal - x) * 0.6, 88.2, 64], wide, [0, 2.5, 0]],
  ];
  const lower: Ring[] = [
    [[x, 41, 83], wide, [0, 0, 5]], [[x, 47.7, 78], wide, [0, 1.6, 1.6]],
    [[x + (goal - x) * 0.3, 47.7, 68], wide, [0, 2, 0]], [[x + (goal - x) * 0.6, 47.7, 58], wide, [0, 2, 0]],
  ];
  return loft([...start, ...(over ? upper : lower)]);
}

/** Between the logic board and the heat sink plate, then up through one of the plate's windows. */
function windowTube(from: number, x: number, z: number, half: number): Tube {
  const wide: Triple = [half, 0, 0], zFoot = Math.min(77.8, Math.sqrt(85 ** 2 - from * from));
  return loft([
    [[from, 9.3, zFoot], wide, [0, 0, 0.8]], [[from, 13, zFoot + 0.4], wide, [0, 0, 1]], [[from, 22, 83.5], wide, [0, 0, 1.6]],
    [[from, 33, 83.5], wide, [0, 0, 1.6]], [[from, 38.65, 82], wide, [0, 0.4, 0.4]], [[(from + x) / 2, 38.65, 74], wide, [0, 0.5, 0]],
    [[x, 38.65, 65], wide, [0, 0.5, 0]], [[x, 38.9, z + 2], wide, [0, 0.5, 0.5]], [[x, 43, z], wide, [0, 0, 2]],
    [[x, 47.6, z - 1.5], wide, [0, 1.6, 1.6]], [[x, 47.7, z - 9], wide, [0, 2, 0]],
  ]);
}

/**
 * One slice of a blower. Air turns in from the gap above or below, winds into the eye, is thrown
 * out through the blades at the angle exit, and follows the scroll to the outlet. Angles run the
 * way the impeller turns, from the front past the middle of the machine. Air that leaves the
 * blades before 450 degrees goes round the scroll; the rest is thrown almost straight at the fins.
 */
function blowerTube(side: number, top: boolean, exit: number, half: number, round: boolean): Tube {
  const { axis, impeller, y } = blower, R = impeller.radius + 0.5, OUT = axis[1]! - blower.z[0]!;
  const START = 215 * DEG, TURN = 450 * DEG, END = 575 * DEG;
  return (a, b, t) => {
    const out = exit + a * half, face = top ? y[1]! : y[0]!, inward = top ? -1 : 1;
    const gap = top ? 88.2 - 2.5 * b : 47.7 + 2 * b, eye = 19 + 1.8 * b;
    const blade = top ? 74.5 + 5 * b : 61.5 - 5 * b, leave = top ? 75.4 + 7 * b : 60.2 - 7 * b;
    let r = 0, angle = out, h = 0, x = 0, z = 0;
    if (t < 0.5) {
      const path = [[38, gap], [33, gap], [eye + 3.5, gap], [eye, face + inward * 1.5], [eye, (face + blade) / 2], [eye + 1.5, blade], [24, blade], [R, blade]] as const;
      const w = t * 2, last = path.length - 1;
      for (const [k, weight] of knots(w * last, last)) { r += path[k]![0] * weight; h += path[k]![1] * weight; }
      angle = out - 190 * DEG * (1 - w) ** 1.6;
      x = r * Math.sin(angle);
      z = r * Math.cos(angle);
    } else {
      const w = t * 2 - 1, settle = Math.min(1, w * 1.6);
      h = blade + (leave - blade) * settle * settle * (3 - 2 * settle);
      if (round) {
        const xOut = 28 + (18 * (TURN - out)) / (TURN - START);
        const arc = 31 * (TURN - out), s = w * (arc + OUT);
        if (s < arc) {
          angle = out + s / 31;
          r = R + (xOut - R) * (s / arc) ** 0.8;
          x = r * Math.sin(angle);
          z = r * Math.cos(angle);
        } else {
          x = xOut;
          z = arc - s;
        }
      } else {
        // The outermost lines squeeze past the tongue before they may spread to the full width.
        const q = (out - TURN) / (END - TURN), sx = Math.sin(out), sz = Math.cos(out);
        const p1x = R * sx + 7 * (0.55 * sz + 0.85 * sx), p1z = R * sz + 7 * (-0.55 * sx + 0.85 * sz);
        const p2x = 28 - 43 * q, p3x = 28 - 63 * q, v = 1 - w;
        x = v ** 3 * R * sx + 3 * v * v * w * p1x + 3 * v * w * w * p2x + w ** 3 * p3x;
        z = v ** 3 * R * sz + 3 * v * v * w * p1z + 3 * v * w * w * -40 - w ** 3 * OUT;
      }
    }
    return new THREE.Vector3(side * (axis[0]! - x), h, axis[1]! + z);
  };
}

function tubes(): Tube[] {
  const list: Tube[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) list.push(sideTube(side, -27 + i * 15.2, 7.6));
    for (const top of [false, true]) {
      for (let i = 0; i < 10; i++) list.push(blowerTube(side, top, (226.75 + i * 23.5) * DEG, 11.75 * DEG, true));
      for (let i = 0; i < 6; i++) list.push(blowerTube(side, top, (460.4 + i * 20.83) * DEG, 10.4 * DEG, false));
    }
  }
  for (const over of [true, false]) {
    for (const x of [5, 22, 40, 60]) list.push(frontTube(x, x < 50 ? 8 : 9, over));
    list.push(frontTube(-76, 3, over));
  }
  list.push(windowTube(60, 60, 50, 9), windowTube(30, 32, 52, 9), windowTube(-76, -62, 50, 3));
  return list;
}

/** Air is lost to sight in the spinning blades: it fades down the eye and comes back in the scroll. */
function clearOfBlades(p: THREE.Vector3): number {
  const { axis, impeller, y } = blower;
  const out = Math.hypot(Math.abs(p.x) - axis[0]!, p.z - axis[1]!) - impeller.radius, deep = Math.min(p.y - y[0]!, y[1]! - p.y);
  return Math.max(ease(out, 0.8, 5), 1 - ease(deep, -2, 3));
}

/** Cuts a tube into sections that air passes at equal intervals, so threads thin out where it is fast. */
function sections(tube: Tube, to: Float32Array, offset: number): void {
  const FINE = 512, time = new Float64Array(FINE + 1), here = tube(0, 0, 0);
  for (let i = 1; i <= FINE; i++) {
    const next = tube(0, 0, i / FINE);
    time[i] = time[i - 1]! + here.distanceTo(next);
    here.copy(next);
  }
  for (let k = 0, i = 0; k < SECTIONS; k++) {
    const want = (time[FINE]! * k) / (SECTIONS - 1);
    while (i < FINE - 1 && time[i + 1]! < want) i++;
    const t = (i + (want - time[i]!) / Math.max(1e-9, time[i + 1]! - time[i]!)) / FINE;
    const u = tube(1, 0, t).sub(tube(-1, 0, t)).multiplyScalar(0.5), v = tube(0, 1, t).sub(tube(0, -1, t)).multiplyScalar(0.5);
    const c = tube(0, 0, t);
    to.set([c.x, c.y, c.z, time[FINE]!, u.x, u.y, u.z, clearOfBlades(c), v.x, v.y, v.z, 0], offset + k * 12);
  }
}

/** Plan position and outward direction of every half step along the grille, which follows the body round its corners. */
function columns(): Float32Array {
  const { half, corner: { a, n } } = housing, flat = half - a, last = grille.half * 2;
  const out = new Float32Array((last * 2 + 1) * 4);
  let angle = 0, x = 0, z = half, s = 0;
  const point = (t: number): [number, number] => {
    const r = a / (Math.sin(t) ** n + Math.cos(t) ** n) ** (1 / n);
    return [flat + r * Math.sin(t), flat + r * Math.cos(t)];
  };
  for (let k = 0; k <= last; k++) {
    const want = (k * grille.pitch) / 2;
    if (want <= flat) { x = want; s = want; } else {
      if (s < flat) { x = flat; s = flat; }
      while (s < want) {
        angle += 1e-4;
        const [nx, nz] = point(angle);
        s += Math.hypot(nx - x, nz - z);
        x = nx; z = nz;
      }
    }
    const u = Math.max(0, x - flat) / a, v = (z - flat) / a;
    const gx = u ** (n - 1), gz = v ** (n - 1), g = Math.hypot(gx, gz);
    out.set([x, -z, gx / g, -gz / g], (last + k) * 4);
    out.set([-x, -z, -gx / g, -gz / g], (last - k) * 4);
  }
  return out;
}

// ---- the stage

/** points along one thread */
const POINTS = 7;
const MOST = 300_000;
/** Threads run at whole sixteenths of the common speed, so their pattern closes when the clock wraps. */
const STEPS = 16;

interface Path {
  /** position in millimetres for a place s, 0..1, along the way */
  at: (s: N) => N;
  /** brightness, and how warm. Asked right after at() for the same place. */
  look: (s: N, p: N) => N;
  /** speed relative to the common one */
  pace: N;
  /** how much smoke this line carries, 0 where there should be none */
  strength: N;
}
interface Emitter {
  node: N;
  count: number;
  /** share of the budget, eased */
  share: number;
  /** millimetres from one end of the way to the other */
  span: number;
  travel: number;
  uCount: N; uTravel: N; uGain: N; uFar: N;
}
type EmitterId = 'jets' | 'jetsNear' | 'intake' | 'fins' | 'finsNear' | 'guides';

/**
 * The air, drawn as smoke threads in a wind tunnel. Every thread has a fixed line through the
 * machine and slides along it, so a frame depends only on the clock: a compute shader works out
 * where each one is, and nothing can drift into a wall. Four families of lines overlap where they
 * meet: under the foot, up to the blowers, between the fins, and out of the grille. Two more
 * follow the camera and fill in fine detail when you are small.
 */
export class AirStage extends Stage {
  readonly id = 'air';
  readonly frame = 'macro' as const;
  readonly presenceRange = [6e-5, 1.6e-4, 3, 9] as const;
  private ctx!: StageContext;
  private object: THREE.Mesh | null = null;
  private budget = 0;
  private live = 0;
  private started = false;
  private clock = 0;
  private reset: N;
  private readonly emitters = new Map<EmitterId, Emitter>();
  private readonly queue: N[] = [];
  private readonly cam = new THREE.Vector3();

  private readonly uCull: N = uniform(new THREE.Matrix4());
  private readonly uEye: N = uniform(new THREE.Vector3());
  private readonly uClock: N = uniform(0);
  private readonly uLength: N = uniform(1);
  private readonly uRadius: N = uniform(1);
  private readonly uWarm: N = uniform(0);
  private points: N;
  private args: N;

  async load(ctx: StageContext): Promise<void> {
    this.ctx = ctx;
    // Without compute shaders there is no air; everything else in the picture stands without it.
    if ((ctx.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend !== true) return;
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array([(POINTS - 1) * 6, 0, 0, 0, 0]), 1);
    this.args = storage(args, 'uint', 5).toAtomic();
    this.points = T.instancedArray(MOST * POINTS, 'vec4');
    this.reset = Fn(() => { atomicStore(this.args.element(1), uint(0)); })().compute(1).setName('air reset');

    const list = tubes(), table = new Float32Array(list.length * SECTIONS * 12);
    list.forEach((tube, i) => sections(tube, table, i * SECTIONS * 12));
    const guide = storage(new THREE.StorageBufferAttribute(table, 4), 'vec4', table.length / 4).toReadOnly();
    const column = columns(), hole = storage(new THREE.StorageBufferAttribute(column, 4), 'vec4', column.length / 4).toReadOnly();

    this.emitter('jets', 225, 7, (f, h) => this.jet(hole, this.anyHole(f), f, h));
    this.emitter('jetsNear', 225, 7, (f, h) => this.jet(hole, this.nearHole(f), f, h));
    this.emitter('intake', 75, 3, (f, h) => this.foot(f, h));
    this.emitter('fins', 95, 4, (f, h) => this.gap(vec4(f.mul(34).mod(GAPS), fract(f.mul(0.7548777)), fract(f.mul(0.5698403)), 1), h));
    this.emitter('finsNear', 95, 4, (f, h) => this.gap(this.nearGap(f), h));
    this.emitter('guides', 210, 9, (f, h) => this.guided(guide, list.length, f, h));
    this.object = this.mesh(args);
    this.root.add(this.object);
  }

  /** threads worked out in the current frame, before those out of view are dropped */
  override get particles(): number {
    return this.live;
  }

  override setQuality(q: Quality): void {
    this.budget = Math.min(MOST, q.airParticles);
  }

  // ---- where the lines run

  /** Every hole of the grille in turn, scattered so that a small budget still covers all of it. */
  private anyHole(f: N): N {
    const n = f.mul(1013).mod(ROWS * COLUMNS);
    return vec3(n.mod(ROWS), floor(n.div(ROWS)), 1);
  }

  /** A patch of 14 by 14 holes that moves with you: a hole leaving on one side returns, unseen, on the other. */
  private nearHole(f: N): N {
    const SIZE = 14, n = f.mod(SIZE * SIZE), cell = vec2(n.mod(SIZE), floor(n.div(SIZE)));
    const here = vec2(float(grille.top).sub(this.uEye.y).div(grille.rowPitch), this.uEye.x.div(grille.pitch).add(grille.half));
    const at = cell.add(round(here.sub(cell).div(SIZE)).mul(SIZE)), away = abs(at.sub(here)).div(SIZE);
    const inside = at.x.greaterThanEqual(0).and(at.x.lessThan(ROWS)).and(at.y.greaterThanEqual(0)).and(at.y.lessThan(COLUMNS));
    return vec3(clamp(at, vec2(0), vec2(ROWS - 1, COLUMNS - 1)), select(inside, smoothstep(0.5, 0.36, max(away.x, away.y)), 0));
  }

  /** The gaps around you, over 16 mm of their height. */
  private nearGap(f: N): N {
    const WIDE = 4, HIGH = 16, low = 48, tall = 89.4 - low;
    const g = f.mod(WIDE), v = fract(f.mul(0.7548777)).mul(HIGH);
    const here = this.uEye.x.sub(fins.x[0]!).div(PITCH).sub(0.5);
    const gap = g.add(round(here.sub(g).div(WIDE)).mul(WIDE));
    const y = v.add(round(this.uEye.y.sub(low).sub(v).div(HIGH)).mul(HIGH));
    const away = max(abs(gap.sub(here)).div(WIDE), abs(y.add(low).sub(this.uEye.y)).div(HIGH));
    const inside = gap.greaterThanEqual(0).and(gap.lessThan(GAPS)).and(y.greaterThan(0)).and(y.lessThan(tall));
    return vec4(clamp(gap, 0, GAPS - 1), fract(f.mul(0.5698403)), clamp(y.div(tall), 0, 1), select(inside, smoothstep(0.5, 0.36, away), 0));
  }

  /** A few lines carry most of the smoke. Evenly lit, thousands of threads would add up to fog. */
  private smoke(random: N): N {
    return pow(random, 9).mul(3.2).add(0.05);
  }

  /** From the end of the fins into one hole, out, and slowly apart. */
  private jet(table: N, cell: N, f: N, h: N): Path {
    const INSIDE = 74, REACH = 20.5, WALL = housing.wall;
    const row = cell.x, odd = row.mod(2);
    const mouth = table.element(uint(clamp(cell.y.mul(2).add(odd), 0, grille.half * 4))).toVar();
    const y = float(grille.top).sub(row.mul(grille.rowPitch));
    const turn = fract(f.mul(0.7548777).add(h.x)).mul(Math.PI * 2), wide = sqrt(fract(f.mul(0.5698403).add(h.y)));
    const off = vec2(cos(turn), sin(turn)).mul(wide).toVar();
    const throat = grille.radius - 0.2;
    const inner = mouth.xy.sub(mouth.zw.mul(WALL)).toVar();
    // Every second row sits in front of a fin and drinks from the gaps on both sides of it.
    const gap = clamp(floor(inner.x.sub(fins.x[0]!).div(PITCH).add(h.x.sub(0.5).mul(0.9))), 0, GAPS - 1);
    const from = vec2(gap.add(0.5).mul(PITCH).add(fins.x[0]!).add(off.x.mul(CLEAR)), clamp(y.add(off.y.mul(0.8)), 47.9, 89.6)).toVar();
    const side = vec2(mouth.w.negate(), mouth.z);

    const at = (s: N): N => {
      const q = s.mul(225).toVar();
      const z = mix(float(-INSIDE), inner.y, clamp(q.div(REACH), 0, 1));
      const bend = smoothstep(FIN_REAR - 0.25, inner.y.add(0.4), z);
      const into = vec2(inner.x.add(off.x.mul(throat).mul(side.x)), y.add(off.y.mul(throat)));
      const before = vec3(mix(from, into, bend), z.add(off.x.mul(throat).mul(side.y).mul(bend)));
      const wall = clamp(q.sub(REACH), 0, WALL);
      // The jet keeps its shape for a few diameters, then slows as it drags the room along.
      const d = sqrt(max(q.sub(REACH + WALL), 0).div(60).add(1)).sub(1).mul(120).toVar();
      const spread = pow(d, 1.35).mul(0.009);
      const sway = d.mul(d).mul(0.0005), beat = this.uClock;
      const drift = vec2(
        sin(d.mul(0.052).sub(beat.mul(9)).add(mouth.x.mul(0.045)).add(y.mul(0.03))).add(sin(d.mul(0.031).sub(beat.mul(5)).add(y.mul(0.09))).mul(0.7)),
        sin(d.mul(0.045).sub(beat.mul(7)).add(mouth.x.mul(0.06)).add(2)).add(0.5),
      ).mul(sway);
      const plan = inner.add(mouth.zw.mul(wall.add(d))).add(side.mul(off.x.mul(spread.add(throat)).add(drift.x)));
      const after = vec3(plan.x, y.add(off.y.mul(spread.add(throat))).add(drift.y), plan.y);
      return select(q.lessThan(REACH), before, after);
    };
    const look = (s: N): N => {
      const d = max(s.mul(225).sub(REACH + WALL), 0).div(200);
      return vec2(smoothstep(0, 0.07, s).mul(pow(max(d.oneMinus(), 0), 1.6)), mix(float(1), 0.3, sqrt(d)));
    };
    // Odd rows have one hole less.
    return { at, look, pace: floor(h.z.mul(3)).add(STEPS - 1), strength: select(cell.y.add(odd).greaterThan(COLUMNS - 1), 0, cell.z.mul(this.smoke(hash(uint(row.mul(COLUMNS).add(cell.y)))))) };
  }

  /** Along the desk, up through one of the 2016 holes in the sloped foot. */
  private foot(f: N, h: N): Path {
    const { first, last, rings, perRing } = intake;
    const HOLE = 0.8, n = f.mul(1009).mod(rings * perRing);
    const ring = n.mod(rings), slot = floor(n.div(rings));
    const k = ring.div(rings - 1);
    const mouth = vec2(mix(float(first[0]!), last[0]!, k), mix(float(first[1]!), last[1]!, k)).toVar();
    const angle = slot.add(ring.mod(2).mul(0.5)).mul((Math.PI * 2) / perRing);
    const turn = h.x.mul(Math.PI * 2), off = vec2(cos(turn), sin(turn)).mul(sqrt(h.y)).toVar();
    const low = ring.mul(0.55).add(0.5), deep = mouth.y.sub(low).div(0.836);
    const under = vec2(mouth.x.add(deep.mul(0.549)), low), far = vec2(mouth.x.add(54), low.add(0.5));
    const above = vec2(max(mouth.x.sub(1.2), 78.4), mouth.y.add(1.9)), end = vec2(mix(mouth.x, 79, 0.7), 9.3);
    const bezier = (a: N, b: N, c: N, t: N): N => mix(mix(a, b, t), mix(b, c, t), t);

    const at = (s: N): N => {
      const w = clamp(s.div(HOLE), 0, 1), t = w.mul(0.35).add(w.mul(w).mul(0.65)).toVar(), free = t.oneMinus();
      const p = select(s.lessThan(HOLE), bezier(far, under, mouth, t), bezier(mouth, above, end, clamp(s.sub(HOLE).div(1 - HOLE), 0, 1)));
      const sway = sin(angle.mul(6).sub(this.uClock.mul(6)).add(t.mul(3))).mul(free.mul(free)).mul(2.2);
      const across = off.x.mul(mix(float(0.42), 1.7, free)).add(sway);
      const r = p.x, y = p.y.add(off.y.mul(0.34));
      return vec3(r.mul(cos(angle)).sub(across.mul(sin(angle))), y, r.mul(sin(angle)).add(across.mul(cos(angle))));
    };
    const look = (s: N): N => vec2(smoothstep(0, 0.55, s).mul(smoothstep(1, 0.88, s)), 0);
    return { at, look, pace: floor(h.z.mul(3)).add(STEPS - 1), strength: this.smoke(hash(uint(n))) };
  }

  /** Out of the blower as a sheet and between two fins. lane = gap, place across it, place up it, strength. */
  private gap(lane: N, h: N): Path {
    const middle = lane.x.add(0.5).mul(PITCH).add(fins.x[0]!).toVar(), u = lane.y.mul(2).sub(1).toVar();
    const wide = abs(middle);
    // Lines begin in the outlet, clear of the tongue of each scroll. Behind the wall between the
    // two blowers there is no outlet, so there they begin between the fins.
    const open = middle.add(u.mul(PITCH / 2));
    const start = select(wide.lessThan(1), FIN_FRONT - 0.2, float(3).sub(max(wide.sub(65), 0).mul(1.15))).toVar();
    const v = lane.z;
    const at = (s: N): N => {
      const z = mix(start, -90, s).toVar();
      const x = mix(middle.add(u.mul(CLEAR)), open, smoothstep(FIN_FRONT - 0.1, FIN_FRONT + 9, z));
      const y = mix(mix(float(48), 89.4, v), mix(float(53), 82.8, v), smoothstep(FIN_FRONT - 16, FIN_FRONT, z));
      const live = sin(z.mul(0.11).add(this.uClock.mul(8)).add(middle.mul(0.9)).add(v.mul(9))).mul(0.16);
      return vec3(x, y.add(live), z);
    };
    const look = (_s: N, p: N): N =>
      vec2(smoothstep(start, start.sub(14), p.z).mul(smoothstep(-89, -72, p.z)), smoothstep(FIN_FRONT, FIN_REAR, p.z));
    // Air clings to the fins: the middle of a gap moves fastest.
    const pace = floor(u.mul(u).mul(-9).add(STEPS + 3).add(h.z));
    return { at, look, pace, strength: lane.w.mul(this.smoke(h.z)) };
  }

  /** One of the prepared tubes from the foot to the blowers and through them. */
  private guided(table: N, tubeCount: number, f: N, h: N): Path {
    const tube = f.mod(tubeCount), first = tube.mul(SECTIONS * 3).toVar(), turn = floor(f.div(tubeCount));
    const a = fract(turn.mul(0.7548777).add(h.x.mul(0.08))).mul(2).sub(1), b = fract(turn.mul(0.5698403).add(h.y.mul(0.08))).mul(2).sub(1);
    const seen = float(0).toVar();
    const at = (s: N): N => {
      seen.assign(0);
      const x = s.mul(SECTIONS - 1).toVar(), i = round(x).toVar(), w = x.sub(i).add(0.5).toVar(), p = vec3(0).toVar();
      for (const [step, weight] of [[-1, w.oneMinus().mul(w.oneMinus()).mul(0.5)], [0, float(0.75).sub(w.sub(0.5).mul(w.sub(0.5)))], [1, w.mul(w).mul(0.5)]] as [number, N][]) {
        const k = uint(clamp(i.add(step), 0, SECTIONS - 1).mul(3).add(first)).toVar();
        const u = table.element(k.add(1)).toVar();
        p.addAssign(table.element(k).xyz.add(u.xyz.mul(a)).add(table.element(k.add(2)).xyz.mul(b)).mul(weight));
        seen.addAssign(u.w.mul(weight));
      }
      return p;
    };
    const look = (s: N): N => vec2(smoothstep(0, 0.14, s).mul(smoothstep(1, 0.84, s)).mul(seen), 0);
    const pace = clamp(round(float(210 * STEPS).div(table.element(uint(first)).w)), 8, 28);
    return { at, look, pace, strength: this.smoke(h.z) };
  }

  // ---- turning lines into threads

  /** A family of lines. Each carries several threads in a row, evenly spaced, that move along it together. */
  private emitter(id: EmitterId, span: number, perLine: number, route: (line: N, random: N) => Path): void {
    const e: Emitter = { node: null, count: 0, share: 0, span, travel: 0, uCount: uniform(0, 'uint'), uTravel: uniform(0), uGain: uniform(0), uFar: uniform(1) };
    e.node = Fn(() => {
      const i = uint(instanceIndex).toVar();
      If(i.greaterThanEqual(e.uCount), () => { Return(); });
      const line = floor(float(i).div(perLine)).toVar(), seed = uint(line);
      const h = vec3(hash(seed), hash(seed.add(1299709)), hash(seed.add(15485863))).toVar(), own = hash(i.add(32452843)).toVar();
      const path = route(line, h);

      const long = this.uLength.div(span), full = long.mul(mix(float(0.55), 1, own));
      const place = float(i).mod(perLine).add(h.x.add(h.y)).div(perLine).add(e.uTravel.mul(path.pace).div(STEPS));
      const head = fract(place).mul(long.add(1)).toVar();
      // Threads at the end of the budget are faint, so a change of budget never makes one blink.
      const rank = clamp(float(e.uCount).sub(float(i)).div(float(e.uCount).mul(0.1)), 0, 1);
      const gain = e.uGain.mul(rank).mul(path.strength).mul(mix(float(0.5), 1, own)).toVar();
      If(gain.lessThan(0.002), () => { Return(); });

      const seen = float(0).toVar(), below = vec4(1).toVar();
      const made = Array.from({ length: POINTS }, (_, k) => {
        const s = head.sub(full.mul(k / (POINTS - 1))).toVar();
        const p = path.at(clamp(s, 0, 1)).toVar(), look = path.look(clamp(s, 0, 1), p).toVar();
        const depth = exp(length(p.sub(this.uEye)).div(e.uFar).negate());
        const light = select(s.lessThan(0).or(s.greaterThan(1)), 0, look.x.mul(gain).mul(depth)).toVar();
        seen.assign(max(seen, light));
        const c = this.uCull.mul(vec4(p, 1)).toVar(), edge = c.w.mul(1.03);
        below.mulAssign(vec4(c.x.greaterThan(edge), c.x.lessThan(edge.negate()), c.y.greaterThan(edge), c.y.lessThan(edge.negate())));
        // brightness and warmth share one number: whole part in 1/512ths, fraction is the warmth
        return vec4(p.mul(0.1), floor(clamp(light, 0, 15).mul(512)).add(look.y.mul(0.98))).toVar();
      });
      If(seen.greaterThan(0.002).and(below.x.add(below.y).add(below.z).add(below.w).lessThan(0.5)), () => {
        const slot = atomicAdd(this.args.element(1), uint(1)).toVar();
        If(slot.lessThan(uint(MOST)), () => { made.forEach((p, k) => this.points.element(slot.mul(POINTS).add(k)).assign(p)); });
      });
    })().compute(1).setName('air ' + id);
    this.emitters.set(id, e);
  }

  /** A soft ribbon that always faces you, thin on screen however near it comes. */
  private mesh(args: THREE.IndirectStorageBufferAttribute): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry(), corners: number[] = [], index: number[] = [];
    for (let k = 0; k < POINTS; k++) corners.push(-1, k, 0, 1, k, 0);
    for (let k = 0; k < POINTS - 1; k++) index.push(k * 2, k * 2 + 1, k * 2 + 3, k * 2, k * 2 + 3, k * 2 + 2);
    g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    g.setIndex(index);
    g.setIndirect(args);
    g.instanceCount = 1;

    // A second view of the buffer: marking the first one read-only would also bind the compute shaders.
    const points = storage(this.points.value, 'vec4', MOST * POINTS).toReadOnly();
    const MIN_WIDTH = 1.6, MAX_WIDTH = 0.0045;
    const line: N = varying(vec4(), 'vAirLine'); // across in half widths, half width px, place along, brightness
    const place: N = varying(vec4(), 'vAirPlace'); // view position in traveller sizes, warmth

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }) as THREE.MeshBasicNodeMaterial & { emissiveNode: N };
    m.name = 'air';
    m.vertexNode = Fn(() => {
      const first = instanceIndex.mul(POINTS), k = int(positionGeometry.y);
      const load = (i: N): N => points.element(first.add(uint(clamp(i, 0, POINTS - 1))));
      const here = load(k).toVar();
      const view = (v: N): N => modelViewMatrix.mul(vec4(v.xyz, 1)).xyz;
      const p = view(here).toVar(), a = view(load(k.sub(1))).toVar(), b = view(load(k.add(1))).toVar();
      // What lies behind the lens is pulled forward along the thread to just in front of it.
      const near = cameraNear.mul(-1.05);
      const pull = (v: N, to: N): N => select(v.z.greaterThan(near).and(to.z.lessThan(near)), mix(v, to, near.sub(v.z).div(min(to.z.sub(v.z), -1e-9))), v);
      p.assign(pull(p, select(a.z.lessThan(near), a, b)));
      a.assign(pull(a, p));
      b.assign(pull(b, p));

      const half = screenSize.mul(0.5);
      const flat = (v: N): N => { const c = cameraProjectionMatrix.mul(vec4(v, 1)).toVar(); return c.xy.div(max(c.w, 1e-9)).mul(half); };
      const run = flat(b).sub(flat(a)).toVar(), len = length(run);
      const dir = select(len.greaterThan(1e-3), run.div(max(len, 1e-3)), vec2(0, 1));
      const c = cameraProjectionMatrix.mul(vec4(p, 1)).toVar();
      const scale = length(modelViewMatrix.mul(vec4(1, 0, 0, 0)).xyz);
      const real = this.uRadius.mul(scale).mul(cameraProjectionMatrix.element(1).y).mul(half.y).div(max(c.w, 1e-9));
      const least = float(MIN_WIDTH / 2), r = clamp(real, least, max(screenSize.y.mul(MAX_WIDTH / 2), least)).toVar();
      line.assign(vec4(positionGeometry.x, r, positionGeometry.y.div(POINTS - 1), floor(here.w).div(512).mul(min(real.div(least), 1))));
      place.assign(vec4(p.div(this.uSize.mul(scale)), fract(here.w)));
      const px = vec2(dir.y.negate(), dir.x).mul(positionGeometry.x).mul(r.add(0.75));
      return vec4(c.xy.add(px.div(half).mul(c.w)), c.zw);
    })();
    m.colorNode = vec4(0, 0, 0, 1);
    // Smoke is nearly white; the two colours only tint it.
    const cool = mix(vec3(0.8), T.color(BUS.air.color), 0.75), warm = mix(vec3(0.8), T.color(BUS.heat.color), 0.6);
    m.emissiveNode = Fn(() => {
      const r = line.y, x = abs(line.x).mul(r.add(0.75)), edge = clamp(r.add(0.5).sub(x), 0, 1);
      const q = x.div(r), body = mix(edge, exp(q.mul(q).mul(-2.6)).mul(edge), smoothstep(0.8, 2.5, r));
      const t = line.z, ends = pow(max(t.mul(t.oneMinus()).mul(4), 0), 0.8);
      const near = smoothstep(0.3, 1.1, length(place.xyz));
      const tint = mix(cool, warm, place.w.mul(this.uWarm));
      return tint.mul(body.mul(ends).mul(near).mul(line.w).mul(this.uPresence));
    })();

    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer) => blendEmissive(renderer as unknown as THREE.Renderer);
    return mesh;
  }

  // ---- once per frame, on the CPU

  /** How much of the budget each family deserves from here. size and position in millimetres. */
  private want(id: EmitterId, size: number): number {
    const { x, y, z } = this.cam;
    const inside = Math.max(Math.abs(x), Math.abs(z)) < housing.half + 6 && y > housing.y[0]! - 2 && y < housing.y[1]!;
    const small = 1 - ease(Math.log(size), Math.log(2.5), Math.log(9));
    switch (id) {
      case 'jets': return inside ? 0.12 + 0.1 * ease(-z, 20, 80) : 0.62;
      case 'jetsNear': return 0.14 * small * ease(-z, 74, 86) * (1 - ease(-z, 170, 260));
      case 'intake': return inside && y > 20 ? 0 : 0.34;
      case 'fins': return inside ? 0.26 : 0.04;
      case 'finsNear': return inside && y > 44 ? 0.12 * small * (1 - ease(z, 6, 30)) : 0;
      case 'guides': return inside ? 0.5 - 0.3 * ease(-z, 25, 60) : 0;
    }
  }

  override update(t: StageTick): void {
    if (!this.object) return;
    const { cues, camera, renderer } = this.ctx;
    const level = cues.get('airflow') * (1 - ease(cues.get('lift'), 0, 0.12));
    this.object.visible = level > 0.004;
    this.live = 0;
    if (!this.object.visible) {
      this.started = false;
      return;
    }

    const size = t.sizeM * 1e3, fan = cues.get('fan');
    this.cam.copy(t.cam).multiplyScalar(10);
    this.uEye.value.copy(this.cam);
    this.uCull.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.root.matrixWorld);
    // The cull runs on millimetres, the stage is in centimetres.
    this.uCull.value.scale(CENTIMETRE);
    this.uWarm.value = 0.4 + 0.3 * cues.get('heat');
    this.uRadius.value = 0.0055 * Math.min(1.4, (size / 60) ** 0.5);
    this.uLength.value = Math.min(26, 11 + 9 * (size / 10) ** 0.45);

    // Speed follows your size, so the air is as calm between two fins as it is across the room.
    const moved = t.dt * 85 * (Math.min(size, 200) / 100) ** 0.42 * (0.45 + 1.1 * fan);
    this.clock = (this.clock + t.dt * (0.05 + 0.1 * fan)) % (Math.PI * 2);
    this.uClock.value = this.clock;

    const crowd = Math.sqrt(120_000 / Math.max(1, this.budget)), follow = this.started ? 1 - Math.exp(-t.dt / 0.4) : 1;
    this.started = true;
    this.queue.length = 0;
    this.queue.push(this.reset);
    for (const [id, e] of this.emitters) {
      e.share += (this.want(id, size) - e.share) * follow;
      e.travel = (e.travel + moved / e.span) % STEPS;
      e.count = Math.floor(this.budget * e.share * Math.min(1, 0.35 + level));
      e.uTravel.value = e.travel;
      e.uCount.value = e.count;
      e.uGain.value = GAIN[id] * level * crowd;
      e.uFar.value = OUTDOORS.has(id) ? 1e4 : 14 + size * 8;
      if (e.count < 64) continue;
      e.node.count = e.count;
      this.live += e.count;
      this.queue.push(e.node);
    }
    renderer.compute(this.queue);
  }
}

const OUTDOORS: ReadonlySet<EmitterId> = new Set(['jets', 'intake']);
const CENTIMETRE = new THREE.Vector3(0.1, 0.1, 0.1);
const GAIN: Record<EmitterId, number> = { jets: 0.1, jetsNear: 0.42, intake: 0.065, fins: 0.4, finsNear: 0.4, guides: 0.5 };
