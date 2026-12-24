import './sheets.css';
import { button, el } from './dom';
import type { ComponentEntry, HudActions } from './model';
import { Reveal } from './motion';
import type { Part, View } from './view';

/** Where a figure comes from, for whoever rests the pointer on it. */
const SOURCE: Record<NonNullable<ComponentEntry['facts'][number]['basis']>, string> = {
  Apple: 'Stated by Apple', measured: 'Measured on our unit or in photographs', teardown: 'From a teardown', estimate: 'Our own estimate',
};

/** Everything known about one component. */
export class Inspector implements Part {
  readonly reveal: Reveal;
  private readonly body = el('div', 'body');
  private readonly node: HTMLElement;
  private shown: ComponentEntry | null = null;
  /** the marker it was opened from with the keyboard, which gets the focus back */
  private marker: HTMLElement | null = null;

  constructor(root: HTMLElement, actions: HudActions) {
    this.node = el('section', 'inspector sheet', this.body, button('close', () => actions.inspect(null), 'Close', el('kbd', '', 'Esc')));
    this.node.tabIndex = -1;
    root.append(this.node);
    this.reveal = new Reveal(this.node, { x: -1.5 }, 0.55);
  }

  update({ s, dt }: View): void {
    const entry = s.zoneMenu ? null : s.inspect;
    const opening = entry !== null && entry !== this.shown && this.reveal.ease.value === 0;
    if (opening) this.fill(entry);
    if (!entry && this.marker) {
      if (this.node.contains(document.activeElement)) this.marker.focus({ preventScroll: true });
      this.marker = null;
    }
    this.reveal.to(entry && entry === this.shown ? 1 : 0, dt);
    if (opening) this.read();
  }

  /** Opened from the keyboard, the description takes the focus, so that it is read out. */
  private read(): void {
    this.marker = document.querySelector<HTMLElement>('.hotspot:focus-visible');
    if (this.marker) this.node.focus({ preventScroll: true });
  }

  private fill(e: ComponentEntry): void {
    this.shown = e;
    this.node.setAttribute('aria-label', e.title);
    const facts = el('dl', 'facts', ...e.facts.map((f) => {
      const row = el('div', '', el('dt', '', f.label), el('dd', '', f.value));
      if (f.basis) row.title = SOURCE[f.basis];
      return row;
    }));
    this.body.replaceChildren(el('h2', '', e.title), el('p', 'summary', e.summary), facts);
    if (e.note) this.body.append(el('p', 'note', e.note));
    this.body.scrollTop = 0;
  }
}
