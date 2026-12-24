import { Vector3 } from 'three/webgpu';
import board from '../data/board-routes.json';
import plan from '../data/floorplan.json';
import { SOC_ORIGIN, SOC_Z } from '../data/layout';
import type { BusId } from '../data/palette';
import baked from './ground.json';
import type { Route } from './types';

/**
 * A route as drawn on the floor plan: millimetres from SOC_ORIGIN, x and z only. The heights come
 * from the finished die model, so that a route lies in the streets that are really there and climbs
 * a roof only where it has to. They are kept in ground.json; after a change here or to die.glb, open
 * dev/flows.html?only=board,die&bake and save what it prints.
 */
export interface Course {
  id: string;
  bus: BusId;
  width: number;
  lanes: number;
  points: readonly (readonly [number, number])[];
  /** extra height where routes cross, so their traces do not share a plane */
  over?: number;
  /** links away from memory; a change arrives this many steps late */
  hop: number;
}

const block = (id: string): { x: number; z: number } => {
  const b = plan.blocks.find((k) => k.id === id);
  if (!b) throw new Error('no such block: ' + id);
  return { x: (b.x[0]! + b.x[1]!) / 2, z: (b.z[0]! + b.z[1]!) / 2 };
};
/** The narrow streets that run past the graphics cores, one for each column, and how many rows it passes. */
const COLUMNS: readonly (readonly [x: number, rows: number])[] = [[-11.68, 3], [-10.19, 3], [-8.63, 2], [-7.53, 2], [-4.97, 2], [-3.87, 2], [-2.32, 3], [-0.84, 3]];

/** Names of the memory channels, cache slices and feeders, front then back. */
export const SLICES = Array.from({ length: 16 }, (_, i) => String(i + 1));

function memory(): Course[] {
  const out: Course[] = [];
  SLICES.forEach((n, i) => {
    const side = i % 2 ? -1 : 1, k = i >> 1;
    const phy = block('ddr_' + n), slice = block('slc_' + n), [street, rows] = COLUMNS[k]!;
    // Half of the interfaces belong to the package on the other side; their wires cross the gap in nested bends.
    const across = k >= 4, exit = across ? 2.3 + (k - 4) * 1.15 : phy.x, bend = 12.98 - (k - 4) * 0.4;
    out.push({
      id: 'mem-' + n, bus: 'memory', width: 0.36, lanes: 12, hop: 0,
      points: [[exit, 13.5 * side], ...(across ? [[exit, bend * side], [phy.x, bend * side]] as const : []), [phy.x, 8.3 * side], [slice.x, 8.3 * side], [slice.x, 7.45 * side]],
    });
    out.push({
      id: 'feed-' + n, bus: 'gpu', width: 0.055, lanes: 10, hop: 1,
      points: [[slice.x, 7.3 * side], [slice.x, 6.46 * side], [street, 6.46 * side], [street, (rows === 3 ? 1.25 : 3.2) * side]],
    });
  });
  return out;
}

function graphics(): Course[] {
  const out: Course[] = [];
  for (let n = 1; n <= 40; n++) {
    const c = block('gpu_' + n);
    const street = COLUMNS.reduce((a, b) => (Math.abs(b[0] - c.x) < Math.abs(a[0] - c.x) ? b : a))[0];
    out.push({ id: 'core-' + n, bus: 'gpu', width: 0.05, lanes: 4, hop: 2, points: [[street, c.z], [c.x + (c.x < street ? -0.1 : 0.1), c.z]] });
  }
  for (const side of [1, -1]) {
    const name = side > 0 ? 'front' : 'back';
    out.push({ id: 'ring-' + name, bus: 'fabric', width: 0.08, lanes: 8, over: 0.012, hop: 1, points: [[0.17, 6.58 * side], [-11.7, 6.58 * side]] });
    out.push({ id: 'hub-' + name, bus: 'gpu', width: 0.12, lanes: 6, over: 0.006, hop: 1, points: [[-6.25, 6.46 * side], [-6.25, 0.55 * side]] });
  }
  for (const n of ['1', '2', '3', '4']) {
    const c = block('gpu_l2_' + n), z = c.z > 0 ? 2.24 : -2.33;
    out.push({ id: 'cache-' + n, bus: 'gpu', width: 0.08, lanes: 4, hop: 2, points: [[-6.25, z], [c.x, z], [c.x, c.z]] });
  }
  out.push({ id: 'commands', bus: 'cpu', width: 0.05, lanes: 3, over: 0.006, hop: 3, points: [[2.6, 0.72], [0.17, 0.72], [0.17, 0], [-5.7, 0]] });
  for (const n of ['1', '2']) {
    const side = n === '1' ? 1 : -1;
    out.push({ id: 'media-' + n, bus: 'media', width: 0.06, lanes: 8, over: 0.006, hop: 1, points: [[-0.6, 6.52 * side], [0.235, 6.52 * side], [0.235, 4.93 * side], [0.85, 4.93 * side]] });
  }
  return out;
}

function processors(): Course[] {
  const out: Course[] = [
    { id: 'fabric-front', bus: 'fabric', width: 0.08, lanes: 6, hop: 2, points: [[0.17, 6.58], [0.17, 0.82], [2.7, 0.82]] },
    { id: 'fabric-back', bus: 'fabric', width: 0.08, lanes: 6, hop: 2, points: [[0.17, -6.56], [0.17, -3.16], [2.9, -3.16]] },
    { id: 'super-l2', bus: 'cpu', width: 0.08, lanes: 6, hop: 3, points: [[2.7, 0.82], [5.6, 0.82], [5.6, 2.1]] },
    { id: 'perf-l2-a', bus: 'cpu', width: 0.07, lanes: 4, hop: 3, points: [[2.7, 0.66], [5.7, 0.66], [5.7, 0]] },
    { id: 'perf-l2-b', bus: 'cpu', width: 0.08, lanes: 4, hop: 3, points: [[2.9, -3.16], [4.72, -3.16], [4.72, -4.3]] },
    { id: 'ane-in', bus: 'ane', width: 0.08, lanes: 5, over: 0.006, hop: 2, points: [[-0.9, 6.52], [1.43, 6.52], [1.43, 7.19], [3.05, 7.19], [3.05, 8.0]] },
    { id: 'ane-memory', bus: 'ane', width: 0.08, lanes: 5, hop: 3, points: [[3.05, 7.9], [5.2, 7.9]] },
    { id: 'ssd-in', bus: 'ssd', width: 0.2, lanes: 4, hop: 0, points: [[18.6, 25.6], [17, 25.6], [17, 12.4], [12.2, 12.4], [12.2, 4.05], [9.9, 4.05]] },
    { id: 'ssd-fabric', bus: 'ssd', width: 0.08, lanes: 4, over: 0.006, hop: 1, points: [[9.7, 4.05], [8.79, 4.05], [8.79, 0.96], [2.7, 0.96]] },
    { id: 'tb-fabric', bus: 'tb', width: 0.08, lanes: 4, hop: 1, points: [[9.7, -4.19], [9.12, -4.19], [9.12, -0.45], [9.02, -0.45], [9.02, 1.02], [2.7, 1.02]] },
    { id: 'display-in', bus: 'display', width: 0.07, lanes: 4, over: 0.006, hop: 3, points: [[2.9, -3.24], [6.75, -3.24], [6.75, -4.96], [7.8, -4.96], [7.8, -5.9]] },
    { id: 'display-out', bus: 'display', width: 0.07, lanes: 4, over: 0.006, hop: 4, points: [[7.95, -5.9], [7.95, -5.05], [9.06, -5.05], [9.06, -4.19], [10.1, -4.19]] },
  ];
  const near = (id: string, bus: BusId, name: string, from: number, hop = 4): void => {
    const c = block(id);
    out.push({ id: name, bus, width: 0.06, lanes: 3, hop, points: [[from, c.z], [c.x, c.z]] });
  };
  for (let n = 1; n <= 6; n++) near('super_' + n, 'cpu', 'super-' + n, n <= 4 ? 5.75 : 5.45);
  for (let n = 1; n <= 12; n++) near('perf_' + n, 'cpu', 'perf-' + n, n <= 6 ? 5.7 : 4.72);
  for (let n = 1; n <= 8; n++) {
    const c = block('ane_' + n);
    out.push({ id: 'ane-' + n, bus: 'ane', width: 0.05, lanes: 3, hop: 4, points: [[c.x, 7.9], [c.x, c.z]] });
  }
  // Which socket belongs to which controller is not public; they are paired in order.
  for (let n = 1; n <= 4; n++) {
    const c = block('tb_' + (5 - n)), i = n - 1;
    out.push({ id: 'tb-' + n, bus: 'tb', width: 0.2, lanes: 4, hop: 0, points: [[18.6, -26.8 + 1.9 * i], [15.6 + 0.7 * i, -26.8 + 1.9 * i], [15.6 + 0.7 * i, -4.25 + 0.65 * i], [12.2, -4.25 + 0.65 * i], [12.2, c.z], [10.1, c.z]] });
  }
  return out;
}

export const courses = (): Course[] => [...memory(), ...graphics(), ...processors()];

const GROUND = baked as unknown as Record<string, [number, number, number][]>;

function dieRoutes(): Route[] {
  return courses().map(({ id, bus, width, lanes, points }) => ({
    id, bus, lanes, frame: 'die', width: width * 10, weight: 1,
    points: (GROUND[id] ?? points.map(([x, z]) => [x, 0.24, z] as const)).map(([x, y, z]) => new Vector3(x, y, z).multiplyScalar(10)),
  }));
}

const BOARD_BUS: Record<string, BusId> = { ssd: 'ssd', tb: 'tb', eth: 'fabric', hdmi: 'display', usb: 'tb', power: 'power', vrm: 'power' };

/** The copper of the logic board. Runs start at the part and end at the chip package. */
function boardRoutes(): Route[] {
  return board.routes.map(({ id, side, width, lanes, points }) => {
    const top = side === 'top', y = top ? SOC_Z.boardTop + 0.03 : SOC_Z.boardTop - 1.95;
    const line = points.map(([x, z]) => new Vector3(x!, y, z! - SOC_ORIGIN.z * 1e3));
    const end = line[line.length - 1]!;
    // the last step, up onto the substrate
    if (top && Math.abs(end.x) === 19.3) {
      const x = Math.sign(end.x) * 18.75;
      line[line.length - 1] = new Vector3(x, y, end.z);
      line.push(new Vector3(x, 0.05, end.z), new Vector3(x * 0.985, 0.05, end.z));
    }
    return { id, bus: BOARD_BUS[id.match(/^[a-z]+/)![0]] ?? 'fabric', frame: 'board', width: width * 0.8, lanes, weight: 1, points: line };
  });
}

export const routesFor = (frame: 'board' | 'die'): Route[] => (frame === 'die' ? dieRoutes() : boardRoutes());

/** How late a change of traffic starts on each route, in links. */
export const HOPS: ReadonlyMap<string, number> = new Map(courses().map((c) => [c.id, c.hop]));
