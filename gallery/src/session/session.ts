import { Usage } from '../usage';
import { sim } from '../telemetry';
import type { App, System } from '../core/app';
import type { QualityId } from '../core/quality';
import { recall, remember } from '../core/store';
import type { OrbitPose } from '../core/zoom';
import { AudioEngine } from '../audio/engine';
import type { SfxId } from '../audio/types';
import { componentFor } from '../data/components';
import { fromChip } from '../data/layout';
import { type FlightZone, ZONES, zonePose } from '../data/zones';
import { Autofocus } from '../flight/autofocus';
import { CollisionWorld } from '../flight/collision';
import { FlightController } from '../flight/controller';
import { FlightInput } from '../flight/input';
import { hotspotOf, Markers } from '../flight/markers';
import { Places } from '../flight/places';
import type { Scene } from '../sim/types';
import type { DieStage } from '../stages/die';
import { TourDirector } from '../tour/director';
import { Hud } from '../ui/hud';
import type { AudioView, HudActions, HudState, WorkloadView } from '../ui/model';
import { reducedMotion } from '../ui/motion';
import type { VoyageStage } from '../voyage/stage';
import { Voyage } from '../voyage/voyage';
import { Curtain } from './curtain';
import { Meter } from './meter';
import { FlightStory, type Openness } from './story';
import { titleShot } from './title';

/** The simulated jobs, as the session needs them (sim/workloads.ts). */
export interface Jobs extends System {
  /** start one, or stop with null */
  run(id: string | null): void;
  view(): WorkloadView;
  onStage: (scene: Scene | null) => void;
}

/** Sizes at which the whole board or chip is in view, so watching a job makes sense. Metres. */
const WATCHING = [3e-4, 0.1] as const;
const STORE = 'mst.quality';

export function savedQuality(): QualityId | null {
  const id = recall(STORE);
  return id === 'high' || id === 'ultra' || id === 'overdrive' ? id : null;
}

/**
 * Who has the camera: the title, the film, the stream that carries you through the machine, or you
 * alone. Everything the player can do ends up here, and every frame goes through update() in one
 * fixed order: camera, then what depends on it, then sound and words, so nothing on screen lags
 * behind the picture.
 */
export class Session implements System, HudActions {
  readonly tour = new TourDirector();
  readonly voyage: Voyage;
  readonly world = new CollisionWorld();
  readonly flight: FlightController;
  readonly input: FlightInput;
  readonly audio: AudioEngine;
  readonly story = new FlightStory();
  readonly markers = new Markers(this.world);
  readonly hud: Hud;
  readonly state: HudState;

  private readonly usage = new Usage();
  private readonly focus = new Autofocus();
  private readonly places = new Places();
  private readonly meter = new Meter();
  private readonly curtain: Curtain;
  /** where the film and the voyage were left, and whether you are flying back into the film */
  private left = { chapter: 0, t: 0, u: 0 };
  private returning = false;
  private wasHot: string | null = null;

  constructor(private readonly app: App, canvas: HTMLElement, ui: HTMLElement, private readonly jobs: Jobs, stage: VoyageStage, audio = new AudioEngine()) {
    this.audio = audio;
    this.voyage = new Voyage(stage);
    this.input = new FlightInput(canvas);
    this.flight = new FlightController(this.world, this.input);
    this.input.onClick = () => this.click();
    // In the finale the camera follows the work. In flight it is yours.
    jobs.onStage = (scene) => this.tour.watch(scene);
    this.curtain = new Curtain(ui);
    this.hud = new Hud(ui, this);
    this.state = {
      mode: 'loading', progress: 0, time: 0, size: app.universe.traveller.size, place: '',
      telemetry: this.meter.view, quality: app.quality.id,
      resting: false, chapter: null, chapters: this.tour.film.chapters.map(({ title, duration }) => ({ title, duration })),
      paused: false, letterbox: 0, subtitle: null, quote: null, callouts: this.tour.view.callouts, hotspots: this.markers.view, inspect: null,
      flight: null, voyage: null, workload: null, audio: audio.view(), zones: ZONES, zoneMenu: false, open: false, clean: false,
    };
  }

  // ---- what the player can do

  startTour(chapter?: number): void {
    const { left, state } = this;
    if (state.mode === 'loading' || (state.mode === 'tour' && chapter === undefined)) return;
    if (chapter === undefined && state.mode === 'flight') this.flyBack();
    else if (state.mode === 'title' && !chapter) {
      this.roll(0, 0, true);
      this.audio.play('confirm');
    } else this.curtain.cut(() => (chapter === undefined ? this.roll(left.chapter, left.t) : this.roll(chapter, 0)));
  }

  /** Take the controls, from the title or in the middle of the film. */
  startFlight(): void {
    const { app, flight, state, story, tour } = this;
    if (state.mode === 'loading' || state.mode === 'flight') return;
    if (state.mode === 'voyage') return this.stepOff();
    const { traveller } = app.universe;
    if (state.mode === 'tour') {
      this.mark();
      const { velocity, size } = tour.stop(app);
      flight.enabled = true;
      flight.carry(velocity, size);
      this.audio.stop(undefined, 0.6);
    } else flight.enabled = true;
    story.adopt(app.cues, traveller.pos, traveller.size, this.jobs.view().active !== null);
    this.focus.start(app.look.focus);
    state.mode = 'flight';
    this.audio.play('confirm');
  }

  /** Let the stream take you, from where you left it, or to one of the sights on its way. */
  startVoyage(wonder?: string): void {
    const { mode, voyage } = this.state;
    if (mode === 'loading' || (mode === 'voyage' && wonder === undefined && !voyage?.over)) return;
    this.audio.play('confirm');
    this.curtain.cut(() => this.embark(wonder));
  }

  /** Pause or go on. Once the film is over, watch it again. */
  togglePause(): void {
    if (this.tour.view.interactive) this.startTour(0);
    else if (this.tour.view.paused) this.tour.resume();
    else this.tour.pause();
  }

  seek(chapter: number, t = 0): void {
    if (this.state.mode !== 'tour') return;
    this.jobs.run(null);
    this.tour.seek(chapter, t);
    this.audio.stop(undefined, 0.15);
    this.app.stack.cut();
  }

  setQuality(id: QualityId): void {
    const previous = this.state.quality;
    this.app.setQuality(id);
    this.state.quality = id;
    remember(STORE, id);
    if (previous !== id) sim('sim_quality_change', this.state.mode, { quality_from: previous, quality_to: id });
  }

  jump(zone: string): void {
    const destination = this.travelToZone(zone);
    if (destination) sim('sim_zone_jump', this.state.mode, { zone_id: destination.id });
  }

  private travelToZone(zone: string): FlightZone | undefined {
    const z = ZONES.find((o) => o.id === zone);
    if (!z || this.state.mode !== 'flight') return;
    // The finest places are described where the film visits them.
    this.flight.returnWiring(this.app.universe);
    this.returning = false;
    this.travel(zonePose(z), z.size, z.cues, z.title);
    return z;
  }

  openZoneMenu(open: boolean): void {
    if (this.state.mode !== 'flight') return;
    this.state.zoneMenu = open;
    // Typing the name of a place must not fly you there by hand.
    this.input.enabled = !open;
  }

  inspect(id: string | null): void {
    const entry = id === null ? null : componentFor(hotspotOf(id));
    if (entry && entry !== this.state.inspect) {
      this.audio.play('chime');
      sim('sim_part_inspect', this.state.mode, { part_id: entry.id });
    }
    this.state.inspect = entry;
    if (entry) this.input.release();
  }

  runWorkload(id: string | null): void {
    const before = this.jobs.view().active;
    this.jobs.run(id);
    const active = this.jobs.view().active;
    if (active) sim('sim_workload', this.state.mode, { job_id: active, action: 'start' });
    else if (id === null && before) sim('sim_workload', this.state.mode, { job_id: before, action: 'stop' });
    this.audio.play(id === null ? 'focus' : (`swell-${id}` as SfxId));
  }

  toggleOpen(): void {
    if (this.state.mode !== 'flight') return;
    // It cannot close around you, nor while you are on your way into it: step back out to the desk.
    if (this.story.open && (this.flight.travelling || this.inTheWay())) {
      this.travelToZone('desk');
      return;
    }
    this.story.open = !this.story.open;
    // Whoever opens or closes it by hand rides along with what is around them, as always.
    this.flight.stays = false;
    this.audio.play('open');
  }

  setAudio(patch: Partial<AudioView>): void {
    const before = this.audio.view().muted;
    this.audio.setAudio(patch);
    const muted = this.audio.view().muted;
    if (before !== muted) sim('sim_audio_toggle', this.state.mode, { audio_state: muted ? 'muted' : 'unmuted' });
  }

  toggleClean(): void {
    this.state.clean = !this.state.clean;
  }

  backToTitle(): void {
    if (this.state.mode === 'loading' || this.state.mode === 'title') return;
    this.curtain.cut(() => this.toTitle());
  }

  // ---- the frame

  /** Drawing the loading screen, before there is a world to update. */
  loading(progress: number, dt: number): void {
    this.state.progress = progress;
    this.state.time += dt;
    this.hud.update(this.state);
  }

  /** Everything is loaded: fade up on the machine. */
  open(): void {
    for (const stage of this.app.universe.stages) {
      for (const solid of stage.colliders) this.world.add({ frame: stage.frame, distance: (p) => (stage.root.visible ? solid(p) : Infinity) });
      if ('berth' in stage) this.flight.berth = (p, eye) => (stage as DieStage).berth(p, eye);
    }
    this.toTitle();
    this.curtain.reset(1);
    this.usage.ready();
  }

  update(dt: number, app: App): void {
    const { audio, flight, state } = this;
    state.time += dt;
    this.curtain.update(dt);
    if (this.returning) this.rejoin();
    if (state.mode === 'title') this.title(app);
    if (state.mode === 'tour') this.film(dt, app);
    else audio.voice(null);
    flight.update(dt, app);
    if (state.mode === 'flight') this.fly(dt, app);
    if (state.mode === 'voyage') this.sail(dt, app);
    this.jobs.update(dt, app);
    audio.setFlight(state.flight);
    audio.setVoyage(state.mode === 'voyage' ? this.voyage.scorer.score : null);
    audio.update(dt, app);
    this.describe(dt, app);
    this.usage.observe(state, this.tour.film.chapters);
    this.hud.update(state);
  }

  private title(app: App): void {
    const { traveller } = app.universe;
    titleShot(this.walk, traveller);
    app.look.focus = traveller.pos.length();
  }

  /** The voice leads and the picture follows; without a voice the film runs on its own time. */
  private film(dt: number, app: App): void {
    const { audio, tour } = this, { view } = tour;
    let step = dt;
    if (view.chapter) {
      const { id, voiceAt } = tour.film.chapters[view.chapter.index]!;
      const running = !view.paused && !view.interactive;
      const t = view.chapter.t - voiceAt + (running ? dt : 0), heard = audio.voice(id, t);
      if (heard !== null) step = Math.max(0, dt + heard - t);
    }
    tour.update(step, app);
    if (reducedMotion()) app.look.warp = 0;
    for (const s of view.sfx) audio.play(s.id, s.gain === undefined ? undefined : { gain: s.gain });
  }

  private fly(dt: number, app: App): void {
    const { flight, input, markers, state, story } = this;
    // Like the door of a lift, it opens again if you stop on the way out.
    if (!story.open && !flight.travelling && app.cues.get('lift') > 0 && this.inTheWay()) this.toggleOpen();
    story.update(dt, app, flight.travelling);
    this.focus.update(dt, app, this.world);
    if (flight.travelling || state.zoneMenu) markers.clear();
    else markers.update(app, input);
    if (markers.hot !== this.wasHot && markers.hot) this.audio.play('focus', { gain: 0.5 });
    this.wasHot = markers.hot;
  }

  private sail(dt: number, app: App): void {
    const { audio, input, voyage } = this, { over } = voyage.view;
    voyage.hear(audio.levels, dt, app.clock.time);
    voyage.update(dt, app, input.read());
    // At the end there is something to choose, and that takes the pointer.
    if (voyage.view.over && !over) input.release();
    for (const { id, ...how } of voyage.scorer.take()) audio.play(id, how);
  }

  /** Fill in the state the interface draws from. */
  private describe(dt: number, app: App): void {
    const { flight, jobs, state, story, tour: { view } } = this;
    const { traveller } = app.universe, flying = state.mode === 'flight';
    this.meter.update(app);
    const place = this.places.update(dt, app), work = jobs.view();
    state.size = traveller.size;
    state.place = (flying && !flight.travelling && story.place) || place;
    state.voyage = state.mode === 'voyage' ? this.voyage.view : null;
    state.callouts = state.voyage?.names ?? view.callouts;
    state.resting = view.interactive;
    state.chapter = view.chapter;
    state.paused = view.paused;
    state.letterbox = view.letterbox;
    state.subtitle = view.subtitle;
    state.quote = view.quote;
    state.audio = this.audio.view();
    state.open = flying && story.open;
    state.flight = flying ? Object.assign(state.flight ?? { speed: 0, hover: false, locked: false, boost: false }, {
      speed: Math.min(1, flight.speed / 8), hover: flight.hover, locked: this.input.locked, boost: flight.boost,
    }) : null;
    const watching = flying && story.open && !flight.travelling && traveller.size > WATCHING[0] && traveller.size < WATCHING[1] && fromChip(traveller.pos) < 6 * traveller.size;
    state.workload = view.interactive || watching || (flying && work.active !== null) ? work : null;
  }

  /** Seconds of the slow walk around the machine on the title screen, for those who like things to move. */
  private get walk(): number {
    return reducedMotion() ? 0 : this.state.time;
  }

  // ---- changing hands

  /** Remember the sentence at which the film is left. */
  private mark(): void {
    const { left, tour } = this, { chapter } = tour.view;
    if (chapter) Object.assign(left, { chapter: chapter.index, t: tour.sentence(chapter.index, chapter.t) });
  }

  private roll(chapter: number, t: number, glide = false): void {
    const { app, flight, state } = this;
    this.settle();
    this.disembark();
    this.returning = false;
    flight.enabled = false;
    state.mode = 'tour';
    this.tour.play(chapter, t, glide);
    if (!glide) app.stack.cut();
  }

  private embark(wonder?: string): void {
    const { app, flight, input, left, state, voyage } = this, from = state.mode === 'voyage' ? 0 : left.u;
    this.settle();
    if (state.mode === 'tour') {
      this.mark();
      this.tour.stop(app);
    }
    flight.enabled = this.returning = false;
    // The finest wiring has to be where the voyage passes. It only moves while nobody can see it.
    if (state.mode !== 'voyage') {
      app.universe.traveller.size = 1;
      app.universe.place(app.clock.time, 0);
      flight.returnWiring(app.universe);
    }
    state.mode = 'voyage';
    input.enabled = true;
    input.clear();
    voyage.pilot.steady = reducedMotion();
    voyage.start(app, wonder, from);
    const chosen = voyage.wonders.find(w => w.id === wonder);
    if (chosen) sim('sim_wonder_jump', state.mode, { wonder_id: chosen.id });
    app.stack.cut();
  }

  private disembark(): void {
    if (this.state.mode !== 'voyage') return;
    this.left.u = this.voyage.reached;
    this.voyage.end(this.app);
    this.input.enabled = false;
  }

  /** Out of the stream and on by yourself: here if there is room, otherwise where the narrow stretch ends. */
  private stepOff(): void {
    const { app, curtain, voyage, world } = this;
    // Far from the middle of the way you may be inside something that flight takes for solid.
    const landing = voyage.landing ?? (world.distance(app.universe.traveller.pos) < 0 ? voyage.pilot.u : null);
    if (landing === null) this.goFree();
    else curtain.cut(() => {
      voyage.begin(app, landing);
      this.goFree();
      app.stack.cut();
    });
  }

  private goFree(): void {
    const { app, flight, state, story, voyage } = this, { traveller } = app.universe;
    this.left.u = voyage.reached;
    voyage.end(app, true);
    // The keys you hold and the pointer stay as they are, so you fly on.
    flight.enabled = true;
    flight.carry(voyage.velocity(), traveller.size);
    story.adopt(app.cues, traveller.pos, traveller.size, false);
    // An open chip in a closed machine is something only the voyage may show.
    if (app.cues.target('lid') > 0.5) story.open = flight.stays = true;
    this.focus.start(app.look.focus);
    state.mode = 'flight';
    this.audio.play('confirm');
  }

  /** Go to a view by yourself, with the machine opened or closed on the way as it has to be there. */
  private travel(pose: OrbitPose, size: number, cues: Openness, name?: string): void {
    const now = this.app.universe.traveller.size;
    this.story.prepare(cues, pose.at, size, name);
    this.flight.flyTo(pose, undefined, size);
    this.inspect(null);
    this.audio.play(size < now / 4 ? 'shrink' : size > now * 4 ? 'grow' : 'focus');
  }

  /** A part of the closing machine would come down on you. */
  private inTheWay(): boolean {
    const { pos, size } = this.app.universe.traveller;
    return !this.world.closes(pos, size);
  }

  /** To the view at which you left the film. */
  private flyBack(): void {
    const { chapter, t } = this.left, { pose, cue } = this.tour.moment(chapter, t);
    this.jobs.run(null);
    this.travel(pose, pose.size, { lift: Math.round(cue('lift')), lid: Math.round(cue('lid')), reveal: Math.round(cue('reveal')) });
    this.returning = true;
  }

  /** Once you are there the film goes on. Touch the controls before that, and you stay in flight. */
  private rejoin(): void {
    const { app: { universe }, flight, left } = this, home = flight.returnWiring(universe);
    if (flight.travelling) return;
    this.returning = false;
    if (!flight.arrived) return;
    if (home) this.roll(left.chapter, left.t, true);
    else this.curtain.cut(() => this.roll(left.chapter, left.t));
  }

  private toTitle(): void {
    const { app, flight, state, story } = this;
    this.settle();
    this.disembark();
    if (state.mode === 'tour') this.tour.stop(app);
    flight.enabled = this.returning = false;
    this.left = { chapter: 0, t: 0, u: 0 };
    state.mode = 'title';
    // Everything at rest at once: the curtain is down.
    story.prepare({ lift: 0, lid: 0, reveal: 0 }, app.universe.traveller.pos, 1);
    titleShot(this.walk, app.universe.traveller);
    story.update(9, app, true);
    for (const name of app.cues.names()) app.cues.set(name, app.cues.target(name));
    app.stack.cut();
  }

  /** Close whatever is open on top of the picture, and stop what is running. */
  private settle(): void {
    const { audio, jobs, markers, state } = this;
    state.zoneMenu = false;
    state.inspect = null;
    markers.clear();
    jobs.run(null);
    audio.stop(undefined, 0.3);
  }

  private click(): boolean {
    const { hot } = this.markers;
    if (hot) this.inspect(hot);
    else if (this.state.inspect) this.inspect(null);
    else return this.state.voyage?.over === true;
    return true;
  }
}
