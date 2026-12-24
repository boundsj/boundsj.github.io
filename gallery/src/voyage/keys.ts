import type { FrameId } from '../core/frames';
import { SOC_Z } from '../data/layout';

export type Point = readonly [number, number, number];

/** One bend of the route. */
export interface Bend {
  at: Point;
  /** how big you are there, in the unit of the leg */
  size: number;
  /** look here in passing, instead of along the way */
  look?: Point;
  /** speed of the current, 1 = as everywhere */
  pace?: number;
}

export type LegId = 'approach' | 'supply' | 'gallery' | 'storage' | 'board' | 'city' | 'wiring' | 'crystal' | 'climb' | 'copper' | 'artery' | 'wheel' | 'fins' | 'out';

/** A stretch of the route written in one unit, from its first bend to the first one of the next leg. */
export interface Leg {
  id: LegId;
  frame: FrameId;
  /** local units of that frame per unit used here */
  unit: number;
  bends: readonly Bend[];
}

type Extra = Pick<Bend, 'look' | 'pace'>;
const to = (x: number, y: number, z: number, size: number, extra: Extra = {}): Bend => ({ at: [x, y, z], size, ...extra });

const DEG = Math.PI / 180;
/** A bend seen from what it circles: degrees round it (0 = in front of it, 90 = right of it) and above it. */
const round = (c: Point, az: number, el: number, dist: number, extra: Extra & { size?: number } = {}): Bend => {
  const { size = 0.4 * dist, ...rest } = extra, flat = dist * Math.cos(el * DEG);
  return { at: [c[0] + flat * Math.sin(az * DEG), c[1] + dist * Math.sin(el * DEG), c[2] + flat * Math.cos(az * DEG)], size, look: c, ...rest };
};

/** Millimetres from the middle of the footprint on the desk. */
const world = (id: LegId, ...bends: Bend[]): Leg => ({ id, frame: 'macro', unit: 0.1, bends });
/** Millimetres from the middle of the chip package. */
const chip = (id: LegId, ...bends: Bend[]): Leg => ({ id, frame: 'board', unit: 1, bends });
/** Micrometres, and nanometres, from the foot of a transistor on Super core 2. */
const wire = (id: LegId, ...bends: Bend[]): Leg => ({ id, frame: 'micro', unit: 1, bends });
const atom = (id: LegId, ...bends: Bend[]): Leg => ({ id, frame: 'nano', unit: 0.1, bends });

/** One hole of the third ring of the intake, front left. */
export const INTAKE: Point = [-58.65, 4.086, 58.65];
/** The blower of the left half: its axis, and the gap between two blades that the route takes while the wheel is at rest. */
export const WHEEL = { x: -48.5, y: 67.8, z: 37 } as const;
const blade = (radius: number, degrees: number, y: number): Point => [WHEEL.x - radius * Math.cos(degrees * DEG), y, WHEEL.z + radius * Math.sin(degrees * DEG)];
/** The hole of the grille that you leave by, and the gap between two fins behind it. */
export const EXIT: Point = [-64.6, 66.27, -98.5];
export const GAP = -64.94;
/** The chip's way out: a pore that leans through the copper above it, into the left heat pipe, along it, and out through its upper side. */
export const PORE = { from: [-5.5, 40.35, -7.6] as Point, to: [-5.6, 44.6, -5.2] as Point } as const;
export const PIPE = { x: -5.72, y: 45.72, from: -9, to: 12.6 } as const;
const SPOT: Point = [7.31, SOC_Z.devices + 0.0228, 4.62];
/** Beside the coin cell, across the way: you fly through the dial. */
export const DIAL: Point = [-53.8, 32.2, -45];

/**
 * The voyage: in with the cool air at the foot, out with the warm air at the back, and on the way
 * through every storey of the machine. Every bend is a place where a body of that size fits.
 */
export const LEGS: readonly Leg[] = [
  world('approach',
    to(-150, 34, 215, 40, { look: [-6, 40, 0], pace: 1.5 }),
    to(-124, 16, 150, 16, { look: [-40, 14, 40], pace: 1.5 }),
    to(-104, 6.6, 106, 5.4, { look: [-52, 5, 52], pace: 1.4 }),
    to(-84, 2.8, 84.5, 2.6, { pace: 1.3 }),
    to(-67.5, 1.75, 67.5, 1.5, { pace: 1.1 }),
    to(-59.5, 2.4, 59.5, 0.65),
    { at: INTAKE, size: 0.5 },
    to(-58.1, 5.4, 58.1, 0.55),
  ),
  world('supply',
    to(-57.6, 8.8, 57.6, 0.9),
    to(-57.6, 14.5, 56.2, 1.5),
    to(-55.5, 20.6, 48, 2),
    to(-42, 22.6, 37.5, 1.8),
    to(-40.3, 24.6, 22, 1.6),
    to(-38, 27.3, 8, 1.25, { look: [-41, 24, -28] }),
    to(-35, 28.05, -6, 1.05, { look: [-41, 25, -28] }),
    to(-37.2, 28.35, -19, 0.95, { look: [-42, 25.6, -32], pace: 0.8 }),
    to(-41.5, 28.4, -30, 0.9, { pace: 0.7 }),
    to(-43.5, 28.35, -43, 0.95),
    to(-42.4, 28.3, -56, 0.95, { pace: 1.2 }),
  ),
  world('gallery',
    to(-45.6, 28.3, -62.6, 0.95, { pace: 1.2 }),
    to(-50.8, 29, -63.6, 0.85),
    to(-52.6, 31.2, -58, 0.8, { pace: 0.9 }),
    to(-53.2, 32.1, -52, 0.8, { pace: 0.75 }),
    { at: DIAL, size: 0.8, pace: 0.8 },
    to(-55, 32.1, -27, 0.95, { pace: 1.6 }),
    to(-46.5, 32.1, -9, 1, { pace: 1.7, look: [-36, 32.4, 8] }),
    to(-45.5, 32.1, 7, 1, { pace: 1.7 }),
    to(-52.8, 32.05, 23, 1, { pace: 1.6 }),
    to(-47, 32.15, 34.5, 1, { pace: 1.4, look: [-28, 32.7, 31] }),
    to(-30, 32.2, 37.5, 1, { pace: 1.4, look: [-9, 32.7, 28] }),
    to(-8, 32.2, 38, 1, { pace: 1.4, look: [12, 32.7, 28] }),
    to(10, 32, 38.8, 1, { pace: 1.5 }),
    to(24, 31.2, 41, 0.95, { pace: 1.5 }),
    to(36, 28.8, 45, 0.9, { pace: 1.4 }),
  ),
  world('storage',
    to(46, 27.4, 50.5, 0.9, { look: [64, 29.4, 65], pace: 0.9 }),
    to(60, 27.3, 59.5, 0.9, { look: [74, 29.3, 70], pace: 0.8 }),
    to(73, 27.4, 65.6, 1, { look: [90, 31, 60] }),
    to(84.2, 28.2, 68.2, 1.2, { pace: 1.3, look: [92, 33, 57] }),
    to(89.3, 31.3, 65.4, 1.35, { pace: 1.3 }),
  ),
  // Up and round the edge of the board, under the plate of the cooler, through its first opening, over it, and down through the second one.
  world('board',
    to(90, 35.4, 60.8, 1.35, { pace: 1.3 }),
    to(87, 39.4, 57.6, 1.15, { pace: 1.4 }),
    to(79, 39.7, 57, 1, { pace: 1.7 }),
    to(71, 40, 53.5, 1.05, { pace: 1.7 }),
    to(64.5, 43, 48.8, 1.25, { pace: 1.7 }),
    to(57, 46.8, 46.6, 1.5, { pace: 1.8 }),
    to(46.5, 47.8, 49, 1.6, { pace: 1.9 }),
    to(36.5, 46, 53, 1.4, { pace: 1.8 }),
    to(28, 42.4, 50.6, 1.15, { pace: 1.6 }),
    to(23, 39.9, 45.4, 0.9, { pace: 1.4 }),
    to(20.5, 38.65, 40.4, 0.72, { pace: 1.4 }),
    to(16.4, 39.4, 36, 0.8, { pace: 1.6 }),
    to(10, 39.5, 34.8, 0.72, { pace: 1.6 }),
  ),
  chip('city',
    to(2, 0.7, 33.4, 0.58, { pace: 1.5 }),
    to(0, 0.8, 29.6, 0.5, { pace: 1.4 }),
    to(0, 0.6, 23, 0.42, { pace: 1.4 }),
    to(-0.1, 0.52, 15.4, 0.38),
    to(-3, 0.45, 9.6, 0.28, { pace: 1.4 }),
    to(-8.3, 0.42, 4.4, 0.25, { pace: 1.6 }),
    to(-9, 0.44, -2.2, 0.25, { pace: 1.7 }),
    to(-5, 0.44, -7, 0.24, { pace: 1.7 }),
    to(1.9, 0.38, -7.2, 0.2, { pace: 1.6 }),
    to(5.8, 0.38, -4.2, 0.2, { pace: 1.6 }),
    to(6.25, 0.4, 0.6, 0.18, { pace: 1.4 }),
    to(6.6, 0.44, 3.1, 0.14, { look: SPOT }),
  ),
  wire('wiring',
    round([0, 8, 0], 214, 60, 260, { pace: 0.8 }),
    round([0, 8, 0], 174, 58, 90, { pace: 0.75 }),
    round([0, 5, 0], 128, 56, 30, { pace: 0.75 }),
    round([0, 2, 0], 84, 51, 9.5, { pace: 0.75 }),
    round([0, 0.8, 0], 46, 48, 3.2, { pace: 0.75 }),
    round([0, 0.25, 0], 24, 50, 0.95, { pace: 0.75 }),
  ),
  atom('crystal',
    round([0, 50, 6], 34, 58, 270, { pace: 0.8 }),
    round([0, 46, 26], 54, 32, 90),
    round([0, 36, 28], 72, 22, 26),
    round([0, 31, 28], 84, 8, 8.4),
    to(2.6, 30.4, 28.1, 0.95),
    to(-1.6, 30, 28, 0.72),
    to(-7, 30.3, 27.4, 0.7, { pace: 1.2 }),
    to(-13, 31.8, 24.2, 0.7, { pace: 1.35 }),
    to(-17.6, 34.2, 28.2, 0.7, { pace: 1.35 }),
    to(-13, 36.6, 32.4, 0.7, { pace: 1.35 }),
    to(-6.5, 38.4, 29.6, 0.7, { pace: 1.2 }),
    to(-1.6, 39.6, 28.2, 0.72, { look: [-0.4, 39.4, 20] }),
    to(2.6, 41, 28.3, 1, { look: [-4, 38.6, 25] }),
    to(12, 47, 33, 4, { look: [-1, 38, 28] }),
    to(25, 92, 50, 14, { look: [0, 30, 26] }),
  ),
  wire('climb',
    to(0.045, 0.25, 0.085, 0.055, { look: [0, 0, 0] }),
    to(0.05, 0.85, 0.2, 0.24, { look: [0, 0, 0] }),
    to(-0.1, 3.2, 0.7, 1, { look: [-0.35, 0, 0.1] }),
    to(-1.6, 11, 1.6, 3.6, { look: [-2.7, 0, -0.8] }),
    to(-7, 40, 1, 15, { look: [-12, 0, -8] }),
    to(-34, 160, -16, 56, { look: [-300, 0, -420] }),
  ),
  chip('copper',
    to(7, 0.75, 3.4, 0.17),
    to(5.6, 1.02, -2.4, 0.32, { pace: 1.2 }),
    to(1.2, 1.12, -8.4, 0.36, { look: [-5, 1.3, -11], pace: 1.2 }),
    to(-3.9, 1.12, -11, 0.33, { look: [-5.5, 1.7, -8], pace: 1.1 }),
    to(-5.45, 1.18, -9.6, 0.29),
    to(-5.5, 1.44, -8.4, 0.26),
  ),
  world('artery',
    { at: PORE.from, size: 0.26 },
    { at: PORE.to, size: 0.34 },
    to(PIPE.x, 45.6, -3.2, 0.5),
    to(PIPE.x, PIPE.y, 0.5, 0.55),
    to(PIPE.x, PIPE.y, 6, 0.55),
    to(-5.75, 46.35, 9.6, 0.55),
  ),
  world('wheel',
    to(-5.9, 48.4, 13.6, 0.72, { look: [-20, 52, 34], pace: 1.4 }),
    to(-10, 48.8, 21.5, 1.2, { look: [-44, 58, 42], pace: 1.8 }),
    to(-24, 48, 36, 1.7, { look: [-50, 58, 46], pace: 2 }),
    to(-42, 48.2, 50, 1.6, { look: [-52, 59, 52], pace: 1.5 }),
    to(-51.4, 50.2, 54.3, 1.3, { look: [-54, 62, 60] }),
    to(-53.35, 55, 55.1, 1.1, { look: [-54.1, 62, 62] }),
    to(-53.5, 60, 55.4, 0.85, { look: [-54.4, 62.2, 62], pace: 0.8 }),
    { at: blade(21.5, 74.9, 62), size: 0.6, pace: 0.5 },
    { at: blade(23.5, 75.5, 62.2), size: 0.5, pace: 0.5 },
    { at: blade(25.2, 77.6, 62.3), size: 0.5, pace: 0.5 },
    { at: blade(27, 80.9, 62.4), size: 0.65, pace: 0.6 },
    to(-49.8, 62.8, 68.2, 1.3, { pace: 1.2 }),
    to(-38, 64, 71.5, 2, { pace: 1.7 }),
    to(-22, 65, 60, 2.4, { pace: 2.1 }),
    to(-13, 66, 37, 2.6, { pace: 2.3 }),
    to(-11.5, 66.3, 10, 2.4, { pace: 2 }),
  ),
  world('fins',
    to(-13.5, 66.3, -6, 1.8, { pace: 1.4 }),
    to(-21, 66.3, -14.8, 1.4, { look: [-32, 66.3, -21.4] }),
    to(-36, 66.3, -17.1, 1.15, { look: [-46, 66.3, -21.4] }),
    to(-52, 66.3, -16.9, 1.15, { look: [-61, 66.3, -21.4] }),
    to(-61.4, 66.3, -15, 1.05),
    to(-64.2, 66.28, -16.6, 0.8),
    to(GAP, 66.27, -19.6, 0.62),
    to(GAP, 66.27, -23, 0.56, { pace: 1.4 }),
    to(GAP, 66.27, -40, 0.6, { pace: 3.4 }),
    to(GAP, 66.27, -78, 0.6, { pace: 4 }),
    to(GAP + 0.1, 66.27, -88, 0.55, { pace: 2 }),
    to(EXIT[0], 66.27, -95, 0.5),
  ),
  world('out',
    { at: EXIT, size: 0.45 },
    to(EXIT[0], 66.4, -102.5, 0.8, { look: [-30, 64, -109] }),
    to(-66, 68.5, -114, 3.2, { look: [-24, 60, -99], pace: 1.2 }),
    to(-76, 78, -150, 12, { look: [-12, 52, -70], pace: 1.5 }),
    to(-92, 94, -210, 25, { look: [-2, 46, -20], pace: 1.5 }),
    to(-40, 106, -266, 34, { look: [0, 43, 0], pace: 1.3 }),
    to(50, 105, -272, 36, { look: [0, 42, 0], pace: 1.1 }),
    to(126, 98, -240, 36, { look: [0, 41, 0] }),
  ),
];
