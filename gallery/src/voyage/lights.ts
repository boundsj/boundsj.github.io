import { Color, Quaternion, Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import { Damped } from '../flight/controls';
import { smoothstep } from '../flight/sdf';
import { type Lamp, LAMPS, newLamp } from '../render/lamps';
import type { LegId } from './keys';
import type { VoyagePilot } from './pilot';
import type { Room } from './room';
import { newSpot, type Route } from './route';

/** The two headlights, held out to both sides so that their beams cross the picture: where they sit, at most and as a share of the room there is, how wide they shine, and where they meet. */
const HEAD = { x: 1.5, share: 0.6, y: -0.8, z: -0.3, cone: Math.cos(0.66), meet: 14, reach: 70, core: 7 } as const;
/** A soft light round your head for what is close by. */
const FLOOD = { y: 0.6, core: 2.2, reach: 26 } as const;
/** Body lengths between lanterns, how far ahead the spark flies, and how long lanterns burn in front of and behind you. */
const APART = 6.5, LEAD = 6.5, WAKE = 13;
/** A lantern hangs at this share of the way to the wall, turned on by this angle each time. */
const HANG = 0.62, TURN = 2.4;

/** Light and air of each stretch. */
export interface Glow {
  /** colour of the lanterns, and a second one that every third has */
  color: string;
  other: string;
  head: number;
  flood: number;
  lantern: number;
  spark: number;
  /** thickness of the air per body length, and how brightly it shows the beams and the halos */
  fog: number;
  beam: number;
  halo: number;
  tint: string;
  /** the stream that carries you: how bright, how fast, and its colour */
  stream: number;
  flow: number;
  streamColor: string;
}

const base: Glow = { color: '#58b7ff', other: '#ffb067', head: 36, flood: 8, lantern: 100, spark: 60, fog: 0.024, beam: 0.00022, halo: 0.0005, tint: '#02040a', stream: 1.4, flow: 1, streamColor: '#7fc4ff' };
const WARM = '#ff8a3c', COLD = '#4fc3ff', VIOLET = '#8a7bff', ROSE = '#ff63a8';
export const GLOW: Readonly<Record<LegId, Glow>> = {
  approach: { ...base, head: 14, flood: 2, lantern: 0, fog: 0.004, halo: 0.0001, stream: 0.5 },
  supply: { ...base, color: WARM, other: COLD, tint: '#070402', streamColor: '#ffc04a' },
  gallery: { ...base, head: 15, color: COLD, other: WARM, tint: '#030508', streamColor: '#ffc04a' },
  storage: { ...base, head: 3.5, flood: 3, spark: 35, color: WARM, other: ROSE, tint: '#080402', streamColor: '#ff9f3d', flow: 1.4 },
  board: { ...base, head: 30, lantern: 140, fog: 0.011, beam: 0.00007, halo: 0.0006, color: '#3fe0c8', other: VIOLET, tint: '#020706', streamColor: '#4fd4ff', flow: 1.4 },
  city: { ...base, head: 6, flood: 1, lantern: 0, spark: 20, fog: 0.012, tint: '#05040c' },
  wiring: { ...base, head: 5, flood: 1, lantern: 0, spark: 20, fog: 0.012, tint: '#0a0503' },
  crystal: { ...base, head: 9, flood: 2, lantern: 0, spark: 30, fog: 0.05, tint: '#04070d' },
  climb: { ...base, head: 5, flood: 1, lantern: 0, spark: 20, fog: 0.012, tint: '#05040c' },
  copper: { ...base, head: 6, flood: 1.6, lantern: 0, spark: 30, fog: 0.012, tint: '#05040c' },
  artery: { ...base, head: 5, flood: 2, lantern: 0, spark: 22, fog: 0.05, beam: 0.0005, tint: '#120402', stream: 1.1, flow: -2.2, streamColor: '#a9d8ff' },
  wheel: { ...base, fog: 0.007, beam: 0.00004, halo: 0.0003, head: 15, lantern: 120, color: COLD, other: VIOLET, tint: '#03060b' },
  fins: { ...base, fog: 0.008, beam: 0.00006, halo: 0.0004, head: 9, spark: 9, lantern: 26, color: '#8f7bff', other: '#ffb067', tint: '#04040c', stream: 0.8, streamColor: '#c9b0ff' },
  out: { ...base, head: 9, flood: 1, lantern: 0, fog: 0.002, beam: 0.0001, halo: 0.00004, stream: 0.7 },
};

const DIALS = ['head', 'flood', 'lantern', 'spark', 'fog', 'beam', 'halo'] as const;
type Dial = (typeof DIALS)[number];

const color = new Color();

/** Everything that shines in the dark: your headlights, the spark that knows the way, and the lanterns it lights. */
export class VoyageLights {
  /** where the spark is */
  readonly spark = newSpot();
  private readonly lamps: Lamp[] = Array.from({ length: LAMPS }, newLamp);
  private readonly beam = new Quaternion();
  private readonly now: Record<Dial, number> = { head: 0, flood: 0, lantern: 0, spark: 0, fog: 0, beam: 0, halo: 0 };
  private readonly tint = new Color();
  private readonly lead = new Damped(2.4, LEAD);
  private readonly spot = newSpot();
  private readonly p = new Vector3();
  private time = 0;
  /** the furthest that the spark has been, body lengths */
  private furthest = 0;
  /** brightness of the dust and of the stream */
  dust = 0.05;
  stream = 1;
  readonly sparkColor = new Color('#ffd9a0');
  /** lamps that belong to the wonders around you */
  guests: readonly Lamp[] = [];
  /** 0..1, how much of your own light is out, for what glows by itself */
  dim = 0;
  /** somewhere else for the spark to be */
  guide: Readonly<{ at: Vector3; size: number }> | null = null;
  private readonly led = new Damped(1.6);

  constructor(private readonly route: Route, private readonly room: Room) {}

  /** Light up at once, for a start in the middle. */
  settle(app: App, leg: LegId): void {
    for (const name of DIALS) this.now[name] = GLOW[leg][name];
    this.tint.set(GLOW[leg].tint);
    this.beam.copy(app.universe.traveller.quat);
    this.lead.reset(LEAD);
    this.led.reset();
    this.furthest = 0;
  }

  update(dt: number, app: App, pilot: VoyagePilot, leg: LegId): void {
    const { lamps, now, route, spark, p } = this, { traveller: t } = app.universe, want = GLOW[leg], { list } = app.lights.lamps, { air } = app.stack;
    this.time += dt;
    const k = 1 - Math.exp(-dt / 0.7);
    for (const name of DIALS) now[name] += (want[name] - now[name]) * k;
    this.tint.lerp(color.set(want.tint), k);
    air.density = now.fog;
    air.beam = now.beam;
    air.halo = now.halo;
    air.tint.copy(this.tint);

    list.length = 0;
    // The beams follow your head a moment later, like lamps on a helmet.
    this.beam.slerp(t.quat, dt > 0 ? 1 - Math.exp(-9 * dt) : 1);
    for (const side of [-1, 1]) {
      const l = lamps[list.length]!, x = Math.min(HEAD.x, HEAD.share * (this.room.limit(pilot.u, side < 0 ? Math.PI : 0) + 0.5));
      l.at.set(side * x, HEAD.y, HEAD.z).applyQuaternion(t.quat).multiplyScalar(t.size).add(t.pos);
      l.aim.set((-side * x) / HEAD.meet, -HEAD.y / HEAD.meet, -1).normalize().applyQuaternion(this.beam);
      l.color.set('#fff0dc').multiplyScalar(now.head * (1 - this.dim));
      Object.assign(l, { cone: HEAD.cone, core: HEAD.core, reach: HEAD.reach });
      list.push(l);
    }

    // The spark flies ahead, further when you hurry.
    const way = pilot.speed < -0.5 ? -1 : 1;
    const u = Math.min(route.length, Math.max(0, pilot.u + this.lead.to(way * (LEAD + 0.35 * Math.abs(pilot.speed)), dt)));
    this.furthest = Math.max(this.furthest, u);
    route.sample(u, spark);
    const swing = this.time * 1.7, wide = 0.45 * Math.min(1, this.room.limit(u, swing));
    p.copy(spark.right).multiplyScalar(Math.cos(swing) * wide).addScaledVector(spark.up, Math.sin(swing * 1.3) * wide);
    spark.at.addScaledVector(p, spark.size);
    const led = this.led.to(this.guide ? 1 : 0, dt);
    if (this.guide) {
      spark.at.lerp(this.guide.at, led);
      spark.size += (this.guide.size - spark.size) * led;
    }
    // Three lamps throw shadows. If a wonder brings a light of its own, that is the third.
    const [first, ...others] = this.guests;
    if (first) list.push(first);
    const s = lamps[list.length]!;
    s.at.copy(spark.at);
    s.color.set('#ffd9a0').multiplyScalar(now.spark * (0.9 + 0.1 * Math.sin(this.time * 9)));
    Object.assign(s, { cone: -2, core: 0.5 * (spark.size / t.size), reach: 16 * Math.max(1, spark.size / t.size), halo: 0.9 });
    list.push(s);

    const flood = lamps[list.length]!;
    flood.at.set(0, FLOOD.y, 0).applyQuaternion(t.quat).multiplyScalar(t.size).add(t.pos);
    flood.color.set('#fff4e6').multiplyScalar(now.flood * (1 - this.dim));
    Object.assign(flood, { cone: -2, core: FLOOD.core, reach: FLOOD.reach, halo: 0 });
    list.push(flood);

    list.push(...others);

    // Lanterns stand along the way. The spark lights them as it passes, and they still burn when you come back.
    if (now.lantern > 0.05) {
      const first = Math.ceil((pilot.u - WAKE) / APART), last = Math.floor(Math.min(this.furthest, pilot.u + WAKE) / APART);
      for (let i = last; i >= first && list.length < LAMPS; i--) {
        const at = i * APART;
        if (at < 0 || at > route.length || GLOW[route.leg(at)].lantern === 0) continue;
        const lit = smoothstep(0, 1.6, this.furthest - at) * (1 - smoothstep(WAKE - 4, WAKE, Math.abs(pilot.u - at)));
        if (lit < 0.01) continue;
        const spot = route.sample(at, this.spot), a = i * TURN, away = HANG * this.room.limit(at, a), look = GLOW[route.leg(at)];
        const l = lamps[list.length]!, ratio = spot.size / t.size;
        l.at.copy(spot.at).addScaledVector(spot.right, Math.cos(a) * away * spot.size).addScaledVector(spot.up, Math.sin(a) * away * spot.size);
        l.color.set(i % 3 ? look.color : look.other).multiplyScalar(now.lantern * lit);
        Object.assign(l, { cone: -2, core: 0.7 * ratio, reach: 13 * ratio, halo: 1 });
        list.push(l);
      }
    }
  }

  /** Back to the light of the other modes. */
  off(app: App): void {
    app.lights.lamps.list.length = 0;
    app.stack.air.density = app.stack.air.beam = app.stack.air.halo = 0;
  }
}
