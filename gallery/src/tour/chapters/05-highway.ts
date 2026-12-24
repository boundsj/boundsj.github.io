import type { ChapterPlan } from '../film';
import { chip } from './kit';

/** The lid comes off. Two dies, four memory packages, and one block of data that never moves. */
export const highway: ChapterPlan = {
  id: 'highway', quote: { id: 'hardware', after: 5 },
  shoot: (t) => ({
    camera: [
      // in between the shields
      chip.orbit(1.2, [0, 1, 4], 37, 11, 128, { fov: 32 }),
      chip.orbit(t.end(0, -0.3), [0, 1, 2], 32, 15, 88, { fov: 32 }),
      // the lid passes overhead; then up to look down on what it covered
      chip.orbit(t.start(1, -0.6), [0, 1, 1], 29, 19, 82, { fov: 32 }),
      chip.orbit(t.end(1), [-0.5, 0.4, 0], 30, 56, 72, { fov: 33 }),
      // along the memory
      chip.from(t.during(2, 0.3), [17, 14, 37], [-1, 0.4, 7], { fov: 32 }),
      chip.from(t.end(2), [-6, 12, 38], [-2, 0.4, 7], { fov: 32 }),
      chip.orbit(t.end(3), [-1, 0.4, 2], -8, 58, 56, { fov: 34 }),
      // one block on the front left package: written from the right, read by the left
      chip.orbit(t.during(4, 0.08), [-0.6, 0.6, 14.4], 6, 52, 32, { fov: 34 }),
      chip.orbit(t.end(4, 0.3), [-2.6, 0.6, 14.8], 13, 45, 26, { fov: 34 }),
      // down into the gap between memory and silicon
      chip.from(t.during(5, 0.28), [9, 3.2, 12.2], [-5, 0.4, 11.2], { fov: 38 }),
      chip.from(t.end(5, 0.3), [3, 2.3, 11.9], [-10, 0.3, 11.3], { fov: 38 }),
      // and out
      chip.orbit(t.after(5, 0.55), [0, 0.5, 0], 38, 54, 76, { fov: 34, aside: 0.2 }),
      chip.orbit(t.duration - 1.6, [0, 0.4, 0], 32, 52, 68, { fov: 34, aside: 0.18 }),
    ],
    cues: [
      { t: t.end(0, -0.6), name: 'lid', value: 1, seconds: 4.2 },
      { t: t.start(3, -0.5), name: 'load.dram', value: 0.7, seconds: 2 },
      // the bytes land at "writes something down" and are read at "the GPU reads it"
      { t: t.start(4, -3.1), name: 'zerocopy', value: 1, seconds: 7.4 },
      { t: t.start(4), name: 'load.cpuSuper', value: 0.7, seconds: 1.5 },
      { t: t.during(4, 0.24), name: 'load.gpu', value: 0.7, seconds: 1.5 },
      { t: t.start(5, -0.6), name: 'load.dram', value: 1, seconds: 1.5 },
      { t: t.start(5, -0.6), name: 'load.fabric', value: 0.8, seconds: 1.5 },
      { t: t.after(5, 0.2), name: 'load.dram', value: 0.3, seconds: 4 },
      { t: t.after(5, 0.2), name: 'load.cpuSuper', value: 0.15, seconds: 4 },
      { t: t.after(5, 0.2), name: 'load.gpu', value: 0.15, seconds: 4 },
      { t: t.after(5, 0.2), name: 'load.fabric', value: 0.2, seconds: 4 },
      // then all the lanes at once
      { t: t.start(5, -0.5), name: 'zerocopy', value: 0, seconds: 1.6 },
    ],
    look: [
      { t: 0, aperture: 0.01, seconds: 2 },
      { t: t.start(5, -1), aperture: 0.014, seconds: 2 },
      { t: t.after(5, 0.1), aperture: 0.008, seconds: 3 },
    ],
    sfx: [
      { t: t.end(0, -0.4), id: 'open', gain: 0.6 },
      { t: t.start(4, 0.9), id: 'confirm', gain: 0.5 },
    ],
    callouts: [
      chip.note(t.during(0, 0.7), t.end(0, 0.5), [8, 1.7, 18], 'M5 Max'),
      chip.note(t.during(1, 0.25), t.end(1, 1.2), [6.6, 0.9, -3], 'CPU die', { detail: 'About 168 mm²', bus: 'cpu' }),
      chip.note(t.during(1, 0.35), t.end(1, 1.2), [-7.5, 0.9, -3], 'GPU die', { detail: 'About 300 mm²', bus: 'gpu', side: 'left' }),
      chip.note(t.during(1, 0.7), t.end(1, 1.5), [-8, 0.9, 16], 'Memory', { detail: 'Four packages', bus: 'memory', side: 'left' }),
      chip.note(t.during(4, 0.3), t.end(4, 0.8), [-6.4, 0.93, 15], 'One block of data', { detail: 'Written once, read in place', bus: 'memory', side: 'left' }),
      chip.note(t.during(5, 0.2), t.end(5, 0.8), [-6, 0.9, 13.4], '614 GB/s', { detail: 'Peak, all four packages together', bus: 'memory' }),
    ],
  }),
};
