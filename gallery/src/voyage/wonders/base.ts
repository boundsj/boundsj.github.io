import { Color, Vector3 } from 'three/webgpu';
import type { App } from '../../core/app';
import { MM } from '../../data/layout';
import { smoothstep } from '../../flight/sdf';
import { type Lamp, newLamp } from '../../render/lamps';
import { type N, T } from '../../render/tsl';
import type { Streaks } from '../../sim/streaks';
import type { Cell } from '../cell';
import type { VoyagePilot } from '../pilot';
import type { Route } from '../route';

const { hash, uniform, vec3 } = T;

/** Three numbers from 0 to 1 that belong to a whole number. */
export const random3 = (n: N): N => vec3(hash(n), hash(n.add(70001)), hash(n.add(140009)));

/** What an effect gets to see, once per frame. */
export interface View {
  dt: number;
  /** seconds, and seconds of a clock that slows down where time does */
  time: number;
  slow: number;
  app: App;
  cell: Cell;
  route: Route;
  pilot: VoyagePilot;
  /** the light that flies ahead, metres */
  spark: Readonly<Vector3>;
}

/**
 * One of the sights along the way, painted in streaks of light. Its shapes are laid out in millimetres
 * around a point of the machine, and only the distance to the eye ever reaches the GPU.
 */
export abstract class Effect {
  /** programs that paint, to be run while it is in sight */
  readonly nodes: N[] = [];
  /** light that it throws on what is around it */
  readonly lamps: Lamp[] = [];
  /** 0..1, how much of it is there */
  strength = 0;
  protected readonly u = {
    /** the eye, millimetres from the origin, and millimetres per body length */
    eye: uniform(new Vector3()) as N, unit: uniform(1) as N,
    show: uniform(0) as N, time: uniform(0) as N,
  };
  private readonly v = new Vector3();

  /** from and to: the stretch of the way on which it can be seen. fade: lengths over which it comes and goes. */
  constructor(readonly from: number, readonly to: number, protected readonly origin: Readonly<Vector3>, protected readonly fade = 7) {}

  /** A point in millimetres round the origin, as the streaks want it. */
  protected near(p: N): N {
    return p.sub(this.u.eye).div(this.u.unit);
  }

  protected lamp(color: string): Lamp {
    const l = newLamp();
    l.color.set(color);
    Object.assign(l, { cone: -2, core: 0.8, reach: 15, halo: 1 });
    this.lamps.push(l);
    return l;
  }

  /** Put a lamp somewhere, millimetres round the origin. */
  protected hang(l: Lamp, x: number, y: number, z: number, color: Color, strength: number): void {
    l.at.set(x, y, z).add(this.origin as Vector3).multiplyScalar(MM);
    l.color.copy(color).multiplyScalar(strength * this.strength);
  }

  /** Whether there is anything to paint now. */
  tick(view: View): boolean {
    const { u, v } = this, at = view.pilot.u;
    this.strength = smoothstep(this.from, this.from + this.fade, at) * (1 - smoothstep(this.to - this.fade, this.to, at));
    if (this.strength < 1e-3) return false;
    u.show.value = this.strength;
    u.time.value = view.slow % 3600;
    u.eye.value.copy(v.copy(view.cell.pos).divideScalar(MM).sub(this.origin as Vector3));
    u.unit.value = view.cell.size / MM;
    this.update(view);
    return true;
  }

  protected update(_view: View): void {}
}

export type Painter = Streaks;
