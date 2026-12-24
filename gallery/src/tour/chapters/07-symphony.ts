import type { Scene } from '../../sim/types';
import type { ChapterPlan } from '../film';
import type { CamKey } from '../types';
import { chip, world } from './kit';

/** Where to look while a job runs. */
export const VIEWS: Readonly<Record<Scene, CamKey>> = {
  whole: chip.orbit(0, [2, 0.2, 5], 27, 47, 66, { fov: 35 }),
  // from the socket of the flash module, along its road to the chip
  storage: world.from(0, [70, 75, 118], [38, 36, 40], { fov: 35, size: 3.4e-2 }),
  cpu: chip.orbit(0, [6.4, 0.15, 1.6], 40, 45, 27, { fov: 35 }),
  gpu: chip.orbit(0, [-5.6, 0.15, 0.4], 18, 47, 33, { fov: 35 }),
  neural: chip.orbit(0, [3.4, 0.15, 7], 24, 42, 25, { fov: 35 }),
  memory: chip.orbit(0, [-1, 0.3, 5], 16, 44, 46, { fov: 35 }),
  media: chip.orbit(0, [0.8, 0.15, 0.6], 34, 42, 21, { fov: 35 }),
  display: chip.orbit(0, [19, 0.2, -19], 48, 42, 84, { fov: 35 }),
};

/** Everything at once, from one place, and then it is yours. */
export const symphony: ChapterPlan = {
  id: 'symphony', quote: { id: 'lab', after: -1 }, interactive: true,
  shoot: (t) => ({
    camera: [
      chip.orbit(0.4, [3, 0.4, 2], 37, 54, 50, { fov: 33 }),
      world.orbit(3, [58, 30, 34], 33, 35, 300, { fov: 35, aside: 0.2 }),
      // storage in front, memory and silicon behind it, the board between them
      world.orbit(t.start(0, 0.4), [58, 30, 34], 34, 35, 262, { fov: 35 }),
      world.orbit(t.during(1, 0.6), [48, 33, 29], 37, 37, 214, { fov: 35 }),
      { ...VIEWS.whole, t: t.duration },
    ],
    cues: [
      { t: 0.5, name: 'load.cpuSuper', value: 0.35, seconds: 3 },
      { t: 0.5, name: 'glow', value: 1.1, seconds: 3 },
      { t: t.start(0), name: 'load.dram', value: 0.8, seconds: 2 },
      { t: t.start(0), name: 'load.slc', value: 0.7, seconds: 2 },
      { t: t.start(0), name: 'load.fabric', value: 0.7, seconds: 2 },
      { t: t.start(0), name: 'load.gpu', value: 0.6, seconds: 2 },
      { t: t.start(0), name: 'load.ssd', value: 0.5, seconds: 2 },
      // a question, a frame and a film, one on top of the other
      { t: t.start(1), name: 'load.gpu', value: 1, seconds: 0.6 },
      { t: t.during(1, 0.3), name: 'load.display', value: 1, seconds: 0.6 },
      { t: t.during(1, 0.66), name: 'load.media', value: 1, seconds: 0.6 },
      { t: t.start(3), name: 'load.media', value: 0, seconds: 2 },
      { t: t.start(3), name: 'load.display', value: 0.15, seconds: 2 },
      { t: t.start(3), name: 'load.gpu', value: 0.1, seconds: 2 },
      { t: t.start(3), name: 'load.dram', value: 0.15, seconds: 2 },
      { t: t.start(3), name: 'load.slc', value: 0.1, seconds: 2 },
      { t: t.start(3), name: 'load.fabric', value: 0.15, seconds: 2 },
      { t: t.start(3), name: 'load.ssd', value: 0, seconds: 2 },
      { t: t.start(3), name: 'load.cpuSuper', value: 0.1, seconds: 2 },
      { t: t.start(3), name: 'load.cpuPerf', value: 0.05, seconds: 2 },
      { t: t.start(3), name: 'load.ane', value: 0, seconds: 2 },
    ],
    look: [
      { t: 1, warp: 0, bloom: 0.35, aperture: 0.003, seconds: 1.6 },
      // dim behind the quotation; the lights come up with the first words
      { t: 0.6, exposure: 0.62, environment: 1.2, seconds: 2.4 },
      { t: t.start(0, -1.1), exposure: 1.3, seconds: 2.8 },
    ],
    sfx: [
      { t: t.start(1, 0.1), id: 'swell-llm', gain: 0.4 },
      { t: t.during(1, 0.3), id: 'swell-render', gain: 0.4 },
      { t: t.during(1, 0.66), id: 'swell-prores', gain: 0.4 },
    ],
    callouts: [
      world.note(t.during(0, 0.2), t.end(0, 1), [113, 33.6, 50], 'Storage', { bus: 'ssd' }),
      chip.note(t.during(0, 0.4), t.end(0, 1), [8, 0.9, 21], 'Memory', { bus: 'memory' }),
      chip.note(t.during(0, 0.6), t.end(0, 1), [-6, 0.2, -2], 'GPU', { bus: 'gpu', side: 'left' }),
    ],
  }),
};
