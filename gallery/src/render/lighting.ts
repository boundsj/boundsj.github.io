import * as THREE from 'three/webgpu';
import type { Cues } from '../core/cues';
import type { Quality } from '../core/quality';
import type { Universe } from '../core/universe';
import { explodeAmount } from '../data/explode';
import { inSight } from '../data/layout';
import { REAR_LIGHT } from '../data/lights';
import { buildStudioEnvironment } from './environment';
import { Lamps } from './lamps';
import { TwoLevelShadow, uShadowFrame } from './shadow';
import { positionCm, setSpace } from './space';
import { type N, T } from './tsl';

const { abs, length, max, min, mix, pmremTexture, smoothstep, uniform } = T;

/** How the scene is lit when you are a given size. Values in between are blended on a log scale. */
interface Mood {
  size: number;
  /** where the key light comes from, world axes */
  from: [number, number, number];
  key: number;
  rear: number;
  environment: number;
  keyColor: string;
}
const MOODS: Mood[] = [
  { size: 2.5e-1, from: [0.46, 0.80, 0.38], key: 2.5, rear: 2.6, environment: 1.15, keyColor: '#fff7ee' },
  { size: 1.0e-2, from: [0.55, 0.70, 0.45], key: 2.5, rear: 3.4, environment: 0.95, keyColor: '#fff2e4' },
  { size: 1.5e-3, from: [0.70, 0.52, 0.48], key: 2.6, rear: 3.0, environment: 0.8, keyColor: '#fff0e0' },
  { size: 2.5e-4, from: [0.80, 0.38, 0.46], key: 2.8, rear: 0.4, environment: 0.6, keyColor: '#ffeedd' },
  { size: 3.0e-5, from: [0.80, 0.38, 0.46], key: 2.6, rear: 0.25, environment: 0.6, keyColor: '#ffeedd' },
  // the wiring brings its own light
  { size: 1.2e-5, from: [0.80, 0.38, 0.46], key: 0, rear: 0, environment: 0.18, keyColor: '#ffeedd' },
];
/** tangent of the angular radius: a wide softbox, and a harder lamp behind the grille */
const SOFT_KEY = 0.055, SOFT_REAR = 0.02;

const uTop: N = uniform(9.4);
const uInside: N = uniform(0.06);

/**
 * Light from the room, except inside the closed machine, where none arrives. Works from position,
 * so one environment serves every material: a rounded box that follows the housing as it lifts.
 */
function roomLight(map: THREE.Texture): N {
  const q = abs(positionCm.xz).sub(6.7);
  const side = length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(3);
  const outside = smoothstep(-0.25, 0, max(side, positionCm.y.sub(uTop)));
  return pmremTexture(map).mul(mix(uInside, 1, outside));
}

const target = new THREE.Vector3(), forward = new THREE.Vector3(), from = new THREE.Vector3(), other = new THREE.Vector3();
const middle = new THREE.Vector3(0, 0.05, 0);
const tint = new THREE.Color();

/** One light with its colour under shader control, so it can have an edge. */
class Beam {
  readonly light = new THREE.DirectionalLight(0xffffff, 1);
  readonly shadow: TwoLevelShadow;
  readonly uColor: N = uniform(new THREE.Color());

  constructor(scene: THREE.Scene, mapSize: number, cookie: N) {
    this.light.castShadow = true;
    this.shadow = new TwoLevelShadow(this.light, mapSize);
    (this.light.shadow as unknown as { shadowNode: N }).shadowNode = this.shadow;
    (this.light as unknown as { colorNode: N }).colorNode = this.uColor.mul(cookie);
    scene.add(this.light, this.light.target);
    this.shadow.attach(scene);
  }

  /** direction is where the light travels */
  set(direction: THREE.Vector3, color: THREE.Color, power: number, universe: Universe, softness: number): void {
    const lit = power > 1e-4;
    this.shadow.lit = lit;
    this.uColor.value.copy(color).multiplyScalar(lit ? power : 0);
    this.light.position.copy(direction).negate();
    this.light.target.position.set(0, 0, 0);
    if (!lit) return;
    const f = universe.active;
    // Quantised so the texel size, and with it every shadow edge, holds still between steps.
    const metres = 2 ** (Math.ceil(Math.log2(universe.traveller.size * 26) * 2) / 2);
    const half = f.len(Math.min(0.26, metres));
    const depth = f.len(0.42);
    this.shadow.aim(direction, { centre: f.toLocal(target), half, depth }, { centre: f.toLocal(middle), half: f.len(0.24), depth }, softness);
  }
}

/**
 * All the light in the film that does not come from the chip itself. One key and one rear light
 * follow you from desk to die, changing angle and strength with your size.
 */
export class LightRig {
  private readonly key: Beam;
  private readonly rear: Beam;
  /** a small lamp you carry, for finding your way in free flight */
  private readonly lamp = new THREE.PointLight(0xf5f7ff, 0, 0, 2);
  /** the lamps of the voyage */
  readonly lamps = new Lamps();
  private readonly rearDir = new THREE.Vector3(...REAR_LIGHT.dir).normalize();
  private readonly rearColor = new THREE.Color(REAR_LIGHT.color);
  private state = '';

  constructor(renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene, private readonly cues: Cues, quality: Quality) {
    // The key is a pool of light on the desk, not a sun.
    const r = length(positionCm.xz.sub(T.vec2(4, 2)));
    this.key = new Beam(scene, quality.shadowMapSize, smoothstep(95, 12, r).pow(1.6));
    this.rear = new Beam(scene, quality.shadowMapSize, smoothstep(110, 14, r));
    scene.add(this.lamp, this.lamps.light);
    (scene as unknown as { environmentNode: N }).environmentNode = roomLight(buildStudioEnvironment(renderer));
  }

  /** Something in the machine has changed its shape. */
  redraw(): void {
    this.state = '';
  }

  setQuality({ shadowMapSize }: Quality): void {
    this.key.shadow.mapSize = this.rear.shadow.mapSize = shadowMapSize;
  }

  update(universe: Universe, environment: number, frame: number): void {
    const { traveller, active } = universe, { cues } = this;
    setSpace(active);
    uShadowFrame.value = frame % 64;

    const lift = cues.get('lift'), raised = explodeAmount('housing', lift);
    uTop.value = 9.4 + raised * 19;
    const open = Math.min(1, raised * 2.2);
    uInside.value = open + (1 - open) * 0.05 * cues.get('fill');

    // Whatever adds or shifts a shadow in the machine calls for a new coarse map.
    const state = [lift, cues.get('lid'), cues.get('reveal') > 0.5, inSight(traveller.pos, lift)].join() + active.id;
    if (state !== this.state) {
      this.state = state;
      this.key.shadow.invalidate();
      this.rear.shadow.invalidate();
    }

    const { a, b, t } = this.mood(traveller.size);
    const lerp = (k: 'key' | 'rear' | 'environment'): number => a[k] + (b[k] - a[k]) * t;
    forward.set(0, 0, -1).applyQuaternion(traveller.quat);
    target.copy(traveller.pos).addScaledVector(forward, traveller.size * 9);
    if (traveller.size > 0.03) target.lerp(middle, Math.min(1, (traveller.size - 0.03) / 0.05));

    // Inside the closed machine the key light cannot reach you, so do not pay for it.
    const p = traveller.pos;
    const sealed = open < 0.02 && Math.abs(p.x) < 0.094 && Math.abs(p.z) < 0.094 && p.y < 0.092 && traveller.size < 0.012;

    from.set(...a.from).lerp(other.set(...b.from), t).normalize();
    from.negate();
    tint.set(a.keyColor);
    this.key.set(from, tint, sealed ? 0 : lerp('key') * cues.get('key'), universe, SOFT_KEY);
    // Low light from behind turns bare silicon white, so it steps back once the city is on show.
    const bare = cues.get('reveal') * Math.min(1, Math.max(0, (0.012 - traveller.size) / 0.008));
    this.rear.set(this.rearDir, this.rearColor, lerp('rear') * cues.get('rim') * (1 - 0.86 * bare), universe, SOFT_REAR);

    // Beside the lens it only shows the way. Held out to one side it models what it falls on.
    const lamp = cues.get('lamp'), side = cues.get('lampSide'), s = active.len(traveller.size);
    this.lamp.position.set(0.5 + 5 * side, 0.7 + 1.6 * Math.abs(side), 0.3 - 2.2 * Math.abs(side)).applyQuaternion(traveller.quat).multiplyScalar(s).add(active.toLocal(p, other));
    this.lamp.intensity = lamp * 14 * s * s;
    this.lamps.update(universe);

    this.scene.environmentIntensity = environment * lerp('environment');
  }

  private mood(size: number): { a: Mood; b: Mood; t: number } {
    let i = 0;
    while (i < MOODS.length - 2 && size < MOODS[i + 1]!.size) i++;
    const a = MOODS[i]!, b = MOODS[i + 1]!;
    const t = Math.min(1, Math.max(0, Math.log(size / a.size) / Math.log(b.size / a.size)));
    return { a, b, t: t * t * (3 - 2 * t) };
  }
}
