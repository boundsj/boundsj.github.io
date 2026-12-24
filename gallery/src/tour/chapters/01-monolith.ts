import type { ChapterPlan } from '../film';
import { world } from './kit';

/** A line of light on an edge becomes a machine; then all the way round it, to the side nobody looks at. */
export const monolith: ChapterPlan = {
  id: 'monolith', quote: { id: 'carpenter', after: 2 },
  shoot: (t) => ({
    camera: [
      // along the top front edge, long lens, nearly dark
      world.from(0, [176, 103, 208], [62, 90, 92], { fov: 20 }),
      world.from(2.8, [150, 105, 226], [40, 88, 94], { fov: 20 }),
      // the whole machine
      world.orbit(t.start(0, 0.7), [0, 44, 0], 30, 8, 560, { fov: 27 }),
      world.orbit(t.end(1, 0.6), [0, 44, 0], 14, 6.5, 525, { fov: 27 }),
      // low past the front: two ports, a card slot, one small light
      world.from(t.during(2, 0.18), [-104, 33, 226], [-52, 25, 98], { fov: 26 }),
      world.from(t.during(2, 0.38), [-34, 31, 214], [-16, 25, 98], { fov: 26 }),
      world.from(t.during(2, 0.62), [55, 30, 199], [60, 25, 98], { fov: 26 }),
      world.from(t.end(2, -0.2), [58, 30, 196], [62, 25, 98], { fov: 26 }),
      // up and round, leaving room for the words
      world.orbit(t.after(2, 0.34), [0, 48, 0], 62, 24, 680, { fov: 30, aside: 0.25 }),
      world.orbit(t.after(2, 0.7), [0, 48, 0], 110, 24, 700, { fov: 30, aside: 0.25 }),
      world.orbit(t.start(3, 0.5), [30, 44, 6], 152, 10, 540, { fov: 28 }),
      // along the ports
      world.from(t.during(4, 0.15), [92, 33, -236], [54, 28, -98], { fov: 27 }),
      world.from(t.during(4, 0.9), [16, 33, -232], [6, 28, -98], { fov: 27 }),
      // the grille, close and at a grazing angle
      world.from(t.during(5, 0.2), [-74, 58, -152], [-30, 62, -98.5], { fov: 28 }),
      world.from(t.during(5, 0.9), [-62, 72, -150], [-16, 68, -98.5], { fov: 28 }),
      // and back, to take a run at it
      world.orbit(t.end(6, 0.4), [-14, 58, -98.5], 180, 3, 400, { fov: 30 }),
    ],
    cues: [
      { t: 0, name: 'key', value: 0.02, seconds: 0 },
      { t: 0, name: 'fill', value: 0.2, seconds: 0 },
      { t: 0, name: 'led', value: 0, seconds: 0 },
      { t: 2, name: 'key', value: 1, seconds: 4.4 },
      { t: 2, name: 'fill', value: 1, seconds: 4.4 },
      { t: t.during(2, 0.42), name: 'led', value: 1.3, seconds: 1.6 },
    ],
    look: [
      { t: 0, environment: 0.12, aperture: 0.012, exposure: 0.9, seconds: 0 },
      { t: 2, environment: 1, exposure: 1, aperture: 0.006, seconds: 4.4 },
      { t: t.start(2), aperture: 0.016, seconds: 2 },
      { t: t.after(2, 0.1), aperture: 0.006, seconds: 3 },
      { t: t.start(4, -0.8), aperture: 0.016, seconds: 1.6 },
      { t: t.end(5), aperture: 0.006, seconds: 2 },
    ],
    sfx: [{ t: t.during(2, 0.44), id: 'chime', gain: 0.4 }],
    callouts: [
      world.note(t.start(1, 0.2), t.end(1, 1), [-40, 95, 98.5], '19.7 cm square', { side: 'left' }),
      world.note(t.during(1, 0.62), t.end(1, 1), [84, 50, 92], '9.5 cm tall', { side: 'right' }),
      world.note(t.during(4, 0.42), t.end(4, 0.9), [52.5, 31, -98.5], 'Thunderbolt 5', { detail: 'Four, up to 120 Gb/s each', bus: 'tb', ink: 'dark' }),
      world.note(t.during(4, 0.7), t.end(4, 1.4), [23.9, 29.6, -98.5], 'Ethernet', { detail: '10 Gb/s', ink: 'dark' }),
    ],
  }),
};
