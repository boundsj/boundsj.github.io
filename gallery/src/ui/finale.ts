import './finale.css';
import { BUS } from '../data/palette';
import { button, el, Label } from './dom';
import type { HudActions, WorkloadView } from './model';
import { Ease, FadingText, Reveal } from './motion';
import type { Part, View } from './view';

interface Meter { value: Label; bar: HTMLElement; ease: Ease; shown: number }

/** The last chapter: choose a job, read what it is doing now, and see which blocks work on it. */
export class Finale implements Part {
  readonly reveals: { meters: Reveal; stage: Reveal; options: Reveal };
  private readonly caption = new FadingText(el('p', 'caption'), 0.4, 0.2);
  private readonly figure = new FadingText(el('p', 'figure'), 0.4, 0.2);
  private readonly ticks = el('div', 'ticks');
  private readonly options = el('div', 'options');
  private readonly foot = el('div', 'foot');
  private readonly meters = el('dl', 'meters');
  private readonly rows = new Map<string, Meter>();
  private choices: { id: string; node: HTMLButtonElement }[] = [];
  private active: string | null | undefined;
  private lit = -1;

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    const stage = el('section', 'stage', this.figure.node, this.caption.node, this.ticks);
    this.caption.node.setAttribute('aria-live', 'polite');
    this.ticks.setAttribute('role', 'progressbar');
    this.ticks.setAttribute('aria-label', 'Steps');
    this.foot.style.opacity = '0';
    root.prepend(this.foot);
    root.append(this.meters, stage, this.options);
    this.reveals = {
      meters: new Reveal(this.meters, { x: -1 }, 0.6),
      stage: new Reveal(stage, { y: 0.8 }, 0.5),
      options: new Reveal(this.options, { y: 0.8 }, 0.6),
    };
  }

  update({ s, dt, sheet }: View): void {
    const w = s.workload;
    const on = w && (s.mode === 'tour' || s.mode === 'flight') ? 1 : 0;
    if (w && this.choices.length !== w.options.length) this.build(w);
    const { options } = this.reveals, before = options.ease.value;
    options.to(s.zoneMenu || s.inspect ? 0 : on, dt);
    if (options.ease.value !== before) this.foot.style.opacity = options.ease.value.toFixed(3);
    const running = this.reveals.stage.to(on && !sheet && w?.stage ? 1 : 0, dt);
    if (this.reveals.meters.to(on && !sheet && w!.meters.length ? 1 : 0, dt) && w) this.measure(w, dt);
    if (!w) return;
    if (this.active !== w.active) {
      this.active = w.active;
      for (const c of this.choices) c.node.setAttribute('aria-pressed', String(c.id === w.active));
    }
    if (running && w.stage) this.step(w.stage, dt);
  }

  private build(w: WorkloadView): void {
    this.active = undefined;
    this.choices = w.options.map((o) => ({
      id: o.id,
      node: button('action', () => this.actions.runWorkload(this.active === o.id ? null : o.id), o.title, el('small', '', o.example)),
    }));
    this.options.replaceChildren(...this.choices.map((c) => c.node));
  }

  private step(stage: NonNullable<WorkloadView['stage']>, dt: number): void {
    this.caption.set(stage.caption, dt);
    if (this.figure.set(stage.figure, dt)) this.figure.node.dataset.length = stage.figure.length < 22 ? 'short' : stage.figure.length < 44 ? 'medium' : 'long';
    if (this.ticks.childElementCount !== stage.count) {
      this.ticks.replaceChildren(...Array.from({ length: stage.count }, () => el('i')));
      this.ticks.setAttribute('aria-valuemax', String(stage.count));
      this.lit = -1;
    }
    if (this.lit === stage.index) return;
    this.lit = stage.index;
    this.ticks.setAttribute('aria-valuenow', String(stage.index + 1));
    [...this.ticks.children].forEach((t, i) => { t.className = i < stage.index ? 'done' : i === stage.index ? 'now' : ''; });
  }

  private measure(w: WorkloadView, dt: number): void {
    for (const m of w.meters) {
      let row = this.rows.get(m.id);
      if (!row) {
        const bar = el('i');
        bar.style.background = BUS[m.bus].color;
        row = { value: new Label(el('dd')), bar, ease: new Ease(0, 0.35), shown: -1 };
        this.rows.set(m.id, row);
        this.meters.append(el('div', '', el('dt', '', m.label), el('span', 'track', bar), row.value.node));
      }
      row.value.set(m.value);
      row.ease.to(Math.min(1, m.load), dt);
      if (row.shown === row.ease.value) continue;
      row.shown = row.ease.value;
      row.bar.style.transform = `scaleX(${row.shown.toFixed(3)})`;
    }
  }
}
