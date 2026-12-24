import * as THREE from 'three/webgpu';
import { ScreenEffect, ScreenPass } from './lens';
import { type N, T } from './tsl';

const {
  Fn, If, Loop, abs, clamp, cos, dot, exp, float, instanceIndex, int, ivec2, max, min, mix, positionGeometry, pow,
  screenCoordinate, screenSize, screenUV, sin, smoothstep, sqrt, step, struct, uniform, uniformArray, uint, uvec2,
  varyingProperty, vec2, vec3, vec4,
} = T;

/** Largest disc radius, as a fraction of picture height. */
const MAX_RADIUS = 0.03;
/** Dilation works on tiles: this many per largest radius, and one more so they can be interpolated. */
const TILES = 4;
const REACH = TILES + 1;
/** What an in-focus pixel weighs in the background layer: enough to fill a hole, too little to bleed. */
const TRACE = 0.02;
/** How much brighter the edge of a disc is than its middle, and what that adds to the whole disc. */
const RIM = 0.35;
const RIM_GAIN = 1 / (1 + 0.273 * RIM);
/** How far the two edges of the barrel slide apart at the corner of the frame, in disc radii. */
const CAT_EYE = 0.38;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Discs up to this radius, in half-size pixels, are gathered from the half-size picture. */
const SMALL = 6;
/** Points of light brighter than this share of their finished disc are drawn as discs of their own. */
const FAINT = 0.003;
/** Darkest light that still has a say in how wide a mixed pixel is blurred. */
const DIM = 0.02;

const Layers = struct({ near: 'vec4', back: 'vec4', radius: 'vec4', spark: 'vec4' });
const Pair = struct({ back: 'vec4', near: 'vec4' });

/**
 * Radii are stored multiplied by brightness, so that where a point of light shares a pixel with
 * darkness the light decides how far it spreads. This is what to divide by after any filtering.
 */
const luma = (c: N): N => dot(c, vec3(0.2126, 0.7152, 0.0722));
const weigh = (c: N): N => luma(c.rgb).add(c.a.mul(DIM)).add(1e-5);

/** 4x4 ordered index: every 4x4 window holds all sixteen values, every 2x2 four that are spread out. */
const ordered16 = (p: N): N => {
  const a = p.bitAnd(uvec2(1)), b = p.shiftRight(uvec2(1)).bitAnd(uvec2(1));
  return a.x.bitXor(a.y).shiftLeft(uint(3)).bitOr(a.y.shiftLeft(uint(2)))
    .bitOr(b.x.bitXor(b.y).shiftLeft(uint(1))).bitOr(b.y);
};

/**
 * A thin lens. The blur disc of a point follows from the aperture, the focus distance and the
 * depth; what is in front of the focus plane and what is behind it are gathered separately, because
 * the one spreads over sharp things and the other must stay behind them. Isolated points of light
 * are too small to gather cleanly, so they are taken out and drawn as discs.
 *
 * Depth arrives jittered and at the internal resolution, colour is steady and at the output
 * resolution, so the first pass gives the disc radii a history of their own.
 */
export class LensBlur {
  readonly output: N;
  private readonly effect: ScreenEffect;
  private readonly u = {
    /** disc radius in output pixels = depth * slope + offset; negative in front of the focus plane */
    slope: uniform(0), offset: uniform(0), limit: uniform(1),
    taps: uniform(8, 'int'), tile: uniform(8), sparkRow: uniform(1, 'uint'), restart: uniform(1), jitter: uniform(new THREE.Vector2()),
  };
  private readonly radii = new ScreenPass('dof.radii', { history: true });
  private readonly half = new ScreenPass('dof.half', { formats: [THREE.RGBAFormat, THREE.RGBAFormat, THREE.RGFormat] });
  private readonly quarter = new ScreenPass('dof.quarter', { formats: [THREE.RGBAFormat, THREE.RGBAFormat, THREE.RGFormat, THREE.RGBAFormat] });
  private readonly tiles = new ScreenPass('dof.tiles', { formats: [THREE.RedFormat] });
  private readonly spread = new ScreenPass('dof.spread', { formats: [THREE.RedFormat] });
  private readonly back = new ScreenPass('dof.back');
  private readonly near = new ScreenPass('dof.near');
  private readonly smooth = new ScreenPass('dof.smooth', { formats: [THREE.RGBAFormat, THREE.RGBAFormat] });
  private readonly final = new ScreenPass('dof.final');
  private readonly sparks = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.NodeMaterial()) as THREE.Mesh<THREE.PlaneGeometry, THREE.NodeMaterial> & { count: number };
  private focus = 1;
  private aperture = 0;
  private readonly disc: N;

  constructor(
    private readonly colour: N, private readonly depth: N, private readonly velocity: N,
    private readonly jitter: N | null, private readonly camera: THREE.PerspectiveCamera, private readonly taps: number,
  ) {
    // Unit-area spiral, unscaled so that a loop may stop early and still cover its disc.
    this.disc = uniformArray(Array.from({ length: taps }, (_, i) => {
      const r = Math.sqrt(i + 0.5);
      return new THREE.Vector4(r * Math.cos(i * GOLDEN_ANGLE), r * Math.sin(i * GOLDEN_ANGLE), 0, 0);
    }), 'vec4');

    this.radii.material.fragmentNode = this.resolveRadii();
    const layers = this.splitLayers();
    this.half.material.fragmentNode = T.outputStruct(layers.get('near'), layers.get('back'), layers.get('radius').xy);
    const smaller = this.halve();
    this.quarter.material.fragmentNode = T.outputStruct(smaller.get('near'), smaller.get('back'), smaller.get('radius').xy, smaller.get('spark'));
    this.tiles.material.fragmentNode = this.largestNear();
    this.spread.material.fragmentNode = this.spreadNear();
    this.back.material.fragmentNode = this.gatherBack();
    this.near.material.fragmentNode = this.gatherNear();
    const calm = this.averagePattern();
    this.smooth.material.fragmentNode = T.outputStruct(calm.get('back'), calm.get('near'));
    this.final.material.fragmentNode = this.combine();
    this.drawSparks();
    this.smooth.layers.add(this.sparks);

    const passes = [this.radii, this.half, this.quarter, this.tiles, this.spread, this.back, this.near, this.smooth, this.final];
    this.effect = new ScreenEffect([colour, depth, velocity], passes, (r, w, h) => this.draw(r, w, h));
    this.output = this.effect.output;
  }

  /** The next frame starts without a history. */
  cut(): void {
    this.u.restart.value = 1;
  }

  dispose(): void {
    this.effect.dispose();
    this.sparks.geometry.dispose();
    this.sparks.material.dispose();
  }

  /** Focus distance and aperture diameter, both in the units of the active frame. */
  setLens(focus: number, aperture: number): void {
    this.focus = focus;
    this.aperture = aperture;
  }

  /** Intermediate pictures for `?view=`. */
  view(name: string): N | null {
    const at = (t: N): N => t.sample(screenUV);
    switch (name) {
      case 'radii': return at(this.radii.out[0]).rgb.mul(0.04);
      case 'cover': return at(this.radii.out[0]).baw;
      case 'back': return at(this.back.out[0]).rgb;
      case 'near': return at(this.near.out[0]).rgb;
      case 'nearalpha': return at(this.near.out[0]).aaa;
      case 'spread': return at(this.spread.out[0]).rrr.mul(0.04);
      default: return null;
    }
  }

  private draw(r: THREE.WebGPURenderer, w: number, h: number): THREE.Texture {
    const { u, camera: c } = this;
    const pixels = (0.5 * this.aperture * h) / (2 * Math.tan(THREE.MathUtils.degToRad(c.fov / 2)));
    if (pixels / this.focus < 0.1) {
      u.restart.value = 1;
      return this.colour.value;
    }
    // 1/z is linear in the depth buffer, and the disc radius is linear in 1/z.
    u.slope.value = (pixels * (c.far - c.near)) / (c.far * c.near);
    u.offset.value = pixels / this.focus - pixels / c.near;
    u.limit.value = MAX_RADIUS * h;
    if (this.jitter) u.jitter.value.copy(this.jitter.value);
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    // Every 4x4 pixels together are what the eye sees, and on a large screen those are smaller.
    u.taps.value = Math.round(this.taps * Math.min(1, Math.max(0.5, 600 / hh)));
    const tile = (u.tile.value = Math.ceil((MAX_RADIUS * hh) / TILES));
    const tw = Math.ceil(hw / tile), th = Math.ceil(hh / tile);
    // One possible disc for every 2x2 quarter-size pixels.
    const row = (u.sparkRow.value = Math.ceil(hw / 4));
    this.sparks.count = row * Math.ceil(hh / 4);

    this.radii.draw(r, w, h);
    this.half.draw(r, hw, hh);
    this.quarter.draw(r, Math.ceil(hw / 2), Math.ceil(hh / 2));
    this.tiles.draw(r, tw, th);
    this.spread.draw(r, tw, th);
    this.back.draw(r, hw, hh);
    this.near.draw(r, hw, hh);
    this.smooth.draw(r, hw, hh);
    this.final.draw(r, w, h);
    u.restart.value = 0;
    return this.final.target.texture;
  }

  /**
   * Output resolution: (near radius, far radius, near cover, far cover), radii weighted by cover.
   * Near and far are averaged apart: a signed average passes through zero at a silhouette and
   * would draw a sharp line there. The covers settle on how much of the pixel each side fills.
   */
  private resolveRadii(): N {
    const { u, depth, velocity } = this;
    return Fn(() => {
      const inner = vec2(depth.size()).toConst();
      const perPixel = inner.div(screenSize).toConst();
      const p = screenCoordinate.xy.mul(perPixel).toConst();
      const nearest = p.sub(0.5).sub(u.jitter).round().toConst();
      const top = ivec2(inner).sub(1).toConst();
      const fields = (d: N): N => {
        const signed = d.mul(u.slope).add(u.offset);
        const radius = vec2(signed.negate(), signed).clamp(0, u.limit).toConst();
        const cover = smoothstep(0.5, 1.5, radius).toConst();
        return vec4(radius.mul(cover), cover);
      };

      const ahead = vec2(0).toVar();
      const lo = vec4(1e4).toVar(), hi = vec4(0).toVar(), now = vec4(0).toVar();
      const closest = float(2).toVar(), mover = ivec2(nearest).toVar();
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const at = ivec2(nearest).add(ivec2(x, y)).clamp(ivec2(0), top).toConst();
        const d = depth.load(at).r.toConst();
        const f = fields(d).toConst();
        lo.assign(min(lo, f));
        hi.assign(max(hi, f));
        if (x === 0 && y === 0) now.assign(f);
        // The upscaled picture is a little softer than the depth, so what is in front claims its fringe.
        const apart = nearest.add(vec2(x, y)).add(0.5).add(u.jitter).sub(p).div(perPixel).length();
        ahead.assign(max(ahead, f.xz.mul(apart.negate().add(2.2).clamp(0, 1))));
        If(d.lessThan(closest), () => { closest.assign(d); mover.assign(at); });
      }

      now.assign(vec4(ahead.x, now.y, ahead.y, now.w));

      // The nearer this frame's sample fell to the pixel centre, the more it says about the pixel.
      const miss = nearest.add(0.5).add(u.jitter).sub(p).div(perPixel);
      const weight = exp(dot(miss, miss).mul(-2)).mul(0.12);
      const before = screenUV.sub(velocity.load(mover).xy.mul(vec2(0.5, -0.5))).toConst();
      const seen = before.greaterThanEqual(0).all().and(before.lessThanEqual(1).all());
      const past = this.radii.last[0].sample(before).level(0).clamp(lo, hi);
      return mix(now, past, seen.select(float(1).sub(max(weight, u.restart)), 0));
    })();
  }

  /** Half resolution: the picture split into what lies in front of the focus plane and the rest. */
  private splitLayers(): N {
    return Fn(() => {
      const corner = ivec2(screenCoordinate.xy).mul(2).toConst();
      const top = ivec2(this.colour.size()).sub(1).toConst();
      const near = vec4(0).toVar(), back = vec4(0).toVar(), radius = vec2(0).toVar();
      for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
        const at = corner.add(ivec2(x, y)).min(top).toConst();
        const c = this.colour.load(at).rgb.clamp(0, 512).toConst();
        const f = this.radii.out[0].load(at).toConst();
        const front = LensBlur.settled(f.z).toConst();
        const n = vec4(c, 1).mul(front).toConst();
        const b = vec4(c, 1).mul(max(f.w, TRACE)).mul(pow(front.oneMinus(), 4)).toConst();
        near.addAssign(n);
        back.addAssign(b);
        radius.addAssign(f.xy.div(max(f.zw, 1e-3)).mul(vec2(weigh(n), weigh(b))));
      }
      return Layers(near.mul(0.25), back.mul(0.25), vec4(radius.mul(0.25 * 0.5), 0, 0), vec4(0));
    })();
  }

  /**
   * Quarter resolution, for discs wide enough that the taps would step over half-size pixels.
   * Light that stands out from its surroundings is moved to an attachment of its own, together with
   * its radius (negative = in front of the focus plane).
   */
  private halve(): N {
    return Fn(() => {
      const size = vec2(this.half.out[0].size()).toConst();
      const at = screenCoordinate.xy.mul(2).toConst();
      const read = (i: number, x = 0, y = 0): N => this.half.out[i].sample(at.add(vec2(x, y)).div(size)).level(0);
      const near = read(0).toConst(), back = read(1).toConst();
      const radius = read(2).rg.div(vec2(weigh(near), weigh(back))).toConst();
      const around = vec2(0).toVar();
      for (const [x, y] of [[6, 0], [4, 4], [0, 6], [-4, 4], [-6, 0], [-4, -4], [0, -6], [4, -4]] as const) {
        around.addAssign(vec2(luma(read(0, x, y).rgb), luma(read(1, x, y).rgb)));
      }
      const light = vec2(luma(near.rgb), luma(back.rgb)).toConst();
      const keep = max(around.mul(4 / 8), radius.mul(radius).mul(FAINT));
      const extra = max(light.sub(keep), 0).mul(smoothstep(SMALL, SMALL * 1.25, radius)).toConst();
      const front = extra.x.greaterThan(extra.y).toConst();
      const share = extra.mul(front.select(vec2(1, 0), vec2(0, 1))).div(max(light, 1e-5)).toConst();
      const calmNear = vec4(near.rgb.mul(share.x.oneMinus()), near.a).toConst();
      const calmBack = vec4(back.rgb.mul(share.y.oneMinus()), back.a).toConst();
      return Layers(
        calmNear, calmBack, vec4(radius.mul(vec2(weigh(calmNear), weigh(calmBack))), 0, 0),
        front.select(vec4(near.rgb.mul(share.x), radius.x.negate()), vec4(back.rgb.mul(share.y), radius.y)),
      );
    })();
  }

  private largestNear(): N {
    const { u } = this;
    return Fn(() => {
      const corner = ivec2(screenCoordinate.xy).mul(int(u.tile)).toConst();
      const top = ivec2(this.half.out[0].size()).sub(1).toConst();
      const most = float(0).toVar();
      Loop({ start: int(0), end: int(u.tile), type: 'int', condition: '<', name: 'y' }, { start: int(0), end: int(u.tile), type: 'int', condition: '<', name: 'x' }, ({ x, y }: Record<string, N>) => {
        const at = corner.add(ivec2(x, y)).min(top).toConst();
        const c = this.half.out[0].load(at).toConst();
        most.assign(max(most, c.a.greaterThan(0.01).select(this.half.out[2].load(at).r.div(weigh(c)), 0)));
      });
      return vec4(most, 0, 0, 1);
    })();
  }

  /** For every tile, the largest near disc that can reach it or a neighbour it is blended with. */
  private spreadNear(): N {
    const { u } = this;
    return Fn(() => {
      const here = ivec2(screenCoordinate.xy).toConst();
      const top = ivec2(this.tiles.out[0].size()).sub(1).toConst();
      const most = float(0).toVar();
      Loop({ start: int(-REACH), end: int(REACH), type: 'int', condition: '<=', name: 'y' }, { start: int(-REACH), end: int(REACH), type: 'int', condition: '<=', name: 'x' }, ({ x, y }: Record<string, N>) => {
        const step = ivec2(x, y).toConst();
        const radius = this.tiles.out[0].load(here.add(step).clamp(ivec2(0), top)).r.toConst();
        const gap = max(abs(vec2(step)).sub(1.5), 0).length().mul(u.tile);
        If(radius.greaterThanEqual(gap), () => { most.assign(max(most, radius)); });
      });
      return vec4(most, 0, 0, 1);
    })();
  }

  /** The average never quite settles on none or all, and a trace of a bright light is a lot. */
  private static settled(cover: N): N {
    return clamp(cover.sub(0.05).div(0.9), 0, 1);
  }

  /** Visit `count` points spread evenly over a disc; the spiral turns from pixel to pixel in a 4x4 pattern. */
  private overDisc(radius: N, count: N, visit: (offset: N) => void): void {
    const turn = float(ordered16(uvec2(screenCoordinate.xy))).mul(Math.PI / 8).toConst();
    const scale = radius.div(sqrt(float(count))).toConst();
    const c = cos(turn).mul(scale).toConst(), s = sin(turn).mul(scale).toConst();
    Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const d = this.disc.element(i).xy.toConst();
      visit(vec2(d.x.mul(c).sub(d.y.mul(s)), d.x.mul(s).add(d.y.mul(c))).toConst());
    });
  }

  /** Distance from the middle of a disc, 1 at its edge. Off axis the barrel clips the disc to a cat's eye. */
  private static across(offset: N, radius: N, eye: N): N {
    const v = offset.div(radius).toConst();
    return sqrt(dot(v, v).add(abs(dot(v, eye))).add(dot(eye, eye).mul(0.25)));
  }

  /** How far apart the two edges are for a disc centred on this pixel, and which way. */
  private static eye(pixel: N = screenCoordinate.xy): N {
    const p = pixel.div(screenSize).sub(0.5).mul(screenSize).div(screenSize.length().mul(0.5)).toConst();
    return p.mul(p.length()).mul(CAT_EYE);
  }

  /** What is left of a disc's area once the barrel has clipped it. */
  private static open(eye: N): N {
    return eye.length().mul(-2 / Math.PI).add(1);
  }

  /** Sharp-edged disc with a slightly brighter rim. */
  private static ring(x: N, radius: N): N {
    return x.oneMinus().mul(radius).add(0.5).clamp(0, 1).mul(smoothstep(0.7, 1, x).mul(RIM).add(1));
  }

  /**
   * What lies behind the focus plane. A sample counts only where its own disc reaches this pixel, so
   * sharp things never smear into the blur. Behind a near object the hole is filled from its surroundings.
   */
  private gatherBack(): N {
    const { u } = this;
    return Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const own = this.half.out[1].load(at).toConst(), front = this.half.out[0].load(at).toConst();
      const r = this.half.out[2].load(at).rg.toConst();
      const hole = front.a;
      const radius = max(r.y.div(weigh(own)), hole.greaterThan(0.01).select(r.x.div(weigh(front)), 0)).toConst();
      const sum = vec4(0).toVar(), calm = own.mul(1e-3).toVar();
      const eye = LensBlur.eye().toConst();
      const gather = (from: ScreenPass): void => {
        const count = int(clamp(radius.mul(radius).mul(5), 8, float(u.taps))).toConst();
        const area = radius.mul(radius).mul(RIM_GAIN).div(LensBlur.open(eye)).toConst();
        const add = (light: N): void => {
          const l = light.toConst();
          sum.addAssign(l);
          calm.addAssign(l.div(luma(l.rgb).div(max(l.a, 1e-4)).add(1)));
        };
        this.overDisc(radius, count, (offset) => {
          const uv = screenUV.add(offset.div(screenSize)).toConst();
          const c = from.out[1].sample(uv).level(0).toConst();
          const reach = max(from.out[2].sample(uv).level(0).g.div(weigh(c)), 0.5).toConst();
          const lit = LensBlur.ring(LensBlur.across(offset, reach, eye), reach).mul(area).div(reach.mul(reach));
          add(c.mul(mix(lit, min(float(1).div(max(c.a, 1e-3)), 1 / TRACE), hole)));
          // What a wide disc uncovers may itself lie in front of the focus plane, only not as far.
          If(hole.greaterThan(0.01), () => {
            const f = from.out[0].sample(uv).level(0).toConst();
            const closer = from.out[2].sample(uv).level(0).r.div(weigh(f)).div(radius);
            add(f.mul(smoothstep(0.75, 0.5, closer)).mul(hole));
          });
        });
        sum.divAssign(float(count));
      };
      If(radius.greaterThan(SMALL), () => gather(this.quarter)).ElseIf(radius.greaterThan(0.4), () => gather(this.half));
      // Wider discs from beyond the taps are missing from the sum. Their share is filled with the
      // surroundings, points of light left out, so that a light is as bright in the middle as at the edge.
      const missing = sum.a.oneMinus().max(0);
      const light = sum.rgb.add(calm.rgb.div(max(calm.a, 1e-6)).mul(missing)).div(max(sum.a, 1));
      const trust = max(own.a, hole.mul(clamp(sum.a.mul(8), 0, 1)));
      return vec4(light, 1).mul(trust);
    })();
  }

  /**
   * What lies in front. Every sample spreads its light over its own disc, so the sum of those that
   * reach this pixel is the picture and, in alpha, how much of the lens the near things cover.
   * Where a wide disc passes over a mildly blurred surface, one set of taps cannot serve both:
   * the surface is gathered closely and only the wider discs from afar.
   */
  private gatherNear(): N {
    const { u } = this;
    return Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const own = this.half.out[0].load(at).toConst();
      const widest = this.spread.out[0].sample(screenCoordinate.xy.div(u.tile).div(vec2(this.spread.out[0].size()))).level(0).r.toConst();
      const close = own.a.greaterThan(0.01).select(this.half.out[2].load(at).r.div(weigh(own)).mul(1.4), 0).toConst();
      const split = close.greaterThan(0.5).and(widest.greaterThan(close)).toConst();
      const eye = LensBlur.eye().toConst();
      const open = LensBlur.open(eye).toConst();
      const sum = vec4(0).toVar();

      const gather = (from: ScreenPass, radius: N, share: (reach: N) => N): void => {
        const count = int(clamp(radius.mul(radius).mul(5), 8, float(u.taps))).toConst();
        const part = vec4(0).toVar();
        this.overDisc(radius, count, (offset) => {
          const uv = screenUV.add(offset.div(screenSize)).toConst();
          const c = from.out[0].sample(uv).level(0).toConst();
          const reach = max(from.out[2].sample(uv).level(0).r.div(weigh(c)), 0.75).toConst();
          part.addAssign(c.mul(LensBlur.ring(LensBlur.across(offset, reach, eye), reach)).mul(share(reach)).div(reach.mul(reach)));
        });
        sum.addAssign(part.mul(radius.mul(radius)).mul(RIM_GAIN).div(open.mul(float(count))));
      };
      const wide = (reach: N): N => split.select(smoothstep(close.mul(0.75), close, reach), 1);
      If(split, () => gather(this.half, close, (reach) => wide(reach).oneMinus()));
      If(widest.greaterThan(SMALL), () => gather(this.quarter, widest, wide)).ElseIf(widest.greaterThan(0.4), () => gather(this.half, widest, wide));
      return sum.div(max(sum.a, 1));
    })();
  }

  /**
   * A 4x4 average is exactly one turn of the sampling pattern, which removes it. Lands on pixel
   * corners. Small discs are sampled densely enough to do with 2x2.
   */
  private averagePattern(): N {
    const { u } = this;
    return Fn(() => {
      const corner = screenCoordinate.xy.floor().toConst();
      const reach = this.spread.out[0].sample(corner.div(u.tile).div(vec2(this.spread.out[0].size()))).level(0).r;
      const back = this.half.out[1].load(ivec2(corner)).toConst();
      const own = this.half.out[2].load(ivec2(corner)).g.div(weigh(back));
      const box = (t: N, radius: N): N => {
        const o = smoothstep(2, 6, radius).mul(0.5).add(0.5).toConst();
        const tap = (x: number, y: number): N => t.sample(corner.add(o.mul(vec2(x, y))).div(screenSize)).level(0);
        return tap(-1, -1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(1, 1)).mul(0.25);
      };
      return Pair(box(this.back.out[0], max(own, reach)), box(this.near.out[0], reach));
    })();
  }

  /** The points of light, each drawn as the disc it makes, on top of the averaged layers. */
  private drawSparks(): void {
    const { material } = this.sparks;
    material.name = 'dof.sparks';
    material.blending = THREE.CustomBlending;
    material.blendSrc = material.blendDst = THREE.OneFactor;
    material.transparent = true;
    material.side = THREE.DoubleSide;
    this.sparks.frustumCulled = false;
    const light = varyingProperty('vec3', 'vLight'), offset = varyingProperty('vec2', 'vOffset');
    const lens = varyingProperty('vec3', 'vLens');

    material.vertexNode = Fn(() => {
      const { sparkRow } = this.u, spark = this.quarter.out[3];
      const first = ivec2(uvec2(instanceIndex.mod(sparkRow), instanceIndex.div(sparkRow))).mul(2).toConst();
      const top = ivec2(spark.size()).sub(1).toConst();
      const sum = vec4(0).toVar(), centre = vec2(0).toVar(), radius = float(0).toVar();
      for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
        const at = first.add(ivec2(x, y)).min(top).toConst();
        const s = spark.load(at).toConst();
        const w = luma(s.rgb).toConst();
        sum.addAssign(vec4(s.rgb, w));
        centre.addAssign(vec2(at).mul(2).add(1).mul(w));
        radius.addAssign(s.a.mul(w));
      }
      const lit = sum.a.greaterThan(1e-4).toConst();
      radius.assign(lit.select(radius.div(sum.a), 0));
      const r = abs(radius).toConst();
      const c = centre.div(max(sum.a, 1e-4)).toConst();
      const eye = LensBlur.eye(c).toConst();
      // A quarter-size pixel is four half-size ones; the disc shares its light out over its area.
      light.assign(sum.rgb.mul(4 * RIM_GAIN / Math.PI).div(max(r.mul(r), 1).mul(LensBlur.open(eye))));
      offset.assign(positionGeometry.xy.mul(r.add(1)));
      lens.assign(vec3(eye, radius));
      // The averaged layers sit on pixel corners, half a pixel up and to the left.
      const p = c.add(offset).add(0.5).div(screenSize).mul(2).sub(1);
      return lit.select(vec4(p.x, p.y.negate(), 0, 1), vec4(0, 0, 0, 1));
    })();

    const disc = Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const r = abs(lens.z).toConst();
      const c = light.mul(LensBlur.ring(LensBlur.across(offset, r, lens.xy), r)).toConst();
      const front = this.half.out[0].load(at).toConst(), back = this.half.out[1].load(at).toConst();
      const own = this.half.out[2].load(at).rg.div(vec2(weigh(front), weigh(back))).toConst();
      const reach = max(own.y, front.a.greaterThan(0.01).select(own.x, 0)).toConst();
      // Behind the focus plane a disc is hidden by whatever is blurred less than it.
      const seen = reach.sub(offset.length()).add(1).clamp(0, 1).mul(step(SMALL, reach)).mul(max(back.a, front.a));
      const behind = lens.z.greaterThan(0);
      return Pair(vec4(behind.select(c.mul(seen), vec3(0)), 0), vec4(behind.select(vec3(0), c), 0));
    })();
    material.fragmentNode = T.outputStruct(disc.get('back'), disc.get('near'));
  }

  /** Output resolution: sharp picture, background blur over it, near blur over both. */
  private combine(): N {
    return Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const top = ivec2(screenSize).sub(1).toConst();
      const blurred = (p: N): N => { const f = this.radii.out[0].load(p); return LensBlur.settled(f.z.add(f.w)); };
      const cover = blurred(at).toConst();
      const sharp = this.colour.load(at).rgb.toVar();
      // On an edge the pixel already holds some of what is blurred; take the sharp side from its neighbours.
      If(cover.greaterThan(0).and(cover.lessThan(1)), () => {
        const sum = vec4(0).toVar();
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          const p = at.add(ivec2(x, y)).clamp(ivec2(0), top).toConst();
          const w = blurred(p).oneMinus().toConst();
          sum.addAssign(vec4(this.colour.load(p).rgb, 1).mul(w.mul(w).mul(w).mul(w).add(1e-4)));
        }
        sharp.assign(mix(sharp, sum.rgb.div(sum.a), smoothstep(0, 0.3, cover)));
      });
      const uv = screenCoordinate.xy.mul(0.5).add(0.5).div(vec2(this.smooth.out[0].size())).toConst();
      const back = this.smooth.out[0].sample(uv).level(0).toConst();
      const near = this.smooth.out[1].sample(uv).level(0).toConst();
      // Where nothing is known about what lies behind, the near blur stands in for it.
      const guess = mix(sharp, near.rgb.div(max(near.a, 0.01)), smoothstep(0.5, 0.9, near.a));
      const below = mix(sharp, mix(guess, back.rgb.div(max(back.a, 1e-3)), smoothstep(0, 0.02, back.a)), cover);
      return vec4(below.mul(near.a.oneMinus()).add(near.rgb), 1);
    })();
  }
}
