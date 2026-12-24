import './flight.css';
import { button, el } from './dom';
import type { HudState } from './model';
import { Ease, Reveal } from './motion';
import type { Part, View } from './view';

const SVG = 'http://www.w3.org/2000/svg';
const shape = (tag: string, attributes: Record<string, string>): SVGElement => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  return node;
};

/**
 * A point to steer by. Speed closes a ring around it from below; hovering levels it with two short
 * wings, as on an aircraft's attitude display.
 */
export class Reticle implements Part {
  private readonly speed = shape('circle', { r: '14', class: 'speed', pathLength: '1', transform: 'rotate(90)' });
  private readonly reveal: Reveal;
  private readonly hover = new Ease(0, 0.4);
  private readonly pace = new Ease(0, 0.25);
  private readonly node = el('div', 'reticle');

  constructor(root: HTMLElement) {
    const svg = shape('svg', { viewBox: '-32 -32 64 64', 'aria-hidden': 'true' });
    svg.append(
      shape('circle', { r: '14', class: 'track' }), this.speed,
      shape('path', { d: 'M-27 0h9M18 0h9', class: 'wings' }), shape('circle', { r: '1.4', class: 'point' }));
    this.node.append(svg);
    root.append(this.node);
    this.reveal = new Reveal(this.node, {}, 0.4);
  }

  update({ s, dt }: View): void {
    const f = s.mode === 'flight' ? s.flight : null;
    if (!this.reveal.to(f && !s.zoneMenu && !s.inspect ? 1 : 0, dt) || !f) return;
    if (this.hover.to(f.hover ? 1 : 0, dt)) this.node.style.setProperty('--hover', this.hover.value.toFixed(3));
    if (this.pace.to(Math.min(1, Math.max(0, f.speed)), dt)) {
      const half = this.pace.value / 2;
      this.speed.setAttribute('stroke-dasharray', `${half.toFixed(4)} ${(1 - 2 * half).toFixed(4)} ${half.toFixed(4)} 0`);
    }
    if (this.node.dataset.boost !== String(f.boost)) this.node.dataset.boost = String(f.boost);
  }
}

type Row = readonly [action: string, keys: string];
const FLIGHT_KEYS: readonly Row[] = [
  ['Look around', 'Drag, arrows'], ['Without dragging', 'Click, then Esc'], ['Move', 'W A S D'], ['Up, down', 'Space C'], ['Roll', 'Q E'], ['Shrink, grow', 'Scroll, − +'],
  ['Go faster', 'Shift'], ['Hover, level', 'H'], ['Places', 'Tab'], ['Open the machine', 'O'], ['Back to the tour', 'F'], ['Voyage', 'G'],
];
const TOUR_KEYS: readonly Row[] = [['Pause', 'Space'], ['Back, forward', '← →'], ['Chapter', '1 to 7'], ['Fly from here', 'F'], ['Voyage', 'G']];
const VOYAGE_KEYS: readonly Row[] = [
  ['Fly on, go back', 'W S, scroll'], ['Look around', 'Drag, arrows'], ['Without dragging', 'Click, then Esc'], ['Drift aside', 'A D Space C'], ['Go faster', 'Shift'], ['Stop, drift on', 'H'],
  ['Fly free from here', 'F'],
];
const SHARED_KEYS: readonly Row[] = [['Mute', 'M'], ['Performance figures', 'T'], ['Picture only', 'V'], ['These keys', 'K']];

/** Which key does what. Comes up by itself on the first flight, and whenever it is asked for. */
export class KeyGuide implements Part {
  readonly reveal: Reveal;
  open = false;
  private readonly list = el('dl');
  private introduced = false;
  /** seconds until it goes away by itself */
  private left = 0;
  private mode: HudState['mode'] | null = null;
  private listed = false;

  constructor(root: HTMLElement) {
    const node = el('section', 'guide sheet', this.list, button('close', () => { this.open = false; }, 'Done'));
    node.setAttribute('aria-label', 'Keys');
    root.append(node);
    this.reveal = new Reveal(node, { x: -1 }, 0.5);
  }

  update({ s, dt }: View): void {
    if (this.mode !== s.mode) {
      this.mode = s.mode;
      this.open = this.listed = false;
    }
    if (s.mode === 'flight' && !this.introduced && !s.clean) {
      this.introduced = this.open = true;
      this.left = 12;
    }
    if (this.left > 0 && (this.left -= dt) <= 0) this.open = false;
    if (s.zoneMenu || s.inspect) this.open = false;
    if (this.open && !this.listed) {
      this.listed = true;
      const rows = [...(s.mode === 'flight' ? FLIGHT_KEYS : s.mode === 'voyage' ? VOYAGE_KEYS : TOUR_KEYS), ...SHARED_KEYS];
      this.list.replaceChildren(...rows.map(([action, keys]) => el('div', '', el('dt', '', action), el('dd', '', keys))));
    }
    this.reveal.to(this.open ? 1 : 0, dt);
  }

  toggle(): void {
    this.open = !this.open;
    this.left = 0;
  }
}
