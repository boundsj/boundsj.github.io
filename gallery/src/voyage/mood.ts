import type { App } from '../core/app';
import type { Cues } from '../core/cues';
import { CUE_DEFAULTS } from '../data/cues';
import { DEFAULT_LOOK, type Look } from '../render/look';
import type { LegId } from './keys';

type Lens = Omit<Look, 'focus' | 'aperture' | 'warp'>;
const LENS = Object.keys(DEFAULT_LOOK).filter((k) => k !== 'focus' && k !== 'aperture' && k !== 'warp') as (keyof Lens)[];

interface Mood {
  look?: Partial<Lens>;
  cues?: Readonly<Record<string, number>>;
}

/** Everywhere inside: next to no light but your own. */
const DARK: Mood = {
  look: { exposure: 1.5, haze: 0.22, bloom: 0.5, vignette: 0.36, environment: 1 },
  cues: { fill: 0.7, key: 0, rim: 0.5, airflow: 0.6, fan: 0.4 },
};
/** The chip shines by itself. */
const CITY: Mood = {
  look: { exposure: 1.35, haze: 0.15, bloom: 0.55, vignette: 0.36, environment: 0.45 },
  cues: {
    fill: 0.8, key: 0.05, rim: 0.05, lid: 1, reveal: 1, glow: 1.05, airflow: 0, fan: 0.4,
    'load.cpuSuper': 0.8, 'load.cpuPerf': 0.8, 'load.gpu': 0.9, 'load.ane': 0.8, 'load.media': 0.7, 'load.slc': 0.85, 'load.dram': 0.8, 'load.fabric': 0.9, 'load.display': 0.5,
  },
};

/** Before you arrive, nobody has touched the switch. */
const ASLEEP: Mood = { look: { ...CITY.look, bloom: 0.5 }, cues: { fill: 0.8, key: 0.05, rim: 0.05, lid: 1, reveal: 1, glow: 0.02, airflow: 0, fan: 0.4, 'load.slc': 0, 'load.dram': 0, 'load.cpuSuper': 0, 'load.cpuPerf': 0, 'load.gpu': 0, 'load.display': 0, 'load.fabric': 0 } };

/** Looking back at the end: the machine nearly dark, so that what shines through it can be seen. */
const AFTERGLOW: Mood = { look: { exposure: 1.05, haze: 0.2, environment: 0.22, bloom: 0.6, vignette: 0.36 }, cues: { key: 0.07, rim: 0.34, fill: 0.3 } };
export type Moment = 'asleep' | 'afterglow' | null;

const MOODS: Readonly<Record<LegId, Mood>> = {
  approach: { look: { exposure: 1.05, haze: 0.4, environment: 0.5, vignette: 0.36 }, cues: { key: 0.42, rim: 1.1, fill: 0.7, airflow: 0.35 } },
  supply: DARK,
  gallery: DARK,
  storage: { ...DARK, cues: { ...DARK.cues, 'load.ssd': 0.9 } },
  board: DARK,
  city: CITY,
  wiring: CITY,
  crystal: CITY,
  climb: CITY,
  copper: CITY,
  artery: { ...CITY, look: { ...CITY.look, exposure: 1.2, environment: 0.3 } },
  wheel: DARK,
  fins: { look: { ...DARK.look, haze: 0.16 }, cues: { ...DARK.cues, rim: 1.2, airflow: 0.22 } },
  out: { look: { exposure: 1.05, haze: 0.4, environment: 0.9 }, cues: { key: 0.8, rim: 1.2 } },
};

/** Seconds for light and lens to follow you from one place to the next, and for the chip to open. */
const SECONDS = 1.6, OPENING = 2.4;

/** Lets the light, the lens and the parts that move follow you along the way. */
export class MoodSetter {
  private last: Mood | null = null;

  update(dt: number, app: App, leg: LegId, moment: Moment = null): void {
    const { cues, look } = app, mood = moment === 'asleep' ? ASLEEP : moment === 'afterglow' ? AFTERGLOW : MOODS[leg];
    if (mood !== this.last) {
      this.last = mood;
      for (const [name, rest] of Object.entries(CUE_DEFAULTS)) this.set(cues, name, mood.cues?.[name] ?? rest, name === 'lid' || name === 'reveal' ? OPENING : SECONDS);
    }
    const k = 1 - Math.exp(-dt / 0.6);
    for (const name of LENS) look[name] += ((mood.look?.[name] ?? DEFAULT_LOOK[name]) - look[name]) * k;
  }

  /** Everything where it belongs, at once. */
  settle(app: App, leg: LegId): void {
    this.last = null;
    this.update(99, app, leg);
    for (const name of app.cues.names()) app.cues.set(name, app.cues.target(name));
  }

  private set(cues: Cues, name: string, value: number, seconds: number): void {
    if (cues.target(name) !== value) cues.set(name, value, seconds);
  }
}
