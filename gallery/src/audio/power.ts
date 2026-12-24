import { RATE } from './dsp';

/** What browsers accept as the first touch. Touch screens only count it on release. */
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;
const LEAVE = 0.12, RETURN = 0.5;

/**
 * The one audio context, and the rules about when it may run. It is created inside the first
 * gesture, because creating it earlier earns a warning; it goes to sleep with the tab and wakes with
 * it; and if the system takes the sound away (a call, a sleeping machine), the next touch gets it back.
 */
export class Power {
  ctx: AudioContext | null = null;
  private listening = false;

  constructor(private readonly opened: (ctx: AudioContext) => void, private readonly fade: (up: boolean, seconds: number) => void) {
    document.addEventListener('visibilitychange', this.onVisibility);
    this.listen(true);
  }

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  async dispose(): Promise<void> {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.listen(false);
    this.ctx?.removeEventListener('statechange', this.onState);
    await this.ctx?.close();
    this.ctx = null;
  }

  private listen(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    for (const g of GESTURES) {
      if (on) window.addEventListener(g, this.onGesture, { capture: true, passive: true });
      else window.removeEventListener(g, this.onGesture, { capture: true });
    }
  }

  private readonly onGesture = (): void => {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.ctx.addEventListener('statechange', this.onState);
      this.opened(this.ctx);
    }
    void this.ctx.resume();
  };

  private readonly onState = (): void => {
    if (this.running) this.fade(true, RETURN);
    // Asleep although someone is looking: wait for the next touch.
    this.listen(!this.running && !document.hidden);
  };

  private readonly onVisibility = (): void => {
    const { ctx } = this;
    if (!ctx) return;
    if (!document.hidden) {
      this.fade(true, RETURN);
      void ctx.resume();
      return;
    }
    this.fade(false, LEAVE);
    setTimeout(() => { if (document.hidden && ctx.state === 'running') void ctx.suspend(); }, 1000 * LEAVE + 60);
  };
}
