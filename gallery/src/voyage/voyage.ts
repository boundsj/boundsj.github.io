import { Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import type { Controls } from '../flight/controls';
import { Damped } from '../flight/controls';
import { smoothstep } from '../flight/sdf';
import { CUE_DEFAULTS } from '../data/cues';
import { type Anchor, WONDERS, type WonderId } from '../data/wonders';
import { DEFAULT_LOOK } from '../render/look';
import type { Levels } from '../audio/voyage';
import type { VoyageView } from '../ui/model';
import type { LegId } from './keys';
import { VoyageLights } from './lights';
import { MoodSetter } from './mood';
import { Names } from './names';
import { VoyagePilot } from './pilot';
import { Room } from './room';
import type { Route } from './route';
import { Scorer } from './scorer';
import type { VoyageStage } from './stage';

/** Lens opening, where walls are close, and body lengths to the plane of focus. */
const APERTURE = 0.0045, NARROW = 0.0012, FOCUS = 7;
const TIGHT: ReadonlySet<LegId> = new Set(['copper', 'artery', 'wheel', 'fins']);
/** Pace of time between the blades of the wheel, and the lengths over which it slows down. */
const STILL = 0.12, EASE = 11;
/** Whoever asks for a wonder arrives this many lengths before it. */
const RUN_UP = 9;
/** Stretches with no room for anybody who flies alone: inside the crystal, inside the heat pipe, between the blades. Whoever steps off there does so at the end of it. */
const NARROWS: readonly (readonly [from: Anchor, to: Anchor])[] = [[['crystal', 0], ['climb', 0]], [['copper', 5], ['wheel', 2]], [['wheel', 6], ['wheel', 11]]];

/** The third way through the machine: a stream that carries you from the intake to the grille, by every wonder on the way. */
export class Voyage {
  readonly route: Route;
  readonly room = new Room();
  readonly pilot: VoyagePilot;
  readonly lights: VoyageLights;
  readonly mood = new MoodSetter();
  readonly names = new Names();
  leg: LegId = 'approach';
  /** for the interface: one object, updated in place */
  readonly view: VoyageView;
  /** where each wonder begins and ends, body lengths */
  readonly wonders: readonly { id: WonderId; from: number; to: number }[];
  /** where the lights of the city go on */
  readonly waking: number;
  /** how fast time passes, and a clock that goes at that pace */
  pace = 1;
  slow = 0;
  /** what it sounds like */
  readonly scorer: Scorer;
  private readonly focus = new Damped(3, Math.log(FOCUS));

  constructor(private readonly stage: VoyageStage) {
    const route = (this.route = stage.route), at = ([leg, bend]: Anchor): number => route.bend(leg, bend);
    this.pilot = new VoyagePilot(route, this.room);
    this.lights = new VoyageLights(route, this.room);
    this.waking = route.bend('city', 3) + 2;
    this.wonders = WONDERS.map((w) => ({ id: w.id, from: at(w.from), to: at(w.to) }));
    this.view = {
      share: 0, wonder: null, waiting: true, over: false, visit: 0,
      wonders: WONDERS.map((w) => ({ id: w.id, title: w.title, line: w.line, at: stage.middle(w) / route.length, seen: false })),
      names: this.names.shown,
    };
    this.scorer = new Scorer(this);
  }

  /** What is painted in light along the way; null where there are no compute shaders. */
  get effects(): VoyageStage['effects'] {
    return this.stage.effects;
  }

  get crystal(): VoyageStage['crystal'] {
    return this.stage.crystal;
  }

  /** The chip is dark, because you are not there yet. */
  get asleep(): boolean {
    return this.stage.city.asleep;
  }

  /** The lights of the city dance to its music. Without sound they keep the beat by themselves. */
  hear(levels: Readonly<Levels> | null, dt: number, time: number): void {
    const { level } = this.stage.city, own = (beats: number): number => 0.5 + 0.35 * Math.sin(time * beats * Math.PI * 2);
    const { low, middle, high } = this.pilot.steady ? { low: 0.6, middle: 0.5, high: 0.5 } : (levels ?? { low: own(1.6), middle: own(0.4), high: own(0.8) });
    // Fast enough to be on the beat, and slow enough that nothing ever flashes.
    level.low += (low - level.low) * (1 - Math.exp(-dt / 0.2));
    level.middle += (middle - level.middle) * (1 - Math.exp(-dt / 0.15));
    level.high += (high - level.high) * (1 - Math.exp(-dt / 0.2));
  }

  /** The wonder that you are in the middle of. */
  get wonder(): WonderId | null {
    return this.view.wonder === null ? null : this.wonders[this.view.wonder]!.id;
  }

  /** Metres per second, as you would fly on if the stream let go of you. */
  velocity(out = new Vector3()): Vector3 {
    const { speed, spot } = this.pilot;
    return out.copy(spot.ahead).multiplyScalar(speed * spot.size);
  }

  /** Where to step off, if that is not possible here: body lengths. */
  get landing(): number | null {
    const { pilot: { u }, route } = this;
    for (const [from, to] of NARROWS) if (u >= route.bend(...from) && u < route.bend(...to)) return route.bend(...to);
    return null;
  }

  /** Where to go on, if you leave now and come back later: body lengths. After the end that is the beginning. */
  get reached(): number {
    return this.view.over ? 0 : this.pilot.u;
  }

  /** Begin at some place on the way, or shortly before a wonder. */
  start(app: App, wonder?: string, from = 0): void {
    const w = this.wonders.find((o) => o.id === wonder);
    if (!w && from === 0) for (const o of this.view.wonders) o.seen = false;
    // A card must not speak of what cannot be drawn here.
    if (!this.effects) WONDERS.forEach((o, i) => { if ('plain' in o) this.view.wonders[i]!.line = o.plain; });
    this.begin(app, w ? w.from - RUN_UP : from);
  }

  /** Begin at some place on the way, with everything there as it should be. */
  begin(app: App, u = 0): void {
    this.view.visit++;
    this.pilot.place(u);
    this.leg = this.route.leg(u);
    this.mood.settle(app, this.leg);
    this.focus.reset(Math.log(FOCUS));
    this.pilot.hold(app.universe.traveller);
    this.lights.settle(app, this.leg);
    this.stage.show(this);
    this.stage.city.settle();
    if (this.effects) this.effects.harp.onPluck = (n) => this.scorer.pluck(n);
    this.describe();
    this.scorer.reset();
    this.update(0, app, null);
  }

  /** Leave the light as the other modes expect it. With `keep` the parts stay as they are, for somebody who goes on from here. */
  end(app: App, keep = false): void {
    this.stage.show(null);
    this.lights.off(app);
    app.look.aperture = DEFAULT_LOOK.aperture;
    app.cues.set('rest', 0, keep ? 1 : 0);
    if (keep) return;
    // The film only says what is different from this.
    Object.assign(app.look, DEFAULT_LOOK, { focus: app.look.focus });
    for (const [name, value] of Object.entries(CUE_DEFAULTS)) app.cues.set(name, value);
  }

  update(dt: number, app: App, controls: Controls | null): void {
    const { pilot, route } = this, { traveller } = app.universe;
    if (controls) pilot.update(dt, controls, traveller);
    else pilot.hold(traveller);
    const before = this.leg;
    this.leg = route.leg(pilot.u);
    // The city sleeps until you come over the edge of it.
    const { city } = this.stage;
    if (before === 'board' && this.leg === 'city') city.sleep();
    else if (city.asleep && (this.leg !== 'city' || pilot.u > this.waking)) city.arrive();
    const { effects, crystal } = this.stage, back = effects?.daylight.strength ?? 0;
    this.mood.update(dt, app, this.leg, city.asleep ? 'asleep' : back > 0.3 ? 'afterglow' : null);
    this.describe();

    // The wheel runs out as you come near, and time with it.
    const { from, to } = this.wonders.find((w) => w.id === 'wheel')!, rest = smoothstep(from - 2 * EASE, from - EASE, pilot.u) * (1 - smoothstep(to, to + EASE, pilot.u));
    app.cues.set('rest', rest);
    this.pace = 1 - (1 - STILL) * smoothstep(from - EASE, from, pilot.u) * (1 - smoothstep(to, to + EASE, pilot.u));
    this.slow += dt * this.pace;
    app.look.focus = traveller.size * Math.exp(this.focus.to(Math.log(FOCUS), dt));
    app.look.aperture += ((TIGHT.has(this.leg) ? NARROW : APERTURE) - app.look.aperture) * (1 - Math.exp(-3 * dt));
    app.look.warp = 0;
    this.lights.dim = 0.94 * back;
    this.lights.guide = back > 0.5 ? effects!.daylight.guide : null;
    this.lights.guests = [...(effects?.all.filter((e) => e.strength > 0.02).flatMap((e) => e.lamps) ?? []), ...(crystal.inside > 0.02 ? crystal.lamps : [])];
    this.lights.update(dt, app, pilot, this.leg);
    this.names.update(dt, app, effects?.daylight);
    this.scorer.update(dt, app.clock.time);
  }

  private describe(): void {
    const { pilot, route, view } = this, here = this.asleep ? -1 : this.wonders.findIndex((w) => pilot.u >= w.from && pilot.u <= w.to);
    view.share = pilot.u / route.length;
    view.wonder = here < 0 ? null : here;
    if (here >= 0) view.wonders[here]!.seen = true;
    view.waiting = !pilot.touched;
    view.over = pilot.u > route.length - 0.5;
  }
}
