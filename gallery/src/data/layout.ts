import { Vector3 } from 'three/webgpu';
import { Frame, type FrameId } from '../core/frames';

/** Where things are, in absolute metres. Geometry, camera paths and hotspots all read this. */
export const MM = 1e-3;
export const CHASSIS = { width: 0.197, depth: 0.197, height: 0.095 } as const;

/** Centre of the M5 Max substrate's top surface. Board, die, memory and lid are placed from here. */
export const SOC_ORIGIN = new Vector3(0, 38.65 * MM, 0.4 * MM);

/** Heights above SOC_ORIGIN in mm. Published drawings do not exist; all are estimates. */
export const SOC_Z = { boardTop: -1.2, interposer: 0.1, devices: 0.12, dieTop: 0.9, dramTop: 0.9, lidTop: 1.7 } as const;

/** Half the lid, width and depth, in metres. */
const PACKAGE = { x: 19 * MM, z: 29.7 * MM } as const;
const beyond = (v: number, low: number, high: number): number => Math.max(0, low - v, v - high);

/** Metres from the chip package; 0 among its parts. */
export const fromChip = ({ x, y, z }: Readonly<{ x: number; y: number; z: number }>): number => Math.hypot(
  beyond(x - SOC_ORIGIN.x, -PACKAGE.x, PACKAGE.x),
  beyond(y - SOC_ORIGIN.y, SOC_Z.boardTop * MM, SOC_Z.lidTop * MM),
  beyond(z - SOC_ORIGIN.z, -PACKAGE.z, PACKAGE.z),
);

/** Within the outline of the closed machine, foot included, give or take. */
export const insideChassis = ({ x, y, z }: Readonly<{ x: number; y: number; z: number }>, slack = 0): boolean =>
  Math.max(Math.abs(x), Math.abs(z)) < CHASSIS.width / 2 + slack && y < CHASSIS.height + slack && y > -slack;

/**
 * What needs drawing. From outside, a closed machine is a shell, and from behind the cooler shows
 * through the grille and hides the rest.
 */
export const inSight = (eye: Readonly<{ x: number; y: number; z: number }>, lift: number): 'all' | 'cooler' | 'shell' => {
  if (lift >= 1e-3 || insideChassis(eye, 4 * MM)) return 'all';
  return eye.z < -CHASSIS.depth / 2 ? 'cooler' : 'shell';
};

/**
 * Where you leave the die and enter the wiring: a spot on Super core 2 for the guided tour. In
 * free flight the two finest frames are moved to wherever you shrink (Universe.anchor).
 * y is the base of the transistor fins. The wiring above it is about 6.5 um tall and ends level with
 * the roof of the die there.
 */
export const MICRO_ORIGIN = SOC_ORIGIN.clone().add(new Vector3(7.31, SOC_Z.devices + 0.0228, 4.62).multiplyScalar(MM));
export const NANO_ORIGIN = MICRO_ORIGIN.clone();

export const FRAMES: Record<FrameId, Frame> = {
  macro: new Frame('macro', 1e-2, new Vector3(0, 0, 0), Infinity, Infinity),
  board: new Frame('board', 1e-3, SOC_ORIGIN, 1.2e-2, 0.12),
  die: new Frame('die', 1e-4, SOC_ORIGIN, 1.5e-3, 0.03),
  micro: new Frame('micro', 1e-6, MICRO_ORIGIN, 2.5e-5, 1.5e-3),
  nano: new Frame('nano', 1e-8, NANO_ORIGIN, 2.5e-7, 1.2e-5),
};
export const FRAME_ORDER: FrameId[] = ['macro', 'board', 'die', 'micro', 'nano'];
