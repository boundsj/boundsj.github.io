import { Vector3 } from 'three/webgpu';
import type { FrameId } from '../core/frames';
import type { OrbitPose } from '../core/zoom';
import type { Zone } from '../ui/model';
import { EXPLODE, explodeAmount } from './explode';
import type { Vec3 } from './hotspots';
import { FRAMES } from './layout';

/** Somewhere the Tab menu can take you. Same camera convention as a tour keyframe (tour/types.ts). */
export interface FlightZone extends Zone {
  frame: FrameId;
  /** the point looked at, frame units, with the machine closed */
  at: Vec3;
  /** degrees around +Y, 0 = from the front, 180 = from behind */
  az: number;
  /** degrees above the horizon */
  el: number;
  /** frame units */
  dist: number;
  fov?: number;
  /** GLB node the point belongs to, so the view follows it when the machine is open */
  node?: string;
  /** how open the machine has to be */
  cues: Cues;
}
interface Cues { lift: number; lid: number; reveal: number }

const CLOSED: Cues = { lift: 0, lid: 0, reveal: 0 };
const OPEN: Cues = { lift: 1, lid: 0, reveal: 0 };
const UNLIDDED: Cues = { lift: 1, lid: 1, reveal: 0 };
const REVEALED: Cues = { lift: 1, lid: 1, reveal: 1 };

export const ZONES: FlightZone[] = [
  { id: 'desk', title: 'On the desk', group: 'Machine', size: 0.2, frame: 'macro', at: [0, 4.6, 0], az: 30, el: 13, dist: 60, fov: 30, cues: CLOSED },
  { id: 'front_ports', title: 'Front ports', group: 'Machine', size: 0.04, frame: 'macro', at: [-4.4, 2.42, 9.85], az: -24, el: 7, dist: 12, cues: CLOSED },
  { id: 'rear_ports', title: 'Rear ports', group: 'Machine', size: 0.08, frame: 'macro', at: [1.4, 2.5, -9.85], az: 160, el: 8, dist: 25, cues: CLOSED },
  { id: 'rear_grille', title: 'Rear grille', group: 'Machine', size: 0.01, frame: 'macro', at: [-2.66, 6.627, -9.85], az: 204, el: 12, dist: 3.4, cues: CLOSED },
  { id: 'intake', title: 'Intake ring', group: 'Machine', size: 4e-3, frame: 'macro', at: [5.9, 0.46, 5.9], az: 62, el: -2, dist: 4, cues: CLOSED },

  // looking out, at the light that comes through the grille
  { id: 'fins', title: 'Between two fins', group: 'Cooling', size: 8e-4, frame: 'macro', at: [-2.674, 6.7, -7.4], az: 0, el: -1.5, dist: 1.2, fov: 46, cues: CLOSED },
  { id: 'blower', title: 'Inside a blower', group: 'Cooling', size: 5e-3, frame: 'macro', at: [-4.85, 6.78, 1.2], az: 188, el: 3, dist: 2.6, fov: 48, cues: CLOSED },
  { id: 'cooling', title: 'Cooling module', group: 'Cooling', size: 0.05, frame: 'macro', at: [0, 6.2, 1], az: 32, el: 8, dist: 20, fov: 40, node: 'heatsink', cues: OPEN },

  { id: 'power_supply', title: 'Power supply', group: 'Power and storage', size: 0.07, frame: 'macro', at: [0, 1.7, 0], az: 32, el: 25, dist: 20, node: 'psu', cues: OPEN },
  { id: 'logic_board', title: 'Logic board', group: 'Power and storage', size: 0.07, frame: 'macro', at: [0, 3.75, 0], az: 34, el: 15, dist: 20, cues: OPEN },
  { id: 'ssd', title: 'SSD module', group: 'Power and storage', size: 0.03, frame: 'macro', at: [6.74, 3.2, 5.9], az: 36, el: 32, dist: 8.5, node: 'ssd_module', cues: OPEN },

  { id: 'm5_max', title: 'M5 Max', group: 'Chip', size: 0.035, frame: 'board', at: [0, 1.7, 0], az: 26, el: 30, dist: 100, cues: OPEN },
  { id: 'memory', title: 'Between the memory packages', group: 'Chip', size: 1.2e-3, frame: 'board', at: [0, 0.5, 9.8], az: 2, el: 5, dist: 11, cues: UNLIDDED },
  { id: 'dies', title: 'Two dies', group: 'Chip', size: 0.012, frame: 'board', at: [-0.8, 0.15, 0], az: 24, el: 46, dist: 34, cues: REVEALED },

  { id: 'super_core', title: 'Super core 2', group: 'Silicon', size: 5e-4, frame: 'die', at: [74.7, 2, 47.7], az: 38, el: 24, dist: 15, cues: REVEALED },
  { id: 'gpu_core', title: 'GPU core 17', group: 'Silicon', size: 6e-4, frame: 'die', at: [-72.8, 1.6, 53.7], az: -32, el: 25, dist: 18, cues: REVEALED },
  { id: 'neural_engine', title: 'Neural Engine', group: 'Silicon', size: 8e-4, frame: 'die', at: [49, 1.6, 78], az: 24, el: 28, dist: 24, cues: REVEALED },
  { id: 'system_cache', title: 'System level cache', group: 'Silicon', size: 7e-4, frame: 'die', at: [-59, 1.4, 74.4], az: 62, el: 17, dist: 20, cues: REVEALED },
  { id: 'die_link', title: 'Between the dies', group: 'Silicon', size: 4e-4, frame: 'die', at: [19.5, 1.35, 20], az: 4, el: 13, dist: 13, cues: REVEALED },

  { id: 'metal_layers', title: 'Metal layers', group: 'Wiring', size: 5e-6, frame: 'micro', at: [0, 2, 0], az: 34, el: 36, dist: 14, cues: REVEALED },
  { id: 'lowest_wires', title: 'Lowest wires', group: 'Wiring', size: 3e-7, frame: 'nano', at: [0, 14, 0], az: 30, el: 32, dist: 80, cues: REVEALED },
  { id: 'transistor', title: 'One transistor', group: 'Wiring', size: 8e-8, frame: 'nano', at: [0, 3.8, 1.6], az: 38, el: 46, dist: 26, fov: 40, cues: REVEALED },
  { id: 'lattice', title: 'Silicon crystal', group: 'Wiring', size: 3e-9, frame: 'nano', at: [0, 5.6, 2.8], az: 72, el: 14, dist: 0.76, fov: 40, cues: REVEALED },
];

/**
 * Where the camera ends up. Computed on demand, because the two finest frames move around with you
 * and the machine may have to be open.
 */
export function zonePose(z: FlightZone): OrbitPose {
  const frame = FRAMES[z.frame];
  const at = frame.toAbs(new Vector3(...z.at));
  const part = z.node ? EXPLODE[z.node] : undefined;
  if (part) at.addScaledVector(new Vector3(...part.to), 1e-3 * explodeAmount(z.node!, z.cues.lift));
  return { at, az: z.az, el: z.el, dist: z.dist * frame.unit, roll: 0, fov: z.fov ?? 35 };
}
