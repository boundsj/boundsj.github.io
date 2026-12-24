import { Vector3, WebGPUCoordinateSystem } from 'three/webgpu';
import type { Frame } from '../core/frames';
import { type N, T } from './tsl';

const { Fn, positionWorld, uniform } = T;

/**
 * Tells any shader where a fragment sits in the machine, whichever frame is being drawn.
 * Good to about 10 nm, which is plenty for lighting; geometry never goes through it.
 */
const uScale: N = uniform(1);
const uOrigin: N = uniform(new Vector3());

/** Absolute position of the fragment in centimetres, world axes. */
export const positionCm: N = positionWorld.mul(uScale).add(uOrigin);

/** What the depth buffer holds for a point in clip space. WebGL counts from -1 there, WebGPU from 0. */
export const depthOf: (clip: N) => N = Fn(([clip]: N[], builder: N) => {
  const d = clip.z.div(clip.w);
  return builder.renderer.coordinateSystem === WebGPUCoordinateSystem ? d : d.mul(0.5).add(0.5);
});

export function setSpace(active: Frame): void {
  uScale.value = active.unit * 100;
  uOrigin.value.copy(active.origin).multiplyScalar(100);
}
