import * as THREE from 'three/webgpu';
import type { App } from '../core/app';
import { Stage, type StageTick } from '../core/stage';
import { SOC_ORIGIN } from '../data/layout';
import { material } from '../render/materials';
import { mirrored } from '../render/mist';
import { positionCm } from '../render/space';
import { type N, T } from '../render/tsl';
import { ball, cards } from './balls';
import { sleeves } from './holes';
import { PIPE, PORE } from './keys';
import { DOOR, PIPE_HALF, PORE_RADIUS } from './room';

const { abs, attribute, dot, exp, float, fract, hash, instanceIndex, length, mx_noise_float, positionGeometry, sin, smoothstep, uniform, vec3 } = T;

const from = new THREE.Vector3(...PORE.from), along = new THREE.Vector3(...PORE.to).sub(from), HIGH = along.length();
along.divideScalar(HIGH);
/** The copper round the pipe ends here, millimetres above the desk, and this is its underside, the sky of the chip. */
const SKIN = 47.2, SKY = 40.365;
/** The pore leans, so its wall starts lower than its mouth and is cut off level with the sky. */
const BELOW = 0.9;
/** Seconds from one beat of the heat to the next; the sound beats with it. */
export const HEART = 1.6;
/** How far back the pipe can be seen before the dark takes it, and how many beads line it. */
const BACK = -34, BEADS = 24_000, CAP = 1200;

const xyz = (v: THREE.Vector3): N => vec3(v.x, v.y, v.z);

const inPore = (p: N, grow = 0): N => {
  const rel = p.sub(xyz(from)), up = dot(rel, xyz(along));
  return length(rel.sub(xyz(along).mul(up))).lessThan(PORE_RADIUS + grow).and(up.greaterThan(-1)).and(up.lessThan(HIGH + 0.7));
};
const inDoor = (p: N, grow = 0): N => length(p.xz.sub(T.vec2(PIPE.x, DOOR.z))).lessThan(DOOR.radius + grow).and(p.y.greaterThan(PIPE.y)).and(p.y.lessThan(SKIN + 0.4));
/** Inside of the pipe: flat above and below, round at the sides. */
const CORE = PIPE_HALF.x - PIPE_HALF.y;
const inPipe = (p: N, grow = 0): N => {
  const x = p.x.sub(PIPE.x), away = length(T.vec2(abs(x).sub(CORE).max(0), p.y.sub(PIPE.y)));
  return away.lessThan(PIPE_HALF.y + grow).and(p.z.lessThan(PIPE.to + 0.6));
};

/** A point on the wall of the pipe, s = 0..1 once round it, and the way inwards. Millimetres, seen from its middle. */
function wall(s: number): { x: number; y: number; nx: number; ny: number } {
  const r = PIPE_HALF.y, flat = 2 * CORE, bow = Math.PI * r, whole = 2 * (flat + bow);
  let d = (((s % 1) + 1) % 1) * whole;
  if (d < flat) return { x: -CORE + d, y: -r, nx: 0, ny: 1 };
  d -= flat;
  if (d < bow) { const a = -Math.PI / 2 + d / r; return { x: CORE + r * Math.cos(a), y: r * Math.sin(a), nx: -Math.cos(a), ny: -Math.sin(a) }; }
  d -= bow;
  if (d < flat) return { x: CORE - d, y: r, nx: 0, ny: -1 };
  const a = Math.PI / 2 + (d - flat) / r;
  return { x: -CORE + r * Math.cos(a), y: r * Math.sin(a), nx: -Math.cos(a), ny: -Math.sin(a) };
}

/**
 * The chip's way out: a pore through the copper above it and the inside of the heat pipe that it
 * leads to. Real heat pipes are lined with copper powder baked into a sponge, and so is this one;
 * only the pore and the door are inventions.
 */
export class ArteryStage extends Stage {
  readonly id = 'artery';
  readonly frame = 'board';
  readonly presenceRange = [1e-4, 1.4e-4, 2.4e-3, 3e-3] as const;
  private readonly uWarm: N = uniform(1);
  private readonly uTime: N = uniform(0);
  /** the solid copper as it is, and with the pore and the door cut out of it */
  private readonly solids: { mesh: THREE.Mesh; whole: THREE.Material; cut: THREE.Material }[] = [];
  private open = false;
  /** you are somewhere from where the inside of the pipe can be seen */
  near = false;
  private sponge!: THREE.Mesh;

  constructor(private readonly app: App) {
    super();
  }

  override async load(): Promise<void> {
    const inner = new THREE.Group(), round = sleeves();
    round.scale.setScalar(10);
    inner.add(this.pipe(), this.shaft(), this.door(), (this.sponge = this.beads()), round);
    inner.position.copy(SOC_ORIGIN).multiplyScalar(-1000);
    // No daylight in here.
    inner.traverse((o) => { o.receiveShadow = true; });
    this.root.add(inner);
    this.root.visible = false;
  }

  /** Cut the way out into the cooler, or make it whole again. */
  cut(on: boolean): void {
    if (on === this.open) return;
    this.open = on;
    if (on && !this.solids.length) this.prepare();
    for (const s of this.solids) s.mesh.material = on ? s.cut : s.whole;
    this.app.lights.redraw();
  }

  private prepare(): void {
    const machine = this.app.universe.stages.find((s) => s.id === 'machine'), made = new Map<THREE.Material, THREE.Material>();
    machine?.root.getObjectByName('heatsink')?.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const whole = mesh.material as THREE.MeshPhysicalNodeMaterial;
      let cut = made.get(whole) as THREE.MeshPhysicalNodeMaterial | undefined;
      if (!cut) {
        cut = whole.clone();
        const p = positionCm.mul(10);
        cut.maskNode = inPore(p, 0.02).or(inDoor(p, 0.02)).not();
        // From the city this is the sky, and it mirrors the lights.
        // Around the pore the heat from above shows.
        const mouth = length(p.xz.sub(T.vec2(from.x, from.z))).div(PORE_RADIUS), rim = exp(mouth.sub(1).max(0).mul(-2.6)).mul(0.5);
        cut.emissiveNode = mirrored(p.sub(vec3(SOC_ORIGIN.x * 1e3, SOC_ORIGIN.y * 1e3, SOC_ORIGIN.z * 1e3))).add(vec3(1, 0.24, 0.05).mul(rim).mul(this.uWarm)).mul(smoothstep(40.5, 40.3, p.y));
        made.set(whole, cut);
      }
      this.solids.push({ mesh, whole, cut });
    });
  }

  private copper(name: string): THREE.MeshPhysicalNodeMaterial {
    const m = material('copper').clone();
    m.name = name;
    m.side = THREE.DoubleSide;
    return m;
  }

  /** The heat of the chip below: strongest in the floor above it. It comes in beats, two close together, and each of them runs off along the pipe. */
  private warmth(p: N): N {
    const d = p.xz.sub(T.vec2(PIPE.x + 3, 1)).div(T.vec2(7, 9)), low = smoothstep(PIPE.y + 0.9, PIPE.y - 1, p.y);
    const x: N = fract(this.uTime.div(HEART).sub(abs(p.z.sub(2)).mul(0.011))), beat = exp(x.mul(-7)).add(exp(fract(x.sub(0.17)).mul(-7)).mul(0.6)).mul(0.95).add(0.55);
    return vec3(1, 0.2, 0.035).mul(exp(dot(d, d).negate())).mul(low.mul(0.85).add(0.15)).mul(beat).mul(this.uWarm);
  }

  private pipe(): THREE.Mesh {
    const round = 72, rows = 60, at: number[] = [], normal: number[] = [], index: number[] = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= round; i++) {
      const w = wall(i / round), z = BACK + ((PIPE.to + 0.5 - BACK) * j) / rows;
      at.push(PIPE.x + w.x, PIPE.y + w.y, z);
      normal.push(w.nx, w.ny, 0);
      if (j === rows || i === round) continue;
      const a = j * (round + 1) + i, b = a + round + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
    // the closed end
    const middle = at.length / 3;
    at.push(PIPE.x, PIPE.y, PIPE.to + 0.5);
    normal.push(0, 0, -1);
    for (let i = 0; i <= round; i++) {
      const w = wall(i / round);
      at.push(PIPE.x + w.x, PIPE.y + w.y, PIPE.to + 0.5);
      normal.push(0, 0, -1);
      if (i < round) index.push(middle, middle + 1 + i, middle + 2 + i);
    }
    const g = new THREE.BufferGeometry().setIndex(index);
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    const m = this.copper('pipe');
    m.maskNode = inPore(positionGeometry).or(inDoor(positionGeometry)).not();
    m.emissiveNode = this.warmth(positionGeometry).mul(0.3);
    return new THREE.Mesh(g, m);
  }

  private tube(name: string, radius: number, bottom: THREE.Vector3, top: THREE.Vector3): THREE.Mesh {
    const axis = top.clone().sub(bottom), g = new THREE.CylinderGeometry(radius, radius, axis.length(), 48, 24, true);
    const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize()));
    g.applyMatrix4(turn.setPosition(bottom.clone().add(top).multiplyScalar(0.5)));
    const m = this.copper(name);
    m.maskNode = inPipe(positionGeometry).not().and(positionGeometry.y.greaterThan(SKY));
    // Drilled, not polished: fine rings run round it.
    const p = positionGeometry, up = dot(p.sub(xyz(bottom)), xyz(axis.normalize()));
    m.roughnessNode = float(0.34).add(sin(up.mul(60).add(mx_noise_float(p.mul(3)).mul(3))).mul(0.1));
    m.emissiveNode = vec3(1, 0.22, 0.045).mul(smoothstep(-1, 4.5, up)).mul(sin(up.mul(22)).mul(0.5).add(0.5).pow(4).mul(0.35).add(0.05)).mul(this.uWarm);
    return new THREE.Mesh(g, m);
  }

  private shaft(): THREE.Mesh {
    return this.tube('pore', PORE_RADIUS, from.clone().addScaledVector(along, -BELOW), from.clone().addScaledVector(along, HIGH + 0.4));
  }

  private door(): THREE.Mesh {
    return this.tube('door', DOOR.radius, new THREE.Vector3(PIPE.x, PIPE.y, DOOR.z), new THREE.Vector3(PIPE.x, SKIN, DOOR.z));
  }

  /** The sponge: grains of copper, wet with the water that creeps back through them. */
  private beads(): THREE.Mesh {
    let seed = 11;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const data: number[] = [], p = new THREE.Vector3(), rel = new THREE.Vector3();
    while (data.length < BEADS * 4) {
      const w = wall(random()), z = BACK + 8 + (PIPE.to + 0.4 - BACK - 8) * random(), r = 0.05 + 0.1 * random() ** 2.2, sunk = 0.2 * r;
      p.set(PIPE.x + w.x + w.nx * sunk, PIPE.y + w.y + w.ny * sunk, z);
      // Some of them close the end.
      if (data.length < CAP * 4) p.set(PIPE.x + w.x * Math.sqrt(random()), PIPE.y + w.y * random(), PIPE.to + 0.45 - sunk);
      rel.copy(p).sub(from);
      const up = rel.dot(along);
      if (rel.addScaledVector(along, -up).length() < PORE_RADIUS && p.y < PIPE.y) continue;
      if (Math.hypot(p.x - PIPE.x, p.z - DOOR.z) < DOOR.radius && p.y > PIPE.y) continue;
      data.push(p.x, p.y, p.z, r);
    }
    const g = cards(BEADS);
    g.setAttribute('aBead', new THREE.InstancedBufferAttribute(new Float32Array(data), 4));
    const m = new THREE.MeshStandardNodeMaterial({ metalness: 1, roughness: 0.26 }), bead = attribute('aBead', 'vec4');
    m.name = 'wick';
    const eye = this.uCam.add(vec3(SOC_ORIGIN.x * 1e3, SOC_ORIGIN.y * 1e3, SOC_ORIGIN.z * 1e3));
    const { normal } = ball(m, { centre: bead.xyz, radius: bead.w, eye });
    const h: N = T.varying(hash(instanceIndex)), here: N = T.varying(bead.xyz);
    m.colorNode = T.mix(vec3(0.86, 0.42, 0.24), vec3(0.95, 0.62, 0.42), h);
    // Glints of water run towards the heat.
    const run = sin(here.z.mul(here.z.greaterThan(1).select(1, -1)).mul(2.2).sub(this.uTime.mul(2.4)).add(h.mul(1.6)));
    m.roughnessNode = float(0.34).sub(run.max(0).mul(0.2));
    // The heat comes from below, so it is the undersides that glow.
    const under = normal.y.mul(-0.5).add(0.5);
    m.emissiveNode = this.warmth(here).mul(under.mul(under).mul(0.9).add(0.04));
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  override update(t: StageTick): void {
    this.uTime.value = t.time % 3600;
    // There is no such place outside the voyage.
    this.root.visible = this.open;
    this.sponge.visible = this.near;
  }
}
