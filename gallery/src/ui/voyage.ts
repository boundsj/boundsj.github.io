import './voyage.css';
import { button, el, Label } from './dom';
import type { HudActions, VoyageView } from './model';
import { FadingText, reducedMotion, Reveal } from './motion';
import type { Part, View } from './view';

/** Seconds for which the name of a sight stays, and for which the line shows that you have reached one. */
const NAMED = 8, MARKED = 5;
/** Seconds before anybody is told what to do, or told again, and for which each of the two hints stays. */
const PATIENCE = 1.2, AGAIN = 12, FIRST = 11, SECOND = 6;
const HOLD = 'Hold W to fly, and drag to look around. You go where you look.', LET_GO = 'Let go of everything, and the current carries you on.';

/** The name of the wonder you have come to, and one thing to know about it. */
export class WonderCard implements Part {
  private readonly name = new Label(el('h2'));
  private readonly line = new Label(el('p', 'line'));
  readonly reveal: Reveal;
  private here: number | null = null;
  private left = 0;
  private visit = 0;

  /** Nothing of it is on screen. */
  get gone(): boolean {
    return this.reveal.ease.value === 0;
  }

  constructor(root: HTMLElement) {
    const node = el('section', 'card wonder', this.name.node, this.line.node);
    node.setAttribute('aria-live', 'polite');
    root.append(node);
    this.reveal = new Reveal(node, { y: 1.2 }, 0.8);
  }

  update({ s: { voyage }, dt, sheet }: View): void {
    const now = voyage?.wonder ?? null;
    // Whoever comes back to a sight is told its name again.
    if ((voyage?.visit ?? 0) !== this.visit) {
      this.visit = voyage?.visit ?? 0;
      this.here = null;
    }
    if (now !== this.here) this.left = now === null ? Math.min(this.left, 0.2) : NAMED;
    if (now !== null) this.here = now;
    this.left = voyage ? Math.max(0, this.left - dt) : 0;
    const wonder = this.here === null ? undefined : voyage?.wonders[this.here];
    // The old name has to be gone before the new one is written.
    if (wonder && this.left > 0 && this.gone) {
      this.name.set(wonder.title);
      this.line.set(wonder.line);
    }
    this.reveal.to(this.left > 0 && !sheet && wonder?.title === this.name.node.textContent ? 1 : 0, dt);
  }
}

/** The whole way as one line, with a mark for every wonder. Press one to go there. */
export class Track implements Part {
  private readonly label = new Label(el('p', 'name'));
  private readonly bar = el('i');
  private readonly line = el('div', 'way', this.bar);
  private readonly reveal: Reveal;
  private marks: { node: HTMLButtonElement; seen: boolean }[] = [];
  private pointed: number | null = null;
  private here: number | null = null;
  private marked = 0;

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    const node = el('nav', 'route', this.label.node, this.line);
    node.setAttribute('aria-label', 'Wonders');
    root.append(node);
    this.reveal = new Reveal(node, { y: 0.8 }, 0.6);
  }

  update({ s: { voyage }, dt, idle }: View): void {
    const here = voyage?.wonder ?? null;
    if (here !== this.here) {
      this.here = here;
      if (here !== null) this.marked = MARKED;
    }
    this.marked = Math.max(0, this.marked - dt);
    if (!this.reveal.to(voyage && (!idle || this.marked > 0) ? 1 : 0, dt) || !voyage) return;
    if (!this.marks.length) this.build(voyage);
    this.bar.style.transform = `scaleX(${voyage.share.toFixed(4)})`;
    voyage.wonders.forEach(({ seen }, i) => {
      const mark = this.marks[i]!;
      if (mark.seen !== seen) mark.node.dataset.seen = String((mark.seen = seen));
      const current = i === here ? 'step' : 'false';
      if (mark.node.ariaCurrent !== current) mark.node.ariaCurrent = current;
    });
    this.label.set(voyage.wonders[this.pointed ?? here ?? -1]?.title ?? '');
  }

  private build(voyage: VoyageView): void {
    this.marks = voyage.wonders.map(({ id, title, at }, i) => {
      const node = button('', () => this.actions.startVoyage(id));
      node.style.left = `${(100 * at).toFixed(2)}%`;
      node.setAttribute('aria-label', title);
      for (const [type, value] of [['pointerenter', i], ['focus', i], ['pointerleave', null], ['blur', null]] as const) node.addEventListener(type, () => { this.pointed = value; });
      return { node, seen: false };
    });
    this.line.append(...this.marks.map((m) => m.node));
  }
}

/** What to do at the start, and what comes after the end. */
export class Shore implements Part {
  private readonly hint = new FadingText(el('p'), 0.6, 0.3);
  readonly end: Reveal;
  /** has flown before, so there is no need to explain it */
  private taught = false;
  private waited = 0;
  private since = 0;

  constructor(root: HTMLElement, actions: HudActions, private readonly card: WonderCard) {
    const hint = el('div', 'subtitles hint', this.hint.node);
    hint.setAttribute('aria-live', 'polite');
    const end = el('div', 'options ashore',
      button('action', () => actions.startVoyage(), 'Once more', el('small', '', 'From the beginning')),
      button('action', () => actions.startTour(0), 'Take the tour', el('small', '', 'The same machine, explained')),
      button('action', () => actions.startFlight(), 'Fly free', el('small', '', 'Go where you like, at any size')));
    root.append(hint, end);
    this.end = new Reveal(end, { y: 0.8 }, 0.8);
  }

  update({ s: { voyage }, dt }: View): void {
    this.waited = voyage?.waiting ? this.waited + dt : 0;
    this.since = voyage && !voyage.waiting ? this.since + dt : 0;
    const { waited } = this, calm = reducedMotion(), due = this.taught ? AGAIN : PATIENCE;
    // Without a current you stay where you are, and so does what you are told.
    const go = waited > due && (waited < due + FIRST || calm) && !voyage?.over, rest = !this.taught && this.since > 2 && !calm;
    this.hint.set(go ? HOLD : rest ? LET_GO : '', dt);
    if (this.since > 2 + SECOND) this.taught = true;
    // First the last sight and its name, then the question what comes next.
    this.end.to(voyage?.over && (this.card.gone || this.end.ease.value > 0) ? 1 : 0, dt);
  }
}
