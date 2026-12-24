import * as THREE from 'three/webgpu';
import { type Axis, METALS, PADS, PLATE, type Opening, RIM } from '../../data/wiring';
import { type Bar, End, type Pillar, type Signal } from './layout';

/**
 * Turns the plan into triangles once, at load. The canyon never moves, so baked geometry is cheaper
 * to draw than instances and gives exact motion vectors. Everything is in nanometres.
 */

/** What a piece of metal's surface is, for the shader. */
export const enum Part { skin, cap, pad }

type V3 = [number, number, number];
type V4 = [number, number, number, number];

/** Collects vertices with a position, a normal and two free vectors. */
export class Writer {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly a: number[] = [];
  private readonly b: number[] = [];
  private readonly index: number[] = [];

  get count(): number {
    return this.position.length / 3;
  }

  vertex(p: V3, n: V3, a: V4, b: V4): number {
    this.position.push(...p);
    this.normal.push(...n);
    this.a.push(...a);
    this.b.push(...b);
    return this.count - 1;
  }

  /** Winding follows the normal of the first corner, so callers need not care about it. */
  triangle(i: number, j: number, k: number): void {
    const { position: p, normal: n } = this;
    const ax = p[j * 3]! - p[i * 3]!, ay = p[j * 3 + 1]! - p[i * 3 + 1]!, az = p[j * 3 + 2]! - p[i * 3 + 2]!;
    const bx = p[k * 3]! - p[i * 3]!, by = p[k * 3 + 1]! - p[i * 3 + 1]!, bz = p[k * 3 + 2]! - p[i * 3 + 2]!;
    const nx = n[i * 3]! + n[j * 3]! + n[k * 3]!, ny = n[i * 3 + 1]! + n[j * 3 + 1]! + n[k * 3 + 1]!, nz = n[i * 3 + 2]! + n[j * 3 + 2]! + n[k * 3 + 2]!;
    const facing = (ay * bz - az * by) * nx + (az * bx - ax * bz) * ny + (ax * by - ay * bx) * nz;
    if (facing >= 0) this.index.push(i, j, k);
    else this.index.push(i, k, j);
  }

  /** corners in order round the edge, one normal */
  quad(corners: [V3, V3, V3, V3], n: V3, a: V4, b: V4): void {
    const [i, j, k, l] = corners.map((c) => this.vertex(c, n, a, b)) as V4;
    this.triangle(i, j, k);
    this.triangle(i, k, l);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aData', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.b, 4));
    g.setIndex(new THREE.Uint32BufferAttribute(this.index, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** A corner of a cross-section: u is -1..1 of the half width, v is 0..1 of the height. */
interface Rib { u: number; v: number; nu: number; nv: number }

/** The outline of a wire: narrower at the foot, with softly rounded shoulders. */
function outline(w: number, h: number): Rib[] {
  const slope = 0.06, r = Math.min(w, h) * 0.17, foot = Math.min(w, h) * 0.05;
  const half = w / 2, at = (y: number): number => half - (h - y) * slope;
  const side: Rib[] = [];
  const arc = (cx: number, cy: number, radius: number, from: number, to: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      const t = from + ((to - from) * i) / steps;
      side.push({ u: (cx + Math.cos(t) * radius) / half, v: (cy + Math.sin(t) * radius) / h, nu: Math.cos(t), nv: Math.sin(t) });
    }
  };
  arc(at(0) - foot, foot, foot, -Math.PI / 2, 0, 1);
  arc(half - r, h - r, r, 0, Math.PI / 2, 4);
  const mirror = side.map((p) => ({ ...p, u: -p.u, nu: -p.nu })).reverse();
  return [...side, ...mirror];
}

/** Rounded line ends: distance from the tip and width there, both in half widths, and how far the normal leans out. */
const ROUND = [0, 0.1, 0.28, 0.55, 1].map((d) => {
  const k = Math.max(0.12, Math.sqrt(1 - (1 - d) ** 2));
  return { d, k, lean: Math.min(4, (1 - d) / k) };
});

/** seconds along a piece -> time a pulse passes */
const timeAt = (s: Signal | null, f: number): number => (s ? s.t0 + (s.t1 - s.t0) * f : 0);

function addBar(out: Writer, plan: Bar, seed: number): void {
  // A jog lies a hair lower than the two wires it joins, or their tops would fight over the same plane.
  const bar = plan.axis === METALS[plan.layer]!.axis ? plan : { ...plan, h: plan.h * 0.985 };
  const ribs = outline(bar.w, bar.h), half = bar.w / 2, length = bar.s1 - bar.s0;
  // Polished ends stand a hair proud of the insulator around them.
  const proud = bar.w * 0.015;
  const place = (u: number, v: number, s: number): V3 => (bar.axis === 'x' ? [s, bar.y + v * bar.h, bar.u + u * half] : [bar.u + u * half, bar.y + v * bar.h, s]);
  const turn = (nu: number, nv: number, ns: number): V3 => {
    const l = Math.hypot(nu, nv, ns);
    return bar.axis === 'x' ? [ns / l, nv / l, nu / l] : [nu / l, nv / l, ns / l];
  };
  const data = (s: number, u: number, v: number): V4 => [bar.signal ? bar.signal.net + 1 : 0, timeAt(bar.signal, (s - bar.s0) / length), u, v];
  const kind = (part: Part): V4 => [part, bar.w, bar.h, bar.axis === 'x' ? seed : seed + 1];

  interface Ring { s: number; k: number; lean: number }
  const end = (s: number, e: End, away: -1 | 1): Ring[] => {
    if (e !== End.line || length < bar.w * 2.2) return [{ s: e === End.cut ? s + away * proud : s, k: 1, lean: 0 }];
    return ROUND.map((r) => ({ s: s - away * r.d * half, k: r.k, lean: away * r.lean }));
  };
  const rings = [...end(bar.s0, bar.e0, -1), ...end(bar.s1, bar.e1, 1).reverse()];

  let before = -1;
  for (const ring of rings) {
    const first = out.count;
    for (const p of ribs) out.vertex(place(p.u * ring.k, p.v, ring.s), turn(p.nu, p.nv, ring.lean * Math.abs(p.nu)), data(ring.s, p.u * ring.k, p.v), kind(Part.skin));
    if (before >= 0) {
      for (let i = 0; i < ribs.length; i++) {
        const j = (i + 1) % ribs.length;
        out.triangle(before + i, before + j, first + j);
        out.triangle(before + i, first + j, first + i);
      }
    }
    before = first;
  }

  for (const [ring, e, away] of [[rings[0]!, bar.e0, -1], [rings[rings.length - 1]!, bar.e1, 1]] as const) {
    if (e === End.open) continue;
    const n = turn(0, 0, away), k = kind(Part.cap);
    const centre = out.vertex(place(0, 0.5, ring.s), n, data(ring.s, 0, 0.5), k);
    const rim = ribs.map((p) => out.vertex(place(p.u * ring.k, p.v, ring.s), n, data(ring.s, p.u * ring.k, p.v), k));
    rim.forEach((v, i) => out.triangle(centre, v, rim[(i + 1) % rim.length]!));
  }
}

/** A round plug, a little narrower at the foot. */
export function addPillar(out: Writer, p: Pick<Pillar, 'x' | 'z' | 'y' | 'h' | 'w' | 'signal'>, seed: number, part = Part.skin, sides = 18, tag?: number): void {
  const taper = part === Part.pad ? 1 : 0.86, r = p.w / 2, bevel = Math.min(p.h, p.w) * (part === Part.pad ? 0.02 : 0.05);
  const net = p.signal ? p.signal.net + 1 : 0;
  const rings: [number, number, number][] = [[0, r * taper, 0], [p.h - bevel, r, 0], [p.h, r - bevel, 1]];
  const at = (i: number): [number, number] => [Math.cos((i / sides) * Math.PI * 2), Math.sin((i / sides) * Math.PI * 2)];
  let before = -1;
  for (const [y, radius, up] of rings) {
    const first = out.count;
    for (let i = 0; i < sides; i++) {
      const [c, s] = at(i), l = up ? Math.SQRT1_2 : 1;
      out.vertex([p.x + c * radius, p.y + y, p.z + s * radius], [c * l, up ? l : 0, s * l], [net, timeAt(p.signal, y / p.h), 0, y / p.h], [tag ?? Part.skin, p.w, p.h, seed]);
    }
    if (before >= 0) for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      out.triangle(before + i, before + j, first + j);
      out.triangle(before + i, first + j, first + i);
    }
    before = first;
  }
  const top = p.y + p.h, face = (c: number, s: number, k: number): number =>
    out.vertex([p.x + c * (r - bevel), top, p.z + s * (r - bevel)], [0, 1, 0], [net, timeAt(p.signal, 1), k, 1], [tag ?? (part === Part.pad ? Part.pad : Part.cap), p.w, p.h, seed]);
  const centre = face(0, 0, 0);
  const edge = Array.from({ length: sides }, (_, i) => face(...at(i), 1));
  edge.forEach((v, i) => out.triangle(centre, v, edge[(i + 1) % sides]!));
}

/** All copper of the layers from..to, and the pads if they belong to it. */
export function copperGeometry(bars: Bar[], pillars: Pillar[], from: number, to: number): THREE.BufferGeometry {
  const out = new Writer();
  bars.forEach((b, i) => { if (b.layer >= from && b.layer <= to) addBar(out, b, (i * 0.61803) % 1); });
  pillars.forEach((p, i) => { if (p.layer >= from && p.layer <= to) addPillar(out, p, (i * 0.7548) % 1); });
  if (to === METALS.length - 1) {
    const reach = Math.floor((PLATE - PADS.diameter / 2) / PADS.pitch), proud = PADS.diameter * 0.006;
    for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) {
      const x = (i + PADS.phase) * PADS.pitch, z = (j + PADS.phase) * PADS.pitch;
      if (Math.max(Math.abs(x), Math.abs(z)) < PADS.open.hx) continue;
      addPillar(out, { x, z, y: PADS.top - proud * 4, h: proud * 5, w: PADS.diameter, signal: null }, (i * 0.37 + j * 0.61 + 9) % 1, Part.pad, 72);
    }
  }
  return out.build();
}

/** Which way a piece of insulator faces, for the shader that looks into it. */
export const enum Face { floor, wallX, wallZ, edge, plate }

const SIDES = [-1, 1] as const;

/** Terraces, walls and the polished edges between them. Layer index METALS.length is the top plate. */
export function glassGeometry(from: number, to: number): THREE.BufferGeometry {
  const out = new Writer();
  const wall = (layer: number, o: Opening, y0: number, y1: number, bevel: number): void => {
    const top = y1 - bevel, wide = { ...o, hx: o.hx + bevel, hz: o.hz + bevel };
    for (const axis of ['x', 'z'] as Axis[]) for (const side of SIDES) {
      const at = (q: Opening, y: number, end: number): V3 => (axis === 'x' ? [q.x + side * q.hx, y, q.z + end * q.hz] : [q.x + end * q.hx, y, q.z + side * q.hz]);
      const n: V3 = axis === 'x' ? [-side, 0, 0] : [0, 0, -side];
      out.quad([at(o, y0, -1), at(o, y0, 1), at(o, top, 1), at(o, top, -1)], n, [layer, axis === 'x' ? Face.wallX : Face.wallZ, side, 0], [0, 0, 0, 0]);
      const m: V3 = [n[0] * Math.SQRT1_2, Math.SQRT1_2, n[2] * Math.SQRT1_2];
      out.quad([at(o, top, -1), at(o, top, 1), at(wide, y1, 1), at(wide, y1, -1)], m, [layer, Face.edge, side, 0], [0, 0, 0, 0]);
    }
  };
  /** a square ring from one opening to a larger one */
  const ring = (layer: number, face: Face, a: Opening, ya: number, b: Opening, yb: number): void => {
    for (const axis of ['x', 'z'] as Axis[]) for (const side of SIDES) {
      const at = (q: Opening, y: number, end: number): V3 => (axis === 'x' ? [q.x + side * q.hx, y, q.z + end * q.hz] : [q.x + end * q.hx, y, q.z + side * q.hz]);
      const run = axis === 'x' ? b.hx - a.hx : b.hz - a.hz, l = Math.hypot(run, ya - yb), up = run / l, tilt = (side * (ya - yb)) / l;
      out.quad([at(a, ya, -1), at(a, ya, 1), at(b, yb, 1), at(b, yb, -1)], axis === 'x' ? [tilt, up, 0] : [0, up, tilt], [layer, face, side, 0], [0, 0, 0, 0]);
    }
  };
  const square = (half: number): Opening => ({ x: 0, z: 0, hx: half, hz: half });

  for (const m of METALS) {
    if (m.index < from || m.index > to) continue;
    const next = METALS[m.index + 1]?.open ?? PADS.open, bevel = m.w * 0.09;
    wall(m.index, m.open, METALS[m.index - 1]?.floor ?? 0, m.floor, bevel);
    ring(m.index, Face.floor, { ...m.open, hx: m.open.hx + bevel, hz: m.open.hz + bevel }, m.floor, next, m.floor);
  }
  if (to === METALS.length - 1) {
    const top = METALS.length, bevel = PADS.t * 0.35, skirt = RIM.half * 1000 + 200;
    wall(top, PADS.open, METALS[top - 1]!.floor, PADS.top, bevel);
    ring(top, Face.plate, square(PADS.open.hx + bevel), PADS.top, square(PLATE), PADS.top);
    ring(top, Face.edge, square(PLATE), PADS.top, square(skirt), RIM.y * 1000 - 100);
    // Where the die's surface lies lower than here, a wall closes the gap.
    for (const axis of ['x', 'z'] as Axis[]) for (const side of SIDES) {
      const at = (end: number, y: number): V3 => (axis === 'x' ? [side * skirt, y, end * skirt] : [end * skirt, y, side * skirt]);
      out.quad([at(-1, -60_000), at(1, -60_000), at(1, RIM.y * 1000 - 100), at(-1, RIM.y * 1000 - 100)], axis === 'x' ? [side, 0, 0] : [0, 0, side], [top, Face.edge, side, 0], [0, 0, 0, 0]);
    }
  }
  return out.build();
}
