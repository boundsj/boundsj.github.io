import * as THREE from 'three/webgpu';
import { type N, T } from './tsl';

const {
  Fn, If, abs, dot, float, fract, interleavedGradientNoise, ivec2, max, min, mix, passTexture, positionGeometry, context,
  screenCoordinate, screenSize, screenUV, smoothstep, texture, uniform, vec2, vec3, vec4,
} = T;

interface PassOptions {
  /** one entry per attachment; colour with alpha when left out */
  formats?: readonly THREE.PixelFormat[];
  /** keep the previous result readable as `last` */
  history?: boolean;
}

/** One triangle that covers the screen. */
const cover = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** One full-screen draw into half-float textures of its own. */
export class ScreenPass {
  /** what the pass drew last, one texture node per attachment */
  readonly out: N[];
  /** what it drew the time before; empty without a history */
  readonly last: N[];
  readonly material = new THREE.NodeMaterial();
  /** what is drawn: the screen, and whatever is added on top of it */
  readonly layers = new THREE.Group();
  private readonly targets: THREE.RenderTarget[];

  constructor(name: string, { formats = [THREE.RGBAFormat], history = false }: PassOptions = {}) {
    this.material.name = name;
    this.material.vertexNode = vec4(positionGeometry.xy, 0, 1);
    const screen = new THREE.Mesh(cover, this.material);
    screen.frustumCulled = false;
    this.layers.add(screen);
    this.targets = Array.from({ length: history ? 2 : 1 }, () => {
      const t = new THREE.RenderTarget(1, 1, { count: formats.length, depthBuffer: false, type: THREE.HalfFloatType });
      t.textures.forEach((tex, i) => { tex.format = formats[i]!; tex.name = `${name}.${i}`; });
      return t;
    });
    this.out = this.targets[0]!.textures.map((t) => texture(t));
    this.last = history ? this.targets[1]!.textures.map((t) => texture(t)) : [];
  }

  get target(): THREE.RenderTarget {
    return this.targets[0]!;
  }

  draw(renderer: THREE.WebGPURenderer, width: number, height: number): void {
    if (this.last.length) {
      this.targets.reverse();
      this.last.forEach((n, i) => { n.value = this.targets[1]!.textures[i]; });
      this.target.textures.forEach((t, i) => { this.out[i].value = t; });
    }
    for (const t of this.targets) t.setSize(width, height);
    renderer.setRenderTarget(this.target);
    renderer.render(this.layers, flat);
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
    this.material.dispose();
  }
}

const drawSize = new THREE.Vector2();

/**
 * A node whose picture is drawn by a chain of passes just before anything reads it. `run` gets the
 * output size in pixels and returns the texture that holds the result; returning an input texture
 * is how an effect that is turned off costs nothing.
 */
export class ScreenEffect extends THREE.Node {
  static get type(): string {
    return 'ScreenEffect';
  }

  readonly output: N;
  private saved: N;

  constructor(
    private readonly reads: N[], private readonly passes: ScreenPass[],
    private readonly run: (renderer: THREE.WebGPURenderer, width: number, height: number) => THREE.Texture,
  ) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this.output = passTexture(this, passes.at(-1)!.target.texture);
  }

  override setup(builder: N): N {
    // Inputs first: nodes run in the order they are built.
    for (const n of this.reads) n.build(builder);
    for (const p of this.passes) p.material.contextNode = context(builder.getSharedContext());
    return this.output;
  }

  override updateBefore(frame: N): undefined {
    const renderer: THREE.WebGPURenderer = frame.renderer;
    this.saved = THREE.RendererUtils.resetRendererState(renderer, this.saved);
    renderer.getDrawingBufferSize(drawSize);
    this.output.value = this.run(renderer, drawSize.x, drawSize.y);
    THREE.RendererUtils.restoreRendererState(renderer, this.saved);
  }

  override dispose(): void {
    super.dispose();
    for (const p of this.passes) p.dispose();
  }
}

/** Sizes of the bloom: a quarter of the picture's resolution, then half of that, and so on. */
const BLOOM_LEVELS = 6;
/** Share handed down to the next larger size. High = wide and faint. */
const BLOOM_CARRY = 0.74;
/** How many times brighter than what is there now the memory of a light may be. */
const BLOOM_ECHO = 2;

/** What tells where a light has gone: the motion of the surfaces, and the finished picture before the lens. */
export interface Tracking {
  motion: N;
  picture: () => THREE.Texture;
}

/**
 * Glare of the emissive parts alone, so that a lit pulse glows and a bright wall does not. A pyramid
 * of halvings and doublings whose weights add up to one: light is spread out, never added.
 */
export class Bloom {
  readonly output: N;
  private readonly effect: ScreenEffect;
  private readonly down: ScreenPass[];
  private readonly up: ScreenPass[];
  private readonly fresh = uniform(1);
  private readonly picture = texture(new THREE.Texture());

  /** @param track null where nobody keeps track */
  constructor(emissive: N, track: Tracking | null) {
    this.down = Array.from({ length: BLOOM_LEVELS }, (_, i) => new ScreenPass(`bloom.down${i}`, { history: i === 0 }));
    this.up = Array.from({ length: BLOOM_LEVELS - 1 }, (_, i) => new ScreenPass(`bloom.up${i}`));
    this.down.forEach((p, i) => { p.material.fragmentNode = i === 0 ? this.collect(emissive, track?.motion) : Bloom.halve(this.down[i - 1]!.out[0]); });
    this.up.forEach((p, i) => {
      const wider = i === BLOOM_LEVELS - 2 ? this.down[i + 1]! : this.up[i + 1]!;
      p.material.fragmentNode = mix(this.down[i]!.out[0].sample(screenUV).level(0), Bloom.widen(wider.out[0]), BLOOM_CARRY);
    });
    // Drawn from the largest up, so the finest comes last.
    const order = [...this.down, ...[...this.up].reverse()];
    this.effect = new ScreenEffect(track ? [emissive, track.motion] : [emissive], order, (r, w, h) => {
      if (track) this.picture.value = track.picture();
      const size = (i: number): [number, number] => [Math.max(1, Math.ceil(w / 4 / 2 ** i)), Math.max(1, Math.ceil(h / 4 / 2 ** i))];
      this.down.forEach((p, i) => p.draw(r, ...size(i)));
      for (let i = this.up.length - 1; i >= 0; i--) this.up[i]!.draw(r, ...size(i));
      this.fresh.value = 0;
      return this.up[0]!.target.texture;
    });
    this.output = this.effect.output;
  }

  cut(): void {
    this.fresh.value = 1;
  }

  dispose(): void {
    this.effect.dispose();
  }

  /**
   * The emissive buffer is raw: small lights blink as the sampling grid shifts, so average a few
   * frames. A light that moves fast would leave a row of dots that way. So each one is looked up
   * where its surface was then, and where the picture has gone dark since, its memory goes too.
   */
  private collect(emissive: N, motion?: N): N {
    return Fn(() => {
      const px = float(1).div(screenSize).toConst();
      const sum = vec4(0).toVar();
      for (const x of [-0.375, -0.125, 0.125, 0.375]) for (const y of [-0.375, -0.125, 0.125, 0.375]) {
        sum.addAssign(vec4(emissive.sample(screenUV.add(px.mul(vec2(x, y)))).level(0).rgb.clamp(0, 256), 1));
      }
      const last = this.down[0]!.last[0], share = max(this.fresh, 0.35);
      if (!motion) return mix(last.sample(screenUV).level(0), sum.div(16), share);
      const then = screenUV.sub(motion.sample(screenUV).level(0).xy.mul(vec2(0.5, -0.5))).toConst();
      const known = then.greaterThanEqual(0).all().and(then.lessThanEqual(1).all());
      const peak = (c: N): N => max(c.r, max(c.g, c.b));
      const now = float(0).toVar(), old = last.sample(then).level(0).toConst();
      for (const x of [-0.25, 0.25]) for (const y of [-0.25, 0.25]) now.assign(max(now, peak(this.picture.sample(screenUV.add(px.mul(vec2(x, y)))).level(0))));
      return mix(old.mul(min(1, now.mul(BLOOM_ECHO).div(peak(old).max(1e-4)))), sum.div(16), known.select(share, 1));
    })();
  }

  private static halve(from: N): N {
    return Fn(() => {
      const px = float(0.5).div(screenSize).toConst();
      const at = (x: number, y: number): N => from.sample(screenUV.add(px.mul(vec2(x, y)))).level(0);
      const inner = at(-1, -1).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1)).mul(0.125);
      const cross = at(-2, 0).add(at(2, 0)).add(at(0, -2)).add(at(0, 2)).mul(0.0625);
      const corner = at(-2, -2).add(at(2, -2)).add(at(-2, 2)).add(at(2, 2)).mul(0.03125);
      return inner.add(cross).add(corner).add(at(0, 0).mul(0.125));
    })();
  }

  private static widen(from: N): N {
    return Fn(() => {
      const px = float(1).div(vec2(from.size())).toConst();
      const at = (x: number, y: number): N => from.sample(screenUV.add(px.mul(vec2(x, y)))).level(0);
      return at(0, 0).mul(4)
        .add(at(-1, 0).add(at(1, 0)).add(at(0, -1)).add(at(0, 1)).mul(2))
        .add(at(-1, -1)).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1)).div(16);
    })();
  }
}

/** Colour fringe at the corner of the frame for `aberration` = 1, as a fraction of picture height. */
const FRINGE = 0.012;
/** Length of the streaks at the corner for `warp` = 1, and how much the frame bulges. */
const STREAK = 0.2, BULGE = 0.09;
const OPTIC_TAPS = 16, OPTIC_LEAP = 7;
/** 0 = no sharpening, 1 = as much as the surroundings bear without ringing */
const CRISP = 0.8;

/**
 * What the glass does last: a trace of sharpening, colour fringes that grow towards the corners, and
 * for the dive a pull outwards from the vanishing point. One loop does the last two. Taps run through
 * the wavelengths in order but along the streak in leaps, or the streaks would turn into rainbows.
 */
export function optics(picture: N, aberration: N, warp: N, turn: N): N {
  const pack = (c: N): N => c.div(max(c.r, max(c.g, c.b)).add(1));
  const unpack = (c: N): N => c.div(max(c.r, max(c.g, c.b)).oneMinus().max(1e-3));
  return Fn(() => {
    // Contrast-adaptive sharpening after AMD's RCAS, on values squeezed into 0..1.
    const at = ivec2(screenCoordinate.xy).toConst(), top = ivec2(screenSize).sub(1).toConst();
    const read = (x: number, y: number): N => pack(picture.load(at.add(ivec2(x, y)).clamp(ivec2(0), top)).rgb).toConst();
    const e = read(0, 0), n = read(0, -1), s = read(0, 1), w = read(-1, 0), o = read(1, 0);
    const low = min(min(n, s), min(w, o)).toConst(), high = max(max(n, s), max(w, o)).toConst();
    const lobes = max(min(low, e).div(high.mul(4).add(1e-5)).negate(), max(high, e).oneMinus().div(low.mul(4).sub(4).min(-1e-4))).toConst();
    const lobe = max(-0.1875, min(max(lobes.r, max(lobes.g, lobes.b)), 0)).mul(CRISP).toConst();
    const sharp = n.add(s).add(w).add(o).mul(lobe).add(e).div(lobe.mul(4).add(1)).clamp(0, 0.999).toConst();
    const result = unpack(sharp).toVar();

    If(max(aberration, warp).greaterThan(0.001), () => {
      const shape = vec2(screenSize.x.div(screenSize.y), 1).toConst();
      const p = screenUV.sub(0.5).mul(shape).toConst();
      const r2 = dot(p, p).div(dot(shape, shape).mul(0.25)).toConst();
      // The frame bulges, and shrinks just enough for its corners to stay filled.
      const base = p.mul(r2.oneMinus().mul(warp).mul(BULGE).oneMinus()).toConst();
      const fringe = r2.mul(aberration.mul(FRINGE)).toConst(), streak = smoothstep(0.02, 1, r2).mul(warp).mul(STREAK).toConst();
      const shift = fract(interleavedGradientNoise(screenCoordinate.xy.add(turn.mul(5.588238)))).toConst();
      const sum = vec3(0).toVar(), weight = vec3(0).toVar();
      for (let i = 0; i < OPTIC_TAPS; i++) {
        const t = float(i).add(shift).div(OPTIC_TAPS).toConst();
        const along = float((i * OPTIC_LEAP) % OPTIC_TAPS).add(shift).div(OPTIC_TAPS);
        const hue = vec3(t.mul(4).sub(3), t.mul(4).sub(2), t.mul(4).sub(1));
        const k = aberration.greaterThan(0).select(float(1.5).sub(abs(hue)).clamp(0, 1), 1).toConst();
        const uv = base.mul(t.sub(0.5).mul(2).mul(fringe).sub(along.mul(streak)).add(1)).div(shape).add(0.5);
        sum.addAssign(pack(picture.sample(uv).level(0).rgb).mul(k));
        weight.addAssign(k);
      }
      // The detail belongs to this pixel; where the picture has moved it would draw every edge twice.
      const moved = base.sub(p).length().add(streak).mul(screenSize.y);
      const spread = sum.div(weight).add(sharp.sub(e).mul(moved.oneMinus().max(0))).clamp(0, 0.999);
      result.assign(unpack(spread));
    });
    return result;
  })();
}
