import type { ChapterPlan } from '../film';
import { world } from './kit';

/** Out through the front as it lifts away, down to the power supply, up its bus bar to the board, across to the storage. */
export const power: ChapterPlan = {
  id: 'power', quote: { id: 'apart', after: 5 },
  shoot: (t) => ({
    camera: [
      // the ceiling goes up and lets the light in
      world.from(0.9, [-26.6, 40.95, 17], [-17.5, 41, 2], { fov: 40, size: 1e-3 }),
      world.from(2.4, [-27.5, 41.4, 27], [-16, 41, 0], { fov: 42, size: 3e-3 }),
      // everything, hanging in the air
      world.orbit(t.end(0, 2), [0, 92, 0], 12, 5, 1060, { fov: 32 }),
      world.orbit(t.start(1, -0.4), [0, 88, 0], 26, 5, 1040, { fov: 32 }),
      // low over the round supply
      world.orbit(t.during(1, 0.4), [0, -40, 0], 46, 17, 330, { fov: 32 }),
      world.orbit(t.start(2, 0.2), [6, -40, 6], 54, 13, 235, { fov: 32 }),
      world.from(t.during(2, 0.5), [112, 1, 100], [20, -40, 12], { fov: 34 }),
      // up the bus bar, which carries the current to the board
      world.from(t.end(2, 0.8), [102, 8, 118], [28, -26, 48], { fov: 34 }),
      world.from(t.during(3, 0.3), [90, 58, 122], [38, 38, 26], { fov: 34 }),
      world.from(t.end(3, 0.6), [74, 58, 96], [34, 39, 0], { fov: 34 }),
      // the card
      world.orbit(t.during(4, 0.22), [113, 32, 59], 40, 26, 118, { fov: 30 }),
      world.orbit(t.end(4, 0.2), [113, 32, 59], 58, 22, 88, { fov: 30 }),
      // past it, to the chip that runs it
      world.from(t.during(5, 0.35), [186, 52, 92], [96, 36, 46], { fov: 30, focus: [113, 33, 59] }),
      world.from(t.end(5, -0.6), [150, 92, 108], [14, 40, 6], { fov: 28, focus: [0, 40, 0] }),
      // time for somebody else's words
      world.orbit(t.after(5, 0.4), [0, 44, 0], 32, 19, 560, { fov: 32, aside: 0.22 }),
      world.orbit(t.duration - 2, [0, 42, 0], 37, 19, 480, { fov: 32, aside: 0.21 }),
    ],
    cues: [
      { t: -0.6, name: 'lift', value: 1, seconds: 7 },
      { t: 0, name: 'fill', value: 1, seconds: 3 },
      { t: 0.6, name: 'lamp', value: 0, seconds: 1.5 },
      { t: 0, name: 'rim', value: 1, seconds: 3 },
      { t: 0, name: 'airflow', value: 0, seconds: 1.5 },
      { t: 0, name: 'fan', value: 0.15, seconds: 3 },
      { t: 0.5, name: 'heat', value: 0.2, seconds: 3 },
      { t: t.start(2, -0.4), name: 'power', value: 1, seconds: 2.5 },
      { t: t.start(4), name: 'load.ssd', value: 0.8, seconds: 2 },
      { t: t.start(5), name: 'power', value: 0.4, seconds: 3 },
      { t: t.after(5, 0.2), name: 'load.ssd', value: 0.1, seconds: 4 },
    ],
    look: [
      { t: 0.3, haze: 0.2, aperture: 0.005, exposure: 1.15, seconds: 1.6 },
      { t: t.start(1), aperture: 0.012, environment: 1.5, exposure: 1.3, seconds: 3 },
      { t: t.start(3), environment: 1, exposure: 1.1, seconds: 3 },
      { t: t.start(4), aperture: 0.016, seconds: 2 },
      { t: t.after(5, 0.1), aperture: 0.006, seconds: 4 },
    ],
    sfx: [
      { t: 0.2, id: 'open' },
      { t: t.start(2, -0.2), id: 'power-up', gain: 0.7 },
      { t: t.start(5, 1), id: 'focus', gain: 0.5 },
    ],
    callouts: [
      world.note(t.end(0, 1.3), t.start(1, 0.2), [88, 170, 40], 'Cooling'),
      world.note(t.end(0, 1.6), t.start(1, 0.4), [80, 37, 60], 'Logic board'),
      world.note(t.end(0, 1.9), t.start(1, 0.6), [76, -40, 20], 'Power supply'),
      world.note(t.during(2, 0.27), t.end(2, 0.9), [36, -26.4, 70.9], '12 volts', { detail: 'Up to 480 W, continuously', bus: 'power' }),
      world.note(t.during(3, 0.68), t.end(3, 0.9), [46, 39.6, 12], 'Shielded circuits', { detail: 'Eight cans on this side, seven beneath' }),
      world.note(t.during(4, 0.12), t.end(4, 0.8), [113, 33.6, 50], 'SSD module', { detail: '1 TB here, about 33 x 34 mm', bus: 'ssd' }),
      world.note(t.during(5, 0.45), t.end(5, 0.6), [0, 40.5, 0], 'Main chip', { detail: 'Storage controller and AES-256 engine', side: 'left' }),
    ],
  }),
};
