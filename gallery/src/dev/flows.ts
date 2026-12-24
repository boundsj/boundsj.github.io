import '../ui/base.css';
import * as THREE from 'three/webgpu';
import { App } from '../core/app';
import type { QualityId } from '../core/quality';
import { Stage } from '../core/stage';
import { FRAMES, SOC_ORIGIN } from '../data/layout';
import plan from '../data/floorplan.json';
import solids from '../data/solids.json';
import type { Effect } from '../render/stack';
import { loadStages } from '../stages';
import { PulseStage } from '../sim/pulses';
import { Workloads } from '../sim/workloads';
import { ZeroCopy } from '../sim/zerocopy';
import { type Course, courses } from '../sim/routes';
import type { DieStage } from '../stages/die';

/** Plain dark blocks in place of the finished models: enough to judge light and movement against. */
class BlockStage extends Stage {
  readonly id = 'blocks';
  readonly frame = 'die' as const;
  readonly presenceRange = [0, 0, 20, 60] as const;

  constructor(private readonly show: ReadonlySet<string>) {
    super();
  }

  async load(): Promise<void> {
    const roofs = solids.die.roof as Record<string, number>;
    const die: THREE.Box3[] = [], rest: THREE.Box3[] = [];
    const box = (to: THREE.Box3[], x: number[], y: number[], z: number[]): void => {
      to.push(new THREE.Box3(new THREE.Vector3(x[0], y[0], z[0]).multiplyScalar(10), new THREE.Vector3(x[1], y[1], z[1]).multiplyScalar(10)));
    };
    for (const b of plan.blocks) {
      box(die, [b.x[0]! + 0.004, b.x[1]! - 0.004], [0.12, 0.12 + (roofs[b.kind] ?? 0.05)], [b.z[0]! + 0.004, b.z[1]! - 0.004]);
    }
    for (const d of Object.values(solids.die.dies)) box(die, d.x, [0.1, 0.124], d.z);
    for (const s of solids.solids) {
      if (!this.show.has(s.node)) continue;
      const [cx, cy, cz] = s.c as [number, number, number], [w, h, d] = s.s as [number, number, number], o = SOC_ORIGIN;
      box(rest, [cx - w / 2 - o.x * 1e3, cx + w / 2 - o.x * 1e3], [cy - h / 2 - o.y * 1e3, cy + h / 2 - o.y * 1e3], [cz - d / 2 - o.z * 1e3, cz + d / 2 - o.z * 1e3]);
    }
    this.root.add(this.blocks(die, 0x565b66, 0.9, 0.34), this.blocks(rest, 0x101114, 0, 0.5));
    const key = new THREE.DirectionalLight(0xfff2e4, 0.7);
    key.position.set(300, 420, 260);
    this.root.add(key);
  }

  private blocks(boxes: THREE.Box3[], color: number, metalness: number, roughness: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardNodeMaterial({ color, metalness, roughness }), boxes.length);
    const m = new THREE.Matrix4();
    boxes.forEach((b, i) => {
      const size = b.getSize(new THREE.Vector3());
      mesh.setMatrixAt(i, m.makeScale(size.x, size.y, size.z).setPosition(b.getCenter(new THREE.Vector3())));
    });
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Height of whatever carries a route at a point of the package, mm above SOC_ORIGIN. */
function groundAt(die: DieStage, x: number, z: number): number {
  const { x: w, z: d } = plan.interposer;
  if (x > w[0]! && x < w[1]! && z > d[0]! && z < d[1]!) return Math.max(die.heights.at(x, z), 0.12);
  const far = Math.abs(z);
  if (far > 10.6 && far < 11.95 && x > -15 && x < 11.25) return 0.215; // rows of small capacitors
  if (far > 13.29 && Math.abs(x) < 14.95) return 0.24; // into the face of a memory package
  return 0.02;
}

/** Lays a course over the finished model: level runs, joined by upright steps. */
function drape(die: DieStage, c: Course): number[][] {
  const STEP = 0.02, out: number[][] = [];
  const clear = 0.008 + (c.over ?? 0);
  c.points.slice(1).forEach(([bx, bz], i) => {
    const [ax, az] = c.points[i]!, n = Math.max(2, Math.round(Math.hypot(bx - ax, bz - az) / STEP));
    const dx = (bx - ax) / n, dz = (bz - az) / n, l = Math.hypot(dx, dz);
    let y: number[] = [];
    for (let k = 0; k <= n; k++) {
      let top = 0;
      for (const u of [-0.45, -0.2, 0, 0.2, 0.45]) top = Math.max(top, groundAt(die, ax + dx * k - (dz / l) * u * c.width, az + dz * k + (dx / l) * u * c.width));
      y.push(top);
    }
    // stay up over gaps that are too short to be worth the way down
    const reach = (a: number[], r: number, pick: (...v: number[]) => number): number[] => a.map((_, k) => pick(...a.slice(Math.max(0, k - r), k + r + 1)));
    y = reach(reach(y, 9, Math.max), 7, Math.min);
    // a run keeps the height of its highest point; small differences are not worth a step
    const runs: { from: number; to: number; y: number }[] = [];
    for (let k = 0; k <= n; k++) {
      const last = runs[runs.length - 1];
      if (last && Math.abs(last.y - y[k]!) < 0.02) { last.to = k; last.y = Math.max(last.y, y[k]!); } else runs.push({ from: k, to: k, y: y[k]! });
    }
    runs.forEach((r, j) => {
      const at = (k: number): number[] => [ax + dx * k, r.y + clear, az + dz * k];
      // the lower side of a step gives way, so the climb is a slope of 45 degrees where there is room
      const before = runs[j - 1], after = runs[j + 1], room = (r.to - r.from) * 0.4;
      const a = before ? r.from - 0.5 + Math.min(room, Math.max(0, before.y - r.y) / l) : 0;
      const b = after ? r.to + 0.5 - Math.min(room, Math.max(0, after.y - r.y) / l) : n;
      out.push(at(a), at(b));
    });
  });
  // Corners: where two legs meet at different heights the step stands on the corner.
  return out.filter((p, i) => !i || Math.hypot(...p.map((v, k) => v - out[i - 1]![k]!)) > 0.004).map((p) => p.map((v) => +v.toFixed(4)));
}

const params = new URLSearchParams(location.search);
const app = new App({
  canvas: document.querySelector<HTMLCanvasElement>('#view')!,
  quality: (params.get('quality') as QualityId | null) ?? 'ultra',
  off: new Set((params.get('off') ?? '').split(',').filter(Boolean) as Effect[]),
  forceWebGL: params.has('webgl'),
});
const die = new PulseStage('die'), board = new PulseStage('board');
// ?only=studio,machine,board,die shows the finished models instead of the blocks
const only = params.get('only');
const scenery = only ? await loadStages(only) : [new BlockStage(new Set(['substrate', 'interposer', 'dram_1', 'dram_2', 'dram_3', 'dram_4', 'package_caps', 'pcb']))];
await app.init([...scenery, die, board, new ZeroCopy()]);
if (only) for (const cue of ['lift', 'lid', 'reveal']) app.cues.set(cue, 1);
// ?rate=0.6 runs every route alike, ?run=llm one of the jobs; without either the machine rests
const work = new Workloads(die, board), rate = params.get('rate');
if (rate) for (const stage of [die, board]) stage.setFlows(stage.routes.map((r) => ({ route: r.id, rate: Number(rate) })));
else app.systems.push(work);
work.run(params.get('run'));
window.addEventListener('resize', () => app.resize());

if (params.has('bake')) {
  const model = scenery.find((s) => s.id === 'die') as DieStage;
  const text = '{\n' + courses().map((c) => JSON.stringify(c.id) + ':' + JSON.stringify(drape(model, c))).join(',\n') + '\n}\n';
  document.body.append(Object.assign(document.createElement('pre'), { id: 'ground', textContent: text }));
}
if (params.has('harness')) {
  const { Harness } = await import('./harness');
  Object.assign(window, { __mst: { app, harness: new Harness(app), die, board, work } });
} else {
  app.systems.push({ update: (dt) => orbit(dt) });
  app.start();
}
document.documentElement.dataset.ready = 'true';

/** A slow turn around the chip, for looking at the page without the harness. */
let angle = 0.6;
function orbit(dt: number): void {
  const t = app.universe.traveller, distance = Number(params.get('distance') ?? 30) * 1e-3;
  angle += dt * 0.05;
  const local = new THREE.Vector3(Math.sin(angle), 0.75, Math.cos(angle)).normalize().multiplyScalar(distance);
  FRAMES.board.toAbs(new THREE.Vector3(), t.pos).add(local);
  t.quat.setFromRotationMatrix(new THREE.Matrix4().lookAt(local, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
  t.size = distance * 0.4;
  app.look.focus = distance;
}
