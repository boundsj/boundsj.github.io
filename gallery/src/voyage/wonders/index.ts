import type { Streaks } from '../../sim/streaks';
import type { Route } from '../route';
import type { Effect } from './base';
import { Beacon } from './beacon';
import { Clock } from './clock';
import { Coil } from './coil';
import { Daylight } from './daylight';
import { Electrons } from './electrons';
import { Harp } from './harp';
import { Library } from './library';
import { Rain } from './rain';
import { Vapour } from './vapour';
import { Wheel } from './wheel';

export type { Effect, View } from './base';

/** Everything along the way that is painted in light. */
export class Effects {
  readonly clock: Clock;
  readonly rain: Rain;
  readonly wheel: Wheel;
  readonly harp: Harp;
  readonly daylight: Daylight;
  readonly all: readonly Effect[];

  /** `through` paints light that nothing hides, and `places` are the wonders to be marked with it, body lengths. */
  constructor(s: Streaks, through: Streaks, route: Route, places: readonly number[]) {
    const at = (...p: Parameters<Route['bend']>): number => route.bend(...p);
    this.clock = new Clock(s, at('gallery', 0), at('gallery', 5) - 4);
    this.rain = new Rain(s, at('gallery', 4), at('gallery', 14), [at('gallery', 6), at('gallery', 9), at('gallery', 11), at('gallery', 13)]);
    this.wheel = new Wheel(s, through, at('wheel', 0) - 3, at('wheel', 13), [at('wheel', 3), at('wheel', 5)]);
    this.harp = new Harp(s, at('fins', 0) - 6, at('fins', 11));
    this.daylight = new Daylight(through, route, places);
    this.all = [
      new Coil(s, at('supply', 4), at('supply', 10)), this.clock, this.rain, new Library(s, at('gallery', 12), at('storage', 4)),
      new Electrons(s, at('crystal', 4), at('crystal', 13)), new Beacon(at('copper', 0), at('artery', 1)), new Vapour(s, at('artery', 0), at('wheel', 1)), this.wheel, this.harp, this.daylight,
    ];
  }
}
