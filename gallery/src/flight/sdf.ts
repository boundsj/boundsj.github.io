/**
 * The few signed distances the machine is made of: negative inside, any length unit. All of them may
 * come out too small but never too large, which is what lets a ray or a moving body step by them.
 */

/**
 * The part of space inside both a and b, when their surfaces meet at right angles. Extruding an
 * outline (a) to a height (b) and drilling a hole (-hole) through a slab are both this.
 */
export function both(a: number, b: number): number {
  if (a > 0) return b > 0 ? Math.sqrt(a * a + b * b) : a;
  return b > 0 ? b : Math.max(a, b);
}

/** Distance to a rectangle centred on the origin, with rounded corners. */
export function rect(x: number, y: number, halfW: number, halfH: number, r = 0): number {
  const a = Math.abs(x) - halfW + r, b = Math.abs(y) - halfH + r;
  return both(a, b) - r;
}

/** Distance to an axis-aligned box given by its corners, zero inside. */
export function outsideBox(x: number, y: number, z: number, lo: ArrayLike<number>, hi: ArrayLike<number>, i = 0): number {
  const a = Math.max(lo[i] - x, x - hi[i], 0), b = Math.max(lo[i + 1] - y, y - hi[i + 1], 0), c = Math.max(lo[i + 2] - z, z - hi[i + 2], 0);
  return Math.sqrt(a * a + b * b + c * c);
}

/** 0 at a, 1 at b, with flat ends. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
