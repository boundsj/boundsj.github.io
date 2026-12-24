import { el } from '../ui/dom';

/** Seconds to black, and back to the picture. */
const DOWN = 0.28, UP = 0.7;

/** Black between the picture and the words, for jumps that have no path between them. */
export class Curtain {
  private readonly node = el('div', 'curtain');
  /** 1 is black */
  private shade = 1;
  private change: (() => void) | null = null;

  constructor(before: HTMLElement) {
    this.node.setAttribute('aria-hidden', 'true');
    before.before(this.node);
  }

  /** Go to black, change the scene, come back. A second request before that replaces the first. */
  cut(change: () => void): void {
    this.change = change;
  }

  /** Open at once, or start from black. */
  reset(shade: 0 | 1): void {
    this.shade = shade;
    this.change = null;
    this.draw();
  }

  update(dt: number): void {
    if (!this.change && this.shade === 0) return;
    this.shade = this.change ? Math.min(1, this.shade + dt / DOWN) : Math.max(0, this.shade - dt / UP);
    if (this.change && this.shade === 1) {
      const { change } = this;
      this.change = null;
      change();
    }
    this.draw();
  }

  private draw(): void {
    const s = this.shade;
    this.node.style.opacity = (s * s * (3 - 2 * s)).toFixed(3);
    this.node.style.visibility = s > 0 ? '' : 'hidden';
  }
}
