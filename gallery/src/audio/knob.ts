/**
 * An AudioParam that only ever glides. Nothing else in this folder writes to a parameter that can be
 * heard, which is what keeps every change free of clicks.
 */
export class Knob {
  private sent: number;

  /** `seconds` is a time constant: 63% of the way there, 99% after 4.6 of them */
  constructor(private readonly ctx: BaseAudioContext, private readonly param: AudioParam, private readonly seconds: number) {
    this.sent = param.value;
  }

  to(value: number, seconds = this.seconds): void {
    // A smaller step cannot be heard, and every call costs both threads a timeline event.
    if (Math.abs(value - this.sent) <= 0.002 * Math.abs(value) + 1e-5) return;
    this.sent = value;
    this.param.setTargetAtTime(value, this.ctx.currentTime, seconds);
  }

  /** Arrive at once. Only for a sound that is silent right now. */
  jump(value: number): void {
    this.sent = value;
    this.param.cancelScheduledValues(0);
    this.param.setValueAtTime(value, this.ctx.currentTime);
  }
}

/** A filter that is recomputed once per block instead of once per sample: a quarter of the cost, no audible difference. */
export function filter(ctx: BaseAudioContext, options: BiquadFilterOptions): BiquadFilterNode {
  const f = new BiquadFilterNode(ctx, options);
  for (const p of [f.frequency, f.detune, f.Q, f.gain]) p.automationRate = 'k-rate';
  return f;
}
