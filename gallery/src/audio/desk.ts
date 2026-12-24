import type { AudioView } from '../ui/model';
import { filter, Knob } from './knob';
import { DUCK, dB, fader } from './mix';
import { Room } from './room';

/**
 * The browser's limiter turns everything up by a fixed amount that follows from its settings
 * (Web Audio specification, "computing the makeup gain"). This takes it off again.
 */
const LIMITER: DynamicsCompressorOptions = { threshold: -9, knee: 9, ratio: 14, attack: 0.002, release: 0.2 };
const LIMITER_MAKEUP = -3.2;

/** One family of sounds: what you hear directly, and what the room gets of it. Both follow the same fader. */
class Bus {
  readonly dry: GainNode;
  readonly wet: GainNode;
  private readonly knobs: [Knob, Knob];

  constructor(ctx: BaseAudioContext, dry: AudioNode, wet: AudioNode) {
    this.dry = new GainNode(ctx, { gain: 0 });
    this.wet = new GainNode(ctx, { gain: 0 });
    this.dry.connect(dry);
    this.wet.connect(wet);
    this.knobs = [new Knob(ctx, this.dry.gain, 0.03), new Knob(ctx, this.wet.gain, 0.03)];
  }

  set(level: number, seconds?: number): void {
    for (const k of this.knobs) k.to(level, seconds);
  }
}

/**
 *   beds, machine ──► ambience ──► presence dip ─┐
 *   engine, sweeps, one-shots ──► effects ───────┼──► master ──► limiter ──► gate ──► loudspeakers
 *   narration ──► voice ─────────────────────────┤
 *   ambience.wet, effects.wet ──► room ──────────┘
 */
export class Desk {
  readonly voice: Bus;
  readonly ambience: Bus;
  readonly effects: Bus;
  readonly room: Room;
  private readonly master: Knob;
  private readonly presence: Knob;
  private readonly gate: Knob;
  private speaking = false;

  constructor(ctx: BaseAudioContext) {
    const master = new GainNode(ctx, { gain: 0 }), limiter = new DynamicsCompressorNode(ctx, LIMITER), gate = new GainNode(ctx, { gain: 0 });
    master.connect(limiter).connect(gate).connect(ctx.destination);
    this.master = new Knob(ctx, master.gain, 0.03);
    this.gate = new Knob(ctx, gate.gain, 0.1);
    const presence = filter(ctx, { type: 'peaking', frequency: DUCK.presence.hz, Q: DUCK.presence.q, gain: 0 });
    presence.connect(master);
    this.presence = new Knob(ctx, presence.gain, DUCK.up);
    this.room = new Room(ctx, master);
    this.voice = new Bus(ctx, master, this.room.input);
    this.ambience = new Bus(ctx, presence, this.room.input);
    this.effects = new Bus(ctx, master, this.room.input);
  }

  /** Every frame. Nothing is sent unless a fader moved or the narrator started or stopped. */
  update(view: Readonly<AudioView>, speaking: boolean): void {
    // A voice that has been turned off has no claim on the room.
    const under = speaking && !view.muted && view.voice > 0.05;
    const pace = under === this.speaking ? undefined : under ? DUCK.down : DUCK.up;
    this.speaking = under;
    this.voice.set(fader(view.voice));
    this.ambience.set(fader(view.ambience) * (under ? dB(DUCK.ambience) : 1), pace);
    this.effects.set(fader(view.effects) * (under ? dB(DUCK.effects) : 1), pace);
    this.presence.to(under ? DUCK.presence.dB : 0, pace);
    this.master.to(fader(view.master));
  }

  /** Silence or sound at the very end of the chain; `seconds` until it is done. */
  open(on: boolean, seconds: number): void {
    this.gate.to(on ? dB(LIMITER_MAKEUP) : 0, seconds / 4.6);
  }
}
