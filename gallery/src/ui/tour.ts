import './tour.css';
import { button, el, icon, Label } from './dom';
import { clock } from './format';
import type { HudActions, HudState } from './model';
import { Ease, FadingText, Reveal } from './motion';
import type { Part, View } from './view';

const PAUSE = '<path d="M7 4.5v11M13 4.5v11"/>';
const PLAY = '<path d="M6.5 4.2v11.6L15.5 10z"/>';
const AGAIN = '<path d="M4.6 7.4a6 6 0 1 1-.5 4M4.4 3.6v4h4"/>';

/** Seconds during which a chapter's title is up, from the moment it is due. */
const CARD_IN = 0.4, CARD_OUT = 4.8;

/** Two black bars that bring the picture to 2.39:1. */
export class Letterbox implements Part {
  private readonly bars = [el('div', 'bar top'), el('div', 'bar bottom')];
  private shown = -1;

  constructor(root: HTMLElement) {
    root.append(...this.bars);
  }

  update({ s }: View): void {
    if (s.letterbox === this.shown) return;
    this.shown = s.letterbox;
    const away = (100 * (1 - s.letterbox)).toFixed(2);
    this.bars[0].style.transform = `translateY(-${away}%)`;
    this.bars[1].style.transform = `translateY(${away}%)`;
  }
}

/** The chapter's name, large, for its first few seconds. */
export class ChapterCard implements Part {
  readonly reveal: Reveal;
  private readonly number = new Label(el('p', 'number'));
  private readonly name = new Label(el('h2'));

  constructor(root: HTMLElement) {
    this.reveal = new Reveal(el('section', 'card', this.number.node, this.name.node), { y: 1.2 }, 0.6);
    root.append(this.reveal.node);
  }

  update({ s, dt, sheet }: View): void {
    const c = s.mode === 'tour' ? s.chapter : null;
    const on = c !== null && c.t > c.card + CARD_IN && c.t < c.card + CARD_OUT;
    // While the old title is still fading, a cut to another chapter must not rename it.
    if (c && this.reveal.ease.value === 0) {
      this.number.set(`Chapter ${c.index + 1}`);
      this.name.set(c.title);
    }
    this.reveal.to(on && !sheet && this.name.node.textContent === c.title ? 1 : 0, dt);
  }
}

/** What the narrator is saying. Two balanced lines at most, announced to screen readers. */
export class Subtitles implements Part {
  private readonly text = new FadingText(el('p'), 0.4, 0.2);

  constructor(root: HTMLElement) {
    const node = el('div', 'subtitles', this.text.node);
    node.setAttribute('aria-live', 'polite');
    root.append(node);
  }

  update({ s, dt }: View): void {
    this.text.set((s.mode === 'tour' && s.subtitle) || '', dt);
  }
}

/** Somebody else's words, set large, with who, when and where. */
export class Quote implements Part {
  readonly reveal: Reveal;
  private readonly words = el('blockquote');
  private readonly speaker = el('b');
  private readonly year = el('span', 'year');
  private readonly role = el('span');
  private readonly context = el('small');
  private shown: string | null = null;

  constructor(root: HTMLElement) {
    this.reveal = new Reveal(el('figure', 'quote', this.words, el('figcaption', '', el('p', '', this.speaker, this.year), this.role, this.context)), { y: 1 }, 0.6);
    root.append(this.reveal.node);
  }

  update({ s, dt, sheet }: View): void {
    const q = s.quote;
    const swap = q !== null && q.text !== this.shown;
    if (swap && this.reveal.ease.value === 0) {
      this.shown = q.text;
      this.words.textContent = q.text;
      this.words.dataset.length = q.text.length < 100 ? 'short' : q.text.length < 170 ? 'medium' : 'long';
      this.speaker.textContent = q.speaker;
      this.year.textContent = q.year;
      this.role.textContent = q.role;
      this.context.textContent = q.context;
    }
    this.reveal.to(q && !sheet && q.text === this.shown ? q.alpha : 0, dt);
  }
}

/** Seven hairlines, as long as their chapters. Press one to go there, drag to scrub. */
export class Timeline implements Part {
  private readonly label = new Label(el('p'));
  private readonly time = new Label(el('p', 'clock'));
  private readonly toggle: HTMLButtonElement;
  private readonly segments = el('div', 'segments');
  private readonly fills: { button: HTMLButtonElement; bar: HTMLElement; ease: Ease; shown: number }[] = [];
  private readonly reveal: Reveal;
  private readonly controls: Ease;
  private readonly node: HTMLElement;
  private chapters: HudState['chapters'] = [];
  private shows: 'Play' | 'Pause' | 'Play again' | null = null;
  private hovered = -1;
  private hoverT = 0;
  private seek: { chapter: number; t: number } | null = null;

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    this.toggle = button('toggle', () => actions.togglePause());
    this.node = el('section', 'timeline', el('div', 'now', this.toggle, this.label.node), this.time.node, this.segments);
    this.node.setAttribute('aria-label', 'Chapters');
    this.reveal = new Reveal(this.node, { y: 0.8 });
    this.controls = new Ease(1, 0.6);
    this.scrub();
    root.append(this.node);
  }

  update({ s, dt, idle }: View): void {
    if (!this.reveal.to(s.mode === 'tour' && s.chapter ? 1 : 0, dt)) return;
    if (this.chapters !== s.chapters) this.build(s.chapters);
    if (this.controls.to(idle ? 0 : 1, dt)) this.node.style.setProperty('--controls', this.controls.value.toFixed(3));
    const shows = s.resting ? 'Play again' : s.paused ? 'Play' : 'Pause';
    if (this.shows !== shows) {
      this.shows = shows;
      this.toggle.replaceChildren(icon({ Play: PLAY, Pause: PAUSE, 'Play again': AGAIN }[shows]));
      this.toggle.setAttribute('aria-label', shows);
      this.toggle.title = s.resting ? shows : '';
    }
    if (this.seek) {
      this.actions.seek(this.seek.chapter, this.seek.t);
      this.seek = null;
    }
    const c = s.chapter;
    if (!c) return;

    this.fills.forEach((f, i) => {
      const share = i < c.index ? 1 : i > c.index ? 0 : Math.min(1, c.t / c.duration);
      // The playing segment follows time exactly; the ones a jump passed over fill or empty in turn.
      if (i === c.index && Math.abs(share - f.ease.value) < 0.02) f.ease.value = share;
      else f.ease.to(share, dt);
      if (f.shown === f.ease.value) return;
      f.shown = f.ease.value;
      f.bar.style.transform = `scaleX(${f.shown.toFixed(4)})`;
    });
    if (this.fills[c.index]?.button.ariaCurrent !== 'step') this.fills.forEach((f, i) => { f.button.ariaCurrent = i === c.index ? 'step' : 'false'; });

    const at = this.hovered >= 0 ? this.hovered : c.index, t = this.hovered >= 0 ? this.hoverT : c.t;
    this.label.set(`${at + 1}  ${this.chapters[at]?.title ?? ''}`);
    const before = this.chapters.slice(0, at).reduce((sum, x) => sum + x.duration, 0);
    const total = this.chapters.reduce((sum, x) => sum + x.duration, 0);
    this.time.set(`${clock(before + t)} / ${clock(total)}`);
  }

  private build(chapters: HudState['chapters']): void {
    this.chapters = chapters;
    this.fills.length = 0;
    this.segments.replaceChildren(...chapters.map((c, i) => {
      const bar = el('i');
      const node = button('', () => {}, bar);
      node.style.flexGrow = String(c.duration);
      node.setAttribute('aria-label', `Chapter ${i + 1}, ${c.title}, ${clock(c.duration)}`);
      // Enter and space arrive as a click without a pointer; pointers are handled by scrub().
      node.addEventListener('click', (e) => { if (e.detail === 0) this.actions.seek(i, 0); });
      this.fills.push({ button: node, bar, ease: new Ease(0, 0.5), shown: -1 });
      return node;
    }));
  }

  /** One pointer handler for all segments, so a drag can run across chapters. */
  private scrub(): void {
    const at = (x: number): { chapter: number; t: number } => {
      const boxes = this.fills.map((f) => f.button.getBoundingClientRect());
      const i = Math.max(0, boxes.findLastIndex((b) => x >= b.left));
      const share = Math.min(1, Math.max(0, (x - boxes[i].left) / boxes[i].width));
      return { chapter: i, t: share * this.chapters[i].duration * 0.999 };
    };
    this.segments.addEventListener('pointermove', (e) => {
      const p = at(e.clientX);
      this.hovered = p.chapter;
      this.hoverT = p.t;
      if (this.segments.hasPointerCapture(e.pointerId)) this.seek = p;
    });
    this.segments.addEventListener('pointerdown', (e) => {
      this.segments.setPointerCapture(e.pointerId);
      this.seek = at(e.clientX);
    });
    this.segments.addEventListener('pointerleave', () => { this.hovered = -1; });
  }
}
