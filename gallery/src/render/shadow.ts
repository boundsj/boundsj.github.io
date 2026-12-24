import * as THREE from 'three/webgpu';
import { shadow as shadowNode } from 'three/tsl';
import { type N, T } from './tsl';

const { Fn, If, Loop, PI2, abs, dot, float, fract, int, interleavedGradientNoise, ivec2, max, min, mix, normalWorldGeometry, positionWorld, reference, renderGroup, screenCoordinate, smoothstep, texture, textureLoad, uniform, vec2, vogelDiskSample } = T;

/** Bumped every frame so the sampling pattern rotates and the temporal filter can average it. */
export const uShadowFrame: N = uniform(0);

/**
 * Shadows that are sharp where things touch and soften with distance, like those of a softbox:
 * look for what blocks the light, take its distance, and blur in proportion.
 * spread = blur radius in shadow-map uv per unit of normalised depth; reach caps it.
 * slope = change of depth per uv along the lit surface, so a wide blur on a tilted face does not
 * take the face itself for something in the way.
 */
function contactHardening(spread: N, reach: N, slope: N, search: number, taps: number): N {
  return Fn(({ depthTexture, shadowCoord, shadow }: Record<string, N>) => {
    const size = reference('mapSize', 'vec2', shadow).setGroup(renderGroup);
    const z = shadowCoord.z;
    const phi = fract(interleavedGradientNoise(screenCoordinate.xy).add(uShadowFrame.mul(0.61803399))).mul(PI2).toVar();
    const wide = min(reach, z.mul(spread)).toVar();
    const tilt = vec2(slope).toVar();

    const sum = float(0).toVar(), hits = float(0).toVar();
    Loop({ start: int(0), end: int(search), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const away = vogelDiskSample(i, int(search), phi).mul(wide);
      const d = textureLoad(depthTexture, ivec2(shadowCoord.xy.add(away).mul(size))).x;
      const blocks = d.lessThan(z.add(dot(away, tilt))).select(1, 0);
      sum.addAssign(d.mul(blocks));
      hits.addAssign(blocks);
    });

    const lit = float(1).toVar();
    If(hits.greaterThan(0), () => {
      const texel = float(1).div(size.x);
      const radius = max(texel.mul(0.75), min(reach, z.sub(sum.div(hits)).mul(spread)));
      const total = float(0).toVar();
      Loop({ start: int(0), end: int(taps), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
        const away = vogelDiskSample(i, int(taps), phi.add(1.7)).mul(radius);
        total.addAssign(texture(depthTexture, shadowCoord.xy.add(away)).compare(z.add(dot(away, tilt))));
      });
      lit.assign(total.div(taps));
    });
    return lit;
  });
}

/** Stand-in light that three's shadow node renders from; it lights nothing itself. */
class ShadowEye extends THREE.Object3D {
  readonly target = new THREE.Object3D();
  override castShadow = true;
  readonly shadow: THREE.DirectionalLightShadow;
  constructor(mapSize: number) {
    super();
    this.shadow = new THREE.DirectionalLight().shadow;
    this.shadow.mapSize.set(mapSize, mapSize);
  }
}

export interface ShadowFit {
  /** centre of the lit region, active-frame units */
  centre: THREE.Vector3;
  /** half the side of the square it covers */
  half: number;
  /** how far to look towards the light for things that block it */
  depth: number;
}

const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3();

/** The axes of a light, as uniforms. */
interface Axes { right: N; up: N; back: N }

/** One square shadow map aimed along a direction. */
class Eye {
  readonly light: ShadowEye;
  readonly uCentre: N = uniform(new THREE.Vector3());
  readonly uHalf: N = uniform(1);
  private readonly uSpread: N = uniform(0.01);
  private readonly uReach: N = uniform(0.01);
  /** shadow-map uv to normalised depth, for a surface at 45 degrees */
  private readonly uAspect: N = uniform(1);
  readonly node: N;

  constructor(mapSize: number, axes: Axes, private readonly reachTexels: number, search: number, taps: number) {
    this.light = new ShadowEye(mapSize);
    const n = normalWorldGeometry;
    const slope = vec2(dot(n, axes.right), dot(n, axes.up).negate()).div(max(dot(n, axes.back), 0.2)).mul(this.uAspect);
    (this.light.shadow as unknown as { filterNode: N }).filterNode = contactHardening(this.uSpread, this.uReach, slope, search, taps);
    this.node = shadowNode(this.light as unknown as THREE.Light, this.light.shadow);
  }

  /** softness = tangent of the light's angular radius */
  aim(fit: ShadowFit, softness: number): void {
    const { light } = this, s = light.shadow, texel = (2 * fit.half) / s.mapSize.x;
    // Slide in whole texels only, or shadow edges crawl as you move.
    const x = Math.round(fit.centre.dot(right) / texel) * texel;
    const y = Math.round(fit.centre.dot(up) / texel) * texel;
    const z = fit.centre.dot(back);
    light.target.position.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(back, z);
    light.position.copy(light.target.position).addScaledVector(back, fit.depth);
    this.uCentre.value.copy(light.target.position);
    this.uHalf.value = fit.half;

    const c = s.camera, far = fit.depth + fit.half * 2;
    if (c.right !== fit.half || c.far !== far) {
      c.left = c.bottom = -fit.half;
      c.right = c.top = fit.half;
      c.near = 0;
      c.far = far;
      c.updateProjectionMatrix();
    }
    s.bias = (-1.2 * texel) / far;
    s.normalBias = texel * 1.2;
    this.uAspect.value = (2 * fit.half) / far;
    this.uSpread.value = (softness * far) / (2 * fit.half);
    this.uReach.value = this.reachTexels / s.mapSize.x;
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
  }
}

/**
 * Two maps for one light: a fine one that travels with you and a coarse one that always covers the
 * whole machine. Without the coarse map everything past the fine one would light up as if open to
 * the sky; without the fine one there would be no shadow at all at the size of a grain of sand.
 */
export class TwoLevelShadow extends THREE.ShadowBaseNode {
  private readonly near: Eye;
  private readonly whole: Eye;
  private readonly axes: Axes = { right: uniform(new THREE.Vector3(1, 0, 0)), up: uniform(new THREE.Vector3(0, 0, 1)), back: uniform(new THREE.Vector3(0, 1, 0)) };
  private readonly uLit: N = uniform(1);
  private stale = true;

  constructor(light: THREE.DirectionalLight, mapSize: number) {
    super(light);
    this.near = new Eye(mapSize, this.axes, 40, 10, 14);
    this.whole = new Eye(mapSize, this.axes, 24, 8, 10);
    this.whole.light.shadow.autoUpdate = false;
  }

  /** Texels per side; the maps themselves are resized when they are next drawn. */
  set mapSize(side: number) {
    for (const e of [this.near, this.whole]) e.light.shadow.mapSize.set(side, side);
    this.invalidate();
  }

  /** The coarse map is only redrawn when something in the machine has moved. */
  invalidate(): void {
    this.stale = true;
  }

  /**
   * A light that is off draws no maps and reads none. It stays in the scene all the same: taking a
   * light away changes the shader of every material, and compiling those stops the picture.
   */
  set lit(on: boolean) {
    this.uLit.value = on ? 1 : 0;
    this.near.light.shadow.autoUpdate = on;
    if (!on || !this.stale) return;
    this.whole.light.shadow.needsUpdate = true;
    this.stale = false;
  }

  aim(direction: THREE.Vector3, near: ShadowFit, whole: ShadowFit, softness: number): void {
    back.copy(direction).negate().normalize();
    right.set(0, 1, 0).cross(back).normalize();
    up.copy(back).cross(right);
    this.axes.right.value.copy(right);
    this.axes.up.value.copy(up);
    this.axes.back.value.copy(back);
    this.near.aim(near, softness);
    this.whole.aim(whole, softness);
  }

  attach(scene: THREE.Object3D): void {
    for (const e of [this.near, this.whole]) scene.add(e.light, e.light.target);
  }

  override build(builder: N): N {
    builder.addSequentialNode(this);
    return (THREE.ShadowBaseNode.prototype as N).build.call(this, builder);
  }

  override setup(builder: N): N {
    const { near, whole, axes } = this;
    return Fn(() => {
      (this as N).setupShadowPosition(builder);
      const lit = float(0).toVar();
      If(this.uLit.greaterThan(0), () => {
        const p = positionWorld.sub(near.uCentre);
        const edge = max(max(abs(dot(p, axes.right)), abs(dot(p, axes.up))), abs(dot(p, axes.back))).div(near.uHalf);
        const w = smoothstep(0.96, 0.8, edge).toVar();
        If(w.lessThan(1), () => { lit.assign(whole.node); });
        If(w.greaterThan(0), () => { lit.assign(mix(lit, near.node, w)); });
      });
      return lit;
    })();
  }
}
