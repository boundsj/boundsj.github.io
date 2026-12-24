import * as THREE from 'three/webgpu';
import { METALS, PADS } from '../../data/wiring';
import { type N, T } from '../../render/tsl';

const {
  dot, float, Fn, fract, int, interleavedGradientNoise, ivec2, Loop, max, min, PI2, screenCoordinate, texture, textureLoad, uniform, uniformArray,
  vec2, vec3, vogelDiskSample,
} = T;

/** Each map covers half the width of the one before; together they reach from the rim to a single fin. */
const LEVELS = 8;
const TILE = 1024;
const WIDEST = 17_000;
const FAR = 70_000;
/** tangent of the lamp's angular radius */
const SOFT = 0.045;

/** Height of the canyon's edge at a distance from its axis. */
const levelAt = (half: number): number => METALS.find((m) => m.open.hx >= half)?.floor ?? PADS.top;

/**
 * Shadows of the one hard lamp in the canyon. Neither moves, so the maps are drawn once at load and
 * cost only the lookup. They are nested round the axis, which is where detail gets finer.
 */
export class BakedShadow {
  private readonly depth = new THREE.DepthTexture(TILE * LEVELS, TILE, THREE.FloatType);
  private readonly right: THREE.Vector3;
  private readonly up: THREE.Vector3;
  private readonly tiles: THREE.Vector4[] = [];
  /** moves the sampling pattern from frame to frame, for the temporal filter to average */
  readonly uTurn: N = uniform(0);

  constructor(private readonly towards: THREE.Vector3) {
    this.right = new THREE.Vector3(0, 1, 0).cross(towards).normalize();
    this.up = towards.clone().cross(this.right);
    this.depth.compareFunction = THREE.LessEqualCompare;
    for (let i = 0; i < LEVELS; i++) {
      const half = WIDEST / 2 ** i;
      this.tiles.push(new THREE.Vector4(0, levelAt(half * 0.55) * 0.8, 0, half));
    }
  }

  bake(renderer: THREE.WebGPURenderer, geometries: THREE.BufferGeometry[]): void {
    const scene = new THREE.Scene(), material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    for (const g of geometries) scene.add(new THREE.Mesh(g, material));
    const target = new THREE.RenderTarget(TILE * LEVELS, TILE, { depthTexture: this.depth, format: THREE.RedFormat });
    target.scissorTest = true;
    const before = { target: renderer.getRenderTarget(), clear: renderer.autoClear };
    renderer.setRenderTarget(target);
    this.tiles.forEach((t, i) => {
      const eye = new THREE.OrthographicCamera(-t.w, t.w, t.w, -t.w, 0, FAR * 2);
      eye.position.set(t.x, t.y, t.z).addScaledVector(this.towards, FAR);
      eye.up.copy(this.up);
      eye.lookAt(t.x, t.y, t.z);
      eye.updateMatrixWorld();
      target.viewport.set(i * TILE, 0, TILE, TILE);
      target.scissor.set(i * TILE, 0, TILE, TILE);
      renderer.autoClear = i === 0;
      renderer.render(scene, eye);
    });
    renderer.setRenderTarget(before.target);
    renderer.autoClear = before.clear;
    material.dispose();
  }

  /** 1 where the lamp reaches point p (nanometres) on a surface with normal n. */
  readonly light: N = Fn(([p, n]: N[], builder: N) => {
    const tiles = uniformArray(this.tiles, 'vec4');
    const [right, up, towards] = [this.right, this.up, this.towards].map((v) => vec3(v.x, v.y, v.z));
    const within = (i: N): N => {
      const t = tiles.element(i), q = p.sub(t.xyz);
      return max(dot(q, right).abs(), dot(q, up).abs()).lessThan(t.w.mul(0.93));
    };
    const pick = float(0).toVar();
    for (let i = 1; i < LEVELS; i++) pick.assign(within(int(i)).select(float(i), pick));
    const tile = tiles.element(int(pick)).toVar(), half = tile.w, texel = half.mul(2 / TILE);
    // Step off the surface, further where the lamp grazes it.
    const facing = dot(n, towards).clamp(0, 1);
    const q = p.sub(tile.xyz).add(n.mul(texel).mul(facing.oneMinus().mul(2).add(0.6))).toVar();
    // WebGL counts rows from the bottom and cannot read a comparison texture directly, so there the blur is fixed.
    const webgpu = builder.renderer.coordinateSystem === THREE.WebGPUCoordinateSystem, down = webgpu ? -1 : 1;
    const at = vec2(dot(q, right), dot(q, up).mul(down)).div(half).mul(0.5).add(0.5).toVar();
    const z = float(FAR).sub(dot(q, towards)).sub(texel.mul(0.8)).div(FAR * 2).toVar();

    const phi = fract(interleavedGradientNoise(screenCoordinate.xy).add(this.uTurn.mul(0.61803399))).mul(PI2).toVar();
    const inTile = (uv: N): N => vec2(uv.x.clamp(0.001, 0.999).add(pick).div(LEVELS), uv.y);
    const spread = float(SOFT * FAR).div(half), widest = float(26 / TILE);
    const sum = float(0).toVar(), hits = float(webgpu ? 0 : 1).toVar();
    if (webgpu) Loop({ start: int(0), end: int(6), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const uv = inTile(at.add(vogelDiskSample(i, int(6), phi).mul(widest)));
      const d = textureLoad(this.depth, ivec2(uv.mul(vec2(TILE * LEVELS, TILE)))).x;
      const blocks = d.lessThan(z).select(1, 0);
      sum.addAssign(d.mul(blocks));
      hits.addAssign(blocks);
    });
    const radius = webgpu ? max(1.1 / TILE, min(widest, z.sub(sum.div(max(hits, 1))).mul(spread))) : float(3 / TILE);
    const lit = float(0).toVar();
    Loop({ start: int(0), end: int(9), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      lit.addAssign(texture(this.depth, inTile(at.add(vogelDiskSample(i, int(9), phi.add(1.7)).mul(radius)))).compare(z));
    });
    // Beyond the widest map lies only the flat plate.
    const covered = max(at.x.sub(0.5).abs(), at.y.sub(0.5).abs()).lessThan(0.47);
    return hits.greaterThan(0).and(covered).select(lit.div(9), 1);
  });
}
