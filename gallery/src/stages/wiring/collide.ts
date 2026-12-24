import { DEVICE, FINS, METALS, NOTCH, PADS, PLATE, RIM } from '../../data/wiring';
import { type Box, CONTACTS, GATE_BOXES } from './devices';
import { wiring } from './layout';

/** Signed distances for flying inside the canyon, in nanometres, negative inside something. */

const box = (x: number, y: number, z: number, b: Box): number => {
  const dx = Math.max(b.x0 - x, x - b.x1), dy = Math.max(b.y0 - y, y - b.y1), dz = Math.max(b.z0 - z, z - b.z1);
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
  return out + Math.min(0, Math.max(dx, dy, dz));
};

/** The smaller of d and the distance to a box, which most of the time its height alone rules out. */
const nearer = (d: number, x: number, y: number, z: number, b: Box): number =>
  (b.y0 - y >= d || y - b.y1 >= d || b.x0 - x >= d || x - b.x1 >= d ? d : Math.min(d, box(x, y, z, b)));

/** The slope from the edge of the plate down to the die. */
const RUN = RIM.half * 1000 - PLATE, DROP = PADS.top - RIM.y * 1000;

/** Everything outside an opening and below a level. */
const terrace = (x: number, y: number, z: number, ox: number, oz: number, hx: number, hz: number, level: number): number => {
  const inside = Math.min(hx - Math.abs(x - ox), hz - Math.abs(z - oz)), over = y - level;
  if (over <= 0 && inside <= 0) return Math.max(over, inside);
  return Math.hypot(Math.max(over, 0), Math.max(inside, 0));
};

/** Wires that reach out over the terrace below them; the rest lie within the level of their layer. */
let bridges: Box[] | null = null;
const bridgesOf = (): Box[] => (bridges ??= wiring().bars.filter((b) => b.signal && b.axis === METALS[b.layer]!.axis).map((b) => {
  const h = b.w / 2;
  return b.axis === 'x'
    ? { x0: b.s0, x1: b.s1, y0: b.y, y1: b.y + b.h, z0: b.u - h, z1: b.u + h }
    : { x0: b.u - h, x1: b.u + h, y0: b.y, y1: b.y + b.h, z0: b.s0, z1: b.s1 };
}));

export function canyonDistance(x: number, y: number, z: number): number {
  let d = terrace(x, y, z, 0, 0, PADS.open.hx, PADS.open.hz, PADS.top);
  for (const m of METALS) d = Math.min(d, terrace(x, y, z, m.open.x, m.open.z, m.open.hx, m.open.hz, m.z0 + m.t));
  for (const b of bridgesOf()) d = nearer(d, x, y, z, b);
  // All of it lies within a block with a flat top and sloping edges.
  const from = Math.max(Math.abs(x), Math.abs(z)), over = y - PADS.top;
  return Math.max(d, over, (over * RUN + (from - PLATE) * DROP) / Math.hypot(RUN, DROP), from - RIM.half * 1000);
}

const FIN_BOXES: Box[] = FINS.map((z) => ({ x0: -130, x1: z > NOTCH.z0 ? 0 : 130, y0: -80, y1: DEVICE.finHeight, z0: z - DEVICE.finWidth / 2, z1: z + DEVICE.finWidth / 2 }));
const CONTACT_BOXES: Box[] = CONTACTS.map((c) => ({ x0: c.x - DEVICE.contactWidth / 2, x1: c.x + DEVICE.contactWidth / 2, y0: 26, y1: DEVICE.contactTop, z0: c.z0, z1: c.z1 }));
const SOLIDS = [...GATE_BOXES, ...FIN_BOXES, ...CONTACT_BOXES];

/** The transistors and the ground they stand on. */
export function deviceDistance(x: number, y: number, z: number): number {
  const beside = Math.max(NOTCH.x0 - x, NOTCH.z0 - z);
  // Outside the notch the ground is at zero, inside it is deeper.
  let d = beside >= 0 ? y : Math.min(y - NOTCH.floor, Math.hypot(Math.max(y, 0), beside));
  for (const b of SOLIDS) d = nearer(d, x, y, z, b);
  return d;
}
