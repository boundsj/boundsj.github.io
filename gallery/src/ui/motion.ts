const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const reducedMotion = (): boolean => calm.matches;

/**
 * A value that settles on its target in about `seconds`, fast first and slow last, and can turn
 * round at any moment without a jump. It runs on the app's clock and not the browser's, so video
 * captured frame by frame shows the same fades as a live run.
 */
export class Ease {
  constructor(public value = 0, public seconds = 0.5) {}

  /** Returns true when the value moved. */
  to(target: number, dt: number): boolean {
    if (this.value === target) return false;
    this.value += (target - this.value) * (1 - Math.exp((-4.6 * dt) / this.seconds));
    if (Math.abs(target - this.value) < 0.004) this.value = target;
    return true;
  }
}

/** Something that fades into view and slides a little on the way. Hidden things leave the focus order. */
export class Reveal {
  readonly ease: Ease;

  constructor(readonly node: HTMLElement, private readonly from: { x?: number; y?: number } = {}, seconds = 0.5) {
    this.ease = new Ease(0, seconds);
    node.style.visibility = 'hidden';
    node.style.opacity = '0';
  }

  /** Returns true while any of it can be seen. */
  to(target: number, dt: number): boolean {
    const moved = this.ease.to(target, dt);
    const v = this.ease.value;
    if (moved) {
      const { style } = this.node;
      style.opacity = v.toFixed(3);
      // Empty, not "visible": a hidden parent must be able to hide this too.
      style.visibility = v > 0 ? '' : 'hidden';
      // On its way out it no longer takes clicks or focus, and nor does anything in it.
      this.node.inert = target === 0;
      const { x = 0, y = 0 } = this.from;
      if ((x || y) && !reducedMotion()) style.transform = `translate3d(${(x * (1 - v)).toFixed(3)}rem,${(y * (1 - v)).toFixed(3)}rem,0)`;
    }
    return v > 0;
  }
}

/** One line of text that changes by fading out, swapping and fading back in. */
export class FadingText {
  private shown = '';
  private readonly ease: Ease;

  constructor(readonly node: HTMLElement, private readonly inSeconds = 0.45, private readonly outSeconds = 0.25) {
    this.ease = new Ease(0, inSeconds);
    node.style.opacity = '0';
  }

  /** Returns true on the update where the words changed. */
  set(text: string, dt: number): boolean {
    const settled = text === this.shown;
    this.ease.seconds = settled ? this.inSeconds : this.outSeconds;
    if (this.ease.to(settled && text ? 1 : 0, dt)) this.node.style.opacity = this.ease.value.toFixed(3);
    if (settled || this.ease.value > 0) return false;
    this.shown = text;
    this.node.textContent = text;
    return true;
  }
}
