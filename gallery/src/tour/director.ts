import { Quaternion, Vector2, Vector3 } from 'three/webgpu';
import type { App, System } from '../core/app';
import type { Traveller } from '../core/universe';
import { CUE_DEFAULTS } from '../data/cues';
import { FRAMES, MICRO_ORIGIN } from '../data/layout';
import { QUOTES } from '../data/quotes';
import type { QuoteView, ScreenCallout } from '../ui/model';
import type { Scene } from '../sim/types';
import { VIEWS } from './chapters/07-symphony';
import { Film, type VoiceClips } from './film';
import { Follower } from './follow';
import { type CameraPose, CameraPath, aim, drift, newPose, poseOf, pullBack } from './path';
import type { SfxEvent } from './types';

/** What the tour shows and says right now. One object, updated in place every frame. */
export interface TourView {
  /** the tour owns the camera, the look and the story cues */
  active: boolean;
  paused: boolean;
  /** the film rests on its last frame; the cues are free for workloads */
  interactive: boolean;
  /** `card`: the second at which its title is due */
  chapter: { index: number; count: number; title: string; t: number; duration: number; card: number } | null;
  subtitle: string | null;
  quote: QuoteView | null;
  callouts: ScreenCallout[];
  letterbox: number;
  /** Clip runtime/audio/vo/<id>.mp3 and the second we are at. It holds its own pauses. */
  voice: { id: string; at: number; playing: boolean };
  /** sounds that became due since the last frame */
  sfx: SfxEvent[];
}

/** Where free flight takes over. */
export interface HandOver extends Traveller {
  /** metres per second */
  velocity: Vector3;
}

/** Free flight may move the two finest frames, and this vector with them, so remember where the film needs them. */
const ANCHOR = MICRO_ORIGIN.clone();
/** The film is framed for this shape. Narrower windows get a wider lens, not a cropped subject. */
const ASPECT = 16 / 9;
/** seconds to fade up after a jump, and to glide in from where you are */
const FADE = 0.7, GLIDE = 2.4;
/** Seconds of breath before a sentence that is taken up again. */
const BREATH = 0.3;
const DEG = Math.PI / 180;

const smooth = (x: number, a: number, b: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Plays the film. Camera, look, cues and captions are functions of film time alone, so a jump lands
 * on exactly the frame that playing would have reached.
 */
export class TourDirector implements System {
  readonly film: Film;
  readonly view: TourView = {
    active: false, paused: false, interactive: false, chapter: null, subtitle: null, quote: null, callouts: [],
    letterbox: 0, voice: { id: '', at: 0, playing: false }, sfx: [],
  };

  private state: 'idle' | 'playing' | 'paused' | 'resting' = 'idle';
  private time = 0;
  private index = 0;
  private readonly pose = newPose();

  /** After play(): what was on screen before, and how long ago. */
  private arrival: { pose: CameraPose; look: number[]; cues: number[] } | 'due' | 'fade' | null = null;
  private arrived = 0;
  /** 0..1, how far a held frame has settled into its idle sway */
  private rest = 0;
  private resting = 0;
  /** the clock of the camera's slow wander: it runs on while the film is held, so nothing jumps when it goes on */
  private drifting = 0;
  /** what the resting film looks at instead of its last frame, and the camera that goes there */
  private scene: Scene | null = null;
  private readonly views = new Map(Object.entries(VIEWS).map(([id, key]) => [id, new CameraPath([key, { ...key, t: key.t + 1 }])]));
  private readonly follower = new Follower();
  private following = false;
  /** the cues have been told where the resting film wants them; from then on the jobs may move them */
  private told = false;

  private readonly progress = { index: 0, count: 0, title: '', t: 0, duration: 0, card: 0 };
  private readonly callouts: { t0: number; t1: number; at: Vector3; view: ScreenCallout }[][];
  private readonly quotes: (QuoteView | null)[];
  private readonly screen = new Vector2();
  private readonly point = new Vector3();
  private readonly unturn = new Quaternion();

  /** Voice timings come from src/data/voice.json when it exists; pass others to try them out. */
  constructor(voice?: VoiceClips) {
    const { chapters } = (this.film = new Film(voice));
    this.callouts = chapters.map((c) => c.callouts.map((k, i) => ({
      t0: k.t0, t1: k.t1, at: FRAMES[k.frame].toAbs(new Vector3(...k.at)),
      view: { id: `${c.id}.${i}`, title: k.title, detail: k.detail, bus: k.bus, x: 0, y: 0, side: k.side ?? 'right', ink: k.ink, alpha: 0 },
    })));
    this.quotes = chapters.map(({ quote }) => (quote ? { ...QUOTES[quote.id]!, alpha: 0 } : null));
  }

  /** Start the film, or jump within it. Fades up from black, or glides in if you are close to that view already. */
  play(chapter = 0, t = 0, glide = false): void {
    this.go(chapter, t);
    this.state = 'playing';
    this.arrival = glide ? 'due' : 'fade';
    this.arrived = 0;
  }

  /** The beginning of the sentence spoken at a moment, or that moment itself if nobody speaks. */
  sentence(chapter: number, t: number): number {
    const said = this.film.chapters[chapter]!.subtitles.find((s) => t > s.t0 && t < s.t1);
    return said ? Math.max(0, said.t0 - BREATH) : t;
  }

  /** What the film shows at a moment: the camera, and the value of a cue. */
  moment(chapter: number, t: number): { pose: CameraPose; cue: (name: string) => number } {
    const { film } = this, time = film.chapters[chapter]!.start + t;
    return {
      pose: film.path.sample(time, newPose()),
      cue: (name) => film.cues.find((c) => c.name === name)?.track.at(time) ?? CUE_DEFAULTS[name] ?? 0,
    };
  }

  pause(): void {
    if (this.state === 'playing') this.state = 'paused';
  }

  resume(): void {
    if (this.state === 'paused') this.state = 'playing';
  }

  /** Jump without a transition. A paused film stays paused. */
  seek(chapter: number, t = 0): void {
    this.go(chapter, t);
    if (this.state !== 'paused') this.state = 'playing';
    this.arrival = null;
  }

  /** While the film rests on its last frame: glide to one of the finale's views, or back with null. */
  watch(scene: Scene | null): void {
    this.scene = scene;
  }

  /** Let go. The picture stays as it is; camera, look and cues belong to the caller from here. */
  stop(app: App): HandOver {
    const { pos, quat, size, fov } = app.universe.traveller;
    const velocity = new Vector3();
    if (this.state === 'playing') {
      const step = 1 / 120;
      const eye = (t: number): Vector3 => aim(this.film.path.sample(t, newPose())).eye;
      velocity.copy(eye(this.time + step)).sub(eye(this.time - step)).divideScalar(2 * step);
    }
    this.state = 'idle';
    this.arrival = null;
    const { view } = this;
    view.active = view.paused = view.interactive = view.voice.playing = false;
    view.chapter = view.subtitle = view.quote = null;
    view.callouts.length = view.sfx.length = view.letterbox = 0;
    return { pos: pos.clone(), quat: quat.clone(), size, fov, velocity };
  }

  update(dt: number, app: App): void {
    this.view.sfx.length = 0;
    if (this.state === 'idle') return;
    if (this.state === 'playing') this.advance(dt);
    this.anchor(app);
    this.shoot(dt, app);
    this.caption(app);
  }

  private go(chapter: number, t: number): void {
    const { chapters } = this.film;
    this.index = Math.min(chapters.length - 1, Math.max(0, chapter));
    const c = chapters[this.index]!;
    this.time = c.start + Math.min(c.duration - 1e-3, Math.max(0, t));
    this.drifting = this.time;
    this.rest = this.resting = 0;
    this.told = false;
  }

  private advance(dt: number): void {
    const { film, view } = this;
    const before = this.time;
    this.time = Math.min(film.duration, before + dt);
    for (const s of film.sfx) if (s.t >= before && s.t < this.time) view.sfx.push(s);
    this.index = film.chapterAt(this.time);
    if (this.time === film.duration) this.state = 'resting';
  }

  /** Free flight can leave the wiring under another part of the die. Bring it back to where the film dives. */
  private anchor({ universe, clock }: App): void {
    if (FRAMES.micro.origin.equals(ANCHOR)) return;
    // Refused while wiring is on screen, so first step back to a size at which there is none.
    universe.traveller.size = 1;
    universe.place(clock.time, 0);
    universe.anchor(ANCHOR);
  }

  private shoot(dt: number, app: App): void {
    const { film, time, pose, state } = this;
    const { traveller, camera } = app.universe;
    if (this.arrival === 'due') {
      this.arrival = {
        pose: poseOf(traveller, app.look.focus), look: film.look.map((l) => app.look[l.name]), cues: film.cues.map((c) => app.cues.get(c.name)),
      };
    }
    const view = state === 'resting' && this.scene ? this.views.get(this.scene)! : null;
    this.drifting += dt;
    drift(view ? view.sample(0, pose) : film.path.sample(time, pose), this.drifting);

    // A held frame keeps breathing: barely when paused, a slow sway around the open machine at the end.
    this.rest += ((state === 'playing' ? 0 : 1) - this.rest) * (1 - Math.exp(-dt / 1.2));
    this.resting = this.rest < 1e-3 ? 0 : this.resting + dt;
    const sway = this.rest * (state === 'resting' ? 5 : 0.2);
    pose.az += sway * Math.sin(this.resting * 0.085);
    pose.el += sway * 0.25 * Math.sin(this.resting * 0.061);
    if (state !== 'resting') this.following = false;
    else {
      if (!this.following) this.follower.reset(pose);
      this.following = true;
      this.follower.step(pose, dt);
    }

    this.arrived += dt;
    const { arrival } = this;
    const from = arrival !== null && typeof arrival === 'object' ? arrival : null;
    const old = from ? 1 - smooth(this.arrived, 0, GLIDE) : 0;
    if (from) pullBack(pose, from.pose, old);
    aim(pose);
    traveller.pos.copy(pose.eye);
    traveller.quat.copy(pose.quat);
    traveller.size = pose.size;
    traveller.fov = camera.aspect >= ASPECT ? pose.fov
      : (2 / DEG) * Math.atan(Math.tan(pose.fov * 0.5 * DEG) * Math.min(1.6, ASPECT / camera.aspect));

    for (let i = 0; i < film.look.length; i++) {
      const { name, track } = film.look[i]!, v = track.at(time);
      app.look[name] = from ? v + (from.look[i]! - v) * old : v;
    }
    if (arrival === 'fade') app.look.exposure *= smooth(this.arrived, 0, FADE);
    app.look.focus = pose.focus;
    const resting = state === 'resting';
    for (let i = 0; i < film.cues.length && !(resting && this.told); i++) {
      const { name, track } = film.cues[i]!, v = track.at(time);
      if (resting) app.cues.set(name, v, from ? Math.max(0, GLIDE - this.arrived) : 0);
      else app.cues.set(name, from ? v + (from.cues[i]! - v) * old : v);
    }
    this.told = resting;
    this.view.letterbox = film.letterbox.at(time) * (1 - old);
    if (this.arrived > GLIDE) this.arrival = null;
  }

  private caption(app: App): void {
    const { film, view, progress, state } = this;
    const c = film.chapters[this.index]!;
    const t = this.time - c.start;
    view.active = true;
    view.paused = state === 'paused';
    view.interactive = state === 'resting' && c.interactive === true;
    progress.index = this.index;
    progress.count = film.chapters.length;
    progress.title = c.title;
    progress.t = t;
    progress.duration = c.duration;
    progress.card = c.card;
    view.chapter = progress;

    view.subtitle = null;
    for (const s of c.subtitles) if (t >= s.t0 && t < s.t1) view.subtitle = s.text;

    const quote = this.quotes[this.index]!;
    view.quote = null;
    if (quote && c.quote && t > c.quote.t0 && t < c.quote.t1) {
      quote.alpha = smooth(t, c.quote.t0, c.quote.t0 + 1.1) * (1 - smooth(t, c.quote.t1 - 0.8, c.quote.t1));
      view.quote = quote;
    }

    view.voice.id = c.id;
    view.voice.at = Math.max(0, t - c.voiceAt);
    view.voice.playing = state === 'playing' && t >= c.voiceAt;

    view.callouts.length = 0;
    app.renderer.getSize(this.screen);
    this.unturn.copy(this.pose.quat).invert();
    for (const k of this.callouts[this.index]!) {
      if (t <= k.t0 || t >= k.t1) continue;
      this.project(k.at, k.view, app.universe.camera.aspect, app.universe.traveller.fov);
      k.view.alpha *= smooth(t, k.t0, k.t0 + 0.6) * (1 - smooth(t, k.t1 - 0.5, k.t1));
      if (k.view.alpha > 0) view.callouts.push(k.view);
    }
  }

  /** To CSS pixels, in doubles, so it is as steady at a nanometre as at a metre. Fades towards the edges. */
  private project(at: Vector3, out: ScreenCallout, aspect: number, fov: number): void {
    const p = this.point.copy(at).sub(this.pose.eye).applyQuaternion(this.unturn);
    const reach = -p.z * Math.tan(fov * 0.5 * DEG);
    const x = p.x / (reach * aspect), y = p.y / reach;
    out.x = (0.5 + x * 0.5) * this.screen.x;
    out.y = (0.5 - y * 0.5) * this.screen.y;
    out.alpha = p.z < 0 ? (1 - smooth(Math.abs(x), 0.9, 0.98)) * (1 - smooth(Math.abs(y), 0.78, 0.88)) : 0;
  }
}
