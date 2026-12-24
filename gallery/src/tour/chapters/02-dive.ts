import { ENTRY_HOLE } from '../../data/lights';
import type { ChapterPlan } from '../film';
import { type Point, world } from './kit';

const [X, Y, FACE] = ENTRY_HOLE;
/** the middle of the gap between two fins that lies behind the entry hole */
const GAP = -26.7;
const ahead: Point = [GAP, Y, -40];

/** Where the fins begin, and the height of the walls that you float along. */
const EDGE = -86;

/** Close to one hole, a breath back, then straight through it. Behind the metal everything is quiet. */
export const dive: ChapterPlan = {
  id: 'dive', quote: { id: 'world', after: 3 },
  shoot: (t) => ({
    camera: [
      world.orbit(0.4, [-16, 60, FACE], 182, 3.4, 372, { fov: 31 }),
      // one hole among many
      world.orbit(t.during(0, 0.5), [X, Y, FACE], 203, 13, 26, { fov: 32 }),
      world.orbit(t.end(0, 0.7), [X, Y, FACE], 200, 11, 19, { fov: 32 }),
      // back to take aim, while you get smaller
      world.from(t.end(2, -0.7), [X, Y + 2, FACE - 118], ahead, { fov: 34, size: 6.5e-3 }),
      world.from(t.end(2, 0.3), [X, Y + 0.6, FACE - 112], ahead, { fov: 36, size: 4.5e-3 }),
      // the run
      world.from(t.end(2, 2.5), [X, Y, FACE - 6], ahead, { fov: 62, size: 1.1e-3 }),
      world.from(t.end(2, 3.1), [X, Y, FACE + 2], ahead, { fov: 64, size: 3.5e-4 }),
      world.from(t.end(2, 4.1), [GAP, Y - 0.3, EDGE - 7.6], ahead, { fov: 58, size: 4e-4 }),
      // calm: the canyon's mouth, its walls on both sides
      world.from(t.start(3, 0.8), [GAP - 1, Y - 1, EDGE - 6.6], [GAP + 1.4, Y - 0.4, -60], { fov: 52, size: 6e-4 }),
      world.from(t.after(3, 0.5), [GAP - 2.6, Y - 2.6, EDGE - 5.2], [GAP + 1.6, Y - 1, -62], { fov: 50, size: 7e-4 }),
      world.from(t.duration - 0.6, [GAP - 0.4, Y - 3, EDGE - 3], [GAP, Y - 1.8, -46], { fov: 50, size: 8e-4 }),
    ],
    cues: [
      { t: t.end(2, 1.6), name: 'rim', value: 1.6, seconds: 1.6 },
      { t: t.end(2, 1.8), name: 'fill', value: 9, seconds: 2 },
      // the lamp, held out to the left, picks out the edges of the fins
      { t: t.end(2, 1.8), name: 'lamp', value: 40, seconds: 3 },
      { t: t.end(2, 1.8), name: 'lampSide', value: -0.6, seconds: 1 },
      { t: t.end(2, 1.8), name: 'fan', value: 0.6, seconds: 3 },
      { t: t.end(2, 3), name: 'airflow', value: 0.7, seconds: 3 },
    ],
    look: [
      { t: t.start(0, -0.4), aperture: 0.018, seconds: 2 },
      { t: t.end(2, -1), aperture: 0.004, seconds: 2 },
      { t: t.end(2, 0.5), warp: 1, seconds: 1.7 },
      { t: t.end(2, 2.6), warp: 0, seconds: 1.1 },
      { t: t.end(2, 2.4), haze: 0.12, exposure: 2.2, seconds: 2 },
      { t: t.end(2, 3.2), aperture: 0.01, seconds: 2 },
    ],
    sfx: [
      { t: t.start(1, 0.4), id: 'shrink', gain: 0.6 },
      { t: t.end(2, 0.4), id: 'boost' },
    ],
    callouts: [
      world.note(t.start(0, 0.7), t.start(1, 0.6), [X, Y + 0.735, FACE], '1.47 mm', { detail: 'Centres 1.90 mm apart' }),
      world.note(t.start(3, 0.4), t.after(3, 0.1), [GAP + 0.96, Y + 0.2, EDGE], '1.9 mm', { detail: 'From one wall to the next' }),
    ],
  }),
};
