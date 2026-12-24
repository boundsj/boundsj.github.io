import * as THREE from 'three/webgpu';
import { recurrentDenoise } from 'three/addons/tsl/display/RecurrentDenoiseNode.js';
import { reprojectedBeauty } from 'three/addons/tsl/display/ReprojectedBeautyNode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { temporalDenoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { temporalReproject } from 'three/addons/tsl/display/TemporalReprojectNode.js';
import { haltonSequence } from 'three/addons/math/Halton.js';
import type { Clock } from '../core/clock';
import type { Cues } from '../core/cues';
import type { Quality } from '../core/quality';
import type { Universe } from '../core/universe';
import { LensBlur } from './dof';
import { type Air, Fog } from './fog';
import { type Lamps, lampShadow } from './lamps';
import { Bloom, optics, ScreenEffect, ScreenPass } from './lens';
import type { Look } from './look';
import { type N, T } from './tsl';
import { Haze } from './volumetric';

const {
  Fn, If, builtinIndirectDiffuseContext, builtinIndirectSpecularContext, context, dot, emissive, exp, float, fract, ivec2, log2, max,
  metalness, min, mix, mrt, normalView, output, outputStruct, packNormalToOctahedral, pass, renderOutput, roughness, rtt,
  sRGBTransferEOTF, sRGBTransferOETF, safeHalfFloat, sample, saturation, screenCoordinate, screenSize, screenUV, sin, smoothstep, sqrt, struct, uniform,
  unpackOctahedralToNormal, vec2, vec3, vec4, velocity, velocityViewZ,
} = T;

/** Sub-pixel camera offsets; 32 of them cover every output pixel several times down to a third of its size. */
const JITTER = haltonSequence(2, 3, 32);
/** How many frames the picture remembers at rest, and in fast motion. */
const MEMORY = [40, 12] as const;
/** Frames for which new samples count for less after a change of the internal size. */
const SETTLE = 12;
/** Reconstruction filter: exp(-SHARP d^2), d in output pixels. */
const SHARP = 3;
/** Weight of the soft guess that stands in until enough samples have fallen near a pixel: with a past, and without one. */
const GUESS = 0.02, FRESH = 0.45;

const Resolved = struct({ history: 'vec4', picture: 'vec4' });

/**
 * Collects jittered low-resolution frames into a steady picture at the output resolution.
 *
 * Every pixel is a true weighted average of the samples that fell near it, with the total weight
 * kept in alpha. three's own node normalises and clamps each frame by itself, and clips the
 * history to the few samples of one frame; both errors depend on where a pixel lies between the
 * samples, which prints the ratio of the two pixel grids on every gradient as fine lines. Here the
 * history is asked first whether it explains the new samples, and only clipped when it does not.
 */
class Upscaler {
  readonly output: N;
  private readonly restart = uniform(1);
  /** 1 just after the internal size changed, falling to 0 */
  private readonly doubt = uniform(0);
  private readonly depthKept = uniform(0);
  private innerWidth = 0;
  /** near and far, now and a frame ago */
  private readonly planes = uniform(new THREE.Vector4());
  private readonly resolve = new ScreenPass('upscale', { history: true, formats: [THREE.RGBAFormat, THREE.RGBAFormat] });
  private readonly effect: ScreenEffect;
  private readonly steady = new THREE.Matrix4();
  private readonly shift = new THREE.Matrix4();
  private step = 0;
  private offset = false;

  constructor(
    private readonly colour: N, private readonly glow: N, private readonly depth: N, private readonly motion: N,
    /** offset of this frame's samples from their pixel centres, in internal pixels */
    private readonly jitter: N,
    private readonly camera: THREE.PerspectiveCamera, private readonly pre: N,
  ) {
    const r = this.accumulate();
    this.resolve.material.fragmentNode = outputStruct(r.get('history'), r.get('picture'));
    this.effect = new ScreenEffect([colour, depth, motion], [this.resolve], (renderer, w, h) => {
      const p = this.planes.value as THREE.Vector4;
      p.set(camera.near, camera.far, p.x, p.y);
      // The pre-pass loses its last depth when the internal size changes.
      this.depthKept.value = this.innerWidth === pre.renderTarget.width ? 1 : 0;
      this.innerWidth = pre.renderTarget.width;
      this.resolve.draw(renderer, w, h);
      this.restart.value = 0;
      this.doubt.value = Math.max(0, this.doubt.value - 1 / SETTLE);
      return this.picture;
    });
    this.output = this.effect.output;

    // Whichever temporal node is set up first owns the camera's sub-pixel jitter. The reflection
    // denoiser sits upstream, so it would win and never jitter, leaving nothing to reconstruct from.
    const setup = this.effect.setup.bind(this.effect);
    this.effect.setup = (builder: N) => {
      const state = builder.context.renderPipelineState;
      if (builder.renderPipeline && state && !state.viewOffsetOwner) {
        state.viewOffsetOwner = this.effect;
        T.OnBeforeRenderPipeline(() => this.offsetCamera(pre.renderTarget.width, pre.renderTarget.height));
        T.OnAfterRenderPipeline(() => this.restoreCamera());
      }
      return setup(builder);
    };
  }

  /** the picture as drawn last */
  get picture(): THREE.Texture {
    return this.resolve.target.textures[1]!;
  }

  /** The next frame starts from nothing. */
  cut(): void {
    this.restart.value = 1;
  }

  dispose(): void {
    this.effect.dispose();
  }

  /**
   * The internal size is about to change. Reflections and bounced light start over with one noisy
   * frame, so the picture leans on what it already has until they have recovered.
   */
  settle(): void {
    this.doubt.value = 1;
  }

  private offsetCamera(width: number, height: number): void {
    const { camera } = this;
    const x = JITTER[this.step]![0]!, y = JITTER[this.step]![1]!;
    this.step = (this.step + 1) % JITTER.length;
    this.jitter.value.set(x - 0.5, y - 0.5);
    this.steady.copy(camera.projectionMatrix);
    this.offset = true;
    // Motion is measured without the offset.
    velocity.setProjectionMatrix(this.steady);
    camera.projectionMatrix.premultiply(this.shift.makeTranslation((-2 * (x - 0.5)) / width, (2 * (y - 0.5)) / height, 0));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  private restoreCamera(): void {
    // The callbacks are registered halfway through the first frame.
    if (!this.offset) return;
    this.offset = false;
    this.camera.projectionMatrix.copy(this.steady);
    this.camera.projectionMatrixInverse.copy(this.steady).invert();
    velocity.setProjectionMatrix(null);
  }

  private accumulate(): N {
    const { colour, depth, motion, jitter, planes, resolve } = this;
    const old = this.pre.getPreviousTextureNode('depth');
    // Averages are taken of c / (1 + c), so that one hot sample cannot outvote the rest.
    const pack = (c: N): N => c.div(max(c.r, max(c.g, c.b)).add(1));
    const unpack = (c: N): N => c.div(max(c.r, max(c.g, c.b)).oneMinus().max(1e-3));
    const distance = (d: N, near: N, far: N): N => near.mul(far).div(far.sub(d.mul(far.sub(near))));

    return Fn(() => {
      const inner = vec2(colour.size()).toConst();
      const ratio = screenSize.div(inner).toConst();
      const p = screenCoordinate.xy.div(ratio).toConst();
      const closest = p.sub(0.5).sub(jitter).round().toConst();
      const top = ivec2(inner).sub(1).toConst();

      const taps: { colour: N; offset: N }[] = [];
      const nearest = float(2).toVar(), mover = ivec2(closest).toVar(), lamp = float(0).toVar();
      const sum = vec4(0).toVar(), soft = vec4(0).toVar(), mean = vec3(0).toVar(), square = vec3(0).toVar();
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const tap = closest.add(vec2(x, y)).toConst();
        const at = ivec2(tap).clamp(ivec2(0), top).toConst();
        const c = pack(safeHalfFloat(colour.load(at)).rgb).toConst();
        const offset = tap.add(0.5).add(jitter).sub(p).toConst();
        const near2 = dot(offset, offset).toConst();
        const away = offset.mul(ratio).toConst();
        sum.addAssign(vec4(c, 1).mul(exp(dot(away, away).mul(-SHARP))));
        soft.addAssign(vec4(c, 1).mul(exp(near2.mul(-2))));
        mean.addAssign(c);
        square.addAssign(c.mul(c));
        taps.push({ colour: c, offset });
        lamp.assign(max(lamp, dot(this.glow.load(at).rgb, vec3(1))));
        const d = depth.load(at).r.toConst();
        If(d.lessThan(nearest), () => { nearest.assign(d); mover.assign(at); });
      }
      mean.divAssign(9);
      const spread = sqrt(square.div(9).sub(mean.mul(mean)).max(0)).toConst();

      // Where this was a frame ago, and whether something else stood in front of it then.
      const flow = motion.load(mover).toConst();
      const uv = screenUV.sub(flow.xy.mul(vec2(0.5, -0.5))).toConst();
      const speed = flow.xy.mul(0.5).mul(screenSize).length().toConst();
      const expected = distance(nearest, planes.x, planes.y).add(flow.z).toConst();
      const oldSize = vec2(old.size()).toConst();
      const farthest = float(0).toVar(), closestThen = float(1e9).toVar();
      for (const [x, y] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const at = ivec2(uv.mul(oldSize).add(vec2(x, y))).clamp(ivec2(0), ivec2(oldSize).sub(1));
        const z = distance(old.load(at).r, planes.z, planes.w).toConst();
        farthest.assign(max(farthest, z));
        closestThen.assign(min(closestThen, z));
      }
      const inside = uv.greaterThanEqual(0).all().and(uv.lessThanEqual(1).all());
      const known = inside.and(farthest.greaterThan(expected.mul(0.96)).or(this.depthKept.lessThan(0.5))).and(this.restart.lessThan(0.5)).toConst();

      // Lights carry no motion vectors, so wherever one has just come or gone the past is suspect.
      const lit = smoothstep(0.02, 0.2, lamp).toConst();
      const wasLit = known.select(resolve.last[1].sample(uv).level(0).a.mul(0.85).sub(0.02).max(0), 0).toConst();
      const changed = closestThen.div(expected).sub(1).abs().greaterThan(0.04).and(this.depthKept.greaterThan(0.5));

      const past = vec4(0).toVar();
      If(known, () => {
        past.assign(this.sharpHistory(uv));
        // Does the remembered picture predict what the new samples see?
        const miss = vec3(0).toVar(), was = vec3(0).toVar(), wasSquare = vec3(0).toVar();
        for (const t of taps) {
          const h = resolve.last[0].sample(uv.add(t.offset.div(inner))).level(0).rgb.toConst();
          miss.addAssign(t.colour.sub(h));
          was.addAssign(h);
          wasSquare.addAssign(h.mul(h));
        }
        const wasSpread = sqrt(wasSquare.div(9).sub(was.mul(was).div(81)).max(0));
        const error = miss.abs().div(9).div(max(spread, wasSpread).add(0.02)).toConst();
        const agrees = smoothstep(0.7, 1.4, max(error.r, max(error.g, error.b))).oneMinus().mul(smoothstep(0.1, 1.5, speed).oneMinus());
        const trust = max(agrees, this.doubt.mul(2).min(1)).mul(0.96).mul(lit.sub(wasLit).abs().oneMinus()).mul(changed.select(0, 1)).toConst();
        const reach = spread.mul(mix(float(0.8), 1.25, trust)).add(1e-4).mul(this.doubt.mul(2).add(1)).toConst();
        const off = past.rgb.sub(mean).toConst();
        const over = off.abs().div(reach).toConst();
        const clipped = mean.add(off.div(max(1, max(over.r, max(over.g, over.b)))));
        past.rgb.assign(mix(clipped, past.rgb, trust));
        const perFrame = ratio.x.mul(ratio.y).reciprocal().mul(Math.PI / SHARP);
        const memory = mix(float(MEMORY[0]), MEMORY[1], smoothstep(0, 16, speed)).mul(mix(float(0.25), 1, trust));
        past.a.assign(min(past.a, memory.mul(perFrame)));
      });

      sum.mulAssign(known.select(this.doubt.mul(-0.85).add(1), 1));
      const total = past.a.add(sum.a).toConst();
      const guess = soft.rgb.div(soft.a).toConst();
      // One frame alone is a coarse grid. Where that is all there is, a soft edge beats a dotted one.
      const lean = exp(past.a.mul(-1.5)).mul(FRESH).add(GUESS).toConst();
      const result = past.rgb.mul(past.a).add(sum.rgb).add(guess.mul(lean)).div(total.add(lean)).max(0).toConst();
      return Resolved(vec4(result, total), vec4(unpack(result), max(lit, wasLit)));
    })();
  }

  /** Catmull-Rom from five bilinear reads: repeated resampling under motion must not blur. */
  private sharpHistory(uv: N): N {
    const last = this.resolve.last[0];
    const pos = uv.mul(screenSize).toConst();
    const mid = pos.sub(0.5).floor().add(0.5).toConst();
    const f = pos.sub(mid).toConst();
    const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)).toConst();
    const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1).toConst();
    const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5)).toConst();
    const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toConst();
    const w12 = w1.add(w2).toConst();
    const near = mid.sub(1).div(screenSize).toConst(), far = mid.add(2).div(screenSize).toConst();
    const centre = mid.add(w2.div(w12)).div(screenSize).toConst();
    const total = vec4(0).toVar(), weight = float(0).toVar();
    const read = (x: N, y: N, w: N): void => {
      const k = w.toConst();
      total.addAssign(last.sample(vec2(x, y)).level(0).mul(k));
      weight.addAssign(k);
    };
    read(centre.x, near.y, w12.x.mul(w0.y));
    read(near.x, centre.y, w0.x.mul(w12.y));
    read(centre.x, centre.y, w12.x.mul(w12.y));
    read(far.x, centre.y, w3.x.mul(w12.y));
    read(centre.x, far.y, w12.x.mul(w3.y));
    return total.div(weight).max(0);
  }
}

const { getDrawingBufferSize } = THREE.WebGPURenderer.prototype;

/**
 * The tracing and denoising nodes size themselves to the drawing buffer and read depth texel for
 * texel, which only works at native resolution. Here everything before the upscaler runs at the
 * internal resolution, so report that size to them while they update. It is worked out the way the
 * passes do it, not read from them: after a change of scale the main pass is resized last.
 */
function atInternalResolution(node: N, beauty: N): N {
  const update = node.updateBefore.bind(node);
  node.updateBefore = (frame: N) => {
    const r = frame.renderer;
    const reported = r.getDrawingBufferSize;
    r.getDrawingBufferSize = (out: THREE.Vector2) => getDrawingBufferSize.call(r, out).multiplyScalar(beauty.getResolutionScale()).floor();
    try {
      return update(frame);
    } finally {
      r.getDrawingBufferSize = reported;
    }
  };
  return node;
}

/**
 * The other half of the above: a node updates the passes it reads from inside its own update, so
 * they would see the reported size and scale it down a second time.
 */
function atOutputResolution(node: N): N {
  const update = node.updateBefore.bind(node);
  node.updateBefore = (frame: N) => {
    const r = frame.renderer;
    const reported = r.getDrawingBufferSize;
    r.getDrawingBufferSize = getDrawingBufferSize;
    try {
      return update(frame);
    } finally {
      r.getDrawingBufferSize = reported;
    }
  };
  return node;
}

/** At every cut and change of size this node makes a new copy of the last normals; three does not free the old one. */
function freeOldNormals(node: N): N {
  const update = node.updateBefore.bind(node);
  node.updateBefore = (frame: N) => {
    const old = node._previousNormalTexture;
    update(frame);
    if (node._previousNormalTexture !== old) frame.renderer._textures._destroyTexture(old);
  };
  return node;
}

/** Scene light at which the grade reaches white and HDR highlights begin, where they stop, and how bright they get. */
const HOT = { from: 8, to: 100, gain: 4 } as const;

/** Whether to draw for a display that can show more than white. `?hdr` and `?sdr` decide by hand. */
export function wantsHdr(): boolean {
  const params = new URLSearchParams(import.meta.env.DEV ? location.search : '');
  return !params.has('sdr') && (params.has('hdr') || matchMedia('(dynamic-range: high)').matches);
}

/** Individual effects can be switched off for debugging and for the fallback path. */
export type Effect = 'gi' | 'ssr' | 'haze' | 'taau' | 'dof' | 'bloom';

/**
 * Frame order: pre-pass -> GI and glossy reflections traced against last frame's picture and
 * denoised over time -> beauty, whose materials apply their own BRDF to both -> light shafts ->
 * temporal upscale -> lens (focus, bloom) -> grade.
 */
export class RenderStack {
  private pipeline: THREE.RenderPipeline;
  private readonly nodes: Record<string, N> = {};
  private readonly buffer = new THREE.Vector2();
  private haze: Haze | null = null;
  private fog: Fog | null = null;
  /** the air of the voyage; clear everywhere else */
  readonly air: Air = { density: 0, beam: 0, halo: 0, tint: new THREE.Color(0, 0, 0) };
  private upscaler: Upscaler | null = null;
  private blur: LensBlur | null = null;
  private bloom: Bloom | null = null;
  private internal = 1;
  private readonly u = {
    exposure: uniform(1), bloom: uniform(0.3),
    vignette: uniform(0.3), grain: uniform(0.02), aberration: uniform(0), saturation: uniform(1), contrast: uniform(1),
    warp: uniform(0), seed: uniform(0), turn: uniform(0), aspect: uniform(1.777),
  };

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private quality: Quality,
    private readonly lamps: Lamps,
    private off: ReadonlySet<Effect> = new Set(),
    /** the canvas takes values above white */
    private readonly hdr = false,
  ) {
    this.pipeline = new THREE.RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
      // The plain picture: these read depth and shadow maps in ways WebGL has no words for.
      this.off = new Set<Effect>([...off, 'gi', 'ssr', 'haze', 'taau', 'dof']);
      renderer.shadowMap.enabled = false;
    }
    this.trace();
    this.finish();
  }

  get internalScale(): number {
    return this.internal;
  }

  /** The least and the most that may be. Without the upscaler nothing would bring a smaller picture back to size. */
  get scales(): readonly [least: number, most: number] {
    return this.off.has('taau') ? [1, 1] : [this.quality.minInternalScale, this.quality.internalScale];
  }

  setInternalScale(s: number): void {
    if (s !== this.internal) this.upscaler?.settle();
    this.internal = s;
    const n = this.nodes;
    n.pre?.setResolutionScale(s);
    n.beauty?.setResolutionScale(s);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.finish();
  }

  /** Forget every earlier frame: the next picture has nothing to do with the last one. */
  cut(): void {
    const n = this.nodes;
    // three's nodes have no reset of their own; these are what they check for a usable history.
    n.past?._previousSize.set(0, 0);
    if (n.giClean) n.giClean._historyValid.value = false;
    n.reproj?._historyRenderTarget.setSize(1, 1);
    this.upscaler?.cut();
    this.blur?.cut();
    this.bloom?.cut();
  }

  /**
   * What is drawn and traced at the internal resolution. Built once and kept through every change of
   * quality, because all materials of the scene are compiled against these nodes.
   */
  private trace(): void {
    const { scene, camera, off, nodes: n } = this;

    // Pre-pass: normals, metal/rough, motion, depth. No lighting.
    const pre = (n.pre = atOutputResolution(pass(scene, camera)));
    pre.transparent = false;
    pre.setMRT(mrt({
      output: packNormalToOctahedral(normalView),
      metalrough: vec2(metalness, roughness),
      velocity: vec3(velocity, velocityViewZ),
    }));
    const nTex = pre.getTexture('output');
    nTex.format = THREE.RGFormat;
    nTex.minFilter = nTex.magFilter = THREE.NearestFilter;
    const mrTex = pre.getTexture('metalrough');
    mrTex.type = THREE.UnsignedByteType;
    mrTex.format = THREE.RGFormat;
    pre.getTexture('velocity').format = THREE.RGBAFormat;
    pre.getTexture('depth').type = THREE.FloatType;

    const preNormal = pre.getTextureNode();
    const preDepth = pre.getTextureNode('depth');
    const preVelocity = pre.getTextureNode('velocity');
    const preMetalRough = pre.getTextureNode('metalrough');
    const decode = (v: N): N => unpackOctahedralToNormal(v.rg);
    const normal = sample((uv: N) => decode(preNormal.sample(uv)));

    // Beauty. Declared first because GI and reflections trace its previous frame.
    const beauty = (n.beauty = atOutputResolution(pass(scene, camera)));
    beauty.setMRT(mrt({ output, emissive: vec4(emissive, output.a) }));
    beauty.getTexture('emissive').type = THREE.HalfFloatType;
    beauty.getTexture('depth').type = THREE.FloatType;

    const inner = (node: N): N => atInternalResolution(node, beauty);
    n.past = reprojectedBeauty(beauty, pre);
    const history = (n.history = inner(rtt(n.past)));
    let ctx: N = null;

    if (!off.has('gi')) {
      const gi: N = (n.gi = inner(ssgi(history, preDepth, normal, camera)));
      // Denoised, half size cannot be told from full size. The same is not true of reflections.
      gi.resolutionScale = 0.5;
      gi.useScreenSpaceSampling.value = false;
      const raw = (n.giRaw = inner(rtt(vec4(gi.getGINode().rgb, gi.getAONode().r))));
      const clean: N = (n.giClean = inner(temporalDenoise(raw, { depth: preDepth, normal, camera, velocity: preVelocity, alpha: true })));
      const s = clean.sample(screenUV);
      ctx = builtinIndirectDiffuseContext(vec4(s.rgb.mul(Math.PI), s.a.oneMinus()));
    }

    if (!off.has('ssr')) {
      const r: N = (n.ssr = inner(ssr(history, preDepth, normal, {
        camera, stochastic: true, roughnessNode: preMetalRough.g,
      })));
      r.stepExponent = 3;
      r.maxLuminance.value = 24;
      const hit = r.getHitDistanceNode();
      const reproj: N = (n.reproj = inner(freeOldNormals(temporalReproject(r.getTextureNode(), preDepth, preNormal, preVelocity, camera, {
        mode: 'specular', accumulate: false, normalDecode: decode, hitDistance: hit,
      }))));
      reproj.maxFrames.value = 16;
      reproj.clampIntensity.value = 0.25;
      const clean: N = (n.ssrClean = inner(recurrentDenoise(reproj, camera, {
        depth: preDepth, normal, raw: r, hitDistance: hit, metalRoughness: preMetalRough, mode: 'specular', accumulate: true,
      })));
      clean.lumaPhi.value = 0.75; clean.depthPhi.value = 20; clean.normalPhi.value = 0.3; clean.roughnessPhi.value = 100;
      clean.radius.value = 1.5; clean.alphaPhi.value = 5; clean.strength.value = 0.725; clean.adapt.value = 0.5;
      reproj.setHistoryTexture(clean);
      ctx = builtinIndirectSpecularContext(clean.getTextureNode().sample(screenUV), ctx);
    }
    // The pre-pass is only drawn for the steps above and for the upscaler.
    beauty.contextNode = off.has('taau') ? ctx : context(ctx, { lampShadow: lampShadow(preDepth, preMetalRough, this.u.turn) });
    // Without the upscaler, as on WebGL, the pre-pass may not be drawn at all.
    const track = off.has('taau') ? null : { motion: preVelocity, picture: () => this.upscaler!.picture };
    this.bloom = off.has('bloom') ? null : new Bloom(beauty.getTextureNode('emissive'), track);
  }

  /** How much work goes into the above, and the way from there to the screen. */
  private finish(): void {
    const { camera, quality: q, off, u, nodes: { pre, beauty, gi, ssr: mirror } } = this;
    if (gi) {
      gi.sliceCount.value = q.gi.slices;
      gi.stepCount.value = q.gi.steps;
    }
    if (mirror) {
      mirror.quality.value = q.ssr.quality;
      mirror.binaryRefine = q.ssr.refine;
    }
    this.haze?.dispose();
    this.fog?.dispose();
    this.upscaler?.dispose();
    this.blur?.dispose();

    const beautyColor = beauty.getTextureNode('output'), preDepth = pre.getTextureNode('depth'), preVelocity = pre.getTextureNode('velocity');
    // The offset of the samples is shared by everything that has to find a pixel's place in the world.
    const jitter = off.has('taau') ? null : uniform(new THREE.Vector2());
    this.haze = off.has('haze') ? null : new Haze(beautyColor, preDepth, jitter, q.volumetricSteps);
    let img: N = this.haze?.output ?? beautyColor;
    this.fog = off.has('haze') ? null : new Fog(img, preDepth, jitter, q.volumetricSteps, this.lamps);
    if (this.fog) img = this.fog.output;
    this.upscaler = jitter && new Upscaler(img, beauty.getTextureNode('emissive'), preDepth, preVelocity, jitter, camera, pre);
    if (this.upscaler) img = this.upscaler.output;

    this.blur = null;
    if (!off.has('dof')) {
      this.blur = new LensBlur(img, preDepth, preVelocity, jitter, camera, q.dofTaps);
      img = this.blur.output;
    }

    let color: N = optics(img, u.aberration, u.warp, u.turn);
    if (this.bloom) color = color.add(this.bloom.output.sample(screenUV).rgb.mul(u.bloom));

    this.pipeline.outputNode = this.debugView(this.grade(color));
    this.pipeline.needsUpdate = true;
    this.setInternalScale(this.scales[1]);
  }

  /** From scene light to the screen: exposure, a filmic curve, contrast, then the lens and the print. */
  grade(light: N): N {
    const { u } = this;
    let color = renderOutput(vec4(light.mul(u.exposure), 1), THREE.AgXToneMapping, THREE.SRGBColorSpace).rgb;
    color = color.sub(0.5).mul(u.contrast).add(0.5);
    color = saturation(color, u.saturation);
    const p = screenUV.sub(0.5).mul(vec2(u.aspect, 1));
    color = color.mul(mix(float(1), smoothstep(1.15, 0.25, p.length()), u.vignette));
    if (this.hdr) {
      // The print stays as it is; only what is far brighter than paper white is allowed to shine.
      const hot = light.mul(u.exposure).toConst();
      const stops = log2(max(hot.r, max(hot.g, hot.b)).max(1e-4));
      const shine = smoothstep(Math.log2(HOT.from), Math.log2(HOT.to), stops).mul(HOT.gain - 1).add(1).toConst();
      color = shine.greaterThan(1).select(sRGBTransferOETF(sRGBTransferEOTF(color.max(0)).mul(shine)), color);
    }
    const noise = fract(sin(dot(screenCoordinate.xy.add(u.seed), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
    const luma = dot(color, vec3(0.2126, 0.7152, 0.0722)).min(1);
    color = color.add(noise.mul(u.grain).mul(luma.oneMinus().mul(0.7).add(0.3)));
    return vec4(color.max(0), 1);
  }

  /** `?view=ssr` and friends show one buffer instead of the finished picture. */
  private debugView(final: N): N {
    const n = this.nodes;
    const name = new URLSearchParams(import.meta.env.DEV ? location.search : '').get('view');
    // Keep the finished picture in the graph, otherwise the traced buffers have no history to read.
    const show = (c: N): N => vec4(c, 1).add(final.mul(0));
    switch (name) {
      case 'ssr': return show(n.ssr.getTextureNode().sample(screenUV).rgb);
      case 'ssra': return show(n.ssr.getTextureNode().sample(screenUV).aaa);
      case 'ssrdn': return show(n.ssrClean.getTextureNode().sample(screenUV).rgb);
      case 'ssrdna': return show(n.ssrClean.getTextureNode().sample(screenUV).aaa);
      case 'gi': return show(n.giClean.sample(screenUV).rgb);
      case 'ao': return show(n.giClean.sample(screenUV).aaa);
      case 'normal': return show(unpackOctahedralToNormal(n.pre.getTextureNode().sample(screenUV).rg).mul(0.5).add(0.5));
      case 'rough': return show(vec3(n.pre.getTextureNode('metalrough').sample(screenUV).rg, 0));
      case 'velocity': return show(n.pre.getTextureNode('velocity').sample(screenUV).rgb.abs().mul(40));
      case 'emissive': return show(n.beauty.getTextureNode('emissive').sample(screenUV).rgb);
      default: {
        const v = name && this.blur?.view(name);
        return v ? show(v) : final;
      }
    }
  }

  update(look: Look, universe: Universe, cues: Cues, clock: Clock): void {
    const { u, nodes: n } = this, size = universe.localSize, unit = universe.active.unit;
    this.haze?.update(look, universe, cues, clock);
    this.fog?.update(universe, clock, this.air);
    const buf = this.renderer.getDrawingBufferSize(this.buffer);
    this.blur?.setLens(look.focus / unit, look.aperture * size);
    u.exposure.value = look.exposure;
    u.bloom.value = look.bloom;
    u.vignette.value = look.vignette;
    u.grain.value = look.grain;
    u.aberration.value = look.aberration;
    u.saturation.value = look.saturation;
    u.contrast.value = look.contrast;
    u.warp.value = look.warp;
    u.turn.value = clock.frame % 64;
    u.seed.value = (clock.frame * 17.13) % 1000;
    u.aspect.value = buf.x / Math.max(1, buf.y);
    if (n.gi) {
      n.gi.radius.value = size * 0.6;
      n.gi.thickness.value = size * 0.12;
      n.gi.giIntensity.value = 8;
      n.gi.aoIntensity.value = 1.2;
    }
    if (n.ssr) {
      n.ssr.maxDistance.value = size * 4;
      n.ssr.thickness.value = size * 0.06;
    }
  }

  render(): void {
    this.pipeline.render();
  }
}
