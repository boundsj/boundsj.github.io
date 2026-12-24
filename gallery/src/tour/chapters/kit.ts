import type { FrameId } from '../../core/frames';
import type { Callout, CamKey } from '../types';

export type Point = [number, number, number];
interface Options extends Partial<Pick<CamKey, 'roll' | 'fov' | 'size' | 'focus'>> {
  /** leave the left of the picture free: moves the subject to the right by this share of the distance */
  aside?: number;
}

const DEG = 180 / Math.PI;

/** Camera keys written in the unit that suits a scale. Points and distances share that unit; size is in metres. */
function space(frame: FrameId, unit: number) {
  const local = (p: Point): Point => [p[0] * unit, p[1] * unit, p[2] * unit];

  /** Look at a point from an angle. az 0 = from the front, 90 = from the right, 180 = from behind. */
  const orbit = (t: number, at: Point, az: number, el: number, dist: number, { aside = 0, focus, ...o }: Options = {}): CamKey => {
    const slide = aside * dist, a = az / DEG;
    const key: CamKey = { t, frame, at: local([at[0] - Math.cos(a) * slide, at[1], at[2] + Math.sin(a) * slide]), az, el, dist: dist * unit, ...o };
    if (focus ?? aside) key.focus = local(focus ?? at);
    return key;
  };
  /** Stand at a point and look at another. */
  const from = (t: number, eye: Point, at: Point, o: Options = {}): CamKey => {
    const x = eye[0] - at[0], y = eye[1] - at[1], z = eye[2] - at[2];
    const dist = Math.hypot(x, y, z);
    return orbit(t, at, Math.atan2(x, z) * DEG, Math.asin(y / dist) * DEG, dist, o);
  };
  /** A label on a point, from one moment to another. */
  const note = (t0: number, t1: number, at: Point, title: string, more: Pick<Callout, 'detail' | 'bus' | 'side' | 'ink'> = {}): Callout =>
    ({ t0, t1, frame, at: local(at), title, ...more });
  return { orbit, from, note };
}

/** millimetres from the centre of the footprint on the desk */
export const world = space('macro', 0.1);
/** millimetres from the centre of the chip package */
export const chip = space('board', 1);
/** micrometres from the foot of the transistors on Super core 2 */
export const wire = space('micro', 1);
/** nanometres from the same point */
export const atom = space('nano', 0.1);
