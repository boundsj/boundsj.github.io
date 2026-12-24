import * as THREE from 'three/webgpu';
import type { Cues } from '../../core/cues';
import type { StageTick } from '../../core/stage';
import type { Lamps } from '../../render/lamps';
import { METALS, type Opening, PADS } from '../../data/wiring';
import { type N, T } from '../../render/tsl';
import type { Pulses } from './pulses';
import { BakedShadow } from './shadow';

const {
  abs, cameraViewMatrix, dot, exp, float, Fn, If, int, length, lights, Loop, max, min, mix, normalize, normalWorld, output, positionLocal, roughness,
  smoothstep, transformDirection, uniform, uniformArray, vec2, vec3, vec4,
} = T;

/** Pulses near you that shine on what is around them. */
const LAMPS = 12;

const from = (azimuth: number, elevation: number): THREE.Vector3 => {
  const a = THREE.MathUtils.degToRad(azimuth), e = THREE.MathUtils.degToRad(elevation);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
};

const xyz = (v: THREE.Vector3): N => vec3(v.x, v.y, v.z);
export const rgb = (c: THREE.Color): N => vec3(c.r, c.g, c.b);

/** The studio around the canyon: a long cool strip low on one side, a neutral box above, a sliver opposite. */
const RIM_FROM = from(218, 42);
const PANELS = [
  { at: RIM_FROM, halfW: 0.95, halfH: 0.10, color: new THREE.Color('#bcd2ff'), power: 3.4 },
  { at: from(52, 63), halfW: 0.34, halfH: 0.20, color: new THREE.Color('#fff1e2'), power: 1.7 },
  { at: from(318, 24), halfW: 0.26, halfH: 0.05, color: new THREE.Color('#cfe0ff'), power: 2.6 },
];
const RIM = new THREE.Color('#c4d7ff').multiplyScalar(2.6);
const GLOW = new THREE.Color('#ff9a52');
/** A soft box beside the cell that has been cut open, so that its section can be read. */
const BENCH = { at: from(98, 28), color: new THREE.Color('#e6eeff'), near: 130, far: 420 };

/**
 * Everything the canyon's surfaces need to know about the moment: where you are, how big you are and
 * what lights you. Lengths are nanometres whichever stage is drawing, so both see the same values.
 */
export class Canyon {
  readonly uCam: N = uniform(new THREE.Vector3());
  readonly uSize: N = uniform(1000);
  /** width of one shaded pixel at unit distance */
  readonly uPixel: N = uniform(1e-3);
  /** where the picture has to be dark because the depth range ends */
  readonly uEnd: N = uniform(1e6);
  /** 0..1, how far the crystal has taken over from the solid fin */
  readonly uAtoms: N = uniform(0);
  readonly shadow = new BakedShadow(RIM_FROM);

  private readonly uGlow: N;
  private readonly uRim: N;
  private readonly uFill: N;
  /** xyz position, w radius */
  private readonly lampAt = Array.from({ length: LAMPS }, () => new THREE.Vector4(0, 1e6, 0, 1));
  private readonly lampColor = Array.from({ length: LAMPS }, () => new THREE.Vector4());
  private readonly score = new Float32Array(LAMPS);
  private readonly uLampAt: N = uniformArray(this.lampAt, 'vec4');
  private readonly uLampColor: N = uniformArray(this.lampColor, 'vec4');
  private readonly cam = new THREE.Vector3();
  private lastTime = -1;

  constructor(private readonly cues: Cues, readonly pulses: Pulses, private readonly guests: Lamps) {
    this.uGlow = cues.u('glow');
    this.uRim = cues.u('rim');
    this.uFill = cues.u('fill');
  }

  /** Both stages call this; the second call in a frame changes nothing. nm = nanometres per stage unit. */
  update(t: StageTick, nm: number, pixel: number): void {
    this.uCam.value.copy(t.cam).multiplyScalar(nm);
    this.uSize.value = t.size * nm;
    this.uPixel.value = pixel;
    this.uEnd.value = this.uSize.value * 1100;
    const s = Math.min(1, Math.max(0, (14 - this.uSize.value) / 5));
    this.uAtoms.value = s * s * (3 - 2 * s);
    if (t.time === this.lastTime) return;
    this.lastTime = t.time;
    this.shadow.uTurn.value = (this.shadow.uTurn.value + 1) % 64;
    const load = this.cues.get('load.cpuSuper');
    this.pulses.uTime.value = t.time;
    this.pulses.uBusy.value = 0.22 + 0.6 * load;
    this.pulses.uPower.value = 0.55 + 0.9 * load + 0.4 * this.cues.get('glow');
    this.cam.copy(this.uCam.value);
    this.score.fill(0);
    for (const c of this.lampColor) c.setScalar(0);
    this.pulses.each(t.time, this.consider);
  }

  /** Keep the pulses that matter most from where you are, best first. */
  private readonly consider = (x: number, y: number, z: number, width: number, strength: number): void => {
    const { score, lampAt, lampColor } = this;
    const away = Math.hypot(x - this.cam.x, y - this.cam.y, z - this.cam.z);
    const worth = (strength * width) / (away + width);
    if (worth <= score[LAMPS - 1]!) return;
    let i = LAMPS - 1;
    const at = lampAt[i]!, color = lampColor[i]!;
    for (; i > 0 && score[i - 1]! < worth; i--) {
      score[i] = score[i - 1]!;
      lampAt[i] = lampAt[i - 1]!;
      lampColor[i] = lampColor[i - 1]!;
    }
    score[i] = worth;
    lampAt[i] = at.set(x, y + width * 0.6, z, width * 0.8);
    const c = this.pulses.color, k = strength * (this.pulses.uPower.value as number) * 1.7;
    lampColor[i] = color.set(c.r * k, c.g * k, c.b * k, 0);
  };

  /** Light that the pulses around send to a point, before any material. visit gets direction and colour. */
  lamps(p: N, visit: (towards: N, color: N) => void): void {
    Loop({ start: int(0), end: int(LAMPS), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const at = this.uLampAt.element(i), to = at.xyz.sub(p).toVar(), d2 = dot(to, to).toVar();
      const reach = d2.div(at.w.mul(at.w));
      If(reach.lessThan(900), () => {
        visit(to.div(d2.sqrt()), this.uLampColor.element(i).rgb.mul(float(1).div(reach.add(1)).sub(1 / 901).max(0)));
      });
    });
  }

  /** What you brought along yourself, in the voyage. */
  carried(p: N, visit: (towards: N, color: N) => void): void {
    const { air } = this.guests, q = p.sub(this.uCam).div(this.uSize).toVar();
    Loop({ start: int(0), end: air.count, type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const { toLight, light } = air.at(i, q);
      visit(toLight, light);
    });
  }

  /** How much of a ray leaves the canyon without meeting a wall. spread is the tangent of its width. */
  private readonly escape: N = Fn(([p, d, spread]: N[]) => {
    const rise = max(d.y, 1e-3);
    const open = smoothstep(-0.02, 0.05, d.y).toVar();
    const levels: { y: number; o: Opening; soft: number }[] = [
      // Neighbouring layers of one pitch make one slope; the upper edge stands for all of them.
      ...METALS.filter((m) => [1, 3, 5, 7, 10, 11, 13, 14, 15].includes(m.index)).map((m) => ({ y: m.floor, o: m.open, soft: m.pitch * 0.12 })),
      { y: PADS.top, o: PADS.open, soft: PADS.pitch * 0.05 },
    ];
    for (const { y, o, soft } of levels) {
      const t = float(y).sub(p.y).div(rise);
      const q = p.xz.add(d.xz.mul(t)).sub(vec2(o.x, o.z));
      const gap = min(float(o.hx).sub(abs(q.x)), float(o.hz).sub(abs(q.y)));
      const r = t.mul(spread).add(soft);
      open.mulAssign(t.greaterThan(soft * 0.6).select(smoothstep(r.negate(), r, gap), 1));
    }
    return open;
  });

  /** The studio seen in a direction, blurred by roughness. */
  private readonly studio: N = Fn(([d, rough]: N[]) => {
    const height = d.y.sub(0.5), sum = vec3(0.7, 0.82, 1).mul(exp(height.mul(height).mul(-9)).mul(max(dot(d, xyz(RIM_FROM)), 0).mul(0.2).add(0.07)).add(0.02)).toVar();
    const blur = rough.mul(rough).mul(1.6).add(0.02).toVar();
    for (const p of PANELS) {
      const right = new THREE.Vector3(0, 1, 0).cross(p.at).normalize(), up = p.at.clone().cross(right);
      const f = dot(d, xyz(p.at)), k = float(1).div(max(f, 1e-3));
      const within = (at: N, half: number): N => smoothstep(blur.add(half), float(half).sub(blur), abs(at.mul(k)));
      const inside = within(dot(d, xyz(right)), p.halfW).mul(within(dot(d, xyz(up)), p.halfH));
      sum.addAssign(rgb(p.color).mul(p.power).mul(inside).mul(float(p.halfH).div(max(blur, p.halfH))).mul(f.greaterThan(0).select(1, 0)));
    }
    return sum;
  });

  /** What a mirror of this roughness shows at p in direction r: the studio, or the warm depths of the canyon. */
  reflected(p: N, r: N, rough: N): N {
    const out = this.escape(p, r, rough.mul(0.8).add(0.05));
    const inside = rgb(GLOW).mul(this.uGlow).mul(0.05).mul(smoothstep(0.35, -0.8, r.y).mul(1.6).add(0.12));
    return mix(inside, this.studio(r, rough).mul(this.uFill), out).add(this.nearby(p, r));
  }

  /** The reflection of the soft box beside the cut cell. */
  nearby(p: N, r: N): N {
    return rgb(BENCH.color).mul(max(dot(r, xyz(BENCH.at)), 0).pow(2.5)).mul(0.75).mul(this.atBench(p));
  }

  /** Light from all over the open sky, for a surface that faces n. */
  ambient(p: N, n: N): N {
    return vec3(0.05, 0.06, 0.08).mul(this.escape(p, normalize(n.add(vec3(0, 1.2, 0))), 0.9));
  }

  rim(p: N, n: N): { towards: N; color: N } {
    return { towards: xyz(RIM_FROM), color: rgb(RIM).mul(this.uRim).mul(this.shadow.light(p, n)) };
  }

  /** The light that wells up from the canyon floor, out of the corner that is cut away. */
  glow(p: N): { towards: N; color: N } {
    return { towards: normalize(vec3(50, -45, 60).sub(p.mul(vec3(1, 0.72, 1)))), color: rgb(GLOW).mul(this.uGlow).mul(this.atBench(p).mul(-0.75).add(1.1)) };
  }

  bench(p: N): { towards: N; color: N } {
    return { towards: xyz(BENCH.at), color: rgb(BENCH.color).mul(2.6).mul(this.atBench(p)) };
  }

  private atBench(p: N): N {
    return smoothstep(BENCH.far, BENCH.near, length(p)).mul(this.uFill);
  }
}

/** Lights the canyon's surfaces. Nothing here depends on the lights of other stages. */
class CanyonLighting extends (THREE.LightingNode as unknown as new () => N) {
  constructor(private readonly canyon: Canyon, private readonly material: CanyonMaterial) {
    super();
  }

  setup(builder: N): void {
    const { canyon, material } = this;
    const { lightingModel, reflectedLight, radiance, irradiance } = builder.context;
    const p = (material.placeNode ?? positionLocal).toVar(), n = normalWorld;
    const v = normalize(canyon.uCam.sub(p)).toVar();
    const shine = ({ towards, color }: { towards: N; color: N }): void =>
      lightingModel.direct({ lightDirection: transformDirection(towards, cameraViewMatrix), lightColor: color, reflectedLight }, builder);

    if (!material.buried) shine(canyon.rim(p, n));
    shine(canyon.bench(p));
    if (material.takesGlow) shine(canyon.glow(p));
    canyon.carried(p, (towards, color) => shine({ towards, color }));
    const r = v.negate().reflect(n).toVar();
    if (material.buried) {
      radiance.addAssign(canyon.nearby(p, r));
      irradiance.addAssign(vec3(0.02, 0.024, 0.032));
    } else {
      canyon.lamps(p, (towards, color) => shine({ towards, color }));
      radiance.addAssign(canyon.reflected(p, r, roughness));
      irradiance.addAssign(canyon.ambient(p, n));
    }
    if (material.insideNode) reflectedLight.indirectDiffuse.addAssign(material.insideNode);
  }
}

/** Base of every material in the canyon. */
export class CanyonMaterial extends THREE.MeshStandardNodeMaterial {
  /** light that reaches the eye from under the surface */
  insideNode: N = null;
  /** where the surface is, if not on the triangle */
  placeNode: N = null;
  /** false where the glow from below would show as a hard glint */
  takesGlow = true;
  /** true for what lies inside the cut face of a gate, where the hard lamp never reaches */
  buried = false;
  /** 0..1 brightness of everything drawn with this material */
  readonly uDim: N = uniform(1);

  constructor(private readonly canyon: Canyon) {
    super();
    this.lightsNode = lights([]);
    const away = length(canyon.uCam.sub(positionLocal));
    const seen = smoothstep(canyon.uEnd, canyon.uEnd.mul(0.45), away).mul(this.uDim);
    this.outputNode = vec4(output.rgb.mul(seen), 1);
    this.seenNode = seen;
  }

  private readonly seenNode: N;

  /** Emitted light goes to the bloom on its own path, so it has to fade by itself. */
  emit(light: N): void {
    this.emissiveNode = light.mul(this.seenNode);
  }

  override setupEnvironment(): N {
    return new CanyonLighting(this.canyon, this);
  }
}
