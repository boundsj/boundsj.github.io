import { BufferGeometry, InstancedMesh, Matrix4, Mesh, Object3D, Vector3 } from 'three/webgpu';

/** Triangles per leaf of the tree. */
const LEAF = 6;

/**
 * Every triangle of some meshes in a tree of boxes, to ask how far the nearest one is. Slower than the
 * signed distances of flight/, but it knows each screw and wire. Used while the route of the voyage is
 * being laid (dev/room.ts), never by the app.
 */
export class Soup {
  private readonly tri: Float64Array;
  private readonly order: Uint32Array;
  /** six bounds per node */
  private readonly box: Float64Array;
  /** per node: first triangle and count, or children (count 0) */
  private readonly link: Int32Array;
  private nodes = 0;
  readonly count: number;
  /** the triangle that the last distance() was measured to */
  hit = -1;
  private readonly sources: { name: string; from: number }[] = [];

  /**
   * keep() decides which meshes count, near() which triangles do, given their bounds. place() says
   * where a mesh is, in the units that distances are wanted in.
   */
  constructor(roots: readonly Object3D[], place: (o: Object3D, out: Matrix4) => Matrix4, keep: (m: Mesh) => boolean, near: (lo: Vector3, hi: Vector3) => boolean = () => true) {
    const list: { g: BufferGeometry; m: Matrix4; name: string }[] = [];
    for (const r of roots) r.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || !keep(mesh)) return;
      const own = place(mesh, new Matrix4()), name = `${mesh.parent?.name}/${mesh.name}`;
      if (!(mesh as InstancedMesh).isInstancedMesh) { list.push({ g: mesh.geometry, m: own, name }); return; }
      const many = mesh as InstancedMesh, one = new Matrix4();
      for (let i = 0; i < many.count; i++) {
        many.getMatrixAt(i, one);
        list.push({ g: mesh.geometry, m: own.clone().multiply(one), name });
      }
    });
    let tri = new Float64Array(1 << 20), at = 0;
    const v = [new Vector3(), new Vector3(), new Vector3()] as const, lo = new Vector3(), hi = new Vector3();
    for (const { g, m, name } of list) {
      const { index } = g, p = g.attributes.position!, corners = index ? index.count : p.count;
      this.sources.push({ name, from: at / 9 });
      for (let i = 0; i < corners; i += 3) {
        for (let c = 0; c < 3; c++) v[c]!.fromBufferAttribute(p, index ? index.getX(i + c) : i + c).applyMatrix4(m);
        lo.copy(v[0]).min(v[1]).min(v[2]);
        hi.copy(v[0]).max(v[1]).max(v[2]);
        if (!near(lo, hi)) continue;
        if (at + 9 > tri.length) { const more = new Float64Array(tri.length * 2); more.set(tri); tri = more; }
        for (const c of v) { tri[at++] = c.x; tri[at++] = c.y; tri[at++] = c.z; }
      }
    }
    const n = (this.count = at / 9);
    this.tri = tri = tri.slice(0, at);
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    this.box = new Float64Array(Math.max(1, n) * 6);
    this.link = new Int32Array(Math.max(1, n) * 2);
    const mid = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mid[i * 3 + k] = (tri[i * 9 + k]! + tri[i * 9 + 3 + k]! + tri[i * 9 + 6 + k]!) / 3;
    this.build(mid, 0, n);
  }

  private build(mid: Float64Array, from: number, to: number): number {
    const { box, tri, order, link } = this, id = this.nodes++;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const cl = [Infinity, Infinity, Infinity], ch = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const t = order[i]!;
      for (let k = 0; k < 3; k++) {
        for (let c = 0; c < 9; c += 3) {
          const x = tri[t * 9 + c + k]!;
          if (x < lo[k]!) lo[k] = x;
          if (x > hi[k]!) hi[k] = x;
        }
        const m = mid[t * 3 + k]!;
        if (m < cl[k]!) cl[k] = m;
        if (m > ch[k]!) ch[k] = m;
      }
    }
    box.set([...lo, ...hi], id * 6);
    if (to - from <= LEAF) {
      link[id * 2] = from;
      link[id * 2 + 1] = to - from;
      return id;
    }
    let axis = 0;
    for (let k = 1; k < 3; k++) if (ch[k]! - cl[k]! > ch[axis]! - cl[axis]!) axis = k;
    const cut = (cl[axis]! + ch[axis]!) / 2;
    let a = from, b = to - 1;
    while (a <= b) {
      if (mid[order[a]! * 3 + axis]! < cut) a++;
      else { const s = order[a]!; order[a] = order[b]!; order[b--] = s; }
    }
    if (a === from || a === to) a = (from + to) >> 1;
    this.build(mid, from, a); // always id + 1
    link[id * 2] = this.build(mid, a, to);
    link[id * 2 + 1] = 0;
    return id;
  }

  private away(id: number, x: number, y: number, z: number): number {
    const { box } = this, i = id * 6;
    const dx = Math.max(box[i]! - x, x - box[i + 3]!, 0), dy = Math.max(box[i + 1]! - y, y - box[i + 4]!, 0), dz = Math.max(box[i + 2]! - z, z - box[i + 5]!, 0);
    return dx * dx + dy * dy + dz * dz;
  }

  /** The mesh that a triangle belongs to. */
  nameOf(triangle: number): string {
    return this.sources.findLast((s) => s.from <= triangle)?.name ?? '';
  }

  /** Distance to the nearest triangle, or `most` if none is that near. */
  distance(x: number, y: number, z: number, most = Infinity): number {
    const { link, order } = this, todo = [0];
    let best = most * most;
    this.hit = -1;
    if (!this.count) return most;
    while (todo.length) {
      const id = todo.pop()!;
      if (this.away(id, x, y, z) >= best) continue;
      const count = link[id * 2 + 1]!;
      if (count) {
        for (let i = link[id * 2]!, end = i + count; i < end; i++) {
          const d = this.triangle(order[i]!, x, y, z);
          if (d < best) { best = d; this.hit = order[i]!; }
        }
      } else {
        const a = id + 1, b = link[id * 2]!, first = this.away(a, x, y, z) < this.away(b, x, y, z);
        todo.push(first ? b : a, first ? a : b);
      }
    }
    return Math.sqrt(best);
  }

  /** Squared distance to one triangle (Ericson, Real-Time Collision Detection, 5.1.5). */
  private triangle(t: number, px: number, py: number, pz: number): number {
    const { tri } = this, i = t * 9;
    const ax = tri[i]!, ay = tri[i + 1]!, az = tri[i + 2]!;
    const abx = tri[i + 3]! - ax, aby = tri[i + 4]! - ay, abz = tri[i + 5]! - az;
    const acx = tri[i + 6]! - ax, acy = tri[i + 7]! - ay, acz = tri[i + 8]! - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    const to = (v: number, w: number): number => (apx - abx * v - acx * w) ** 2 + (apy - aby * v - acy * w) ** 2 + (apz - abz * v - acz * w) ** 2;
    if (d1 <= 0 && d2 <= 0) return to(0, 0);
    const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) return to(1, 0);
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(d1 / (d1 - d3), 0);
    const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) return to(0, 1);
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(0, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return to(1 - w, w); }
    const sum = va + vb + vc;
    return sum === 0 ? to(0, 0) : to(vb / sum, vc / sum);
  }
}
