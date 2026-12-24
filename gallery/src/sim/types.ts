import type { Vector3 } from 'three/webgpu';
import type { FrameId } from '../core/frames';
import type { BusId } from '../data/palette';

/** A path that data takes. Points are in the frame's local units; long runs are axis-aligned. */
export interface Route {
  id: string;
  bus: BusId;
  frame: Extract<FrameId, 'macro' | 'board' | 'die' | 'micro' | 'nano'>;
  points: Vector3[];
  /** width of the bundle, frame units */
  width: number;
  /** parallel lanes across the width */
  lanes: number;
  /** share of the pulse budget this route gets when flowing at rate 1 */
  weight: number;
}

/** How hard one route is running right now. */
export interface Flow { route: string; rate: number; reverse?: boolean }

/** Blocks with a load meter. Names match the load.* cues. */
export type BlockId = 'cpuSuper' | 'cpuPerf' | 'gpu' | 'ane' | 'media' | 'slc' | 'dram' | 'ssd' | 'tb' | 'display' | 'fabric';

/** Which part of the machine a step is about. */
export type Scene = 'whole' | 'storage' | 'cpu' | 'gpu' | 'neural' | 'memory' | 'media' | 'display';

export interface WorkloadStage {
  scene: Scene;
  caption: string;
  /** the number shown with it, straight from assets/spec/workloads.json */
  figure: string;
  basis: 'sourced' | 'derived' | 'estimate';
  /** time on screen */
  seconds: number;
  flows: Flow[];
  load: Partial<Record<BlockId, number>>;
}

export interface Workload {
  id: 'llm' | 'render' | 'prores';
  title: string;
  example: string;
  stages: WorkloadStage[];
  /** after the last stage, repeat from this index until stopped */
  loopFrom: number;
}
