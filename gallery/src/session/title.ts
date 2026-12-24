import { Euler, Vector3 } from 'three/webgpu';
import type { Traveller } from '../core/universe';
import { CHASSIS } from '../data/layout';

const DEG = Math.PI / 180;
/** The words stand at the lower left, so the machine stands right of centre and a little high. Metres. */
const ASIDE = 0.088, BELOW = 0.02;
const DIST = 0.66, FOV = 28;

const euler = new Euler(0, 0, 0, 'YXZ'), at = new Vector3();

/** The machine on its desk behind the title, seen by someone who slowly walks around it. */
export function titleShot(time: number, t: Traveller): void {
  const az = 31 + 13 * Math.sin(time * 0.071), el = 9.5 + 1.6 * Math.sin(time * 0.052 + 1);
  t.quat.setFromEuler(euler.set(-el * DEG, az * DEG, 0));
  t.pos.set(-ASIDE, CHASSIS.height / 2 - BELOW, 0).applyEuler(euler.set(0, az * DEG, 0));
  t.pos.addScaledVector(at.set(0, 0, 1).applyQuaternion(t.quat), DIST);
  t.size = CHASSIS.width;
  t.fov = FOV;
}
