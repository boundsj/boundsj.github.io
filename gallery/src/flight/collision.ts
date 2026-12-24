import { Vector3 } from 'three/webgpu';
import type { Cues } from '../core/cues';
import type { FrameId } from '../core/frames';
import { FRAMES, fromChip, insideChassis, MM } from '../data/layout';
import { Machine } from './machine';

/**
 * Something solid, as a signed distance in a frame's local units: negative inside. It may come out
 * too small, never too large. Stages use this for what they draw themselves.
 */
export interface Field {
  frame: FrameId;
  distance(p: Vector3): number;
}

/** Steps in which the closing machine is tried out, and the room a body needs on the way and to stay inside, in body sizes. */
const CLOSING = 14, PASSING = 0.35, STAYING = 0.9;

/** Corners of a tetrahedron: four samples give a gradient. */
const TAPS = [[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]].map((t) => new Vector3(...t).normalize());

/**
 * Everything you can bump into, focus on or hide behind. All positions and lengths are absolute
 * metres in doubles, so the same code works on the desk and between two transistor fins.
 */
export class CollisionWorld {
  readonly machine = new Machine();
  /** after slide(): the body was stopped or turned by something, and that surface's normal */
  touched = false;
  readonly normal = new Vector3();

  private lift = -1;
  private lastLift = 0;
  private lid = 0;
  private reveal = 0;
  private readonly fields: Field[] = [];
  private readonly local = new Vector3();
  private readonly probe = new Vector3();
  private readonly last = new Vector3();
  private readonly dir = new Vector3();

  /** Returns a function that takes the field out again. */
  add(field: Field): () => void {
    this.fields.push(field);
    return () => {
      const i = this.fields.indexOf(field);
      if (i >= 0) this.fields.splice(i, 1);
    };
  }

  /**
   * Follow the machine as it opens. Once per frame, before anything asks a question. A passenger
   * inside a part that moves is taken along.
   */
  sync(cues: Cues, size: number, passenger?: Vector3): void {
    const { machine } = this;
    const lift = this.nextLift(cues);
    const g = passenger && lift !== this.lift ? machine.groups[machine.vehicle(passenger.x / MM, passenger.y / MM, passenger.z / MM, size / MM)] : undefined;
    const { dx = 0, dy = 0, dz = 0 } = g ?? {};
    this.lift = lift;
    this.lid = cues.get('lid');
    this.reveal = cues.get('reveal');
    machine.sync(lift, this.lid, this.reveal, size / MM);
    if (g) passenger!.add(this.probe.set(g.dx - dx, g.dy - dy, g.dz - dz).multiplyScalar(MM));
  }

  /**
   * Can the machine close from where it is now without a part coming down on a body of this size?
   * Tries it out, with the body carried along by whatever would take it with it.
   */
  closes(p: Vector3, size: number): boolean {
    if (fromChip(p) === 0) return false;
    const { machine } = this, at = this.probe.copy(p).divideScalar(MM), wide = size / MM;
    let free = true;
    for (let i = 0; i <= CLOSING && free; i++) {
      const g = machine.groups[machine.vehicle(at.x, at.y, at.z, wide)];
      const { dx = 0, dy = 0, dz = 0 } = g ?? {};
      machine.sync(this.lift * (1 - i / CLOSING), 0, 0, wide);
      if (g) at.set(at.x + g.dx - dx, at.y + g.dy - dy, at.z + g.dz - dz);
      free = machine.distance(at.x, at.y, at.z) > PASSING * wide;
    }
    if (free && insideChassis(at.multiplyScalar(MM))) free = machine.distance(at.x / MM, at.y / MM, at.z / MM) > STAYING * wide;
    machine.sync(this.lift, this.lid, this.reveal, wide);
    return free;
  }

  /**
   * Cues move after the systems run, so what is drawn this frame is one step ahead of what we read.
   * The step is a fixed share of what remains, so the last one tells us the next.
   */
  private nextLift(cues: Cues): number {
    const now = cues.get('lift'), target = cues.target('lift'), before = this.lastLift;
    this.lastLift = now;
    const share = target === before ? 0 : (now - before) / (target - before);
    return now + (target - now) * Math.min(1, Math.max(0, share));
  }

  /** Metres to the nearest surface, negative inside something. */
  distance(p: Vector3): number {
    let d = this.machine.distance(p.x / MM, p.y / MM, p.z / MM) * MM;
    for (const f of this.fields) {
      const frame = FRAMES[f.frame];
      d = Math.min(d, f.distance(frame.toLocal(p, this.local)) * frame.unit);
    }
    return d;
  }

  /**
   * The way out, sampled over a radius h. Unit length next to one surface; it shrinks to nothing
   * midway between two, so whatever pushes along it dies out there instead of flickering.
   */
  gradient(p: Vector3, h: number, out: Vector3): Vector3 {
    out.set(0, 0, 0);
    for (const t of TAPS) out.addScaledVector(t, this.distance(this.probe.copy(p).addScaledVector(t, h)));
    return out.multiplyScalar(3 / (4 * h));
  }

  /** Distance along a ray to the first surface, or Infinity. dir must have unit length. */
  trace(from: Vector3, dir: Vector3, far: number, near = 0): number {
    let t = near;
    for (let i = 0; i < 128 && t < far; i++) {
      const d = this.distance(this.last.copy(from).addScaledVector(dir, t));
      if (d <= t * 5e-4) return t;
      t += d;
    }
    return t < far ? t : Infinity;
  }

  /** Nothing solid between two points, forgiving the last `slack` metres. */
  sees(from: Vector3, to: Vector3, slack: number): boolean {
    const dir = this.dir.copy(to).sub(from);
    const far = dir.length() - slack;
    return far <= 0 || this.trace(from, dir.divideScalar(far + slack), far) === Infinity;
  }

  /**
   * Move a ball by `delta`, sliding along whatever is in the way. No single step is longer than half
   * the distance to the nearest surface, so no wall is too thin to stop it, at any speed.
   */
  slide(pos: Vector3, delta: Vector3, radius: number): void {
    this.touched = false;
    let left = delta.length();
    if (left === 0) return;
    const dir = this.dir.copy(delta).divideScalar(left);
    for (let i = 0; i < 48 && left > radius * 1e-5; i++) {
      const step = Math.min(left, Math.max(this.distance(pos) / 2, radius * 1e-3));
      const { x, y, z } = pos;
      pos.addScaledVector(dir, step);
      left -= step;
      if (!this.pushOut(pos, radius)) {
        // Wedged: two surfaces want the ball in the other one. Stay where it still fitted.
        pos.set(x, y, z);
        return;
      }
      if (!this.touched) continue;
      const into = dir.dot(this.normal);
      if (into >= 0) continue;
      dir.addScaledVector(this.normal, -into);
      const along = dir.length();
      left *= along;
      if (along > 1e-9) dir.divideScalar(along);
    }
  }

  /** Bring the ball back to touching distance. False if there is no room for it here. */
  private pushOut(pos: Vector3, radius: number): boolean {
    for (let i = 0; i < 6; i++) {
      const gap = radius - this.distance(pos);
      if (gap <= radius * 1e-3) return true;
      this.touched = true;
      this.gradient(pos, radius * 0.02, this.normal).normalize();
      pos.addScaledVector(this.normal, gap);
    }
    return this.distance(pos) > radius * 0.98;
  }
}
