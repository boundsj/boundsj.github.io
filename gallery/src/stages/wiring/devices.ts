import * as THREE from 'three/webgpu';
import { CELL_Z, DEVICE, FINS, LATTICE, METALS, NOTCH } from '../../data/wiring';
import { GATE_NETS, type Wiring } from './layout';
import { addPillar, Part, Writer } from './mesh';

/**
 * The transistors on the canyon floor, in nanometres. One whole logic cell and the edges of its
 * neighbours, with the insulator between the parts left out and one corner cut down to the silicon.
 */

/** What a surface is made of. A section works its material out from where it lies. */
export const enum Kind { section, fin, epi, contact, trench, bulk, back }

type V3 = [number, number, number];
export interface Box { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }

const PIT = METALS[0]!.open;
const WEST = PIT.x - PIT.hx, NORTH = PIT.z - PIT.hz;
/** Parts run on a little way into the walls. */
const OVER = 6;
const GATE_CUT = 4;
const { gatePitch, gateTop, gateLength, spacer, contactTop, contactWidth, finHeight, finWidth, finPitch } = DEVICE;

/** Half the width of a gate with its spacers. */
const GATE_HALF = gateLength / 2 + spacer;
export const GATES = [-2, -1, 0, 1, 2].map((i) => i * gatePitch);

const south = CELL_Z + DEVICE.cellHeight / 2, north = CELL_Z - DEVICE.cellHeight / 2;

/** Every gate with its spacers, already trimmed by the notch. Gate zero is cut lengthwise there. */
export const GATE_BOXES: Box[] = GATES.flatMap((x) => {
  const box = (z0: number, z1: number, x1 = x + GATE_HALF): Box => ({ x0: x - GATE_HALF, x1, y0: 0, y1: gateTop, z0, z1 });
  const back = box(NORTH - OVER, north - GATE_CUT);
  const front = NOTCH.z1 + OVER;
  if (x < NOTCH.x0) return [back, box(north + GATE_CUT, south - GATE_CUT), box(south + GATE_CUT, front)];
  const ours = box(north + GATE_CUT, NOTCH.z0);
  return x > NOTCH.x0 ? [back, ours] : [back, ours, box(NOTCH.z0, south - GATE_CUT, x), box(south + GATE_CUT, front, x)];
});

/** Source and drain contacts: strips across the fins of one device. */
interface Strip { x: number; z0: number; z1: number }
export const CONTACTS: Strip[] = [
  { x: -1.5, z0: -7, z1: 35 }, { x: 1.5, z0: -7, z1: NOTCH.z0 },
  { x: -1.5, z0: 2 * CELL_Z - 35, z1: 2 * CELL_Z + 7 }, { x: 0.5, z0: 2 * CELL_Z - 35, z1: 2 * CELL_Z + 7 },
  { x: -0.5, z0: 84, z1: 126 },
].map((s) => ({ ...s, x: s.x * gatePitch }));

const none = [0, 0, 0, 0] as [number, number, number, number];

/** A box without a floor, its upper edges broken by a small bevel that catches the light. */
function addBox(out: Writer, b: Box, kind: Kind, bevel: number): void {
  const k: [number, number, number, number] = [kind, 0, 0, 0], y = b.y1 - bevel, s = Math.SQRT1_2;
  const side = (p: V3, q: V3, n: V3): void => {
    const inward = (v: V3): V3 => [v[0] - Math.sign(n[0]) * bevel, b.y1, v[2] - Math.sign(n[2]) * bevel];
    const p1: V3 = [p[0], y, p[2]], q1: V3 = [q[0], y, q[2]];
    out.quad([p, q, q1, p1], n, none, k);
    out.quad([p1, q1, inward(q1), inward(p1)], [n[0] * s, s, n[2] * s], none, k);
  };
  side([b.x0, b.y0, b.z0], [b.x0, b.y0, b.z1], [-1, 0, 0]);
  side([b.x1, b.y0, b.z0], [b.x1, b.y0, b.z1], [1, 0, 0]);
  side([b.x0, b.y0, b.z0], [b.x1, b.y0, b.z0], [0, 0, -1]);
  side([b.x0, b.y0, b.z1], [b.x1, b.y0, b.z1], [0, 0, 1]);
  const flat = (x: number, z: number): V3 => [x, b.y1, z];
  out.quad([flat(b.x0, b.z0 + bevel), flat(b.x1, b.z0 + bevel), flat(b.x1, b.z1 - bevel), flat(b.x0, b.z1 - bevel)], [0, 1, 0], none, k);
}

/** A profile in the z-y plane pushed along x. Corners sharper than `crease` stay sharp. */
function addRun(out: Writer, x0: number, x1: number, z: number, profile: [number, number][], kind: Kind, smooth: boolean, hollow = false): void {
  const n = profile.length, k: [number, number, number, number] = [kind, x0 + x1, z, 0];
  const cross = profile.reduce((s, p, i) => s + p[0] * profile[(i + 1) % n]![1] - profile[(i + 1) % n]![0] * p[1], 0);
  const normals = profile.map((p, i): [number, number] => {
    const q = profile[(i + 1) % n]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, s = hollow ? -Math.sign(cross) : Math.sign(cross);
    return [(s * (q[1] - p[1])) / l, (-s * (q[0] - p[0])) / l];
  });
  const lean = (i: number): [number, number] => {
    const a = normals[(i + n - 1) % n]!, b = normals[i % n]!, l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, p = profile[i]!, q = profile[j]!;
    const a = smooth ? lean(i) : normals[i]!, b = smooth ? lean(j) : normals[i]!;
    const v = [
      out.vertex([x0, p[1], z + p[0]], [0, a[1], a[0]], none, k), out.vertex([x0, q[1], z + q[0]], [0, b[1], b[0]], none, k),
      out.vertex([x1, q[1], z + q[0]], [0, b[1], b[0]], none, k), out.vertex([x1, p[1], z + p[0]], [0, a[1], a[0]], none, k),
    ] as const;
    out.triangle(v[0], v[1], v[2]);
    out.triangle(v[0], v[2], v[3]);
  }
  if (hollow) return;
  const middle = profile.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n] as [number, number], [0, 0] as [number, number]);
  for (const [x, s] of [[x0, -1], [x1, 1]] as const) {
    const c = out.vertex([x, middle[1], z + middle[0]], [s, 0, 0], none, k);
    const rim = profile.map((p) => out.vertex([x, p[1], z + p[0]], [s, 0, 0], none, k));
    rim.forEach((v, i) => out.triangle(c, v, rim[(i + 1) % n]!));
  }
}

/** Radius of the rounded top of a fin. */
export const FIN_ROUND = 2.7;

/** grown = how far outside the silicon */
function finProfile(grown = 0): [number, number][] {
  const h = finWidth / 2 + grown, r = FIN_ROUND + grown, top: [number, number][] = [], roof = finHeight + grown;
  for (let i = 0; i <= 5; i++) {
    const t = (i / 5) * (Math.PI / 2);
    top.push([h - r + Math.cos(t) * r, roof - r + Math.sin(t) * r]);
  }
  return [[h, -1], [h, finHeight * 0.4], ...top, ...top.map(([a, b]): [number, number] => [-a, b]).reverse(), [-h, finHeight * 0.4], [-h, -1]];
}

/** Silicon regrown on a fin stops at its slowest planes, which stand at 54.7 degrees. */
const EPI: [number, number][] = [[3.4, 26], [14.2, 41.3], [14.2, 47], [3.4, 62.3], [-3.4, 62.3], [-14.2, 47], [-14.2, 41.3], [-3.4, 26]];

export function deviceGeometry(net: Wiring): THREE.BufferGeometry {
  const out = new Writer();
  const east = NOTCH.x1 + OVER, west = WEST - OVER;
  const fin = finProfile();

  for (const z of FINS) {
    const cut = z > NOTCH.z0;
    // The fin with the atoms stops short of its cut face, where the crystal is drawn instead.
    addRun(out, west, cut ? (z === LATTICE.z ? -LATTICE.depth - 0.1 : -0.2) : east, z, fin, Kind.fin, true);
  }
  for (const b of GATE_BOXES) addBox(out, b, Kind.section, 0.9);

  const grown = gatePitch / 2 - GATE_HALF;
  for (let i = -3; i < 3; i++) {
    const x = (i + 0.5) * gatePitch;
    for (const z of FINS) {
      if (x > NOTCH.x0 && z > NOTCH.z0) continue;
      // This stretch of fin stays bare, so that its shape can be seen between two gates.
      if (z === LATTICE.z - finPitch && x > 0 && x < gatePitch) continue;
      addRun(out, Math.max(x - grown - 0.4, west), Math.min(x + grown + 0.4, east), z, EPI, Kind.epi, false);
    }
  }
  for (const c of CONTACTS) {
    addBox(out, { x0: c.x - contactWidth / 2, x1: c.x + contactWidth / 2, y0: 52, y1: contactTop, z0: c.z0, z1: c.z1 }, Kind.contact, 1.4);
  }
  const plug = (x: number, z: number, y: number, signal: { net: number; t0: number; t1: number } | null): void =>
    addPillar(out, { x, z, y, h: METALS[0]!.z0 - y, w: 15, signal }, 0.3, Part.skin, 28, Kind.contact);
  const arrive = (i: number) => ({ net: i, t0: net.nets[i]!.length + 0.05, t1: net.nets[i]!.length });
  plug(0, CELL_Z, gateTop, arrive(GATE_NETS.a));
  plug(gatePitch, CELL_Z, gateTop, arrive(GATE_NETS.b));
  plug(-gatePitch, CELL_Z, gateTop, null);
  plug(CONTACTS[0]!.x, 14, contactTop, null);
  plug(CONTACTS[2]!.x, 2 * CELL_Z - 14, contactTop, null);
  plug(CONTACTS[3]!.x, 2 * CELL_Z - 14, contactTop, null);

  // The oxide between the fins, and below it, in the notch, the cut faces and the bulk silicon.
  const { x0, x1, z0, z1, floor } = NOTCH;
  const sheet = (c: [V3, V3, V3, V3], n: V3, kind: Kind): void => out.quad(c, n, none, [kind, 0, 0, 0]);
  sheet([[west, 0, NORTH - OVER], [east, 0, NORTH - OVER], [east, 0, z0], [west, 0, z0]], [0, 1, 0], Kind.trench);
  sheet([[west, 0, z0], [x0, 0, z0], [x0, 0, z1 + OVER], [west, 0, z1 + OVER]], [0, 1, 0], Kind.trench);
  sheet([[x0, floor, z0], [x1, floor, z0], [x1, floor, z1], [x0, floor, z1]], [0, 1, 0], Kind.bulk);
  sheet([[x0, floor, z0], [x0, floor, z1], [x0, 0, z1], [x0, 0, z0]], [1, 0, 0], Kind.section);
  sheet([[x0, floor, z0], [x1, floor, z0], [x1, 0, z0], [x0, 0, z0]], [0, 0, 1], Kind.section);
  sheet([[x1, floor, z0], [x1, floor, z1], [x1, 0, z1], [x1, 0, z0]], [-1, 0, 0], Kind.section);
  sheet([[x0, floor, z1], [x1, floor, z1], [x1, 0, z1], [x0, 0, z1]], [0, 0, -1], Kind.section);
  // The recess that holds the atoms: a lining of gate metal and a back wall.
  const w = finWidth / 2 + LATTICE.shell, back = -LATTICE.depth;
  addRun(out, back, 0, LATTICE.z, finProfile(LATTICE.shell), Kind.section, true, true);
  sheet([[back, -1, LATTICE.z - w], [back, -1, LATTICE.z + w], [back, finHeight + LATTICE.shell, LATTICE.z + w], [back, finHeight + LATTICE.shell, LATTICE.z - w]], [1, 0, 0], Kind.back);
  return out.build();
}
