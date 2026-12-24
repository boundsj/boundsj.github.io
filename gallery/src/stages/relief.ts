import type * as THREE from 'three/webgpu';
import floorplan from '../data/floorplan.json';
import { SOC_Z } from '../data/layout';

/** Millimetres per cell, and the corner of the grid. It spans both dies. */
const CELL = 0.008, X0 = -13.6, Z0 = -10, NX = 3136, NZ = 2560;
/** Heights are kept in bytes: this is zero, and this is one step. */
const BASE = SOC_Z.devices - 0.02, STEP = 0.0006;
/** Coarser copies of the grid, each holding the highest of four cells. */
const LEVELS = 7;
/** Cells looked at in each direction. More would be slower, not wrong. */
const REACH = 6;
/** Cosine of how far beside the middle of the picture something may lie and still be in view. */
const IN_VIEW = 0.8;

const DIES = Object.values(floorplan.dies);

/**
 * The roofs of both dies as something to fly over and between. The model is a city of boxes, so the
 * highest thing above each spot is all there is to know.
 */
export class Relief {
  /** The square opening above the wiring in millimetres: centre, half-size, ground. The wiring has walls of its own. */
  readonly hole = { x: 0, z: 0, half: 0, floor: 0 };
  private readonly levels: Uint8Array[] = Array.from({ length: LEVELS }, (_, l) => new Uint8Array((NX >> l) * (NZ >> l)));

  /** Take in a mesh whose faces that look up are level. matrix leads to millimetres from the chip's origin. */
  add(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
    const p = geometry.getAttribute('position'), index = geometry.getIndex()!, e = matrix.elements;
    const at = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      at[i * 3] = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]! - X0) / CELL;
      at[i * 3 + 1] = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]! - BASE) / STEP;
      at[i * 3 + 2] = (e[2]! * x + e[6]! * y + e[10]! * z + e[14]! - Z0) / CELL;
    }
    const grid = this.levels[0]!;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i) * 3, b = index.getX(i + 1) * 3, c = index.getX(i + 2) * 3;
      const ax = at[a]!, az = at[a + 2]!, bx = at[b]!, bz = at[b + 2]!, cx = at[c]!, cz = at[c + 2]!;
      // Faces that look up have a clockwise outline when seen from above.
      if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) <= 1e-4) continue;
      const top = Math.min(255, Math.ceil(Math.max(at[a + 1]!, at[b + 1]!, at[c + 1]!)));
      const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), i1 = Math.min(NX - 1, Math.floor(Math.max(ax, bx, cx)));
      const k0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), k1 = Math.min(NZ - 1, Math.floor(Math.max(az, bz, cz)));
      for (let k = k0; k <= k1; k++) for (let j = k * NX + i0, end = k * NX + i1; j <= end; j++) if (grid[j]! < top) grid[j] = top;
    }
  }

  /** Call once after the last add. */
  finish(): void {
    for (let l = 1; l < LEVELS; l++) {
      const fine = this.levels[l - 1]!, coarse = this.levels[l]!, nx = NX >> l, nz = NZ >> l;
      for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
        const f = k * 4 * nx + i * 2;
        coarse[k * nx + i] = Math.max(fine[f]!, fine[f + 1]!, fine[f + nx * 2]!, fine[f + nx * 2 + 1]!);
      }
    }
  }

  /** The roof under a spot, millimetres above the chip's origin; 0 beside the dies. */
  at(x: number, z: number): number {
    const i = Math.floor((x - X0) / CELL), k = Math.floor((z - Z0) / CELL);
    const byte = i < 0 || k < 0 || i >= NX || k >= NZ ? 0 : this.levels[0]![k * NX + i]!;
    return byte ? BASE + byte * STEP : 0;
  }

  /**
   * The nearest spot to the one the eye looks at whose roof is level for `half` millimetres to every
   * side, with nothing in between, as [x, height, z]. One in the picture is better than a nearer one
   * beside it. Null if there is none within `far`.
   */
  level(x: number, z: number, half: number, far: number, eye: readonly [number, number, number]): [number, number, number] | null {
    const grid = this.levels[0]!, n = Math.ceil((2 * half) / CELL), reach = Math.ceil(far / CELL), side = 2 * reach + n;
    const u = (x - X0) / CELL, w = (z - Z0) / CELL, i0 = Math.floor(u) - (side >> 1), k0 = Math.floor(w) - (side >> 1);
    const [ex, ey, ez] = eye, ax = x - ex, ay = this.at(x, z) - ey, az = z - ez, a = Math.hypot(ax, ay, az);
    // The best one in the picture, and the best one beside it.
    const nearest = [reach, reach], found: ([number, number, number] | null)[] = [null, null];
    // For every cell, the side of the largest level square that ends in it.
    let above = new Uint16Array(side), row = new Uint16Array(side);
    for (let k = Math.max(0, k0); k < Math.min(NZ, k0 + side); k++) {
      row.fill(0);
      for (let i = Math.max(1, i0); i < Math.min(NX, i0 + side); i++) {
        const c = k * NX + i, v = grid[c]!, j = i - i0;
        if (!v) continue;
        const same = j > 0 && k > 0 && Math.abs(v - grid[c - 1]!) < 2 && Math.abs(v - grid[c - NX]!) < 2 && Math.abs(v - grid[c - NX - 1]!) < 2;
        row[j] = same ? 1 + Math.min(row[j - 1]!, above[j]!, above[j - 1]!) : 1;
        if (row[j]! < n) continue;
        const ci = i + 1 - n / 2, ck = k + 1 - n / 2, off = Math.hypot(ci - u, ck - w);
        if (off >= nearest[0]!) continue;
        const spot: [number, number, number] = [X0 + ci * CELL, BASE + v * STEP, Z0 + ck * CELL];
        const sx = spot[0] - ex, sy = spot[1] - ey, sz = spot[2] - ez;
        const beside = ax * sx + ay * sy + az * sz < IN_VIEW * a * Math.hypot(sx, sy, sz) ? 1 : 0;
        if (off >= nearest[beside]! || !this.sees(eye, spot)) continue;
        nearest[beside] = off;
        found[beside] = spot;
      }
      [above, row] = [row, above];
    }
    return found[0] ?? found[1]!;
  }

  /** Whether no roof rises into the line from a point in the air to one on a roof. */
  private sees([ex, ey, ez]: readonly [number, number, number], [x, y, z]: readonly [number, number, number]): boolean {
    const steps = Math.ceil(Math.max(Math.abs(ex - x), Math.abs(ez - z)) / CELL);
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      if (this.at(x + (ex - x) * f, z + (ez - z) * f) > y + (ey - y) * f + STEP) return false;
    }
    return true;
  }

  /**
   * Distance to the nearest roof or wall in millimetres, from a point in millimetres around the
   * chip's origin. Never too long; short by at most a sixth. Infinity beside the dies.
   */
  distance(x: number, y: number, z: number): number {
    let aside = Infinity;
    for (const d of DIES) aside = Math.min(aside, Math.hypot(Math.max(0, d.x[0]! - x, x - d.x[1]!), Math.max(0, d.z[0]! - z, z - d.z[1]!)));
    if (aside > 0) return Math.hypot(aside, Math.max(0, y - BASE - 255 * STEP));
    const { hole } = this, byte = this.levels[0]![Math.floor((z - Z0) / CELL) * NX + Math.floor((x - X0) / CELL)]!;
    const over = y - (Math.max(Math.abs(x - hole.x), Math.abs(z - hole.z)) < hole.half ? hole.floor : BASE + byte * STEP);
    if (over <= 0) return over;
    const l = Math.min(LEVELS - 1, Math.max(0, Math.ceil(Math.log2(over / (REACH * CELL)))));
    const cell = CELL * 2 ** l, grid = this.levels[l]!, nx = NX >> l, nz = NZ >> l;
    // cells that lie wholly in the opening
    const hi0 = Math.ceil((hole.x - hole.half - X0) / cell), hi1 = Math.floor((hole.x + hole.half - X0) / cell);
    const hk0 = Math.ceil((hole.z - hole.half - Z0) / cell), hk1 = Math.floor((hole.z + hole.half - Z0) / cell);
    const u = (x - X0) / cell, w = (z - Z0) / cell, i0 = Math.floor(u), k0 = Math.floor(w);
    let best = over;
    for (let k = Math.max(0, k0 - REACH); k <= Math.min(nz - 1, k0 + REACH); k++) {
      const dz = Math.max(0, k - w, w - k - 1) * cell;
      if (dz >= best) continue;
      for (let i = Math.max(0, i0 - REACH); i <= Math.min(nx - 1, i0 + REACH); i++) {
        const dx = Math.max(0, i - u, u - i - 1) * cell;
        if (dx >= best) continue;
        const open = i >= hi0 && i < hi1 && k >= hk0 && k < hk1;
        best = Math.min(best, Math.hypot(dx, dz, Math.max(0, y - (open ? hole.floor : BASE + grid[k * nx + i]! * STEP))));
      }
    }
    // Whatever lies further than the window is at least this far away.
    return Math.min(best, REACH * cell);
  }
}
