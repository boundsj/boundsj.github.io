import { Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import type { Cues } from '../core/cues';
import { CUE_DEFAULTS } from '../data/cues';
import { fromChip, insideChassis } from '../data/layout';
import { DEFAULT_LOOK, type Look } from '../render/look';

/** The chip's metal lid leaves, and the silicon clears, once you are this small and this near. Metres, and in body sizes. */
const LID = { below: 0.016, near: 5 }, CLEAR = { below: 9e-3, near: 4 };
/** They return only when you are this much larger or further away, so nothing flickers at the border. */
const LATCH = 1.7;
/** Seconds for the machine to come apart, for the chip to open, and for light and air to follow you. */
const OPENING = 3.4, UNLIDDING = 2.2, LIGHT = 1.6, REST = 4;
/** Small enough to be inside the closed machine. */
const INSIDE = 0.02;

/** The lens settings free flight leaves alone: Autofocus has them. */
type Mood = Omit<Look, 'focus' | 'aperture'>;
const MOOD = Object.keys(DEFAULT_LOOK).filter((k) => k !== 'focus' && k !== 'aperture') as (keyof Mood)[];
/** What differs from DEFAULT_LOOK in the dark: inside the closed machine, and under it. */
const DARK: Partial<Mood> = { exposure: 1.5, haze: 0.55 };
/** The lamp you carry in the dark, held out to one side so that it gives things shape, and between the layers of the opened machine. */
const IN_THE_DARK = { lamp: 3.4, lampSide: 0.45, fill: 4, rim: 2 }, BETWEEN = { lamp: 1.4, lampSide: 0.5 };
/** Larger than this you stand back from the opened machine and need no lamp. */
const BACK = 0.06;

export interface Openness { lift: number; lid: number; reveal: number }

/**
 * Who opens what while nobody is telling a story. The machine opens when asked; the chip opens by
 * itself as you come close. Everything the film has changed drifts back to rest.
 */
export class FlightStory {
  /** the machine stands apart in layers */
  open = false;
  private chip = { lid: 0, reveal: 0 };
  /** A place, or the film, has opened the chip in its own way. That stays until you move on. */
  private held: { at: Vector3; size: number; name?: string } | null = null;

  /** Continue with whatever the film shows. Unless a job goes on, the chip comes to rest. */
  adopt(cues: Cues, at: Vector3, size: number, working: boolean): void {
    if (!working) for (const [name, value] of Object.entries(CUE_DEFAULTS)) if (name.startsWith('load.')) this.set(cues, name, value, REST);
    this.open = cues.target('lift') > 0.5;
    this.chip = { lid: Math.round(cues.target('lid')), reveal: Math.round(cues.target('reveal')) };
    this.held = { at: at.clone(), size };
  }

  /** The name of the place you chose, until you move on. */
  get place(): string | undefined {
    return this.held?.name;
  }

  /** Arrange things for a place you are about to visit. */
  prepare(want: Openness, at: Vector3, size: number, name?: string): void {
    this.open = want.lift > 0.5;
    this.chip = { lid: want.lid, reveal: want.reveal };
    this.held = { at: at.clone(), size, name };
  }

  update(dt: number, app: App, travelling: boolean): void {
    const { cues, look, universe } = app, { pos, size } = universe.traveller;
    if (this.held && !travelling) {
      const ratio = size / this.held.size;
      if (ratio < 0.5 || ratio > 2 || pos.distanceTo(this.held.at) > 4 * this.held.size) this.held = null;
    }
    if (!this.held) this.follow(fromChip(pos) / size, size);

    const sealed = !this.open && size < INSIDE && insideChassis(pos);
    const between = this.open && !this.chip.reveal && size < BACK;
    const light: Readonly<Record<string, number>> = { ...CUE_DEFAULTS, ...(sealed ? IN_THE_DARK : between ? BETWEEN : {}) };
    for (const [name, value] of Object.entries(light)) if (!name.startsWith('load.')) this.set(cues, name, value, LIGHT);
    this.set(cues, 'lift', this.open ? 1 : 0, OPENING);
    this.set(cues, 'lid', this.chip.lid, UNLIDDING);
    this.set(cues, 'reveal', this.chip.reveal, UNLIDDING);
    this.set(cues, 'airflow', sealed ? 0.7 : 0, LIGHT);
    this.set(cues, 'glow', this.chip.reveal ? 0.55 : CUE_DEFAULTS.glow!, LIGHT);

    const k = 1 - Math.exp(-dt / 0.5);
    for (const name of MOOD) {
      const goal = (sealed ? DARK[name] : undefined) ?? DEFAULT_LOOK[name];
      look[name] += (goal - look[name]) * k;
    }
  }

  private follow(away: number, size: number): void {
    const { chip } = this;
    const near = ({ below, near: reach }: typeof LID, on: number): boolean => {
      const slack = on ? LATCH : 1;
      return size < below * slack && away < reach * slack;
    };
    chip.lid = this.open && near(LID, chip.lid) ? 1 : 0;
    chip.reveal = chip.lid && near(CLEAR, chip.reveal) ? 1 : 0;
  }

  /** Cues keep their pace while they move, so only a new goal is worth telling. */
  private set(cues: Cues, name: string, value: number, seconds: number): void {
    if (cues.target(name) !== value) cues.set(name, value, seconds);
  }
}
