import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { Traveller } from '../core/universe';
import { type OrbitPose, ZoomPath } from '../core/zoom';
import type { CollisionWorld } from './collision';

const RAD = Math.PI / 180;
/** share of the time spent getting up to speed, and again slowing down */
const RAMP = 0.4;
/** seconds over which speed from before the trip fades out */
const CARRY = 0.9;
/** mean degrees per second at which the view may be turned round */
const TURN = 50;

/** Slow in, steady, slow out: the integral of a speed that ramps up and down smoothly. */
function ease(t: number): number {
  const ramp = (x: number): number => RAMP * (x ** 3 - x ** 4 / 2);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = t < RAMP ? ramp(t / RAMP) : t > 1 - RAMP ? 1 - RAMP - ramp((1 - t) / RAMP) : t - RAMP / 2;
  return s / (1 - RAMP);
}

const right = new Vector3(), up = new Vector3(), back = new Vector3(), basis = new Matrix4(), twist = new Quaternion();
const Z = new Vector3(0, 0, 1);

/** The view from azimuth and elevation (degrees), with no singularity straight down. */
export function facing(az: number, el: number, roll: number, out: Quaternion): Quaternion {
  const a = az * RAD, e = el * RAD;
  right.set(Math.cos(a), 0, -Math.sin(a));
  back.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  up.crossVectors(back, right);
  return out.setFromRotationMatrix(basis.makeBasis(right, up, back)).multiply(twist.setFromAxisAngle(Z, roll * RAD));
}

/** The reverse: which way a view faces. */
export function bearing(q: Quaternion): { az: number; el: number; roll: number } {
  back.set(0, 0, 1).applyQuaternion(q);
  const el = Math.asin(Math.min(1, Math.max(-1, back.y))) / RAD;
  right.set(1, 0, 0).applyQuaternion(q);
  // Straight up or down the azimuth is lost in the view direction, but not in what lies to the right.
  const az = Math.abs(back.y) < 0.999 ? Math.atan2(back.x, back.z) / RAD : Math.atan2(-right.z, right.x) / RAD;
  const level = facing(az, el, 0, new Quaternion()).invert().multiply(q);
  return { az, el, roll: (2 * Math.atan2(level.z, level.w)) / RAD };
}

/** The shorter way round, in degrees. */
const wrap = (d: number): number => d - 360 * Math.round(d / 360);

/** One flight from wherever you are to a pose, at constant apparent speed. */
export class Trip {
  /** metres per second, for when the player takes over */
  readonly velocity = new Vector3();
  private readonly pose: OrbitPose;
  private readonly size: number;
  private seconds: number;
  private time = 0;
  private path: ZoomPath | null = null;
  private readonly from = new Vector3();
  private readonly drift = new Vector3();
  private readonly start = { az: 0, el: 0, roll: 0, fov: 0, ratio: 0 };
  private readonly at = new Vector3();
  private readonly last = new Vector3();

  /**
   * @param size body size on arrival, metres
   * @param drift velocity on departure, body sizes per second
   */
  constructor(pose: OrbitPose, size: number, drift: Vector3, seconds = 0) {
    this.pose = pose;
    this.size = size;
    this.drift.copy(drift);
    this.seconds = seconds;
  }

  /** Move the traveller on by dt. True once it has arrived. */
  advance(dt: number, t: Traveller, world: CollisionWorld): boolean {
    const { pose, start } = this;
    const path = this.path ?? this.depart(t, world);
    this.time += dt;
    this.last.copy(t.pos);
    const s = ease(this.time / this.seconds);
    const { dist, across } = path.sample(s);
    this.at.copy(this.from).lerp(pose.at, across);
    facing(start.az + wrap(pose.az - start.az) * s, start.el + (pose.el - start.el) * s, start.roll + wrap(pose.roll - start.roll) * s, t.quat);
    t.pos.set(0, 0, dist).applyQuaternion(t.quat).add(this.at);
    if (this.time < CARRY) t.pos.addScaledVector(this.drift, this.time * (1 - this.time / CARRY) ** 3);
    t.size = dist * Math.exp(start.ratio + (Math.log(this.size / pose.dist) - start.ratio) * s);
    t.fov = start.fov + (pose.fov - start.fov) * s;
    this.velocity.copy(t.pos).sub(this.last).divideScalar(dt);
    return this.time >= this.seconds;
  }

  /** Describe where we are the way poses do: looking at a point, from a direction, at a distance. */
  private depart(t: Traveller, world: CollisionWorld): ZoomPath {
    const ahead = this.at.set(0, 0, -1).applyQuaternion(t.quat);
    const seen = world.trace(t.pos, ahead, 12 * t.size);
    const dist = Math.max(0.8 * t.size, seen === Infinity ? 2.5 * t.size : seen);
    this.from.copy(t.pos).addScaledVector(ahead, dist);
    this.drift.multiplyScalar(t.size);
    Object.assign(this.start, bearing(t.quat), { fov: t.fov, ratio: Math.log(t.size / dist) });
    this.path = new ZoomPath(dist, this.pose.dist, this.from.distanceTo(this.pose.at));
    const turn = Math.hypot(wrap(this.pose.az - this.start.az), this.pose.el - this.start.el);
    this.seconds ||= Math.min(7, Math.max(1.8, 1.4 + 0.42 * this.path.length, turn / TURN));
    return this.path;
  }
}
