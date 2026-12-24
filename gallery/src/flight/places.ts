import { Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import { explodeAmount, EXPLODE } from '../data/explode';
import floorplan from '../data/floorplan.json';
import { CHASSIS, FRAMES, MM, SOC_ORIGIN, SOC_Z } from '../data/layout';
import solids from '../data/solids.json';
import { DEVICE, METALS, PADS } from '../data/wiring';

/** Blocks of the chip in words short enough for the altimeter. Numbered where there are several alike. */
const BLOCKS: Readonly<Record<string, string>> = {
  cpuSuper: 'Super core #', cpuPerf: 'Performance core #', l2: 'Level 2 cache', l2ctl: 'Level 2 cache control', sme: 'Matrix unit',
  ane: 'Neural Engine', aneMem: 'Neural Engine memory', aneFront: 'Neural Engine front end', isp: 'Image signal processor',
  display: 'Display engine', phy: 'Interface circuits', io: 'PCI Express', ssd: 'SSD controller', tb: 'Thunderbolt controller #',
  sep: 'Secure Enclave', dsp: 'Always-on processor', unknown: 'Unidentified block', gpu: 'GPU core #', gpuL2: 'GPU cache',
  hub: 'GPU front end', slc: 'System cache, slice #', ddr: 'Memory interface', media: 'Media engine', d2d: 'Link between the dies',
  d2dUltra: 'Second die link',
};
const nameOf = (b: { kind: string; id: string }): string => (BLOCKS[b.kind] ?? b.kind).replace('#', b.id.split('_').at(-1)!);

/** Seconds between looks. Names that change more often than this flicker along every border. */
const PAUSE = 0.2;
/** How far off a block may be and still give its name to the street beside it, mm. */
const STREET = 0.12;
/** Underside of the copper block, and underside and top of the heat pipes in it, mm above the desk. Only the voyage gets in there. */
const COPPER = 40.4, PIPES = [44.7, 47.2] as const;

const within = (v: number, [a, b]: readonly number[], slack = 0): boolean => v > a! - slack && v < b! + slack;

/** Says where you are, or what you are looking at from close by. */
export class Places {
  private here = 'Mac Studio';
  private wait = 0;
  private readonly ahead = new Vector3();
  /** your position, and the point in focus, in millimetres from the desk's origin */
  private readonly at = new Vector3();
  private readonly seen = new Vector3();

  update(dt: number, app: App): string {
    if ((this.wait -= dt) > 0) return this.here;
    this.wait = PAUSE;
    const { pos, quat, size } = app.universe.traveller, { cues } = app;
    this.ahead.set(0, 0, -1).applyQuaternion(quat);
    this.at.copy(pos).divideScalar(MM);
    this.seen.copy(pos).addScaledVector(this.ahead, Math.min(app.look.focus, 12 * size)).divideScalar(MM);
    this.here = this.copper(size, cues.get('lift')) || (cues.get('reveal') > 0.4 && (this.wiring(pos, size) ?? this.die(size))) || this.chip(size, cues.get('lid')) || this.machine(size, cues.get('lift'));
    return this.here;
  }

  /** Inside the metal above the chip. */
  private copper(size: number, lift: number): string | null {
    const { x, y, z } = this.at;
    if (size > 2 * MM || lift > 0.05 || Math.abs(x) > 12 || Math.abs(z) > 14 || !within(y, [COPPER, PIPES[1]])) return null;
    return y < PIPES[0] ? 'Copper block' : 'Heat pipe';
  }

  /** Between the metal layers: by height above the transistors. */
  private wiring(pos: Vector3, size: number): string | null {
    const o = FRAMES.micro.origin, h = (pos.y - o.y) * 1e9;
    if (size > 2.5e-5 || pos.distanceTo(o) > 1e-4) return null;
    if (h > PADS.top + 3000) return 'Copper wiring';
    if (h < DEVICE.gateTop * 1.2) return size < 1.2e-8 ? 'Silicon crystal' : size < 1.2e-7 ? 'Transistor fins' : 'Transistors';
    for (const m of METALS) if (h < m.z0 + m.t + m.via.t) return `Metal layer ${m.index}`;
    return 'Bond pads';
  }

  /** Over the circuitry: the block in front of you, or the nearest one from the street. */
  private die(size: number): string | null {
    if (size > 4 * MM) return null;
    const x = this.seen.x - SOC_ORIGIN.x / MM, y = this.seen.y - SOC_ORIGIN.y / MM, z = this.seen.z - SOC_ORIGIN.z / MM;
    if (y > SOC_Z.devices + 1.5 || y < -0.5) return null;
    let best: string | null = null, nearest = STREET;
    for (const b of floorplan.blocks) {
      const d = Math.hypot(Math.max(b.x[0]! - x, 0, x - b.x[1]!), Math.max(b.z[0]! - z, 0, z - b.z[1]!));
      if (d >= nearest) continue;
      nearest = d;
      best = nameOf(b);
      if (d === 0) break;
    }
    if (best) return best;
    for (const [id, die] of Object.entries(floorplan.dies)) if (within(x, die.x) && within(z, die.z)) return id === 'gpu' ? 'GPU die' : 'CPU die';
    return null;
  }

  private chip(size: number, lid: number): string | null {
    const { x, y } = this.seen, z = this.seen.z - SOC_ORIGIN.z / MM, h = y - SOC_ORIGIN.y / MM;
    if (size > 45 * MM || Math.abs(x) > 19.2 || Math.abs(z) > 29.7 || !within(h, [SOC_Z.boardTop, SOC_Z.lidTop], 1.5)) return null;
    if (lid < 0.4) return 'M5 Max';
    const package_ = floorplan.dram.find((d) => within(x, d.x) && within(z, d.z));
    if (package_) return `Memory package ${package_.id.split('_')[1]}`;
    for (const [id, die] of Object.entries(floorplan.dies)) if (size < 12 * MM && within(x, die.x) && within(z, die.z)) return id === 'gpu' ? 'GPU die' : 'CPU die';
    return 'M5 Max';
  }

  private machine(size: number, lift: number): string {
    const { x, z } = this.at, raised = (node: string): number => EXPLODE[node]!.to[1] * explodeAmount(node, lift);
    const { fins, blower } = solids;
    const cooling = this.at.y - raised('fins'), supply = this.at.y - raised('psu');
    if (within(x, fins.x, 1) && within(cooling, fins.y) && within(z, fins.z)) return size < 2 * MM ? 'Between two fins' : 'Fin stack';
    if (Math.abs(x) < blower.x && within(cooling, blower.y) && within(z, blower.z)) return x < 0 ? 'Left blower' : 'Right blower';
    const half = CHASSIS.width / 2 / MM, outside = Math.max(Math.abs(x), Math.abs(z)) > half - 3 || this.at.y > CHASSIS.height / MM;
    if (lift < 0.05) {
      if (within(z, [-half, -86]) && within(this.at.y, [42, 91])) return z < 3 - half ? 'Rear grille' : 'Behind the grille';
      if (outside) return this.around(size, half);
      if (this.at.y < 9) return Math.hypot(x, z) > 58 ? 'Intake ring' : 'Under the machine';
    }
    if (Math.hypot(x, z) < 78 && within(supply, [8, 33])) return 'Power supply';
    if (size < 60 * MM && Math.max(Math.abs(this.seen.x), Math.abs(this.seen.z)) < 88) {
      if (within(this.seen.y, [34, 47])) return 'Logic board';
      if (Math.hypot(this.seen.x, this.seen.z) < 78 && within(this.seen.y - raised('psu'), [8, 33])) return 'Power supply';
      if (within(this.seen.y - raised('fins'), [44, 92])) return 'Cooling module';
    }
    return lift < 0.05 ? 'Inside the enclosure' : 'Mac Studio, opened';
  }

  /** Outside the closed machine: which side you are on. */
  private around(size: number, half: number): string {
    const { x, y, z } = this.at;
    if (size > 0.09) return 'Mac Studio';
    if (z < -half && -z > Math.abs(x)) return y > 42 ? 'Rear grille' : 'Rear ports';
    if (z > half && z > Math.abs(x)) return 'Front';
    return y > CHASSIS.height / MM ? 'Top' : y < 9 ? 'Intake ring' : 'Side';
  }
}
