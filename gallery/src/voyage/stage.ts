import { BufferGeometry, Color, Line, LineBasicNodeMaterial, Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import { type Anchor, WONDERS } from '../data/wonders';
import type { Quality } from '../core/quality';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { FRAMES } from '../data/layout';
import { smoothstep } from '../flight/sdf';
import { closeUp } from '../render/materials';
import { mist } from '../render/mist';
import type { N } from '../render/tsl';
import { Streaks } from '../sim/streaks';
import type { ArteryStage } from './artery';
import { Cell } from './cell';
import type { CityStage } from './city';
import { Crystal } from './crystal';
import { Drift } from './drift';
import type { LegId } from './keys';
import { Route } from './route';
import type { Voyage } from './voyage';
import { Effects } from './wonders';

/** Lines and specks of light on screen at once. */
const MOST = 90_000, MOST_THROUGH = 12_000;

/** How much brighter a stroke of light has to be in the mist of the city to count as a solid thing. */
const SOLID = 1.6;

/** Where the inside of the heat pipe can be seen from. */
const BY_THE_PIPE: ReadonlySet<LegId> = new Set(['copper', 'artery', 'wheel']);

/** The dark inside the crystal. */
const DEEP = new Color('#061126');

/** The whole way as a plain line that shows through the machine, for browsers that cannot paint it in light. */
function thread(route: Route): Line {
  const points: Vector3[] = [], end = route.bend('out', 3);
  for (let u = route.bend('approach', 1); u < end; u += 0.5) {
    const p = new Vector3();
    route.point(u, p);
    points.push(FRAMES.macro.toLocal(p));
  }
  const line = new Line(new BufferGeometry().setFromPoints(points), new LineBasicNodeMaterial({ color: '#ffb45c', transparent: true, depthTest: false, depthWrite: false }));
  line.frustumCulled = false;
  line.renderOrder = 9;
  return line;
}

/** What the pictures of the voyage add to the machine. Hidden and idle in every other mode. */
export class VoyageStage extends Stage {
  readonly id = 'voyage';
  readonly frame = 'macro';
  readonly presenceRange = [0, 0, 1e3, 1e4] as const;
  readonly cell = new Cell();
  readonly crystal = new Crystal(this.cell);
  readonly route = new Route();
  /** null where there are no compute shaders */
  effects: Effects | null = null;
  private voyage: Voyage | null = null;
  private ctx!: StageContext;
  private streaks: Streaks | null = null;
  /** light that shines through the machine */
  private through: Streaks | null = null;
  private drift: Drift | null = null;
  private line: Line | null = null;
  private live = 0;

  constructor(private readonly app: App, private readonly artery: ArteryStage, readonly city: CityStage) {
    super();
  }

  /** The voyage begins, or with null it is over and the machine is as it was. */
  show(voyage: Voyage | null): void {
    this.voyage = voyage;
    this.cell.forget();
    this.artery.cut(voyage !== null);
    this.city.on = voyage !== null;
    closeUp.width.value = voyage ? 6 : 14;
    closeUp.strength.value = voyage ? 0.5 : 1;
  }

  override get particles(): number {
    return this.live;
  }

  override async load(ctx: StageContext): Promise<void> {
    this.ctx = ctx;
    this.root.add(this.cell.group);
    this.cell.group.add(this.crystal.group);
    this.cell.group.visible = false;
    if (!(ctx.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
      this.root.add((this.line = thread(this.route)));
      this.line.visible = false;
      return;
    }
    const streaks = (this.streaks = new Streaks({ max: MOST, minWidth: 1.3, maxWidth: 0.09, heat: 0.75, painted: true }));
    streaks.uZoom.value = 1;
    this.cell.group.add(streaks.object);
    this.drift = new Drift(streaks, this.cell, this.app.lights.lamps.air, { dust: 60_000, stream: 16_000 });
    const through = (this.through = new Streaks({ max: MOST_THROUGH, minWidth: 1.5, maxWidth: 0.03, heat: 0.6, painted: true, through: true }));
    this.cell.group.add(through.object);
    this.effects = new Effects(streaks, through, this.route, WONDERS.slice(0, -1).map((w) => this.middle(w)));
  }

  /** Where a wonder is, body lengths. */
  middle({ from, to }: { from: Anchor; to: Anchor }): number {
    return (this.route.bend(...from) + this.route.bend(...to)) / 2;
  }

  override setQuality(q: Quality): void {
    this.drift?.setQuality(Math.round(q.airParticles * 0.2), Math.round(4000 + q.airParticles * 0.04));
  }

  override update(t: StageTick): void {
    const { voyage, cell, streaks, through, drift } = this;
    cell.group.visible = voyage !== null;
    if (this.line) {
      const from = this.route.bend('out', 3), drawn = voyage ? smoothstep(from, from + 6, voyage.pilot.u) : 0;
      this.line.visible = drawn > 0;
      (this.line.material as LineBasicNodeMaterial).opacity = drawn;
    }
    if (streaks) streaks.uSolid.value = 0.25 + SOLID * mist.on.value;
    // The city turns this up again while it can be seen.
    mist.on.value = 0;
    this.live = 0;
    this.artery.near = voyage !== null && BY_THE_PIPE.has(voyage.leg);
    if (!voyage) return cell.forget();
    const { universe, lights: { lamps }, stack: { air } } = this.app;
    cell.place(universe);
    const { route, room, pilot, lights, slow } = voyage, nodes: N[] = [];
    for (const e of this.effects?.all ?? []) if (e.tick({ dt: t.dt, time: t.time, slow, app: this.app, cell, route, pilot, spark: lights.spark.at })) nodes.push(...e.nodes);
    this.crystal.update(slow, route, pilot, 0.5);
    lamps.update(universe);
    // Inside the crystal there is nothing else, and the light does not carry far.
    const { inside } = this.crystal;
    if (inside > 0.999) for (const s of universe.stages) if (s.id === 'micro' || s.id === 'nano') s.root.visible = false;
    air.density += 0.17 * inside;
    air.tint.lerp(DEEP, inside);
    if (!streaks || !through || !drift) return;
    for (const s of [streaks, through]) {
      s.uZoom.value = cell.uZoom.value;
      s.uShift.value.copy(cell.uShift.value);
      s.uStep.value = 0;
      s.aim(this.ctx.camera, cell.group.matrixWorld);
    }
    // Drawing nothing still costs a little.
    through.object.visible = this.effects!.daylight.strength > 0 || this.effects!.wheel.far > 0.01;
    drift.facing.copy(universe.traveller.quat);
    // At the end there is only the thread to look at.
    drift.set(lights.dust, lights.stream * (1 - 0.9 * this.effects!.daylight.strength), lights.sparkColor, 5);
    nodes.push(...drift.update(t.dt * voyage.pace, slow, route, room, pilot, lights.spark.at, lights.spark.size, air));
    this.live = drift.dust.count + drift.stream.count;
    this.ctx.renderer.compute([streaks.reset, through.reset, ...nodes]);
  }
}
