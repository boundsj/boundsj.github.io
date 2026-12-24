import solids from '../data/solids.json';

/**
 * The plan of the enclosure: a square whose corners are superellipses, u^n + v^n = 1. There is no
 * closed form for the distance to one, so a corner is a table of short chords, dense enough that
 * they stay within two micrometres of the curve.
 */
const { half: HALF, corner: { a: A, n: N } } = solids.housing;
const FLAT = HALF - A;
const STEPS = 192;

const u = new Float64Array(STEPS + 1), v = new Float64Array(STEPS + 1), arc = new Float64Array(STEPS + 1);
for (let i = 0; i <= STEPS; i++) {
  const t = (i / STEPS) * (Math.PI / 2);
  const r = A / (Math.sin(t) ** N + Math.cos(t) ** N) ** (1 / N);
  u[i] = r * Math.sin(t);
  v[i] = r * Math.cos(t);
  if (i) arc[i] = arc[i - 1] + Math.hypot(u[i] - u[i - 1], v[i] - v[i - 1]);
}

/** Where the last query landed: length along the outline from the middle of the side, and its bend. */
export const foot = {
  /** millimetres, same sign as the coordinate that runs along the side */
  along: 0,
  /** 1 / radius of the outline there, 0 on the straight part */
  bend: 0,
  /** the nearest side is one that faces z rather than x */
  facesZ: true,
};

/** Signed distance in plan to the enclosure's outer surface, millimetres, negative inside. */
export function outline(x: number, z: number): number {
  const ax = Math.abs(x), az = Math.abs(z);
  foot.facesZ = az >= ax;
  const p = foot.facesZ ? ax : az, q = foot.facesZ ? az : ax;
  const side = foot.facesZ ? Math.sign(x) : Math.sign(z);
  const flat = q - HALF;
  foot.bend = 0;
  foot.along = side * p;
  if (p <= FLAT) return flat;

  // Walk along the chords from the one in our direction: the distance has one minimum nearby.
  const pu = p - FLAT, pv = q - FLAT;
  let i = Math.min(STEPS, Math.max(0, Math.round((Math.atan2(pu, pv) / (Math.PI / 2)) * STEPS)));
  const at = (k: number): number => (u[k] - pu) ** 2 + (v[k] - pv) ** 2;
  let best = at(i);
  const step = i < STEPS && at(i + 1) < best ? 1 : -1;
  while (i + step >= 0 && i + step <= STEPS) {
    const next = at(i + step);
    if (next >= best) break;
    best = next;
    i += step;
  }
  // The foot lies on one of the two chords that meet at that vertex.
  let d2 = best, s = arc[i];
  for (const k of [i - 1, i]) {
    if (k < 0 || k >= STEPS) continue;
    const du = u[k + 1] - u[k], dv = v[k + 1] - v[k], l2 = du * du + dv * dv;
    const t = Math.min(1, Math.max(0, ((pu - u[k]) * du + (pv - v[k]) * dv) / l2));
    const e = (u[k] + t * du - pu) ** 2 + (v[k] + t * dv - pv) ** 2;
    if (e < d2) {
      d2 = e;
      s = arc[k] + t * Math.sqrt(l2);
    }
  }
  foot.along = side * (FLAT + s);
  const k = Math.min(STEPS - 1, Math.max(1, i));
  const turn = Math.atan2(v[k] - v[k - 1], u[k] - u[k - 1]) - Math.atan2(v[k + 1] - v[k], u[k + 1] - u[k]);
  foot.bend = (2 * turn) / (arc[k + 1] - arc[k - 1]);
  const inside = (Math.max(0, pu) / A) ** N + (Math.max(0, pv) / A) ** N < 1;
  // Deep inside, two walls can be equally near and the walk may settle on the other one.
  return inside ? -Math.min(Math.sqrt(d2), -flat) : Math.sqrt(d2);
}
