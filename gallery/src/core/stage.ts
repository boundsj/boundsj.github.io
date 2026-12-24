import { Group, type Light, Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { FrameId } from './frames';
import type { Quality } from './quality';
import type { Clock } from './clock';
import type { Cues } from './cues';
import type { Assets } from './assets';
import type { Lamps } from '../render/lamps';
import type { N } from '../render/tsl';
import type * as THREE from 'three/webgpu';

/** Everything a stage may use while it builds itself. */
export interface StageContext {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  assets: Assets;
  clock: Clock;
  cues: Cues;
  /** the lamps of the voyage, for materials that do their own lighting */
  lamps: Lamps;
  /** shading resolution relative to output, right now */
  internalScale: () => number;
}

/** Per-frame facts, already expressed in this stage's own units. */
export interface StageTick {
  time: number;
  dt: number;
  /** traveller (camera) position in stage units */
  cam: Vector3;
  /** traveller size in stage units */
  size: number;
  /** traveller size in metres */
  sizeM: number;
  /** 0..1, how present this stage is at the current scale */
  presence: number;
}

/** Signed distance in stage units, negative inside. Used for soft collision and autofocus. */
export type Collider = (p: Vector3) => number;

/** A light whose brightness survives a change of frame units. */
export interface StageLight {
  light: Light;
  /** intensity as authored in stage units */
  base: number;
  /** animated multiplier, 1 = as authored */
  gain: number;
  width: number;
  height: number;
  distance: number;
  shadow: { left: number; right: number; top: number; bottom: number; near: number; far: number; normalBias: number } | null;
}

export abstract class Stage {
  abstract readonly id: string;
  abstract readonly frame: FrameId;
  /**
   * Traveller sizes in metres over which the stage exists: fully hidden below [0], fully present
   * from [1] to [2], fully hidden above [3]. Interpolated in log space.
   */
  abstract readonly presenceRange: readonly [number, number, number, number];

  /** stage contents, authored in the frame's local units */
  readonly root = new Group();
  readonly colliders: Collider[] = [];
  readonly lights: StageLight[] = [];

  /** camera position, traveller size and presence as shader uniforms, all in stage units */
  readonly uCam: N = uniform(new Vector3());
  readonly uSize: N = uniform(1);
  readonly uPresence: N = uniform(1);

  abstract load(ctx: StageContext): Promise<void>;

  update(_tick: StageTick): void {}

  /** how many pieces the GPU is moving in this stage right now, for the performance panel */
  get particles(): number {
    return 0;
  }

  setQuality(_q: Quality): void {}

  /** Register a light. Author intensity, size and shadow camera in stage units, then call this. */
  protected addLight<L extends Light>(light: L): StageLight {
    const any = light as unknown as Record<string, any>;
    const cam = any.shadow?.camera;
    const entry: StageLight = {
      light, base: light.intensity, gain: 1,
      width: any.width ?? 0, height: any.height ?? 0, distance: any.distance ?? 0,
      shadow: cam?.isOrthographicCamera
        ? { left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom, near: cam.near, far: cam.far, normalBias: any.shadow.normalBias }
        : cam ? { left: 0, right: 0, top: 0, bottom: 0, near: cam.near, far: cam.far, normalBias: any.shadow.normalBias } : null,
    };
    this.lights.push(entry);
    this.root.add(light);
    if (any.target?.isObject3D) this.root.add(any.target);
    return entry;
  }
}
