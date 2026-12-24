import * as THREE from 'three/webgpu';
import type { App } from '../core/app';
import { Stage, type StageTick } from '../core/stage';
import floorplan from '../data/floorplan.json';
import { SOC_ORIGIN } from '../data/layout';
import { awake, MAP, mist } from '../render/mist';
import { type Kind, KINDS, silicon } from '../render/silicon';
import { type N, T } from '../render/tsl';
import { blendEmissive } from '../sim/streaks';

const { Fn, attribute, cross, exp, float, fract, length, normalize, positionGeometry, sin, smoothstep, uniform, varying, vec3, vec4 } = T;

/** The columns of light: which blocks send one up, from where to where, and how wide. Millimetres. */
const TALL: Partial<Record<Kind, number>> = { gpu: 1, cpuSuper: 1.5, cpuPerf: 1.1, ane: 1.2, media: 1.2, slc: 0.7, tb: 0.8, ssd: 0.9, display: 0.7 };
const FOOT = 0.13, SKY = 1.71, WIDE = 0.34;
/** How far the light of a block spreads in the mist, millimetres. */
const SPREAD = 0.34;

/**
 * Lights over the city: the map that the mist and the copper sky take their colour from, and a column
 * of light above every core. It only exists during the voyage.
 */
export class CityStage extends Stage {
  readonly id = 'city';
  readonly frame = 'board';
  readonly presenceRange = [2e-5, 5e-5, 1e-3, 1.6e-3] as const;
  /** 0..1, how loud the music is in the low, middle and high notes; the voyage sets it */
  readonly level = { low: 0.5, middle: 0.5, high: 0.5 };
  /** the voyage is under way */
  on = false;
  private readonly weights: { kind: number; map: Float32Array }[] = [];
  private readonly uLow: N = uniform(0.5);
  private readonly uHigh: N = uniform(0.5);
  private readonly uOn: N = uniform(0);
  private radius = 0;
  asleep = false;

  constructor(private readonly app: App) {
    super();
  }

  override async load(): Promise<void> {
    for (const kind of new Set(floorplan.blocks.map((b) => b.kind))) {
      const map = new Float32Array(MAP.nx * MAP.nz), sx = MAP.wide / MAP.nx, sz = MAP.deep / MAP.nz;
      for (const b of floorplan.blocks) {
        if (b.kind !== kind) continue;
        const [x0, x1] = b.x as [number, number], [z0, z1] = b.z as [number, number];
        for (let k = 0; k < MAP.nz; k++) for (let i = 0; i < MAP.nx; i++) {
          // a soft-edged box: the product of two smooth steps along either axis
          const x = MAP.x + (i + 0.5) * sx, z = MAP.z + (k + 0.5) * sz;
          const soft = (v: number, a: number, c: number): number => 0.5 * (Math.tanh((v - a) / SPREAD) - Math.tanh((v - c) / SPREAD));
          map[k * MAP.nx + i]! += soft(x, x0, x1) * soft(z, z0, z1);
        }
      }
      this.weights.push({ kind: KINDS.indexOf(kind as Kind), map });
    }
    this.root.add(this.columns());
  }

  private columns(): THREE.Mesh {
    const at: number[] = [], paint: number[] = [];
    for (const b of floorplan.blocks) {
      const tall = TALL[b.kind as Kind];
      if (!tall) continue;
      const wide = Math.min(b.x[1]! - b.x[0]!, b.z[1]! - b.z[0]!);
      at.push((b.x[0]! + b.x[1]!) / 2, (b.z[0]! + b.z[1]!) / 2, Math.min(1, wide / 0.9) * WIDE, (at.length * 0.317) % 1);
      const c = silicon.colors.array[KINDS.indexOf(b.kind as Kind)] as THREE.Color;
      paint.push(c.r * tall, c.g * tall, c.b * tall, b.kind === 'gpu' ? 1 : 0);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = at.length / 4;
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.setAttribute('aPaint', new THREE.InstancedBufferAttribute(new Float32Array(paint), 4));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }) as THREE.MeshBasicNodeMaterial & { emissiveNode: N };
    m.name = 'columns';
    const place = attribute('aAt', 'vec4'), dye = attribute('aPaint', 'vec4'), light: N = varying(vec3(), 'vColumn'), across: N = varying(float(), 'vAcross'), up: N = varying(float(), 'vUp');
    m.positionNode = Fn(() => {
      const foot = vec3(place.x, FOOT, place.y), eye = this.uCam;
      const side = normalize(cross(vec3(0, 1, 0), eye.sub(foot).mul(vec3(1, 0, 1))));
      const h = positionGeometry.y, t = mist.time;
      // Waves run over the graphics cores; the other blocks follow the low and the high notes.
      const wave = sin(place.x.mul(0.8).add(place.y.mul(0.55)).sub(t.mul(1.7))).mul(0.5).add(0.5).pow(3), own = sin(t.mul(place.w.mul(1.4).add(0.7)).add(place.w.mul(40))).mul(0.5).add(0.5).pow(2);
      const play = dye.w.greaterThan(0.5).select(wave.mul(this.uLow.mul(1.3).add(0.2)).add(own.mul(0.12)), own.mul(this.uHigh.mul(1.1).add(0.25)));
      const near = length(eye.xz.sub(place.xy)).div(this.uSize);
      light.assign(dye.rgb.mul(play).mul(awake(place.xy)).mul(this.uOn).mul(smoothstep(0.8, 3, near)));
      across.assign(positionGeometry.x);
      up.assign(h);
      return foot.add(side.mul(positionGeometry.x).mul(place.z).mul(h.mul(0.35).add(0.75))).add(vec3(0, h.mul(SKY - FOOT), 0));
    })();
    m.colorNode = vec4(0, 0, 0, 1);
    // Bright at the foot, with rungs that climb, and gone before it reaches the copper.
    const body = exp(across.mul(across).mul(-5.5)).sub(0.004).max(0), ladder = fract(up.mul(9).sub(mist.time.mul(0.7))).sub(0.5).abs().mul(2).pow(6);
    m.emissiveNode = light.mul(body).mul(exp(up.mul(-2.2)).mul(0.4).add(ladder.mul(exp(up.mul(-2.4))).mul(0.12))).mul(smoothstep(1, 0.7, up));
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer) => blendEmissive(renderer as unknown as THREE.Renderer);
    return mesh;
  }

  /** Everything is dark and waits for you. */
  sleep(): void {
    this.asleep = true;
    this.radius = 0;
    mist.wake.value.set(0, 0, -99);
  }

  /** The lights go on around the eye. */
  arrive(): void {
    this.asleep = false;
    this.radius = 0;
    const { x, z } = this.app.universe.traveller.pos;
    mist.wake.value.set((x - SOC_ORIGIN.x) * 1e3, (z - SOC_ORIGIN.z) * 1e3, 0);
  }

  /** They are all on already. */
  settle(): void {
    this.asleep = false;
    this.radius = 99;
    mist.wake.value.set(0, 0, 99);
  }

  override update(t: StageTick): void {
    this.root.visible = this.on && this.app.cues.get('reveal') > 0.5;
    const on = this.root.visible ? t.presence : 0;
    mist.on.value = on;
    this.uOn.value = on;
    if (on < 1e-3) return;
    if (!this.asleep) {
      this.radius = Math.min(99, this.radius + t.dt * (2.2 + this.radius * 0.8));
      mist.wake.value.z = this.radius;
    }
    mist.time.value = t.time % 3600;
    mist.eye.value.copy(t.cam);
    mist.unit.value = t.size;
    this.uLow.value = this.level.low;
    this.uHigh.value = this.level.high;
    this.paint();
  }

  /** Colour of the mist everywhere, from what each block is doing right now. */
  private paint(): void {
    const { nx, nz } = MAP, { x: wx, y: wz, z: far } = mist.wake.value as THREE.Vector3, half = THREE.DataUtils.toHalfFloat, out = mist.data;
    const parts = this.weights.map(({ kind, map }) => {
      const c = silicon.colors.array[kind] as THREE.Color, load = silicon.loads.array[kind] as number;
      return { map, r: c.r * load, g: c.g * load, b: c.b * load };
    }).filter((p) => p.r + p.g + p.b > 1e-3);
    for (let k = 0, o = 0; k < nz; k++) for (let i = 0; i < nx; i++, o += 4) {
      const n = k * nx + i;
      let r = 0, g = 0, b = 0;
      for (const p of parts) { const w = p.map[n]!; r += p.r * w; g += p.g * w; b += p.b * w; }
      const d = Math.hypot(MAP.x + ((i + 0.5) / nx) * MAP.wide - wx, MAP.z + ((k + 0.5) / nz) * MAP.deep - wz), lit = Math.min(1, Math.max(0, (far - d) / 1.6));
      out[o] = half(r * lit);
      out[o + 1] = half(g * lit);
      out[o + 2] = half(b * lit);
    }
    mist.picture.needsUpdate = true;
  }
}
