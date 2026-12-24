import * as THREE from 'three/webgpu';
import type { Quality } from '../core/quality';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { inSight, SOC_ORIGIN } from '../data/layout';
import { type N, T } from '../render/tsl';
import { buildPath, type Path } from './path';
import { HOPS, routesFor } from './routes';
import { blendEmissive, busColor, hueOf, Streaks } from './streaks';
import type { Flow, Route } from './types';

const {
  Fn, If, Return, abs, attribute, clamp, float, floor, fract, fwidth, hash, instanceIndex, max, mix, mod, pow, select,
  smoothstep, storage, uint, uniform, varying, vec4,
} = T;

interface Scale {
  /** of the pulses the quality preset allows */
  share: number;
  presence: readonly [number, number, number, number];
  /** size of one bolt of light, stage units */
  length: number;
  radius: number;
  /** brightness of a bolt; the few on the board have to hold their own among lit parts */
  gain: number;
  /** height of the lowest pulses above the trace, and between layers */
  rise: number;
  /** length of a large and a small burst of traffic */
  bursts: readonly [number, number];
  /** distance over which light appears at the source and is absorbed at the end */
  fade: number;
}
const SCALES: Record<'board' | 'die', Scale> = {
  board: { share: 0.3, presence: [2e-4, 8e-4, 20, 60], length: 1.15, radius: 0.027, gain: 6, rise: 0.06, bursts: [22, 4], fade: 2 },
  die: { share: 0.7, presence: [1.5e-6, 8e-6, 20, 60], length: 0.28, radius: 0.0115, gain: 6, rise: 0.045, bursts: [19, 3.7], fade: 0.9 },
};

/** Two channels per route: with it and against it. */
const CHANNELS = 512;
/** vec4s per channel; see describe() */
const STRIDE = 4;
/** how long the past of every flow is kept, so a change can travel down the wire */
const SLOTS = 64, SLOT = 0.04;
/** seconds by which a change arrives later at each link of a chain */
const HOP = 0.28;
const LAYERS = 4;
/** pulses drift against the bursts at one of a few speeds; the pattern repeats exactly after this many periods */
const DRIFT = 32;
const FAR = 1e9;

interface Channel {
  route: Route;
  path: Path;
  box: THREE.Box3;
  reverse: boolean;
  /** links away from memory */
  hop: number;
  /** index of its first path vertex */
  first: number;
  target: number;
  rate: number;
  /** most pulses that make sense here, times their length: beyond this, bolts merge into a line */
  full: number;
  /** pulses it could use now, and how much its place in the picture matters */
  want: number;
  worth: number;
}

/**
 * Data as light. Every pulse has a fixed place in a pattern that slides along its route, so a frame
 * depends only on the time and nothing has to be simulated step by step; a compute shader works out
 * where each one is and hands the visible ones to the streak renderer.
 */
export class PulseStage extends Stage {
  readonly id: string;
  readonly presenceRange: readonly [number, number, number, number];
  readonly routes: Route[];
  private readonly scale: Scale;
  private readonly channels: Channel[] = [];
  private readonly index = new Map<string, number>();
  private ctx!: StageContext;
  private streaks: Streaks | null = null;
  private glow!: THREE.Mesh;
  private simulate: N;
  private budget = 0;
  private live = 0;
  private travel = 0;
  private clock = 0;
  /** share of the wanted pulses the budget allows, eased so that light does not jump when the view changes */
  private density = 1;
  /** the rates kept in the last frame, and whether they have been sent */
  private slot = -1;
  private sent = false;
  private readonly record = new THREE.StorageBufferAttribute(new Float32Array(CHANNELS * STRIDE * 4), 4);
  private readonly past = new THREE.StorageBufferAttribute(new Float32Array(CHANNELS * SLOTS), 1);
  // One node per buffer: every storage() call would otherwise claim a binding of its own.
  private readonly fields: N = storage(this.record, 'vec4', this.record.count).toReadOnly();
  private readonly rates: N = storage(this.past, 'float', this.past.count).toReadOnly();
  private readonly uNow: N = uniform(0);
  private readonly uLength: N = uniform(1);
  private readonly uRadius: N = uniform(1);
  private readonly uCount: N = uniform(0, 'uint');
  private readonly uGlow: N = uniform(1);
  /** bursts sent since the start: whole ones, and the part of the next. x, y large; z, w small */
  private readonly uSent: N = uniform(new THREE.Vector4());

  constructor(readonly frame: 'board' | 'die') {
    super();
    this.id = 'pulses-' + frame;
    this.scale = SCALES[frame];
    this.presenceRange = this.scale.presence;
    this.routes = routesFor(frame);
  }

  /** pulses simulated in the current frame */
  override get particles(): number {
    return this.live;
  }

  /** What should be moving now. Routes that are not named run dry; flows on the same route add up. Changes travel down the wires. */
  setFlows(flows: readonly Flow[]): void {
    for (const c of this.channels) c.target = 0;
    for (const f of flows) {
      const i = this.index.get(f.route);
      if (i === undefined) continue;
      const c = this.channels[i * 2 + (f.reverse ? 1 : 0)]!;
      c.target = Math.min(1, c.target + f.rate);
    }
  }

  async load(ctx: StageContext): Promise<void> {
    this.ctx = ctx;
    // Without compute shaders there are no pulses, and the traces mean nothing on their own.
    if (!(ctx.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) return;
    const vertices: number[] = [];
    this.routes.forEach((route, i) => {
      const path = buildPath(route.points, route.width), first = vertices.length / 12;
      this.index.set(route.id, i);
      const box = new THREE.Box3().setFromPoints(route.points).expandByScalar(route.width);
      for (const v of path.vertices) vertices.push(v.at.x, v.at.y, v.at.z, v.s, v.side.x, v.side.y, v.side.z, 0, v.up.x, v.up.y, v.up.z, 0);
      const full = (route.weight * route.lanes * LAYERS * path.length) / 2.2;
      for (const reverse of [false, true]) this.channels.push({ route, path, box, reverse, hop: HOPS.get(route.id) ?? 0, first, target: 0, rate: 0, full, want: 0, worth: 0 });
    });
    if (this.channels.length > CHANNELS) throw new Error('too many routes');
    this.channels.forEach((c, i) => this.describe(c, i));
    for (let i = this.channels.length; i < CHANNELS; i++) this.record.array[(i * STRIDE + 3) * 4] = FAR;
    const path = new THREE.StorageBufferAttribute(new Float32Array(vertices), 4);
    this.build(storage(path, 'vec4', path.count).toReadOnly());
    this.root.add((this.glow = this.traces()), this.streaks!.object);
  }

  override setQuality(q: Quality): void {
    this.budget = Math.round(q.dataPulses * this.scale.share);
  }

  /** The numbers of a channel that never change. */
  private describe(c: Channel, i: number): void {
    const a = this.record.array, o = i * STRIDE * 4;
    a[o] = c.first;
    a[o + 1] = c.path.vertices.length;
    a[o + 2] = c.path.length;
    a[o + 3] = c.route.lanes;
    // o + 4: distance travelled, period; then width and direction
    a[o + 6] = c.route.width;
    a[o + 7] = c.reverse ? 1 : 0;
    // o + 8: unused, delay, slots per unit of length; then a seed
    a[o + 11] = i * 3 + 1;
    // o + 12: first pulse, how many, brightness; then colour
    a[o + 15] = hueOf(c.route.bus);
  }

  // ---- shader pieces shared by the pulses and the traces under them

  private field(c: N, i: number): N {
    return this.fields.element(uint(c).mul(STRIDE).add(i));
  }

  /** How hard channel c was running when the light now at s left the source. */
  private rateAt(c: N, s: N): N {
    const timing = this.field(c, 2);
    const x = this.uNow.sub(timing.y).sub(timing.z.mul(s)).sub(1).add(SLOTS * 2), k = floor(x);
    const at = (n: N): N => this.rates.element(uint(mod(n, SLOTS)).mul(CHANNELS).add(uint(c)));
    return mix(at(k), at(k.add(1)), fract(x));
  }

  /**
   * Traffic comes in bursts with a sharp front and a long tail. The rate is the share of bursts that
   * are sent, so a quiet route carries a few separate packets and at full rate they run together.
   */
  private readonly burst: N = Fn(([whole, u, seed, rate]: [N, N, N, N]) => {
    const f = fract(u);
    const h = hash(uint(whole.add(floor(u)).add(4096)).add(uint(seed).mul(7919)));
    const on = smoothstep(-0.006, 0.006, rate.sub(h.mul(0.97))).mul(smoothstep(0, 0.004, rate));
    const len = mix(float(0.35), 1, fract(h.mul(1713.3))).add(rate.mul(0.5)).min(1);
    const g = f.div(len);
    return on.mul(smoothstep(0, 0.05, g)).mul(pow(max(g.oneMinus(), 0), 0.9));
  });

  /** Density and brightness of the traffic at s, 0..1. */
  private traffic(c: N, s: N, lane: N, rate: N): N {
    const seed = this.field(c, 2).w, [big, small] = this.scale.bursts;
    const ragged = hash(uint(lane).add(uint(seed).mul(131))).mul(0.12);
    const a = this.burst(this.uSent.x, this.uSent.y.sub(s.div(big)).add(ragged), seed, rate);
    const b = this.burst(this.uSent.z, this.uSent.w.sub(s.div(small)).add(ragged.mul(3)), seed.add(17), rate.mul(0.6).add(0.25));
    return a.mul(0.85).add(rate.mul(0.15)).mul(mix(float(0.3), 1, b));
  }

  // ---- pulses

  private build(path: N): void {
    const { scale } = this;
    const streaks = (this.streaks = new Streaks({ max: 420_000, minWidth: 1.4, maxWidth: 0.02, heat: 0.95 }));

    const pointAt = (c: N, s: N, across: N, height: N): N => {
      const shape = this.field(c, 0);
      const lo = float(0).toVar();
      for (let step = 128; step >= 1; step >>= 1) {
        const probe = lo.add(step);
        lo.assign(select(probe.lessThan(shape.y.sub(1)).and(path.element(uint(shape.x.add(probe)).mul(3)).w.lessThanEqual(s)), probe, lo));
      }
      const i = uint(shape.x.add(lo)).mul(3).toVar();
      const a = path.element(i).toVar(), b = path.element(i.add(3)).toVar();
      const f = clamp(s.sub(a.w).div(max(b.w.sub(a.w), 1e-6)), 0, 1).toVar();
      const side = mix(path.element(i.add(1)).xyz, path.element(i.add(4)).xyz, f);
      const up = mix(path.element(i.add(2)).xyz, path.element(i.add(5)).xyz, f);
      return mix(a.xyz, b.xyz, f).add(side.mul(across)).add(up.mul(height));
    };

    this.simulate = Fn(() => {
      const i = uint(instanceIndex).toVar();
      If(i.greaterThanEqual(this.uCount), () => { Return(); });
      // channels own consecutive ranges of pulses
      const c = uint(0).toVar();
      for (let step = CHANNELS / 2; step >= 1; step >>= 1) {
        c.assign(select(this.field(c.add(step), 3).x.lessThanEqual(float(i)), c.add(step), c));
      }
      const shape = this.field(c, 0).toVar(), motion = this.field(c, 1).toVar(), timing = this.field(c, 2).toVar(), pool = this.field(c, 3).toVar();
      const j = float(i).sub(pool.x).toVar();
      const total = shape.z.toVar(), lanes = shape.w.toVar(), period = motion.y;
      const lane = mod(j, lanes).toVar(), k = floor(j.div(lanes));
      const seed = i.sub(uint(pool.x)).add(uint(timing.w).mul(104729)).toVar();
      const h1 = hash(seed).toVar(), h2 = hash(seed.add(1299709)).toVar(), h3 = hash(seed.add(15485863)).toVar();

      const phase = fract(k.mul(0.61803399).add(hash(uint(lane).add(uint(timing.w).mul(613)))));
      const drift = floor(h1.mul(5)).sub(2).div(DRIFT);
      const s = mod(phase.mul(period).add(motion.x.mul(drift.add(1))), period).toVar();
      const len = this.uLength.mul(mix(float(0.7), 1.3, h2)).toVar();
      const rate = this.rateAt(c, clamp(s, 0, total)).toVar();
      const heavy = this.traffic(c, s, lane, rate).toVar();
      // bursts are dense in front and thin out
      If(s.sub(len).greaterThan(total).or(h3.greaterThan(heavy.mul(1.15))), () => { Return(); });

      const head = clamp(s, 0, total), tail = clamp(s.sub(len), 0, total);
      const ends = smoothstep(0, scale.fade, s).mul(smoothstep(0, scale.fade, total.sub(tail)));
      // the last few of the pool are faint, so its size can change without a visible jump
      const spare = smoothstep(1, 0.85, j.div(max(pool.y, 1)));
      const gain = pool.z.mul(heavy.mul(0.7).add(0.3)).mul(ends).mul(spare).mul(mix(float(0.6), 1.5, h1.mul(h1)));
      const pitch = lanes.reciprocal();
      const across = lane.add(0.5).add(h2.sub(0.5).mul(0.3)).mul(pitch).sub(0.5).mul(motion.z);
      const height = floor(fract(h3.mul(91.7)).mul(LAYERS)).add(1).mul(scale.rise);
      const back = motion.w.toVar();
      const at = (d: N): N => pointAt(c, select(back.greaterThan(0.5), total.sub(d), d), across, height);
      streaks.emit(at(head), at(tail), this.uRadius.mul(mix(float(0.75), 1.25, h2)), gain, pool.w);
    })().compute(1).setName('pulses');
  }

  // ---- the faint light in the wires under each route

  /**
   * Added to whatever lies below, so the silicon stays visible; global illumination and reflections
   * read the finished picture and spread this light over the walls beside the route.
   */
  private traces(): THREE.Mesh {
    const { scale } = this;
    const at: number[] = [], side: number[] = [], place: number[] = [], index: number[] = [];
    this.routes.forEach((route, r) => {
      const { path } = this.channels[r * 2]!;
      const base = at.length / 3, half = route.width * 0.5;
      path.vertices.forEach((v, i) => {
        for (const u of [-1, 1]) {
          at.push(v.at.x, v.at.y, v.at.z);
          side.push(v.side.x * u * half, v.side.y * u * half, v.side.z * u * half);
          place.push(v.s, u, r);
        }
        if (i) index.push(base + i * 2 - 2, base + i * 2 - 1, base + i * 2 + 1, base + i * 2 - 2, base + i * 2 + 1, base + i * 2);
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('side', new THREE.Float32BufferAttribute(side, 3));
    g.setAttribute('place', new THREE.Float32BufferAttribute(place, 3));
    g.setIndex(index);

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }) as THREE.MeshBasicNodeMaterial & { emissiveNode: N };
    m.name = 'traces';
    const where: N = attribute('place', 'vec3');
    const channel = uint(where.z.add(0.5)).mul(2);
    const s = where.x, u = where.y, forward = varying(channel, 'vForward').setInterpolation(THREE.InterpolationSamplingType.FLAT);
    // a route with nothing on it folds up and costs nothing
    const busy = max(this.field(channel, 3).y, this.field(channel.add(1), 3).y).greaterThan(0);
    m.positionNode = T.positionGeometry.add(attribute('side', 'vec3').mul(select(busy, 1, 0)));
    m.colorNode = vec4(0, 0, 0, 1);
    m.emissiveNode = Fn(() => {
      const lanes = this.field(forward, 0).w, total = this.field(forward, 0).z, hue = this.field(forward, 3).w;
      const x = u.mul(0.5).add(0.5).mul(lanes), lane = clamp(floor(x), 0, lanes.sub(1));
      const wide = fwidth(x).max(0.02);
      // a wire is about as thick as the bolts that run along it
      const thick = lanes.mul(scale.radius * 1.1).div(this.field(forward, 1).z).min(0.2);
      const wire = smoothstep(thick.add(wide), thick.sub(wide), abs(fract(x).sub(0.5)));
      const line = mix(wire, thick.mul(2), smoothstep(0.35, 0.9, wide));
      const light = float(0).toVar();
      for (const back of [0, 1]) {
        const c = forward.add(back), d = back ? total.sub(s) : s;
        const rate = this.rateAt(c, d);
        const ends = smoothstep(0, scale.fade, d).mul(smoothstep(0, scale.fade, total.sub(d)));
        light.addAssign(this.traffic(c, d, lane, rate).add(rate.mul(0.1)).mul(ends));
      }
      return busColor(hue).mul(light).mul(line.mul(0.6).add(0.004)).mul(this.uGlow);
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer) => blendEmissive(renderer as unknown as THREE.Renderer);
    return mesh;
  }

  // ---- once per frame, on the CPU

  /** Nothing to see while the lid is on the chip, or the machine around it is closed. */
  private covered(t: StageTick): boolean {
    const { cues } = this.ctx;
    if (this.frame === 'die') return cues.get('lid') < 1e-3;
    eye.copy(t.cam).multiplyScalar(1e-3).add(SOC_ORIGIN);
    return inSight(eye, cues.get('lift')) !== 'all';
  }

  override update(t: StageTick): void {
    const { scale, channels, streaks } = this, a = this.record.array, past = this.past.array;
    if (!streaks) return;
    this.clock += t.dt;
    // Speed follows your size, so light crosses the picture in the same time at every scale.
    const unit = this.frame === 'die' ? 1e-4 : 1e-3;
    const speed = (1.3 * Math.min(0.06, Math.max(2e-5, t.sizeM))) / unit;
    const moved = speed * t.dt;
    this.travel += moved;
    // A larger picture has room for finer and more numerous bolts.
    const fine = Math.min(2.2, Math.max(1, this.ctx.renderer.domElement.height / 1080) ** 0.8);
    const length = Math.max(scale.length * Math.min(1, (t.sizeM / 1e-3) ** 0.4 + 0.15), (moved * 1.6) / fine);

    const now = this.clock / SLOT, slot = Math.floor(now) % SLOTS;
    // Only the row that changed is sent. Rows wait while nothing is drawn, until it is all of them.
    if (this.sent) this.past.clearUpdateRanges();
    if (this.sent || slot !== this.slot) this.past.addUpdateRange(slot * CHANNELS, CHANNELS);
    if (this.past.updateRanges.length > SLOTS) {
      this.past.clearUpdateRanges();
      this.past.addUpdateRange(0, past.length);
    }
    this.past.needsUpdate = true;
    this.slot = slot;
    this.sent = false;

    planes.setFromProjectionMatrix(clip.multiplyMatrices(this.ctx.camera.projectionMatrix, this.ctx.camera.matrixWorldInverse).multiply(this.root.matrixWorld));
    let wanted = 0;
    for (let i = 0; i < channels.length; i++) {
      const c = channels[i]!;
      c.rate += (c.target - c.rate) * (1 - Math.exp(-t.dt / 0.18));
      if (c.target === 0 && c.rate < 1e-3) c.rate = 0;
      past[slot * CHANNELS + i] = c.rate;
      let recent = c.rate;
      for (let k = 0; k < SLOTS; k += 4) recent = Math.max(recent, past[((slot + SLOTS - k) % SLOTS) * CHANNELS + i]!);
      c.want = planes.intersectsBox(c.box) ? Math.min(1, recent * 1.3 + 0.04) * (c.full / length) * Math.sign(recent) : 0;
      // what is near gets its pulses first
      const d = c.box.distanceToPoint(t.cam) / (t.size * 4);
      c.worth = 1 / (1 + d * d);
      wanted += c.want * c.worth;
    }
    const fair = this.budget / Math.max(1, wanted);
    this.density = fair < this.density ? fair : this.density + (Math.min(fair, 4) - this.density) * (1 - Math.exp(-t.dt / 0.4));

    // From afar a bolt is thinner than a pixel and pays for it in brightness; give some of that back.
    const far = scale.gain * (1 + 0.9 * Math.min(1, Math.max(0, t.sizeM / 6e-3 - 0.4)));
    let start = 0;
    for (let i = 0; i < channels.length; i++) {
      const c = channels[i]!, o = i * STRIDE * 4;
      // The pattern has to keep its length while you change size, or pulses would jump along the road.
      const period = c.path.length + Math.max(scale.length * 2, c.path.length * 0.03);
      const fit = Math.min(1, c.worth * this.density), n = Math.round(c.want * fit);
      a[o + 4] = this.travel % (period * DRIFT);
      a[o + 5] = period;
      a[o + 9] = (c.reverse ? 3 - Math.min(3, c.hop) : c.hop) * (HOP / SLOT);
      a[o + 10] = Math.min(c.path.length / speed, 0.9) / SLOT / c.path.length;
      a[o + 12] = start;
      a[o + 13] = n;
      // fewer pulses, each a little brighter: a road carries the same light at every quality
      a[o + 14] = far / Math.sqrt(Math.max(0.02, fit));
      start += n;
    }
    this.live = start;
    const show = start > 0 && !this.covered(t);
    streaks.object.visible = this.glow.visible = show;
    if (!show) return;

    this.record.needsUpdate = true;
    this.sent = true;
    const [big, small] = scale.bursts, b = this.travel / big, m = this.travel / small;
    this.uSent.value.set(Math.floor(b) % 65536, b % 1, Math.floor(m) % 65536, m % 1);
    this.uNow.value = now % SLOTS;
    this.uLength.value = length;
    this.uRadius.value = (t.sizeM > 1.5e-3 ? 1 / fine : 1) * scale.radius * Math.min(12, Math.max(0.25, (t.sizeM / 1.5e-3) ** (t.sizeM > 1.5e-3 ? 0.85 : 0.35)));
    this.uGlow.value = streaks.uGain.value = t.presence;
    this.uCount.value = this.simulate.count = start;
    streaks.uStep.value = moved / length;
    streaks.aim(this.ctx.camera, this.root.matrixWorld);
    this.ctx.renderer.compute([streaks.reset, this.simulate]);
  }
}
const eye = new THREE.Vector3(), clip = new THREE.Matrix4(), planes = new THREE.Frustum();
