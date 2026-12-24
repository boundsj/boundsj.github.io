import type { ChapterPlan } from '../film';
import { type Point, atom, chip, wire } from './kit';

/** Where the wiring is, seen from the package: a spot on Super core 2. */
const SPOT: Point = [7.31, 0.15, 4.62];

/** The silicon clears, and there is a city. Over it, then down through its foundations to one row of atoms. */
export const metropolis: ChapterPlan = {
  id: 'metropolis', quote: { id: 'nanosecond', after: 4 },
  shoot: (t) => ({
    camera: [
      chip.orbit(0.6, [-0.4, 0.3, 0], 27, 44, 47, { fov: 32 }),
      chip.orbit(t.end(0, -0.3), [1.2, 0.2, 1], 16, 36, 33, { fov: 32 }),
      // down a street between the Super cores and their cache
      chip.from(t.during(1, 0.32), [6.5, 1.5, 9.6], [6.15, 0.15, 4.4], { fov: 40, size: 6e-4 }),
      chip.from(t.during(1, 0.84), [6.25, 0.52, 6.2], [6.2, 0.17, 2], { fov: 44, size: 3e-4 }),
      chip.from(t.end(1, 0.5), [6.25, 0.5, 2.7], [6, 0.15, -1.6], { fov: 44, size: 3e-4 }),
      // up, and round to face the other die
      chip.orbit(t.during(2, 0.24), [5.2, 0.12, -2.2], 52, 40, 12, { fov: 36 }),
      chip.orbit(t.during(2, 0.42), [5.2, 0.12, -2.6], 58, 42, 13, { fov: 36 }),
      chip.orbit(t.during(2, 0.68), [5, 0.12, 5.2], 70, 44, 12.7, { fov: 36 }),
      chip.orbit(t.end(2, -0.3), [5, 0.12, 5.6], 72, 44, 12.5, { fov: 36 }),
      // across the seam
      chip.from(t.during(3, 0.15), [6, 1.9, 2.4], [-1, 0.15, 2.2], { fov: 40, size: 8e-4 }),
      chip.from(t.during(3, 0.85), [-2.4, 0.95, 3.6], [-8.4, 0.12, 3], { fov: 42, size: 5e-4 }),
      // the cache along the edge, under the cliffs of the memory
      chip.from(t.during(4, 0.4), [-4.2, 1.2, 9.6], [-8, 0.12, 7.2], { fov: 40, size: 5e-4 }),
      chip.from(t.end(4), [-7.4, 1.1, 10], [-10.2, 0.12, 7.2], { fov: 40, size: 5e-4 }),
      // all of it once more, while somebody else speaks
      chip.orbit(t.after(4, 0.5), [1.5, 0.2, 3.5], 40, 42, 27, { fov: 34, aside: 0.14 }),
      chip.orbit(t.start(5), SPOT, 38, 58, 7, { fov: 35 }),
      // smaller
      wire.orbit(t.end(5, 1.2), [0, 8, 0], 36, 68, 210, { fov: 38 }),
      wire.orbit(t.start(6, 0.3), [0, 5, 0], 34, 58, 30, { fov: 40 }),
      wire.orbit(t.during(6, 0.5), [0, 2, 0], 26, 50, 9.5, { fov: 42 }),
      wire.orbit(t.end(6), [0, 0.8, 0], 18, 48, 3.2, { fov: 42 }),
      wire.orbit(t.after(6, 0.6), [0, 0.25, 0], 22, 50, 0.95, { fov: 42 }),
      // the switches
      atom.orbit(t.during(7, 0.15), [0, 50, 6], 36, 47, 270, { fov: 40 }),
      atom.orbit(t.end(7), [0, 50, 26], 56, 28, 90, { fov: 40 }),
      // the cut end of one fin, closer and closer, until its atoms fill the picture
      atom.orbit(t.during(8, 0.2), [0, 54, 28], 68, 18, 24, { fov: 40 }),
      atom.orbit(t.during(8, 0.56), [0, 56.1, 28], 72.5, 13.5, 7.2, { fov: 40 }),
      atom.orbit(t.end(8, 1), [0, 56.5, 28], 78, 10, 4.2, { fov: 38 }),
      // and all the way back
      wire.orbit(t.end(8, 2.7), [0, 0.06, 0], 64, 50, 0.6, { fov: 38 }),
      wire.orbit(t.end(8, 5), [0, 2, 0], 38, 68, 220, { fov: 36 }),
    ],
    cues: [
      // a mirror first; it clears at "to infrared light"
      { t: t.during(0, 0.46), name: 'reveal', value: 1, seconds: 4.2 },
      { t: t.during(0, 0.46), name: 'glow', value: 0.75, seconds: 4.6 },
      { t: t.start(1, -0.6), name: 'load.cpuSuper', value: 0.8, seconds: 1.5 },
      { t: t.start(2, -0.4), name: 'load.cpuPerf', value: 0.8, seconds: 1.5 },
      { t: t.during(2, 0.5), name: 'load.ane', value: 0.8, seconds: 1.5 },
      { t: t.start(3, -0.5), name: 'load.fabric', value: 0.8, seconds: 1.5 },
      { t: t.start(3), name: 'load.gpu', value: 0.8, seconds: 1.5 },
      { t: t.start(4, -0.5), name: 'load.slc', value: 0.9, seconds: 1.5 },
      { t: t.after(4, 0.2), name: 'load.cpuPerf', value: 0.3, seconds: 4 },
      { t: t.after(4, 0.2), name: 'load.gpu', value: 0.3, seconds: 4 },
      { t: t.after(4, 0.2), name: 'load.ane', value: 0.2, seconds: 4 },
      { t: t.after(4, 0.2), name: 'load.slc', value: 0.3, seconds: 4 },
      { t: t.after(4, 0.2), name: 'load.fabric', value: 0.3, seconds: 4 },
    ],
    look: [
      { t: t.start(1, -1), aperture: 0.012, bloom: 0.45, seconds: 2 },
      { t: t.start(2, -1), aperture: 0.006, seconds: 2 },
      { t: t.start(3, -1), aperture: 0.012, seconds: 2 },
      { t: t.after(4, 0.1), aperture: 0.006, seconds: 3 },
      { t: t.start(5, 0.4), warp: 0.35, seconds: 1.4 },
      { t: t.start(6, -1.2), warp: 0, aperture: 0.012, seconds: 1.4 },
      { t: t.start(8), aperture: 0.006, seconds: 1.5 },
      { t: t.end(8, 1.6), warp: 0.4, aperture: 0.004, seconds: 1.4 },
    ],
    sfx: [
      { t: t.during(0, 0.44), id: 'swell-render', gain: 0.5 },
      { t: t.start(5, 0.2), id: 'shrink' },
      { t: t.start(8, 0.4), id: 'shrink', gain: 0.4 },
      { t: t.end(8, 1.2), id: 'grow' },
    ],
    callouts: [
      chip.note(t.during(1, 0.62), t.during(1, 0.92), [7, 0.23, 4.2], 'Super core', { detail: 'One of six', bus: 'cpu' }),
      chip.note(t.start(2, 0.3), t.during(2, 0.48), [4.8, 0.2, -1.2], 'Performance cores', { detail: 'Two groups of six', bus: 'cpu' }),
      chip.note(t.during(2, 0.54), t.end(2, 1), [4.9, 0.18, 7.8], 'Neural Engine', { detail: '16 cores', bus: 'ane', side: 'left' }),
      chip.note(t.start(3, -1), t.during(3, 0.25), [1.95, 0.15, 2.4], 'Seam', { detail: 'Linked by silicon below', bus: 'fabric' }),
      chip.note(t.during(3, 0.28), t.end(3, 0.6), [-5.2, 0.19, 3.4], 'GPU core', { detail: 'One of 40', bus: 'gpu' }),
      chip.note(t.start(4, 0.5), t.end(4, 0.5), [-8.1, 0.155, 7.4], 'System cache', { detail: '48 MB', bus: 'memory', side: 'left' }),
      wire.note(t.start(6, 0.8), t.during(6, 0.6), [1, 1.16, -2.75], 'Copper wiring', { detail: 'The finest lines are about 15 nm wide' }),
      atom.note(t.during(7, 0.6), t.start(8, 0.4), [0, 60, 28], 'Fin', { detail: 'About 7 nm wide' }),
      atom.note(t.during(8, 0.6), t.end(8, 1.1), [0, 56.6, 28.3], 'Silicon crystal', { detail: 'Repeats every 0.543 nm' }),
    ],
  }),
};
