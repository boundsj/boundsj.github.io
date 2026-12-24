import { Vector3 } from 'three/webgpu';
import measured from '../data/voyage-room.json';
import { FRAMES, MM } from '../data/layout';
import { PIPE, PORE } from './keys';
import type { Spot } from './route';

/** Directions in which the room is measured, body lengths between two measurements, and beyond which nobody asks. */
export const RAYS = 12, STRIDE = 0.5, CAP = 8;
/** Radius of the body in body lengths: enough to keep the lens out of the walls. */
export const BODY = 0.24;

/** Inside of the pore, and of the flattened pipe, in millimetres. */
export const PORE_RADIUS = 0.62, PIPE_HALF = { x: 4.7, y: 1.02 } as const;
/** The opening in the upper side of the pipe through which you leave it, millimetres. */
export const DOOR = { z: 10.6, radius: 1.7 } as const;

const p = new Vector3(), from = new Vector3(...PORE.from), along = new Vector3(...PORE.to).sub(from), high = along.length();
along.divideScalar(high);

/** Distance from the axis of the pore, millimetres, and how far up it that is. */
export function besidePore(x: number, y: number, z: number): { away: number; up: number } {
  p.set(x, y, z).sub(from);
  const up = p.dot(along);
  return { away: p.addScaledVector(along, -up).length(), up };
}

/** The room between the chip and the copper above it, the pore, the pipe and the way out of it. */
function hollow(x: number, y: number, z: number, w: number): boolean {
  if (y < PORE.from[1] - w && y > 39.2) return true;
  if (y > 47.3 + w) return true;
  if (Math.abs(y - PIPE.y) < PIPE_HALF.y - w && Math.abs(x - PIPE.x) < PIPE_HALF.x - w && z > PIPE.from && z < PIPE.to) return true;
  if (Math.hypot(x - PIPE.x, z - DOOR.z) < DOOR.radius - w && y > PIPE.y - PIPE_HALF.y + w) return true;
  const shaft = besidePore(x, y, z);
  return shaft.away < PORE_RADIUS - w && shaft.up < high + 0.6;
}

const dir = new Vector3();

/**
 * Room that is known without measuring, because the voyage draws the place itself: the crystal, whose
 * atoms make way, and the pore and the pipe that lead out of the chip. Null everywhere else.
 */
export function inTheClear({ at, size, right, up }: Spot): number[] | null {
  const nano = FRAMES.nano.origin;
  if (size < 4e-9) {
    const x = (at.x - nano.x) * 1e9, z = (at.z - nano.z) * 1e9;
    if (x < 0.4 || (x < 5.5 && Math.abs(z - 28) < 3.4)) return new Array<number>(RAYS).fill(Math.min(3.2, 2.5e-9 / size));
  }
  const x = at.x / MM, y = at.y / MM, z = at.z / MM, s = size / MM;
  if (s < 0.2 || s > 0.9 || Math.abs(x - PIPE.x) > 1.2 || y < 39.9 || y > 48 || z < PIPE.from || z > PIPE.to + 1.5) return null;
  return Array.from({ length: RAYS }, (_, i) => {
    const a = (i / RAYS) * 2 * Math.PI;
    dir.copy(right).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
    let t = 0;
    while (t < CAP && hollow(x + dir.x * t * s, y + dir.y * t * s, z + dir.z * t * s, BODY * s)) t += 0.04;
    return Math.min(CAP, t);
  });
}

/** How far to the side you may go, everywhere on the way. Measured once by tools/voyage.mjs. */
export class Room {
  private readonly reach: Uint8Array;
  private readonly entries: number;

  constructor(data: string = measured.reach) {
    this.reach = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    this.entries = this.reach.length / RAYS;
  }

  /** Body lengths from the middle of the way to the limit, in the direction of an angle from right towards up. */
  limit(u: number, angle: number): number {
    const i = Math.min(this.entries - 1.001, Math.max(0, u / STRIDE)), n = Math.floor(i), f = i - n;
    const r = ((angle / (2 * Math.PI)) % 1 + 1) % 1 * RAYS, a = Math.floor(r) % RAYS, b = (a + 1) % RAYS, g = r - Math.floor(r);
    const at = (e: number): number => this.reach[e * RAYS + a]! * (1 - g) + this.reach[e * RAYS + b]! * g;
    return ((at(n) * (1 - f) + at(n + 1) * f) / 255) * CAP;
  }
}
