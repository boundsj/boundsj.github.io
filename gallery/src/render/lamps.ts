import * as THREE from 'three/webgpu';
import type { Universe } from '../core/universe';
import { type N, T } from './tsl';

const {
  Fn, If, Loop, cameraFar, cameraNear, cameraProjectionMatrix, dot, float, fract, int, interleavedGradientNoise, ivec2, max, normalView, positionView, pow, renderGroup,
  screenCoordinate, smoothstep, uniform, uniformArray, vec2, vec3, vec4,
} = T;

/** Lamps that can burn at the same time, and how many of the first ones throw a shadow. */
export const LAMPS = 12;
const CASTING = 3;
/** Steps of a shadow ray. */
const STEPS = 14;

/** One lamp of the voyage. Lengths are body lengths of the traveller, so it looks the same at every scale. */
export interface Lamp {
  /** absolute, metres */
  readonly at: THREE.Vector3;
  /** what arrives close by, linear */
  readonly color: THREE.Color;
  /** where it shines to, for a cone; the direction of unit length does not matter for a ball of light */
  readonly aim: THREE.Vector3;
  /** cosine of the half angle of the cone, or -2 for light in all directions */
  cone: number;
  /** distance up to which it stays about as bright, and the one at which it ends */
  core: number;
  reach: number;
  /** how much of it the air shows, for a ball of light */
  halo: number;
}

export const newLamp = (): Lamp => ({ at: new THREE.Vector3(), color: new THREE.Color(0, 0, 0), aim: new THREE.Vector3(0, 0, -1), cone: -2, core: 0.3, reach: 20, halo: 1 });

const vectors = (): THREE.Vector4[] => Array.from({ length: LAMPS }, () => new THREE.Vector4());

/** Three rows per lamp: place and reach, colour and core, aim and cone. */
export class LampTable {
  readonly place = vectors();
  readonly shine = vectors();
  readonly aim = vectors();
  readonly count = uniform(0, 'int');
  /** one body length */
  readonly unit = uniform(1);
  readonly rows: { place: N; shine: N; aim: N };

  constructor(perRender: boolean) {
    const row = (v: THREE.Vector4[]): N => { const n = uniformArray(v, 'vec4'); return perRender ? n.setGroup(renderGroup) : n; };
    this.rows = { place: row(this.place), shine: row(this.shine), aim: row(this.aim) };
    if (perRender) for (const u of [this.count, this.unit]) u.setGroup(renderGroup);
  }

  /** What lamp i sends to a point, and from where. All in the units of the table. */
  at(i: N, point: N): { toLight: N; distance: N; light: N } {
    const place = this.rows.place.element(i), shine = this.rows.shine.element(i), aim = this.rows.aim.element(i);
    const way = place.xyz.sub(point).toVar(), d2 = dot(way, way).toVar(), distance = d2.sqrt().max(1e-9).toVar();
    const toLight = way.div(distance).toVar();
    const cone = aim.w.lessThan(-1).select(1, smoothstep(aim.w, aim.w.mul(0.12).add(0.88), dot(toLight, aim.xyz).negate()));
    const end = d2.div(place.w.mul(place.w)).min(1).toVar();
    const light = shine.xyz.mul(cone).mul(end.mul(end).oneMinus().pow(2)).div(d2.add(shine.w.mul(shine.w)));
    return { toLight, distance, light };
  }
}

/**
 * Shadows of the lamps near the eye, found in the depth of the picture itself: walk from a point
 * towards the lamp and see whether something stands in between. `depth` and `metalRough` are the
 * pre-pass of the same frame. They have to be its nodes, not its textures: it keeps two depths and swaps
 * them every frame. `turn` changes the pattern of the steps, which the upscaler averages.
 */
export function lampShadow(depth: N, metalRough: N, turn: N): (place: N, point: N, unit: N) => N {
  return (place, point, unit) => Fn(() => {
    const size = vec2(depth.size()).toConst();
    const noise = fract(interleavedGradientNoise(screenCoordinate.xy).add(turn.mul(0.61803399))).toConst();
    const away = point.z.negate().toConst();
    // Start a little above the surface, or it would shade itself.
    const from = point.add(normalView.mul(away.mul(0.006).add(unit.mul(0.012)))).toConst(), way = place.sub(from).toConst();
    const dark = float(0).toVar();
    Loop({ start: int(0), end: int(STEPS), type: 'int', condition: '<', name: 's' }, ({ s }: { s: N }) => {
      const t = pow(float(s).add(noise).div(STEPS), 1.6).mul(0.9).toConst();
      const p = from.add(way.mul(t)).toConst(), here = p.z.negate().toConst();
      const clip = cameraProjectionMatrix.mul(vec4(p, 1)).toConst();
      const uv = clip.xy.div(clip.w).mul(vec2(0.5, -0.5)).add(0.5).toConst();
      If(here.greaterThan(cameraNear.mul(2)).and(uv.greaterThan(0).all()).and(uv.lessThan(1).all()), () => {
        const at = ivec2(uv.mul(size)).toConst(), d = depth.load(at).r;
        const there = cameraNear.mul(cameraFar).div(cameraFar.sub(d.mul(cameraFar.sub(cameraNear))));
        const behind = here.sub(there).toConst(), slack = here.mul(0.008).add(unit.mul(0.01)).toConst(), thick = here.mul(0.3).add(unit).toConst();
        If(behind.greaterThan(slack).and(behind.lessThan(thick)), () => {
          // Specks of light are in the depth as well, but throw no shadow.
          const what = metalRough.load(at).rg, solid = what.x.sub(0.5).abs().greaterThan(0.02).or(what.y.lessThan(0.99));
          dark.assign(max(dark, smoothstep(slack, slack.mul(2.5), behind).mul(smoothstep(thick, thick.mul(0.6), behind)).mul(solid.select(1, 0))));
        });
      });
    });
    return dark.oneMinus();
  })();
}

/** Adds all lamps to whatever material is lit by the scene, with that material's own way of answering light. */
class LampsNode extends THREE.Node {
  static get type(): string {
    return 'LampsNode';
  }

  private readonly table: LampTable;

  constructor(light: LampLight) {
    super('vec3');
    this.table = light.table;
  }

  override isCacheable(): boolean {
    return false;
  }

  override setup(builder: N): null {
    const { table } = this, { lightingModel, reflectedLight, lampShadow: shadow } = builder.context;
    const point = builder.context.positionView || positionView;
    const directDiffuse = vec3(0).toVar(), directSpecular = vec3(0).toVar();
    Loop(table.count, ({ i }: { i: N }) => {
      const { toLight, light } = table.at(i, point), lightColor = light.toVar();
      if (shadow) If(i.lessThan(CASTING).and(dot(lightColor, vec3(1)).greaterThan(2e-3)), () => { lightColor.mulAssign(shadow(table.rows.place.element(i).xyz, point, table.unit)); });
      lightingModel.direct({
        lightDirection: toLight, lightColor, lightNode: { light: {}, shadowNode: null }, reflectedLight: { directDiffuse, directSpecular },
      }, builder);
    });
    reflectedLight.directDiffuse.addAssign(directDiffuse);
    reflectedLight.directSpecular.addAssign(directSpecular);
    return null;
  }
}

class LampLight extends THREE.Light {
  readonly table = new LampTable(true);
}
(LampLight as unknown as { registerNode(c: typeof LampsNode): void }).registerNode(LampsNode);

const turn = new THREE.Quaternion(), p = new THREE.Vector3();

/** The lamps you carry and those you pass, as one light, so that their number costs no new shaders. */
export class Lamps {
  /** burning now; empty outside the voyage */
  readonly list: Lamp[] = [];
  readonly light = new LampLight();
  /** the same lamps for the air between: world axes, body lengths from the eye */
  readonly air = new LampTable(false);

  update({ traveller, active }: Universe): void {
    const { light: { table }, air, list } = this, s = active.len(traveller.size), n = Math.min(LAMPS, list.length);
    table.count.value = air.count.value = n;
    table.unit.value = s;
    turn.copy(traveller.quat).invert();
    for (let i = 0; i < n; i++) {
      const l = list[i]!;
      // The difference is taken in doubles; what is left is small enough for the GPU.
      p.copy(l.at).sub(traveller.pos).divideScalar(traveller.size);
      air.place[i]!.set(p.x, p.y, p.z, l.reach);
      const { r, g, b } = l.color, close = l.core * l.core;
      air.shine[i]!.set(r * close, g * close, b * close, l.core);
      // A ball of light has no direction, so there is room for its halo.
      if (l.cone < -1) air.aim[i]!.set(l.halo, 0, 0, l.cone); else air.aim[i]!.set(l.aim.x, l.aim.y, l.aim.z, l.cone);
      p.applyQuaternion(turn).multiplyScalar(s);
      table.place[i]!.set(p.x, p.y, p.z, l.reach * s);
      table.shine[i]!.set(r * close * s * s, g * close * s * s, b * close * s * s, l.core * s);
      p.copy(l.aim).applyQuaternion(turn);
      table.aim[i]!.set(p.x, p.y, p.z, l.cone);
    }
  }
}
