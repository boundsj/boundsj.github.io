import { type Matrix4, type Mesh, type Object3D, Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import type { Stage } from '../core/stage';
import { CHASSIS, FRAMES, MM } from '../data/layout';
import { canyonDistance, deviceDistance } from '../stages/wiring/collide';
import { BODY, CAP, inTheClear, RAYS, STRIDE } from '../voyage/room';
import { newSpot, type Route } from '../voyage/route';
import { Soup } from './soup';

/** Parts that are not there any more by the time you pass their place. */
const GONE = new Set(['lid', 'filler', 'silicon_cpu', 'silicon_gpu']);
/** Larger than this you are outside, where the machine is a plain box. Millimetres. */
const OUTSIDE = 7;
/** Measurements per entry of the table. */
const FINE = 2;
/** Cells of the coarse grid that says what is near the route, millimetres. */
const CELL = 1;

/** Where a mesh is, in millimetres of the world, with the machine closed. */
export function place(stage: Stage): (o: Object3D, out: Matrix4) => Matrix4 {
  const { origin, unit } = FRAMES[stage.frame];
  return (o, out) => {
    const chain: Object3D[] = [];
    for (let p: Object3D | null = o; p && p !== stage.root; p = p.parent) chain.push(p);
    out.identity();
    for (const c of chain.reverse()) { c.updateMatrix(); out.multiply(c.matrix); }
    const k = unit / MM;
    return out.premultiply(out.clone().makeScale(k, k, k).setPosition(origin.x / MM, origin.y / MM, origin.z / MM));
  };
}

const gone = (m: Object3D, root: Object3D): boolean => {
  for (let p: Object3D | null = m; p && p !== root; p = p.parent) if (GONE.has(p.name)) return true;
  return false;
};

export interface Survey {
  /** what src/data/voyage-room.json holds */
  reach: string;
  entries: number;
  triangles: number;
  /** narrowest direction and mean of all directions, per entry */
  least: number[];
  mean: number[];
  /** places where the body does not fit, or only just */
  tight: { u: number; leg: string; at: number[]; size: number; clear: number; by: string }[];
}

/** The way gets narrower by no more than this per body length, so that nothing ever jumps at you. */
const FUNNEL = 0.55;
/** Share of the radius of a bend that you may use up on its inner side. */
const INNER = 0.6;

/** Measure the free room around the route against every triangle of the machine. The scene must be at rest and closed. */
export function survey(app: App, route: Route): Survey {
  const spot = newSpot(), fine = STRIDE / FINE, entries = Math.floor(route.length / STRIDE) + 1;
  const cells = new Set<number>(), key = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  for (let i = 0; i < entries * FINE; i++) {
    route.sample(i * fine, spot);
    const size = spot.size / MM;
    if (size > OUTSIDE || size < 0.02) continue;
    const reach = Math.ceil((size * (CAP + 1)) / CELL), [x, y, z] = [spot.at.x, spot.at.y, spot.at.z].map((v) => Math.floor(v / MM / CELL)) as [number, number, number];
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) for (let c = -reach; c <= reach; c++) cells.add(key(x + a, y + b, z + c));
  }
  const near = (lo: Vector3, hi: Vector3): boolean => {
    const a = [lo.x, lo.y, lo.z].map((v) => Math.floor(v / CELL)), b = [hi.x, hi.y, hi.z].map((v) => Math.floor(v / CELL));
    if ((b[0]! - a[0]! + 1) * (b[1]! - a[1]! + 1) * (b[2]! - a[2]! + 1) > 4000) return true;
    for (let x = a[0]!; x <= b[0]!; x++) for (let y = a[1]!; y <= b[1]!; y++) for (let z = a[2]!; z <= b[2]!; z++) if (cells.has(key(x, y, z))) return true;
    return false;
  };
  const soups = app.universe.stages.filter((s) => ['machine', 'board', 'die'].includes(s.id))
    .map((s) => new Soup([s.root], place(s), (m: Mesh) => !gone(m, s.root), near));

  const home = FRAMES.micro.origin, half = CHASSIS.width / 2 / MM, high = CHASSIS.height / MM;
  let by = '';
  /** millimetres to the nearest thing */
  const distance = (p: Vector3, size: number): number => {
    const x = p.x / MM, y = p.y / MM, z = p.z / MM;
    if (size > OUTSIDE) {
      by = 'outside';
      return Math.min(y, Math.hypot(Math.max(0, Math.abs(x) - half), Math.max(0, y - high), Math.max(0, Math.abs(z) - half)));
    }
    if (size < 0.09 && p.distanceTo(home) < 2 * MM) {
      by = 'wiring';
      const nx = (p.x - home.x) * 1e9, ny = (p.y - home.y) * 1e9, nz = (p.z - home.z) * 1e9;
      const d = canyonDistance(nx, ny, nz);
      return (Math.hypot(nx, ny, nz) < 3000 ? Math.min(d, deviceDistance(nx, ny, nz)) : d) * 1e-6;
    }
    let d = Math.min(y, (CAP + 2) * size);
    by = 'desk';
    for (const s of soups) {
      const n = s.distance(x, y, z, d);
      if (s.hit >= 0) { d = n; by = s.nameOf(s.hit); }
    }
    return d;
  };

  const reach = new Float32Array(entries * RAYS).fill(CAP), tight: Survey['tight'] = [], p = new Vector3(), dir = new Vector3();
  for (let i = 0; i < entries * FINE; i++) {
    const u = i * fine, entry = Math.min(entries - 1, Math.round(i / FINE)) * RAYS;
    route.sample(u, spot);
    const size = spot.size / MM, own = inTheClear(spot);
    const clear = own ? Math.min(...own) + BODY : distance(spot.at, size) / size;
    if (clear < BODY + 0.12) tight.push({ u, leg: route.leg(u), at: spot.at.toArray().map((v) => +(v / MM).toFixed(size < 0.02 ? 6 : 2)), size: +size.toPrecision(3), clear: +clear.toFixed(2), by: own ? 'own' : by });
    // Which way the route bends, and how sharply, per body length.
    const { right, up } = spot, bend = route.bending(u, p).multiplyScalar(spot.size), inward = [bend.dot(right), bend.dot(up)] as const;
    for (let r = 0; r < RAYS; r++) {
      const a = (r / RAYS) * 2 * Math.PI;
      let t = own?.[r] ?? 0;
      if (!own) {
        dir.copy(right).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
        for (let n = 0; n < 60 && t < CAP; n++) {
          const free = distance(p.copy(spot.at).addScaledVector(dir, t * spot.size), size) / size - BODY;
          if (free < 0.03) break;
          t += free;
        }
      }
      const sharp = inward[0] * Math.cos(a) + inward[1] * Math.sin(a);
      reach[entry + r] = Math.min(reach[entry + r]!, t, sharp > 1e-6 ? INNER / sharp : CAP);
    }
  }
  // A narrow place announces itself from afar, in both directions, and between neighbouring directions too.
  for (const [start, end, step] of [[1, entries, 1], [entries - 2, -1, -1]] as const) {
    for (let i = start; i !== end; i += step) for (let r = 0; r < RAYS; r++) {
      const k = i * RAYS + r;
      reach[k] = Math.min(reach[k]!, reach[(i - step) * RAYS + r]! + FUNNEL * STRIDE);
    }
  }
  const least: number[] = [], mean: number[] = [];
  for (let i = 0; i < entries; i++) {
    const row = reach.subarray(i * RAYS, (i + 1) * RAYS);
    least.push(Math.min(...row));
    mean.push(row.reduce((a, b) => a + b, 0) / RAYS);
  }
  const bytes = Array.from(reach, (v) => String.fromCharCode(Math.floor((Math.min(CAP, v) / CAP) * 255)));
  return { reach: btoa(bytes.join('')), entries, triangles: soups.reduce((n, s) => n + s.count, 0), least, mean, tight };
}

interface Page { app: App; session: { state: { mode: string } }; harness: { step(n: number, dt?: number): Promise<unknown> } }

/** Close the machine, bring the left wheel to the angle at which the route passes between two blades, and measure. */
export async function surveyClosed({ app, session, harness }: Page): Promise<Survey> {
  const { Route } = await import('../voyage/route');
  session.state.mode = 'survey';
  app.universe.traveller.size = 2e-3;
  app.universe.traveller.pos.set(0, 0.02, 0);
  for (const cue of ['lift', 'lid', 'reveal']) app.cues.set(cue, 0);
  await harness.step(3);
  const machine = app.universe.stages.find((s) => s.id === 'machine') as unknown as { parts: { get(name: string): Object3D } };
  machine.parts.get('impeller_l').rotation.y = 0;
  return survey(app, new Route());
}
