import * as THREE from 'three/webgpu';
import type { Cues } from '../core/cues';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { type N, T } from '../render/tsl';
import { blendEmissive, busColor, hueOf, Streaks } from './streaks';

const {
  Fn, If, abs, clamp, exp, float, floor, fract, fwidth, hash, instanceIndex, max, min, mix, mod, positionGeometry, select, smoothstep, step, uint,
  uniform, varying, vec2, vec3, vec4,
} = T;

/** The block of bytes: columns, rows, spacing in mm, and where its middle lies on the front left memory package. */
const COLS = 12, ROWS = 8, PITCH = 0.7, CELL = 0.56;
const AT = { x: -6.4, y: 0.93, z: 17.6 };
/** from there to the same place on the package beside it, where a second copy would have to go */
const NEXT_DOOR = 16.4;
const CELLS = COLS * ROWS;
/** bolts of light for one byte, one way */
const BOLTS = 5;
/** One round, in parts of itself: the CPU writes, then the GPU reads. */
const WRITE = [0.17, 0.3] as const, READ = [0.52, 0.27] as const, FLIGHT = 0.14;
/** when the ghost of a copy leaves, arrives and is gone */
const GHOST = [0.6, 0.8, 0.86, 0.98] as const;
/** seconds for a round once the demonstration keeps running by itself, and the least it takes the first time */
const ROUND = 6, HURRY = 4;

/**
 * One block of data in shared memory. Light from the CPU sets it, byte by byte; light then leaves the
 * very same bytes for the GPU, and they stay where they are. A pale outline shows the second copy
 * that separate graphics memory would need, and dissolves.
 *
 * The cue `zerocopy` tells the story from 0 to 1 and keeps it going while it stays at 1; when it
 * falls, everything fades.
 */
export class ZeroCopy extends Stage {
  readonly id = 'zerocopy';
  readonly frame = 'board' as const;
  readonly presenceRange = [1e-3, 2e-3, 0.12, 0.3] as const;
  private cues!: Cues;
  private ctx!: StageContext;
  private streaks: Streaks | null = null;
  private simulate: N;
  /** rounds played: the whole part counts them, the fraction is the place in the story */
  private played = 0;
  private shown = 0;
  private readonly uPlayed: N = uniform(0);
  private readonly uShow: N = uniform(0);

  async load(ctx: StageContext): Promise<void> {
    this.ctx = ctx;
    this.cues = ctx.cues;
    this.root.add(this.bytes(false), this.bytes(true));
    if ((ctx.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) this.bolts();
  }

  /** place in the story, 0..1 */
  private get at(): N {
    return fract(this.uPlayed);
  }

  /** Reading order with a little disorder, 0..1. */
  private turn(cell: N): N {
    return cell.add(hash(uint(cell).add(91)).mul(5)).div(CELLS + 5);
  }

  private bytes(ghost: boolean): THREE.InstancedMesh {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }) as THREE.MeshBasicNodeMaterial & { emissiveNode: N };
    m.name = ghost ? 'copy' : 'bytes';
    const cell = float(instanceIndex), turn = this.turn(cell), at = this.at, first = step(this.uPlayed, 1);
    if (ghost) {
      // leaves one after the other, as a copy does
      const go = smoothstep(0, 1, clamp(at.sub(GHOST[0]).sub(turn.mul(0.08)).div(GHOST[1] - GHOST[0] - 0.08), 0, 1));
      m.positionNode = T.positionLocal.add(vec3(go.mul(NEXT_DOOR), go.mul(go.oneMinus()).mul(6).add(smoothstep(GHOST[2], GHOST[3], at).mul(0.8)), 0));
    }
    m.colorNode = vec4(0, 0, 0, 1);
    const id = varying(cell, ghost ? 'vCopy' : 'vByte').setInterpolation(THREE.InterpolationSamplingType.FLAT);
    const place = varying(positionGeometry.xz, ghost ? 'vCopyAt' : 'vByteAt');
    m.emissiveNode = Fn(() => {
      const p = place.div(CELL).toVar(), edge = fwidth(p.x).max(fwidth(p.y)).max(0.004);
      const away = max(abs(p.x), abs(p.y));
      const rim = smoothstep(float(0.5).sub(edge.mul(2.2)), float(0.5).sub(edge.mul(1.2)), away).mul(smoothstep(0.5, float(0.5).sub(edge), away));
      // eight bits, two rows of four; the pattern belongs to the byte, so a copy carries the same one
      const q = p.add(0.42).div(0.84).mul(vec2(4, 2)), bit = floor(q).clamp(vec2(0), vec2(3, 1));
      const d = abs(fract(q).sub(0.5)), soft = edge.mul(5);
      const dot = smoothstep(float(0.3).add(soft), float(0.3).sub(soft), max(d.x, d.y.mul(0.62).add(0.08))).mul(step(away, 0.42));
      const one = step(0.42, hash(uint(id.mul(8).add(bit.x).add(bit.y.mul(4))).add(4001)));
      const pattern = dot.mul(one.mul(0.92).add(0.08));
      const order = this.turn(id);
      if (ghost) {
        const seen = smoothstep(GHOST[0], GHOST[0] + 0.03, at).mul(smoothstep(GHOST[2], GHOST[3], at.add(order.mul(0.03))).oneMinus()).mul(first);
        return vec3(0.75, 0.82, 0.95).mul(rim.mul(0.22).add(pattern.mul(0.10))).mul(seen).mul(this.uShow);
      }
      const written = at.sub(order.mul(WRITE[1]).add(WRITE[0])), read = at.sub(order.mul(READ[1]).add(READ[0]));
      const full = max(smoothstep(-0.004, 0.004, written), first.oneMinus());
      const flash = (t: N, fall: number): N => smoothstep(-0.006, 0.002, t).mul(exp(t.max(0).mul(-fall)));
      const w = flash(written, 26), r = flash(read, 15);
      const rest = busColor(float(hueOf('memory'))).mul(pattern.mul(0.8));
      const hot = busColor(float(hueOf('cpu'))).mul(w.mul(5)).add(busColor(float(hueOf('gpu'))).mul(r.mul(6)));
      const outline = busColor(float(hueOf('memory'))).mul(rim).mul(0.16).mul(smoothstep(0, 0.12, max(at, first.oneMinus())));
      return rest.mul(full).add(hot.mul(pattern.add(0.05)).mul(full)).add(outline.mul(w.add(r).mul(4).add(1))).mul(this.uShow);
    })();
    const plate = new THREE.PlaneGeometry(CELL, CELL).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(plate, m, CELLS);
    const o = new THREE.Matrix4();
    for (let i = 0; i < CELLS; i++) mesh.setMatrixAt(i, o.makeTranslation(AT.x + ((i % COLS) - (COLS - 1) / 2) * PITCH, AT.y, AT.z + (Math.floor(i / COLS) - (ROWS - 1) / 2) * PITCH));
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer) => blendEmissive(renderer as unknown as THREE.Renderer);
    return mesh;
  }

  /** The light between the block and the two dies: out of the CPU and in, out of the block and to the GPU. */
  private bolts(): void {
    const count = CELLS * BOLTS * 2;
    const streaks = (this.streaks = new Streaks({ max: count, minWidth: 1.4, maxWidth: 0.02, heat: 0.95 }));
    this.simulate = Fn(() => {
      const i = float(instanceIndex), reads = step(count / 2, i), n = mod(i, count / 2);
      const cell = floor(n.div(BOLTS)), k = mod(n, BOLTS), h = hash(uint(i).add(7)), h2 = hash(uint(i).add(70001));
      const turn = this.turn(cell), start = select(reads.greaterThan(0.5), turn.mul(READ[1]).add(READ[0]), turn.mul(WRITE[1]).add(WRITE[0] - FLIGHT));
      const u = this.at.sub(start).sub(k.mul(0.0088)).sub(h.mul(0.004)).div(FLIGHT).toVar();
      If(u.greaterThan(0).and(u.lessThan(1.1)), () => {
        const row = floor(cell.div(COLS)), col = mod(cell, COLS);
        const x = col.sub((COLS - 1) / 2).mul(PITCH).add(AT.x).add(h.sub(0.5).mul(0.3)), z = row.sub((ROWS - 1) / 2).mul(PITCH).add(AT.z);
        // Every byte has a lane of its own: across the gap for the CPU, straight in for the GPU.
        const lane = col.mul(0.13).add(h2.mul(0.05)), top = AT.y + 0.07;
        const from = select(reads.greaterThan(0.5), x, float(3.4).add(col.mul(0.34)));
        const y = float(0.3).add(k.mul(0.024));
        const points = [vec3(from, y, 9.95), vec3(from, y, lane.add(10.9)), vec3(x, y, lane.add(10.9)), vec3(x, y, 13.18), vec3(x, top, 13.18), vec3(x, top, z)];
        const legs = points.slice(1).map((p, j) => abs(p.x.sub(points[j]!.x)).add(abs(p.y.sub(points[j]!.y))).add(abs(p.z.sub(points[j]!.z))).toVar());
        const total = legs.reduce((a, b) => a.add(b)).toVar();
        const along = (s: N): N => {
          const p = points[0]!.toVar(), left = s.toVar();
          legs.forEach((l, j) => {
            p.assign(select(left.greaterThan(0), mix(points[j]!, points[j + 1]!, clamp(left.div(max(l, 1e-4)), 0, 1)), p));
            left.subAssign(l);
          });
          return p;
        };
        const place = (d: N): N => along(select(reads.greaterThan(0.5), total.sub(d), d));
        const head = u.mul(total), tail = max(head.sub(h2.mul(0.6).add(0.9)), 0);
        const ends = smoothstep(0, 0.06, u).mul(smoothstep(1.1, 0.98, u));
        const hue = select(reads.greaterThan(0.5), float(hueOf('gpu')), float(hueOf('cpu')));
        streaks.emit(place(min(head, total)), place(min(tail, total)), h.mul(0.02).add(0.03), ends.mul(h2.mul(1.1).add(0.9)), hue);
      });
    })().compute(count).setName('zero copy');
    this.root.add(streaks.object);
  }

  override update(t: StageTick): void {
    const value = this.cues.get('zerocopy');
    this.root.visible = value > 2e-3 && this.cues.get('lid') > 0.02;
    if (!this.root.visible) {
      this.played = this.shown = 0;
      return;
    }
    // A cue approaches its target ever more slowly; undo that, so the story runs at an even pace.
    const falling = this.cues.target('zerocopy') < value;
    const before = this.played;
    if (!falling) {
      const told = -Math.log(Math.max(1e-4, 1 - value)) / 4.6;
      this.played = this.played >= 0.999 ? this.played + t.dt / ROUND : Math.max(this.played, Math.min(told, this.played + t.dt / HURRY));
      this.shown = Math.min(1, this.shown + t.dt * 2, value * 12);
    } else this.shown = Math.min(this.shown, value * value);
    this.uShow.value = this.shown * t.presence;
    this.uPlayed.value = this.played;

    const { streaks } = this;
    if (!streaks) return;
    streaks.object.visible = this.uShow.value > 0.01;
    if (!streaks.object.visible) return;
    streaks.uGain.value = this.uShow.value;
    streaks.uStep.value = ((this.played - before) / FLIGHT) * 12;
    streaks.aim(this.ctx.camera, this.root.matrixWorld);
    this.ctx.renderer.compute([streaks.reset, this.simulate]);
  }
}
