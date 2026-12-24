import { EXPLODE, explodeAmount } from '../data/explode';
import solids from '../data/solids.json';
import { foot, outline } from './outline';
import { both, outsideBox, rect, smoothstep } from './sdf';

/** One solid. World millimetres with the machine closed; negative inside. */
interface Part {
  id: string;
  lo: number[];
  hi: number[];
  distance(x: number, y: number, z: number): number;
}

/** Parts that move together: one GLB node. */
interface Group {
  node: string;
  parts: Part[];
  /** where the explosion has carried it */
  dx: number; dy: number; dz: number;
  /** 1 = solid, 0 = faded out or lifted away */
  presence: number;
}

type Range = number[];
interface SolidSpec { id: string; node: string; c: number[]; s: number[]; round?: string; corner?: number; cuts?: { box?: number[]; cyl?: number[] }[] }

const EVERYWHERE = 1e4;
const mid = (r: Range): number => (r[0] + r[1]) / 2;
const halfOf = (r: Range): number => (r[1] - r[0]) / 2;

/** A box or cylinder from solids.json: an outline, minus cuts, extruded. */
function solid(s: SolidSpec): Part {
  const [cx, cy, cz] = s.c, [hx, hy, hz] = s.s.map((v) => v / 2);
  const corner = s.corner ?? 0;
  const cuts = (s.cuts ?? []).map(({ box, cyl }) => box
    ? (x: number, z: number): number => rect(x - (box[0] + box[1]) / 2, z - (box[2] + box[3]) / 2, (box[1] - box[0]) / 2, (box[3] - box[2]) / 2)
    : (x: number, z: number): number => Math.hypot(x - cyl![0], z - cyl![1]) - cyl![2]);
  const plan = s.round === 'z'
    ? (x: number, y: number, z: number): number => both(Math.hypot(x - cx, y - cy) - Math.min(hx, hy), Math.abs(z - cz) - hz)
    : (x: number, y: number, z: number): number => {
      let d = s.round === 'y' ? Math.hypot(x - cx, z - cz) - hx : rect(x - cx, z - cz, hx, hz, corner);
      for (const cut of cuts) d = Math.max(d, -cut(x, z));
      return both(d, Math.abs(y - cy) - hy);
    };
  return { id: s.id, lo: [cx - hx, cy - hy, cz - hz], hi: [cx + hx, cy + hy, cz + hz], distance: plan };
}

/** The enclosure: a wall that follows the outline, open below, with every hole of the grille and every port. */
function housing(): Part {
  const { half, y, wall, ceiling, ports } = solids.housing;
  const { rows, top, rowPitch, pitch, radius, half: columns } = solids.grille;
  const bottom = top - (rows - 1) * rowPitch;

  /** Distance to the nearest hole's axis, for a point `along` the outline and `depth` into the bend. */
  const hole = (along: number, height: number, squeeze: number): number => {
    const row = (top - height) / rowPitch;
    let best = Infinity;
    for (const r of [Math.floor(row), Math.floor(row) + 1]) {
      const j = Math.min(rows - 1, Math.max(0, r));
      // Even rows have 91 holes centred on the middle, odd rows 90 holes half a pitch across.
      const shift = j % 2 ? 0.5 : 0;
      const k = Math.min(columns - (j % 2), Math.max(-columns, Math.round(along / pitch - shift)));
      const a = (along - (k + shift) * pitch) * squeeze, b = height - (top - j * rowPitch);
      best = Math.min(best, a * a + b * b);
    }
    return Math.sqrt(best);
  };

  return {
    id: 'housing', lo: [-half, y[0], -half], hi: [half, y[1], half],
    distance(px, py, pz) {
      const plan = outline(px, pz);
      const { along, bend, facesZ } = foot;
      const shell = both(plan, Math.abs(py - mid(y)) - halfOf(y));
      const cavity = Math.max(plan + wall, py - ceiling);
      let d = Math.max(shell, -cavity);
      if (!facesZ || d > 12) return d;
      if (pz < 0 && d < 3 && py > bottom - 2 && py < top + 2) d = both(d, radius - hole(along, py, 1 + plan * bend));
      for (const p of pz < 0 ? ports.rear : ports.front) {
        const inside = -rect(along - p.x, py - p.y, p.w / 2, p.h / 2, p.r);
        if (inside > 0) d = both(d, inside);
      }
      return d;
    },
  };
}

/** The bottom cover follows the enclosure's outline and is open where the intake cone meets it. */
function cover(): Part {
  const { half, cover: c } = solids.housing;
  return {
    id: 'bottom_cover_plate', lo: [-half, c.y[0], -half], hi: [half, c.y[1], half],
    distance: (x, y, z) => both(Math.max(outline(x, z) + c.inset, c.hole - Math.hypot(x, z)), Math.abs(y - mid(c.y)) - halfOf(c.y)),
  };
}

/** The sloped ring of 2016 holes around the foot, drilled square to its surface. */
function intake(): Part {
  const { from, to, thickness, rings, perRing, radius, first, last } = solids.intake;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const tr = (to[0] - from[0]) / length, ty = (to[1] - from[1]) / length;
  const up = (r: number, y: number): number => (r - from[0]) * tr + (y - from[1]) * ty;
  const start = up(first[0], first[1]), pitch = (up(last[0], last[1]) - start) / (rings - 1);
  const angle = (2 * Math.PI) / perRing;
  return {
    id: 'intake', lo: [-to[0], from[1], -to[0]], hi: [to[0], to[1] + thickness, to[0]],
    distance(x, y, z) {
      const r = Math.hypot(x, z);
      const s = up(r, y), n = (r - from[0]) * ty - (y - from[1]) * tr;
      const d = both(Math.abs(s - length / 2) - length / 2, Math.abs(n + thickness / 2) - thickness / 2);
      if (d > 3) return d;
      const a = Math.atan2(z, x) / angle;
      let best = Infinity;
      for (const i of [Math.floor((s - start) / pitch), Math.floor((s - start) / pitch) + 1]) {
        const ring = Math.min(rings - 1, Math.max(0, i));
        const shift = ring % 2 ? 0.5 : 0;
        const across = (a - shift - Math.round(a - shift)) * angle * r, along = s - start - ring * pitch;
        best = Math.min(best, across * across + along * along);
      }
      return both(d, radius - Math.sqrt(best));
    },
  };
}

/** Ninety identical plates: only the nearest one matters. */
function fins(): Part {
  const { count, x, thickness, y, z } = solids.fins;
  const pitch = (x[1] - x[0]) / (count - 1);
  return {
    id: 'fins', lo: [x[0] - thickness / 2, y[0], z[0]], hi: [x[1] + thickness / 2, y[1], z[1]],
    distance(px, py, pz) {
      const i = Math.min(count - 1, Math.max(0, Math.round((px - x[0]) / pitch)));
      return both(both(Math.abs(px - x[0] - i * pitch) - thickness / 2, Math.abs(py - mid(y)) - halfOf(y)), Math.abs(pz - mid(z)) - halfOf(z));
    },
  };
}

/** Two mirrored volutes: thin walls around a hollow, open at the back, with a round inlet above and below. */
function volutes(): Part {
  const { y, x: outer, z, wall, axis, inlet } = solids.blower;
  const cy = mid(y), hy = halfOf(y), cornerRadius = 36;
  // The hollow runs on well past the outlet, so nothing closes it there.
  const zFront = z[1] - wall, zBack = z[0] - 80, xIn = wall / 2, xOut = outer - wall;
  return {
    id: 'fan_housing', lo: [-outer, y[0], z[0]], hi: [outer, y[1], z[1]],
    distance(px, py, pz) {
      const ax = Math.abs(px);
      const hollow = rect(ax - (xIn + xOut) / 2, pz - (zFront + zBack) / 2, (xOut - xIn) / 2, (zFront - zBack) / 2, cornerRadius);
      const back = z[0] - pz, h = Math.abs(py - cy);
      const side = both(both(Math.abs(hollow - wall / 2) - wall / 2, back), h - hy);
      const rho = Math.hypot(ax - axis[0], pz - axis[1]);
      const plate = both(both(Math.max(hollow - wall / 2, inlet - rho), back), Math.abs(h - hy + wall / 2) - wall / 2);
      return Math.min(side, plate);
    },
  };
}

/**
 * An impeller as a solid of revolution. The blades pass a point hundreds of times a second, so their
 * ring counts as solid; you can fly over it and look down into the eye.
 */
function impeller(sign: number): Part {
  const { y, axis, impeller: { radius, height, eye, hub } } = solids.blower;
  const cx = sign * axis[0], cy = mid(y);
  return {
    id: 'impeller', lo: [cx - radius, cy - height / 2, axis[1] - radius], hi: [cx + radius, cy + height / 2, axis[1] + radius],
    distance(px, py, pz) {
      const rho = Math.hypot(px - cx, pz - axis[1]), h = Math.abs(py - cy);
      const blades = both(Math.abs(rho - (eye + radius) / 2) - (radius - eye) / 2, h - height / 2);
      const core = both(rho - hub, h - height / 2 + 3);
      const disc = both(rho - radius, h - 0.5);
      return Math.min(blades, core, disc);
    },
  };
}

/** The desk, which drops away when the machine opens. */
const desk: Part = { id: 'desk', lo: [-EVERYWHERE, -EVERYWHERE, -EVERYWHERE], hi: [EVERYWHERE, 0, EVERYWHERE], distance: (_x, y) => y };

/**
 * The whole machine as one signed distance, following the cues that open it. Queries take plain
 * numbers in world millimetres: they run hundreds of times a frame.
 */
export class Machine {
  readonly groups: Group[] = [];
  /** the group that gave the last distance */
  nearest = 0;
  /** bounds of every group, three numbers each */
  private readonly lo: Float64Array;
  private readonly hi: Float64Array;
  /** how far a half-faded part has drawn back, millimetres per unit of absence */
  private retreat = 0;

  constructor() {
    this.put('desk', desk);
    this.put('housing', housing());
    this.put('base', cover());
    this.put('base', intake());
    this.put('fins', fins());
    this.put('fan_housing', volutes());
    this.put('impeller_l', impeller(-1));
    this.put('impeller_r', impeller(1));
    for (const s of solids.solids) this.put(s.node, solid(s));
    this.lo = new Float64Array(this.groups.flatMap(({ parts }) => [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.lo[i])))));
    this.hi = new Float64Array(this.groups.flatMap(({ parts }) => [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.hi[i])))));
  }

  private put(node: string, part: Part): void {
    let g = this.groups.find((q) => q.node === node);
    if (!g) this.groups.push(g = { node, parts: [], dx: 0, dy: 0, dz: 0, presence: 1 });
    g.parts.push(part);
  }

  /** Follow the story: how open the machine is, what has faded, and how small you are (millimetres). */
  sync(lift: number, lid: number, reveal: number, size: number): void {
    for (const g of this.groups) {
      const to = EXPLODE[g.node]?.to, k = to ? explodeAmount(g.node, lift) : 0;
      if (to) { g.dx = to[0] * k; g.dy = to[1] * k; g.dz = to[2] * k; }
      if (g.node === 'lid' || g.node === 'can_lids') g.presence = 1 - smoothstep(0.05, 0.5, lid);
      if (g.node === 'silicon_cpu' || g.node === 'silicon_gpu') g.presence = 1 - smoothstep(0.1, 0.6, reveal);
    }
    this.retreat = 3 * size;
  }

  /**
   * The part you are in or right next to, if it could sweep you away: then you travel with it, as if
   * the air around it came along. Returns its index, or -1.
   */
  vehicle(x: number, y: number, z: number, size: number): number {
    this.distance(x, y, z);
    const i = this.nearest, g = this.groups[i], to = EXPLODE[g.node]?.to;
    if (!to || Math.hypot(...to) < 6 * size) return -1;
    return outsideBox(x - g.dx, y - g.dy, z - g.dz, this.lo, this.hi, i * 3) < 1.5 * size ? i : -1;
  }

  /** Signed distance to the nearest solid. */
  distance(x: number, y: number, z: number): number {
    const { groups, lo, hi } = this;
    // Start with last time's winner: with a good first guess nearly everything else is skipped.
    const first = this.nearest;
    let best = this.group(first, x, y, z, Infinity);
    for (let i = 0; i < groups.length; i++) {
      if (i === first || groups[i].presence === 0) continue;
      const g = groups[i];
      if (outsideBox(x - g.dx, y - g.dy, z - g.dz, lo, hi, i * 3) >= best) continue;
      const d = this.group(i, x, y, z, best);
      if (d < best) {
        best = d;
        this.nearest = i;
      }
    }
    return best;
  }

  private group(i: number, x: number, y: number, z: number, limit: number): number {
    const g = this.groups[i];
    if (g.presence === 0) return Infinity;
    const lx = x - g.dx, ly = y - g.dy, lz = z - g.dz;
    const back = (1 - g.presence) * this.retreat;
    let best = limit;
    for (const p of g.parts) {
      if (g.parts.length > 1 && outsideBox(lx, ly, lz, p.lo, p.hi) >= best) continue;
      best = Math.min(best, p.distance(lx, ly, lz) + back);
    }
    return best;
  }
}
