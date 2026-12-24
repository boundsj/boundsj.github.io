import * as THREE from 'three/webgpu';
import { FRAMES } from '../data/layout';
import { DEVICE, LATTICE } from '../data/wiring';
import { smoothstep as smooth } from '../flight/sdf';
import { type Lamp, newLamp } from '../render/lamps';
import { type N, T } from '../render/tsl';
import { ball, cards, stick } from './balls';
import type { Cell } from './cell';
import type { VoyagePilot } from './pilot';
import { newSpot, type Route } from './route';

const { Fn, attribute, dot, exp, float, floor, fract, hash, length, min, mix, mod, sin, smoothstep, uniform, uniformArray, varying, vec3 } = T;

const NM = 1e-9;
/** Side of the silicon cell, metres, and where one of its corners is, nanometres from the foot of the transistor. */
const A = DEVICE.lattice * NM;
const CORNER = [0, 0, LATTICE.z - (Math.round(DEVICE.finWidth / DEVICE.lattice) / 2) * DEVICE.lattice] as const;
const BASIS = [[0, 0, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0], [0.25, 0.25, 0.25], [0.25, 0.75, 0.75], [0.75, 0.25, 0.75], [0.75, 0.75, 0.25]] as const;
const BONDS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as const;
/** Cells drawn in every direction, and the share of a cell that an atom and a bond are thick. */
const REACH = 9, ATOM = 0.112, BOND = 0.024;
/** Places of the way that the atoms keep clear of, their distance in body lengths, and how far they step aside. */
const PATH = 9, PACE = 0.7, CLEAR = 0.62;
/** Strangers that light up what is around them, and cells in every direction in which they are looked for. */
const SHINING = 5, SEARCH = 5, WARM = new THREE.Color('#ff8a33');

/** The same number from the same seed as the shader's hash(). */
function hashed(seed: number): number {
  const state = (Math.imul(seed, 747796405) + 2891336453) >>> 0, word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return (((word >>> 22) ^ word) >>> 0) / 2 ** 32;
}
/** One atom in this many hundred is not silicon. */
const STRANGE = 0.9965;

/** Two waves of light: which way each runs, in crests per 64 cells (after which the numbers of the cells begin again), and crests per second. */
const WAVES = [{ way: [2, 2, 1], pace: 0.23 }, { way: [-1, 1, 2], pace: 0.17 }] as const;

/** Nanometres from the cut face of the fin at which the crystal has closed around you. */
const OUTSIDE = 0.5, INSIDE = -1.5;

/**
 * The crystal without an end. Only what is near is ever drawn, in the same places as the atoms on the
 * cut face of the fin, and whatever stands in your way steps aside and closes again behind you.
 */
export class Crystal {
  readonly group = new THREE.Group();
  /** 0..1, how far you are inside */
  inside = 0;
  /** where each of the two waves is, seen from you: falls from 1 to 0, and at 0 its crest is here */
  readonly waves: [number, number] = [0, 0];
  /** the atoms close to you that are not silicon are lamps as well */
  readonly lamps: readonly Lamp[] = Array.from({ length: SHINING }, () => Object.assign(newLamp(), { cone: -2, core: 0.55, reach: 6, halo: 1.4 }));
  private readonly path = Array.from({ length: PATH }, () => new THREE.Vector4());
  private readonly table: N = uniformArray(this.path, 'vec4');
  private readonly spot = newSpot();
  private readonly v = new THREE.Vector3();
  private readonly shift = new THREE.Vector3();
  private readonly u = {
    /** a corner of the cell you are in, body lengths from the eye, its number, and the side of a cell */
    corner: uniform(new THREE.Vector3()), index: uniform(new THREE.Vector3()), side: uniform(1), reach: uniform(5), time: uniform(0), beat: uniform(0),
  };

  constructor(private readonly cell: Cell) {
    const cells: [number, number, number][] = [];
    for (let i = -REACH; i <= REACH; i++) for (let j = -REACH; j <= REACH; j++) for (let k = -REACH; k <= REACH; k++) if (Math.hypot(i, j, k) <= REACH + 0.3) cells.push([i, j, k]);
    const atoms: number[] = [], bonds: number[] = [];
    for (const c of cells) BASIS.forEach((b, n) => {
      const at = b.map((v, i) => v + c[i]!);
      atoms.push(...at, n);
      if (n < 4) for (const d of BONDS) bonds.push(...at, ...at.map((v, i) => v + d[i]! / 4));
    });
    this.group.add(this.spheres(new Float32Array(atoms)), this.sticks(new Float32Array(bonds)));
    this.group.visible = false;
  }

  /** Where an atom is once it has made way: body lengths from the eye. */
  private place(at: N): N {
    const { u, table } = this;
    return Fn(() => {
      const p = u.corner.add(at.mul(u.side)).toVar();
      const nearest = float(1e6).toVar(), away = vec3(0, 1, 0).toVar();
      for (let i = 0; i < PATH - 1; i++) {
        const a = table.element(i).xyz, b = table.element(i + 1).xyz, ab = b.sub(a), t = dot(p.sub(a), ab).div(dot(ab, ab)).clamp(0, 1);
        const off = p.sub(a.add(ab.mul(t))).toVar(), d = length(off).toVar();
        T.If(d.lessThan(nearest), () => { nearest.assign(d); away.assign(off.div(d.max(1e-4))); });
      }
      const step = float(CLEAR).mul(exp(nearest.mul(nearest).mul(-1.1)));
      // Nothing in here is ever quite still.
      const shake = sin(vec3(at.x, at.y, at.z).mul(vec3(37, 41, 43)).add(u.time.mul(vec3(9, 11, 10)))).mul(u.side.mul(0.012));
      return p.add(away.mul(step)).add(shake);
    })();
  }

  /** Atoms and bonds end in a ball around you, and shrink towards its edge. */
  private size(at: N): N {
    const far = length(this.u.corner.add(at.mul(this.u.side)));
    return smoothstep(this.u.reach, this.u.reach.mul(0.78), far);
  }

  /** One atom in a few hundred is not silicon. It lends the crystal an electron, and that makes it conduct. */
  private guest(at: N, n: N): N {
    const id = mod(floor(at.add(1e-3)).add(this.u.index), 64);
    return hash(id.x.add(id.y.mul(64)).add(id.z.mul(4096)).mul(8).add(n)).greaterThan(STRANGE).select(1, 0);
  }

  /** Light that runs through the crystal in even planes. */
  private wave(at: N): N {
    const { u } = this, whole = at.add(u.index), [a, b] = WAVES.map(({ way, pace }) => fract(dot(whole, vec3(...way)).div(64).sub(u.time.mul(pace)))) as [N, N];
    const front = (x: N): N => exp(x.mul(-17)).add(exp(x.oneMinus().mul(-70)));
    return front(a).add(front(b).mul(0.8)).mul(u.beat.mul(1.6).add(1));
  }

  private spheres(data: Float32Array): THREE.Mesh {
    const { u, cell } = this, g = cards(data.length / 4), eye = vec3(0);
    g.setAttribute('aAtom', new THREE.InstancedBufferAttribute(data, 4));
    const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.7, roughness: 0.2 }), atom = attribute('aAtom', 'vec4');
    m.name = 'crystal atoms';
    const guest: N = varying(this.guest(atom.xyz, atom.w)), glow: N = varying(this.wave(atom.xyz)), far: N = varying(length(u.corner.add(atom.xyz.mul(u.side))));
    const { at, normal } = ball(m, {
      centre: this.place(atom.xyz), radius: u.side.mul(ATOM).mul(this.size(atom.xyz)).mul(this.guest(atom.xyz, atom.w).mul(0.35).add(1)), eye,
      was: (p) => p.mul(cell.uZoom).add(cell.uShift),
    });
    m.colorNode = mix(vec3(0.34, 0.5, 0.72), vec3(1, 0.62, 0.2), guest);
    // Light sits in the rim of an atom rather than on its face, so it stays round while it glows.
    const facing = dot(normal, T.normalize(at.negate())).clamp(0, 1), rim = facing.oneMinus().pow(2.2), fade = exp(far.mul(-0.24));
    const cool = vec3(0.05, 0.22, 0.62).mul(rim).mul(0.5), lit = mix(vec3(0.04, 0.3, 1), vec3(0.45, 0.85, 1), rim).mul(glow).mul(rim.mul(1.8).add(0.25));
    m.emissiveNode = cool.add(lit).add(vec3(1, 0.45, 0.1).mul(guest).mul(sin(u.time.mul(3)).mul(0.25).add(1)).mul(facing.mul(3).add(1))).mul(fade);
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  private sticks(data: Float32Array): THREE.Mesh {
    const { u, cell } = this, g = cards(data.length / 6), flat = new THREE.InstancedInterleavedBuffer(data, 6);
    g.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(flat, 3, 0));
    g.setAttribute('aTo', new THREE.InterleavedBufferAttribute(flat, 3, 3));
    const from = attribute('aFrom', 'vec3'), to = attribute('aTo', 'vec3');
    const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.4, roughness: 0.35, color: 0x3d5068 });
    m.name = 'crystal bonds';
    stick(m, this.place(from), this.place(to), u.side.mul(BOND).mul(min(this.size(from), this.size(to))), vec3(0), (p) => p.mul(cell.uZoom).add(cell.uShift));
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Find the strangers closest to you, and hang a lamp into each. */
  private shine(time: number): void {
    const { u, lamps, cell } = this, c = u.corner.value as THREE.Vector3, i0 = u.index.value as THREE.Vector3, side = u.side.value as number;
    const found: { d: number; x: number; y: number; z: number }[] = [];
    for (let x = -SEARCH; x <= SEARCH; x++) for (let y = -SEARCH; y <= SEARCH; y++) for (let z = -SEARCH; z <= SEARCH; z++) {
      const id = ((i0.x + x + 64) % 64) + ((i0.y + y + 64) % 64) * 64 + ((i0.z + z + 64) % 64) * 4096;
      for (let n = 0; n < BASIS.length; n++) {
        if (hashed(id * 8 + n) <= STRANGE) continue;
        const b = BASIS[n]!, p = { d: 0, x: c.x + (x + b[0]) * side, y: c.y + (y + b[1]) * side, z: c.z + (z + b[2]) * side };
        p.d = Math.hypot(p.x, p.y, p.z);
        found.push(p);
      }
    }
    found.sort((a, b) => a.d - b.d);
    // One that is about to drop off the end of the list has faded by then.
    const last = found[lamps.length]?.d ?? 99;
    lamps.forEach((l, i) => {
      const p = found[i];
      if (!p) return void l.color.setScalar(0);
      l.at.set(p.x, p.y, p.z).multiplyScalar(cell.size).add(cell.pos);
      l.color.copy(WARM).multiplyScalar(20 * this.inside * (0.85 + 0.15 * Math.sin(time * 3 + p.d)) * (1 - smooth(last - 2.5, last, p.d)));
    });
  }

  /** Once per frame, after the cell is in place. beat: 0..1, how strongly light runs through it. */
  update(time: number, route: Route, pilot: VoyagePilot, beat: number): void {
    const { u, cell, v, shift, spot } = this, origin = FRAMES.nano.origin;
    const x = (cell.pos.x - origin.x) / NM;
    this.inside = cell.size < 4e-9 && route.leg(pilot.u) === 'crystal' ? smooth(OUTSIDE, INSIDE, x) : 0;
    this.group.visible = this.inside > 0.001;
    if (!this.group.visible) return;
    // Which cell you are in is worked out in doubles; the GPU only hears where its corner is from here.
    v.copy(cell.pos).sub(origin).divideScalar(NM);
    v.set(v.x - CORNER[0], v.y - CORNER[1], v.z - CORNER[2]).multiplyScalar(NM / A);
    WAVES.forEach(({ way, pace }, i) => {
      const at = (v.x * way[0] + v.y * way[1] + v.z * way[2]) / 64 - time * pace;
      this.waves[i] = at - Math.floor(at);
    });
    u.index.value.set(Math.floor(v.x), Math.floor(v.y), Math.floor(v.z));
    u.corner.value.copy(u.index.value).sub(v).multiplyScalar(A / cell.size);
    u.index.value.set((u.index.value.x + 6400) % 64, (u.index.value.y + 6400) % 64, (u.index.value.z + 6400) % 64);
    u.side.value = A / cell.size;
    u.reach.value = ((REACH - 1) * A * this.inside) / cell.size;
    u.time.value = time % 3600;
    u.beat.value = beat;
    this.shine(time);
    // The way you will take, moved over to where you really are.
    route.sample(pilot.u, spot);
    shift.copy(cell.pos).sub(spot.at);
    for (let i = 0; i < PATH; i++) {
      const s = route.sample(pilot.u + (i - 3) * PACE, spot);
      cell.toCell(v.copy(s.at).add(shift), v);
      this.path[i]!.set(v.x, v.y, v.z, 0);
    }
  }
}
