import './hud.css';
import { INK } from '../data/palette';
import { Altimeter } from './altimeter';
import { Callouts } from './callouts';
import { Finale } from './finale';
import { KeyGuide, Reticle } from './flight';
import { Hotspots } from './hotspots';
import { Inspector } from './inspect';
import type { HudActions, HudState } from './model';
import { Ease, type Reveal } from './motion';
import { Nav } from './nav';
import { TelemetryPanel } from './telemetry';
import { Title } from './title';
import { ChapterCard, Letterbox, Quote, Subtitles, Timeline } from './tour';
import { type Box, boxOf, type Part, type View } from './view';
import { Shore, Track, WonderCard } from './voyage';
import { ZoneMenu } from './zones';

/** The shape of the film. */
const ASPECT = 2.39;
/** Seconds without a touch after which the film is left alone. */
const PATIENCE = 3;

/**
 * The whole interface. update() is handed the complete state every frame and writes to the page only
 * where something changed. What it remembers is how things look (fades, what is unfolded), never
 * where the story is.
 */
export class Hud {
  private readonly view: View = { s: null as unknown as HudState, dt: 0, w: 0, h: 0, rem: 16, bar: 0, resized: true, idle: false, sheet: false };
  private readonly telemetry: TelemetryPanel;
  private readonly altimeter: Altimeter;
  private readonly guide: KeyGuide;
  private readonly inspector: Inspector;
  private readonly zones: ZoneMenu;
  private readonly nav: Nav;
  private readonly callouts: Callouts;
  private readonly hotspots: Hotspots;
  private readonly parts: Part[];
  /** things written on the picture that pinned labels must keep clear of */
  private readonly written: Reveal[];
  /** where each of them is, and how far it had come into view when that was measured */
  private readonly boxes = new Map<Reveal, { box: Box; at: number }>();
  private readonly frame: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly avoid: Box[] = [];
  private readonly visible = new Ease(1, 0.4);
  private time = 0;
  private touched = 0;
  /** the last time the pointer was used as a pointer, and not to look around */
  private pointed = 0;
  private resized = true;

  constructor(private readonly root: HTMLElement, private readonly actions: HudActions) {
    root.classList.add('hud');
    root.style.setProperty('--ink', INK.primary);

    // Painting order, back to front.
    const letterbox = new Letterbox(root);
    this.callouts = new Callouts(root);
    this.hotspots = new Hotspots(root, actions);
    const reticle = new Reticle(root);
    this.altimeter = new Altimeter(root);
    const card = new ChapterCard(root), quote = new Quote(root), finale = new Finale(root, actions);
    const subtitles = new Subtitles(root), timeline = new Timeline(root, actions);
    this.inspector = new Inspector(root, actions);
    this.guide = new KeyGuide(root);
    this.zones = new ZoneMenu(root, actions);
    this.telemetry = new TelemetryPanel(root, actions);
    this.nav = new Nav(root, actions, () => this.keys());
    const wonder = new WonderCard(root), track = new Track(root, actions), shore = new Shore(root, actions, wonder);
    const title = new Title(root, actions);
    this.parts = [letterbox, reticle, this.altimeter, card, quote, finale, subtitles, timeline, wonder, track, shore, this.inspector, this.guide, this.zones, this.telemetry, this.nav, title];
    this.written = [card.reveal, quote.reveal, ...Object.values(finale.reveals), this.inspector.reveal, this.guide.reveal, this.zones.reveal, wonder.reveal, shore.end];

    window.addEventListener('resize', () => { this.resized = true; });
    // Capture: a key the interface uses is not also a flight control.
    window.addEventListener('keydown', (e) => this.key(e), true);
    const touch = (): void => { this.touched = this.time; };
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) window.addEventListener(type, touch, { passive: true });
    window.addEventListener('pointermove', (e) => { if (!e.buttons && !document.pointerLockElement) this.pointed = this.time; }, { passive: true });
    window.addEventListener('focusin', () => { this.pointed = this.time; });
  }

  update(s: HudState): void {
    const v = this.view;
    v.s = s;
    v.dt = Math.min(0.1, Math.max(0, s.time - this.time));
    this.time = s.time;
    const riding = s.mode === 'voyage';
    // The keys that fly you along are no reason to bring up the controls.
    v.idle = !s.paused && s.time - (riding ? this.pointed : this.touched) > PATIENCE && !this.nav.mixing && !this.root.contains(document.activeElement);
    const still = String(riding && v.idle);
    if (document.body.dataset.still !== still) document.body.dataset.still = still;
    v.sheet = this.guide.open || s.zoneMenu || s.inspect !== null;
    v.resized = this.resized;
    if (this.resized) {
      this.resized = false;
      v.w = window.innerWidth;
      v.h = window.innerHeight;
      v.rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      this.boxes.clear();
    }
    v.bar = s.letterbox * Math.max(0, (v.h - v.w / ASPECT) / 2);

    if (this.visible.to(s.clean ? 0 : 1, v.dt)) {
      this.root.style.opacity = this.visible.value.toFixed(3);
      this.root.style.visibility = this.visible.value > 0 ? '' : 'hidden';
    }
    this.altimeter.ghost = this.zones.target;
    for (const p of this.parts) p.update(v);
    this.fence(v);
    this.callouts.update(v, this.frame, this.avoid);
    this.hotspots.update(v, this.frame, this.avoid);
  }

  /** Work out where on the picture there is room for labels. */
  private fence({ w, h, rem, bar }: View): void {
    const f = this.frame;
    f.x0 = 2 * rem;
    f.x1 = Math.min(w, this.altimeter.box.x0) - rem;
    f.y0 = Math.max(bar, 4 * rem) + rem;
    f.y1 = h - Math.max(bar, 4 * rem) - rem;
    this.avoid.length = 0;
    for (const r of this.written) {
      const at = r.ease.value;
      if (at === 0) {
        this.boxes.delete(r);
        continue;
      }
      let known = this.boxes.get(r);
      // Things slide a little on their way in, so look once more when they have come to rest.
      if (!known || (at === 1 && known.at < 1)) this.boxes.set(r, (known = { box: boxOf(r.node), at }));
      this.avoid.push(known.box);
    }
  }

  private key(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const s = this.view.s;
    if (!s) return;
    // Text belongs to its field. A slider or a choice needs only the arrows.
    const field = document.activeElement instanceof HTMLInputElement ? document.activeElement.type : null;
    const taken = s.zoneMenu || field === 'text' || (field !== null && e.key.startsWith('Arrow'));
    if (this.zones.key(e) || (!taken && this.command(e, s))) {
      e.preventDefault();
      e.stopPropagation();
    } else if (taken) e.stopPropagation();
  }

  /** The key list shares its place with the description of a part, so one makes way for the other. */
  private keys(): void {
    this.actions.inspect(null);
    this.guide.toggle();
  }

  /** Keys the interface answers itself. Returns true when it did. */
  private command(e: KeyboardEvent, s: HudState): boolean {
    const { actions, guide, nav } = this;
    const flying = s.mode === 'flight', key = e.key.toLowerCase();
    // A key held down is one wish, not many.
    if (e.repeat && 'mgtkvfo?'.includes(key)) return true;
    if (key === 'm' && s.mode !== 'loading') {
      actions.setAudio({ muted: !s.audio.muted });
      return true;
    }
    if (key === 'g' && s.mode !== 'loading') {
      actions.startVoyage();
      return true;
    }
    const touring = s.mode === 'tour', riding = s.mode === 'voyage';
    if (!flying && !touring && !riding) return false;
    const { activeElement } = document, pressing = activeElement instanceof HTMLButtonElement;
    // With only the picture on screen, a list has to bring the rest back first.
    if (s.clean && (key === 'k' || key === '?' || key === 'tab')) {
      actions.toggleClean();
      // In the tour Tab walks through the controls, and there have to be some to walk through.
      if (key === 'tab' && !flying) return true;
    }
    // While you are carried along they are away, so the first Tab only brings them back.
    if (key === 'tab' && riding && this.view.idle) {
      this.pointed = this.time;
      return true;
    }
    switch (key) {
      case 't': this.telemetry.toggle(); return true;
      case 'k': case '?': this.keys(); return true;
      case 'v': actions.toggleClean(); return true;
      case 'f': if (flying) actions.startTour(); else actions.startFlight(); return true;
      case 'escape':
        if (nav.mixing) nav.mixing = false;
        else if (guide.open) guide.open = false;
        else if (s.inspect) actions.inspect(null);
        else if (activeElement instanceof HTMLElement && this.root.contains(activeElement)) activeElement.blur();
        else return false;
        return true;
    }
    if (flying) {
      if (e.key === 'Tab' && !e.shiftKey) actions.openZoneMenu(true);
      else if (e.key.toLowerCase() === 'o') actions.toggleOpen();
      else return false;
      return true;
    }
    if (!touring) return false;
    if (e.key === ' ' && !pressing && !s.resting) actions.togglePause();
    else if (e.key === 'ArrowLeft') this.skip(s, -5);
    else if (e.key === 'ArrowRight') this.skip(s, 5);
    else if (e.key >= '1' && e.key <= String(s.chapters.length)) actions.seek(Number(e.key) - 1, 0);
    else return false;
    return true;
  }

  /** Move through the film by seconds, across chapter boundaries. */
  private skip(s: HudState, by: number): void {
    if (!s.chapter) return;
    let { index, t } = s.chapter;
    t += by;
    if (t < 0 && index > 0) t += s.chapters[--index].duration;
    else if (t >= s.chapters[index].duration && index < s.chapters.length - 1) t -= s.chapters[index++].duration;
    this.actions.seek(index, Math.max(0, t));
  }
}
