import { Vector3 } from 'three/webgpu';

/** One vertex of a path: where it is, how far along, and the two directions a bundle spreads in. */
export interface PathVertex { at: Vector3; s: number; side: Vector3; up: Vector3 }
export interface Path { vertices: PathVertex[]; length: number }

const UP = new Vector3(0, 1, 0);
/** steps per rounded corner */
const ARC = 6;

/**
 * Turns the corners of a route into arcs wide enough for the whole bundle, then measures it.
 * The side vectors are mitred, so lanes stay parallel through a bend.
 */
export function buildPath(points: readonly Vector3[], width: number): Path {
  const line: Vector3[] = [points[0]!.clone()];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!, a = points[i - 1]!, b = points[i + 1]!;
    const u = a.clone().sub(p), v = b.clone().sub(p);
    const lu = u.length(), lv = v.length();
    u.divideScalar(lu);
    v.divideScalar(lv);
    const turn = Math.acos(Math.min(1, Math.max(-1, -u.dot(v))));
    if (turn < 0.02) { line.push(p.clone()); continue; }
    // Sideways a bend must clear half the bundle; up and down only its small height.
    const flat = Math.abs(u.y) < 0.5 && Math.abs(v.y) < 0.5;
    const cut = Math.min((flat ? width * 0.5 + 0.45 : 0.45) * Math.tan(turn / 2), lu * 0.499, lv * 0.499);
    const radius = cut / Math.tan(turn / 2);
    const centre = u.clone().add(v).normalize().multiplyScalar(radius / Math.cos(turn / 2)).add(p);
    const from = p.clone().addScaledVector(u, cut).sub(centre), to = p.clone().addScaledVector(v, cut).sub(centre);
    for (let k = 0; k <= ARC; k++) {
      const t = k / ARC, w = Math.sin(turn);
      line.push(from.clone().multiplyScalar(Math.sin((1 - t) * turn) / w).addScaledVector(to, Math.sin(t * turn) / w).add(centre));
    }
  }
  line.push(points[points.length - 1]!.clone());

  const vertices: PathVertex[] = [];
  let s = 0;
  const side = new Vector3();
  for (let i = 0; i < line.length; i++) {
    const at = line[i]!;
    if (i) s += at.distanceTo(line[i - 1]!);
    const before = i ? at.clone().sub(line[i - 1]!).normalize() : null;
    const after = i < line.length - 1 ? line[i + 1]!.clone().sub(at).normalize() : null;
    const along = (before ?? after)!.clone().add(after ?? before!).normalize();
    const miter = 1 / Math.max(0.5, along.dot(after ?? before!));
    // Climbing straight up has no sideways of its own, so it keeps the last one.
    const across = along.clone().cross(UP);
    if (across.lengthSq() > 1e-4) side.copy(across.normalize());
    else if (i === 0) side.copy(line.map((p) => p.clone().sub(at).cross(UP)).find((c) => c.lengthSq() > 1e-4)?.normalize() ?? new Vector3(1, 0, 0));
    const up = side.clone().cross(along);
    vertices.push({ at, s, side: side.clone().multiplyScalar(miter), up });
  }
  return { vertices, length: s };
}
