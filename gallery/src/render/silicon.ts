import * as THREE from 'three/webgpu';
import { BUS } from '../data/palette';
import { RIM } from '../data/wiring';
import { awake, mist, waking } from './mist';
import { type N, T } from './tsl';

const {
  Fn, abs, attribute, cameraPosition, cameraWorldMatrix, clamp, dot, exp, float, floor, fract, fwidth, hash, int, max, mix, normalLocal, normalize,
  normalWorldGeometry, positionGeometry, positionWorld, pow, round, sign, sin, smoothstep, step, transformNormalToView, uint, uniform, uniformArray, vec2, vec3, vec4,
} = T;

/** Order of block kinds in the vertex colours of die.glb. See docs/architecture.md, section 4. */
export const KINDS = [
  'ground', 'cpuSuper', 'cpuPerf', 'l2', 'l2ctl', 'sme', 'ane', 'aneMem', 'aneFront', 'isp', 'display', 'phy', 'io', 'ssd', 'tb', 'sep', 'dsp',
  'unknown', 'gpu', 'gpuL2', 'hub', 'slc', 'ddr', 'media', 'd2d', 'd2dUltra', 'fabric',
] as const;
export type Kind = (typeof KINDS)[number];

/** Which load channel lights a kind of block, and in which bus colour. */
const LIT: Partial<Record<Kind, [cue: string, color: string, share: number]>> = {
  cpuSuper: ['cpuSuper', BUS.cpu.color, 1], cpuPerf: ['cpuPerf', BUS.cpu.color, 1], l2: ['cpuSuper', BUS.cpu.color, 0.5], l2ctl: ['cpuSuper', BUS.cpu.color, 0.6], sme: ['cpuSuper', BUS.cpu.color, 0.6],
  ane: ['ane', BUS.ane.color, 1], aneMem: ['ane', BUS.ane.color, 0.6], aneFront: ['ane', BUS.ane.color, 0.5], isp: ['media', BUS.media.color, 0.15],
  display: ['display', BUS.display.color, 0.6], ssd: ['ssd', BUS.ssd.color, 1], tb: ['tb', BUS.tb.color, 1], gpu: ['gpu', BUS.gpu.color, 1], gpuL2: ['gpu', BUS.gpu.color, 0.7], hub: ['gpu', BUS.gpu.color, 0.9],
  slc: ['slc', BUS.memory.color, 0.9], ddr: ['dram', BUS.memory.color, 1], media: ['media', BUS.media.color, 1], d2d: ['fabric', BUS.fabric.color, 1], fabric: ['fabric', BUS.fabric.color, 0.8],
};

/** Uniforms every silicon material shares. The die stage writes them. */
export const silicon = {
  time: uniform(0) as N,
  /** light from the room, for the gratings */
  room: uniform(0.45) as N,
  /** resting light of the circuitry */
  glow: uniform(0.4) as N,
  /** how far the reveal has travelled from the seam, mm; seam position in x, mm */
  front: uniform(1e3) as N,
  seam: uniform(1.92) as N,
  /** square opening for the wiring below: x, z, half size, mm */
  opening: uniform(new THREE.Vector3(0, 0, -1)) as N,
  loads: uniformArray(KINDS.map(() => 0), 'float') as N,
  colors: uniformArray(KINDS.map((k) => new THREE.Color(LIT[k]?.[1] ?? BUS.fabric.color)), 'color') as N,
};

/** Half the side of the opening when it is complete, mm. */
export const OPENING = RIM.half / 1000;

export function setLoads(get: (cue: string) => number): void {
  KINDS.forEach((k, i) => {
    const lit = LIT[k];
    silicon.loads.array[i] = lit ? get('load.' + lit[0]) * lit[2] : 0;
  });
}

const bump = (x: N, y: N): N => clamp(x.mul(x).oneMinus().sub(y), 0, 1);

/** Colour of a wavelength in nanometres, after Zucconi's fit of the visible spectrum. */
const spectrum: N = Fn(([nm]: [N]) => {
  const x = nm.sub(400).div(300);
  const a = bump(vec3(3.54585104, 2.93225262, 2.41593945).mul(vec3(x).sub(vec3(0.69549072, 0.49228336, 0.2769988))), vec3(0.02312639, 0.15225084, 0.52607955));
  const b = bump(vec3(3.9030714, 3.21182957, 3.96587128).mul(vec3(x).sub(vec3(0.11748627, 0.86755042, 0.6607786))), vec3(0.8489713, 0.88445281, 0.73949448));
  return a.add(b).mul(step(0, x)).mul(step(x, 1));
});

/** Physical lighting plus the light a grating sends on, so the colours follow the lamps and stop in shadow. */
class GratingModel extends THREE.PhysicalLightingModel {
  constructor(private readonly pitch: N, private readonly strength: N) {
    super();
  }

  override direct(input: N, builder: N): void {
    super.direct(input, builder);
    const toLight = cameraWorldMatrix.mul(vec4(input.lightDirection, 0)).xyz;
    const facing = dot(normalWorldGeometry, toLight).clamp().pow(0.5);
    input.reflectedLight.directSpecular.addAssign(input.lightColor.mul(diffraction(toLight, this.toEye, this.pitch)).mul(this.strength).mul(facing));
  }

  override indirect(builder: N): void {
    super.indirect(builder);
    // The room is lit by long strips; two of them stand in for all.
    const a = diffraction(vec3(0.1, 0.94, -0.33), this.toEye, this.pitch), b = diffraction(vec3(-0.72, 0.62, 0.3), this.toEye, this.pitch);
    builder.context.reflectedLight.indirectSpecular.addAssign(a.add(b).mul(this.strength).mul(builder.context.ambientOcclusion).mul(silicon.room));
  }

  private get toEye(): N {
    return normalize(cameraPosition.sub(positionWorld));
  }
}

class SiliconMaterial extends THREE.MeshPhysicalNodeMaterial {
  pitch: N = float(800);
  grating: N = float(0);
  override setupLightingModel(): THREE.PhysicalLightingModel {
    return new GratingModel(this.pitch, this.grating);
  }
}

/**
 * Light off a regular grid of cells. A grating of pitch d sends wavelength d·|sin i + sin o|/m
 * towards you, so the colour depends only on where the light and the eye are. This is what makes
 * memory on a real die shimmer, and it needs no texture.
 */
const diffraction: N = Fn(([toLight, toEye, nm]: [N, N, N]) => {
  const s = toLight.add(toEye).toVar();
  const order = (u: N): N => spectrum(u.mul(nm)).add(spectrum(u.mul(nm).div(2)).mul(0.6)).add(spectrum(u.mul(nm).div(3)).mul(0.35));
  // each family of lines only sends light on when the other axis is close to mirror-like
  const wx = exp(s.z.mul(s.z).mul(-5)), wz = exp(s.x.mul(s.x).mul(-5));
  return order(abs(s.x)).mul(wx).add(order(abs(s.z)).mul(wz));
});

const cellHash = (id: N, salt: number): N =>
  hash(uint(int(id.x)).mul(73856093).bitXor(uint(int(id.y)).mul(19349663)).add(uint(salt)));

interface Wires { metal: N; bend: N; seen: N }

/** One level of parallel wires, turned 90 degrees at random from cell to cell. q and its footprint d are in micrometres. */
function wires(q: N, cell: number, count: number, salt: number, d: N): Wires {
  const id = floor(q.div(cell));
  const h = cellHash(id, salt), turned = h.greaterThan(0.5);
  const across = turned.select(q.x, q.y), along = turned.select(q.y, q.x);
  const px = turned.select(d.x, d.y);
  const pitch = float(cell).div(float(count).add(floor(fract(h.mul(7.3)).mul(3)).mul(2)));
  const f = fract(across.div(pitch)).sub(0.5);
  const seen = smoothstep(0.6, 0.22, px.div(pitch));
  const soft = max(px.div(pitch), 0.05);
  // wires stop and start, so no line runs on for ever
  const lane = floor(across.div(pitch));
  const gap = smoothstep(0, 0.02, abs(fract(along.div(cell * 0.83).add(hash(uint(int(lane)).add(uint(salt * 31))))).sub(0.5)).sub(0.015));
  const metal = smoothstep(float(0.3).add(soft), float(0.3).sub(soft), abs(f)).mul(gap);
  const shoulder = smoothstep(0.12, 0.3, abs(f)).mul(smoothstep(0.44, 0.32, abs(f)));
  const tilt = sign(f).mul(shoulder).mul(seen);
  return { metal: mix(float(0.55), metal, seen), bend: turned.select(vec2(tilt, 0), vec2(0, tilt)), seen };
}

export type SiliconKey = 'die_ground' | 'die_block' | 'die_array' | 'die_metal';
interface Finish { gaps: string; metal: string; rough: number; grating: number }
const FINISH: Record<SiliconKey, Finish> = {
  die_ground: { gaps: '#030406', metal: '#101216', rough: 0.34, grating: 0.1 },
  die_block: { gaps: '#07090d', metal: '#343841', rough: 0.27, grating: 0.42 },
  die_array: { gaps: '#0a0c12', metal: '#3c404b', rough: 0.23, grating: 1 },
  die_metal: { gaps: '#1f130b', metal: '#a8703f', rough: 0.22, grating: 0.12 },
};

/** The circuitry as an architect's model in metal and glass: relief from the mesh, wiring from here. */
export function siliconMaterial(key: SiliconKey): THREE.MeshPhysicalNodeMaterial {
  const look = FINISH[key];
  const m = new SiliconMaterial();
  m.name = key;

  const tag: N = attribute('color', 'vec4');
  const kind: N = int(round(tag.r.mul(31)));
  const random: N = tag.b, lamp: N = tag.a;

  const um: N = positionGeometry.mul(1000);
  const step3: N = fwidth(um).toVar();
  const n: N = normalLocal;
  const roof: N = abs(n.y).greaterThan(0.5), sideways: N = abs(n.x).greaterThan(0.5);
  const wall: N = sideways.select(um.z, um.x);

  // Roofs carry routed wiring at three scales. Walls show the metal layers stacked behind the edge.
  const q: N = roof.select(um.xz, vec2(wall, um.y));
  const d: N = roof.select(step3.xz, vec2(sideways.select(step3.z, step3.x), step3.y));
  const a = wires(q, 58, 9, 1, d), b = wires(q.add(31), 9.5, 7, 2, d), c = wires(q.add(7), 1.7, 6, 3, d);
  const strata = fract(um.y.div(1.35)).sub(0.5), strataSeen = smoothstep(0.6, 0.22, step3.y.div(1.35));
  const layers = mix(float(0.55), smoothstep(0.36, 0.22, abs(strata)), strataSeen);
  const metal: N = roof.select(a.metal.mul(0.5).add(b.metal.mul(0.35)).add(c.metal.mul(0.25)), layers).clamp(0, 1).toVar();
  const bend: N = a.bend.mul(0.34).add(b.bend.mul(0.3)).add(c.bend.mul(0.24));
  const lost: N = a.seen.add(b.seen).add(c.seen).div(3).oneMinus();

  const tilt = roof.select(vec3(bend.x, 0, bend.y), vec3(0, sign(strata).mul(smoothstep(0.2, 0.36, abs(strata))).mul(strataSeen).mul(0.3), 0));
  m.normalNode = normalize(transformNormalToView(normalize(n.add(tilt))));

  const shade = mix(0.82, 1.18, random);
  m.colorNode = mix(vec3(...rgb(look.gaps)), vec3(...rgb(look.metal)), metal).mul(shade);
  m.metalnessNode = float(0.9);
  m.roughnessNode = float(look.rough).add(lost.mul(0.1)).add(random.sub(0.5).mul(0.06));

  // Optics: gratings on the roofs, with a slightly different pitch for every kind of block.
  m.pitch = float(640).add(fract(float(kind).mul(0.618)).mul(420)).add(random.mul(26));
  m.grating = metal.mul(roof.select(1, 0)).mul(look.grating * 0.2);

  // Activity: some parts wake and rest at random, wavefronts sweep diagonally across the rest.
  const { time, glow, front, seam, opening, loads, colors } = silicon;
  const beat = time.mul(mix(1.1, 2.6, random)).add(random.mul(41));
  const cell = floor(beat), wake = mix(hash(uint(int(cell.add(random.mul(977))))), hash(uint(int(cell.add(1).add(random.mul(977))))), smoothstep(0.2, 0.8, fract(beat)));
  const sweep = pow(sin(positionGeometry.x.add(positionGeometry.z).mul(17).sub(time.mul(5.2)).add(random.mul(0.8))).mul(0.5).add(0.5), 14);
  const load = loads.element(kind);
  const alive = glow.mul(0.16).add(load.mul(pow(wake, 3).mul(1.7).add(sweep.mul(2.6)).add(0.25)));
  const light = colors.element(kind).mul(lamp).mul(alive);
  // a little of it leaks up between the wires, which is what lights the canyons
  const leak = colors.element(kind).mul(metal.oneMinus()).mul(roof.select(1, 0.6)).mul(glow.mul(0.018).add(load.mul(sweep.mul(0.10).add(0.02))));

  // The edge of the reveal passes over the city as a line of warm light and leaves it glowing a little.
  const behind = front.sub(abs(positionGeometry.x.sub(seam)));
  const edge = vec3(1, 0.36, 0.16).mul(exp(behind.mul(behind).mul(-26)).mul(1.6)).mul(step(behind, 3)).mul(metal);
  // So does the edge of the opening while it grows.
  const beside = max(abs(positionGeometry.x.sub(opening.x)), abs(positionGeometry.z.sub(opening.y))).sub(opening.z);
  const lip = vec3(1, 0.42, 0.2).mul(exp(beside.mul(-700))).mul(step(0, opening.z)).mul(smoothstep(OPENING, OPENING * 0.5, opening.z).mul(1.6).add(0.1));
  const work = light.add(leak), here = positionGeometry.xz;
  // In the voyage the lights go on around you when you arrive.
  const woken = work.mul(awake(here)).add(colors.element(kind).mul(waking(here)).mul(metal.mul(0.8).add(0.2)).mul(0.9));
  m.emissiveNode = mist.on.greaterThan(0).select(woken, work).add(edge).add(lip);

  m.maskNode = beside.greaterThan(0);
  return m;
}

function rgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}
