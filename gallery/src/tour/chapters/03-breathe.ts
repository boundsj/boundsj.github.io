import type { ChapterPlan } from '../film';
import { world } from './kit';

/** the middle of the gap between two fins, as in the chapter before */
const GAP = -26.7;

/** Upstream: through the fins, past the blades, one look back at the light, then down through the inlet to the copper. */
export const breathe: ChapterPlan = {
  id: 'breathe', quote: { id: 'cat', after: 3 },
  shoot: (t) => ({
    camera: [
      world.from(t.during(0, 0.3), [GAP, 63.6, -62], [GAP, 66, -14], { fov: 50, size: 1e-3 }),
      world.from(t.during(0, 0.75), [GAP, 65.2, -42], [GAP, 67, 5], { fov: 51, size: 1.2e-3 }),
      world.from(t.end(0, 0.5), [GAP, 66.8, -22], [GAP, 68, 24], { fov: 52, size: 1.5e-3 }),
      world.from(t.start(1, 0.3), [GAP, 68.6, -13], [GAP - 1, 68, 30], { fov: 52, size: 2e-3 }),
      // out into the blower
      world.from(t.during(1, 0.24), [-26, 71, -4], [-44, 67, 38], { fov: 52, size: 3e-3 }),
      world.from(t.during(1, 0.6), [-19, 74, 14], [-46, 66, 36], { fov: 50, size: 3.4e-3 }),
      world.from(t.end(1, 0.2), [-13, 68, 32], [-44, 66, 32], { fov: 48, size: 3.4e-3 }),
      world.from(t.during(3, 0.1), [-12.5, 64, 35], [-43, 64.5, 35], { fov: 48, size: 3.4e-3 }),
      world.from(t.during(3, 0.5), [-12.5, 60, 36], [-42, 62, 28], { fov: 49, size: 3.4e-3 }),
      // "behind us": round, to face the way we came
      world.from(t.during(3, 0.82), [-15.5, 57.5, 28], [-29, 66, -16], { fov: 51, size: 3.2e-3 }),
      world.from(t.after(3, 0.02), [-20, 56, 18], [-29, 66, -34], { fov: 52, size: 2.8e-3 }),
      world.from(t.after(3, 0.14), [-25, 54.8, 10.5], [-29, 66, -40], { fov: 52, size: 2.2e-3 }),
      // backwards under the blades, down through the inlet, and through a window in the plate below
      world.from(t.after(3, 0.28), [-28, 53.2, 22], [-27, 56, -18], { fov: 52, size: 1e-3 }),
      world.from(t.after(3, 0.45), [-32, 51.6, 35.5], [-22, 51, -4], { fov: 52, size: 1e-3 }),
      world.from(t.after(3, 0.68), [-26, 46.6, 51.5], [-19, 43.4, 14], { fov: 50, size: 1e-3 }),
      world.from(t.after(3, 0.8), [-25, 42.4, 51.5], [-18.4, 41.6, 10], { fov: 49, size: 9e-4 }),
      // under the bar that braces the plate
      world.from(t.after(3, 0.92), [-26, 38.9, 45.5], [-18.4, 40, 6], { fov: 48, size: 7e-4 }),
      world.from(t.start(4, 0.3), [-26.6, 38.9, 36], [-18.4, 40.4, 4], { fov: 46, size: 7e-4 }),
      // where the copper meets the lid of the chip
      world.from(t.during(4, 0.55), [-27.4, 40.7, 21], [-18, 41, 5], { fov: 42, size: 8e-4 }),
      world.from(t.end(4, 0.6), [-26.6, 40.95, 14], [-18, 41, 3], { fov: 38, size: 8e-4 }),
    ],
    cues: [
      { t: t.start(1), name: 'fan', value: 1, seconds: 4 },
      // the eye has got used to the dark
      { t: t.end(0, -1), name: 'fill', value: 2, seconds: 3 },
      { t: t.end(0, -1), name: 'lamp', value: 8, seconds: 3 },
      // the light passes across the blades
      { t: t.end(0, -1), name: 'lampSide', value: -0.9, seconds: 2 },
      { t: t.during(1, 0.35), name: 'lampSide', value: 0.6, seconds: 7 },
      { t: t.start(2), name: 'airflow', value: 1, seconds: 3 },
      { t: t.during(3, 0.4), name: 'rim', value: 2.4, seconds: 2.4 },
      { t: t.during(3, 0.4), name: 'fill', value: 4, seconds: 2.4 },
      { t: t.during(3, 0.4), name: 'lamp', value: 1.5, seconds: 2.4 },
      { t: t.during(3, 0.4), name: 'lampSide', value: 0, seconds: 2.4 },
      { t: t.after(3, 0.3), name: 'fill', value: 9, seconds: 3 },
      { t: t.after(3, 0.3), name: 'lamp', value: 5, seconds: 3 },
      { t: t.after(3, 0.5), name: 'heat', value: 0.9, seconds: 4 },
      { t: t.end(4), name: 'airflow', value: 0.25, seconds: 3 },
    ],
    look: [
      { t: t.start(1), aperture: 0.006, exposure: 1.7, seconds: 2 },
      { t: t.during(3, 0.4), haze: 1, exposure: 1.3, seconds: 2.4 },
      { t: t.after(3, 0.3), haze: 0.4, exposure: 2, seconds: 3 },
      { t: t.start(4, -0.5), aperture: 0.014, seconds: 2 },
    ],
    sfx: [{ t: t.start(1, -0.6), id: 'thruster', gain: 0.5 }],
    callouts: [
      world.note(t.start(0, 0.6), t.end(0, 0.9), [GAP - 0.82, 65, -30], 'Fin stack', { detail: 'Aluminium, about 90 plates', side: 'left' }),
      world.note(t.during(1, 0.3), t.during(1, 0.76), [-25, 72, 25], 'Blower, one of two', { detail: 'Wheel about 54 mm', bus: 'air', side: 'left' }),
      world.note(t.during(4, 0.4), t.end(4, 1.2), [-18.05, 41.2, 5], 'Contact block', { detail: 'Copper, pressed onto the chip', bus: 'heat' }),
    ],
  }),
};
