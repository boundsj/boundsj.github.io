import './title.css';
import { homeLink } from '../site';
import { QUALITY, type QualityId } from '../core/quality';
import { button, el, Label } from './dom';
import type { HudActions } from './model';
import { Ease, Reveal } from './motion';
import { QualityChoice } from './quality';
import type { Part, View } from './view';

/** Loading and title. The hairline that fills while loading becomes the rule under the two actions. */
export class Title implements Part {
  private readonly bar = el('i');
  private readonly progress = el('div', 'load', this.bar);
  private readonly length = new Label(el('small'));
  private readonly quality: QualityChoice;
  private readonly promise = new Label(el('p', 'promise'));
  private readonly sound = new Label(el('p', 'phones'));
  private readonly reveal: Reveal;
  private readonly loading: Reveal;
  private readonly actions: Reveal;
  private readonly extras: Reveal;
  private readonly fill = new Ease(0, 0.6);
  private described = '';

  constructor(root: HTMLElement, actions: HudActions) {
    this.quality = new QualityChoice('quality-title', (id) => actions.setQuality(id));
    Object.entries({ role: 'progressbar', 'aria-label': 'Loading', 'aria-valuemin': '0', 'aria-valuemax': '100' })
      .forEach(([k, v]) => this.progress.setAttribute(k, v));
    const choices = el('div', 'actions',
      button('action', () => actions.startTour(), 'Begin the tour', this.length.node),
      button('action', () => actions.startVoyage(), 'Take the voyage', el('small', '', 'One long flight through all of it')),
      button('action', () => actions.startFlight(), 'Fly free', el('small', '', 'Go where you like, at any size')));
    const extras = el('div', 'extras', this.quality.node, this.promise.node);
    const node = el('section', 'title',
      homeLink('sim_menu'),
      el('p', 'kicker', 'Mac Studio'),
      el('h1', '', 'Inside the Silicon'),
      el('div', 'start', this.progress, choices),
      this.sound.node,
      extras);
    root.append(node);
    this.reveal = new Reveal(node, { y: 1 }, 0.6);
    this.loading = new Reveal(this.progress, {}, 0.5);
    this.actions = new Reveal(choices, { y: 0.8 }, 0.6);
    this.extras = new Reveal(extras, {}, 0.6);
  }

  update({ s, dt }: View): void {
    const loading = s.mode === 'loading';
    if (!this.reveal.to(loading || s.mode === 'title' ? 1 : 0, dt)) return;

    if (this.fill.to(loading ? s.progress : 1, dt)) {
      this.bar.style.transform = `scaleX(${this.fill.value.toFixed(4)})`;
      this.progress.setAttribute('aria-valuenow', String(Math.round(this.fill.value * 100)));
    }
    const ready = !loading && this.fill.value === 1 ? 1 : 0;
    this.loading.to(1 - ready, dt);
    this.actions.to(ready, dt);
    this.extras.to(ready, dt);

    this.quality.set(s.quality);
    this.sound.set(s.audio.muted ? 'Sound is off. Press M to turn it on.' : 'Best with headphones');
    const { backend } = s.telemetry, promised = s.quality + backend;
    if (this.described !== promised) {
      this.described = promised;
      this.promise.set(describe(s.quality, backend === 'WebGPU'));
    }
    this.length.set(`${s.chapters.length} chapters, ${minutes(s.chapters.reduce((sum, c) => sum + c.duration, 0))} minutes`);
  }
}

/** To the nearest half. */
function minutes(seconds: number): string {
  const halves = Math.round(seconds / 30);
  return `${Math.floor(halves / 2)}${halves % 2 ? '½' : ''}`;
}

/** What a preset means, from the numbers it sets. Light pulses need WebGPU. */
function describe(id: QualityId, pulses: boolean): string {
  const q = QUALITY[id];
  const h = Math.round(Math.sqrt((q.maxOutputPixels * 9) / 16)), w = Math.round((h * 16) / 9);
  return `Up to ${w} × ${h}` + (pulses ? `, ${q.dataPulses.toLocaleString('en-US')} light pulses` : '');
}
