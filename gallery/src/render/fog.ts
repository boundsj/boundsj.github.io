import * as THREE from 'three/webgpu';
import type { Clock } from '../core/clock';
import type { Universe } from '../core/universe';
import type { Lamps } from './lamps';
import { ScreenEffect, ScreenPass } from './lens';
import { glowing, mist } from './mist';
import { smoke } from './smoke';
import { type N, T } from './tsl';

const {
  Fn, If, Loop, abs, atan, dot, exp, float, fract, int, interleavedGradientNoise, ivec2, length, min, mix, screenCoordinate, smoothstep, sqrt, uniform, vec2, vec3, vec4,
} = T;

/** Body lengths beyond which nobody looks for a beam, and how many of the first lamps have one. */
const FAR = 34, BEAMS = 2;
/** Beams begin to show this far in front of the eye, and thin out from this distance on. Body lengths. */
const START = [0.4, 4], THIN = 3;
/** Looks from a pixel towards a lamp for whatever cuts its glow into shafts. */
const LOOKS = 10;
/** Lengths after which the two layers of smoke repeat, and one after which both do. */
const WIDE = 25, FINE = 8, WRAP = 200;
const CORNERS = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;

/** What the air is like. Set by the voyage; density 0 is clear air and costs nothing. */
export interface Air {
  /** share of light lost per body length */
  density: number;
  /** how much light the air sends to the eye from the beams, and from around a ball of light */
  beam: number;
  halo: number;
  /** what the air shows without any lamp */
  tint: THREE.Color;
}

/**
 * Dusty air around the traveller: things fade with distance, beams are visible, lamps have a halo.
 * Everything is measured in body lengths, so the fog is as thick between two atoms as it is on the
 * desk. The beams are marched, one pixel of every four; for a ball of light the sum along the ray
 * has a closed form. The result goes onto the picture before the upscaler.
 */
export class Fog {
  readonly output: N;
  private readonly effect: ScreenEffect;
  private readonly halo = new ScreenPass('fog.halo');
  private readonly pass = new ScreenPass('fog');
  private on = false;
  private readonly last = new THREE.Vector3();
  private readonly drift = new THREE.Vector3();
  private readonly u = {
    right: uniform(new THREE.Vector3()), up: uniform(new THREE.Vector3()), ahead: uniform(new THREE.Vector3()),
    /** near and far planes, body lengths */
    planes: uniform(new THREE.Vector2(1, 2)), density: uniform(0), beam: uniform(1), halo: uniform(1), tint: uniform(new THREE.Vector3()),
    drift: uniform(new THREE.Vector3()), time: uniform(0), turn: uniform(0), corner: uniform(new THREE.Vector2()),
  };

  constructor(private readonly colour: N, private readonly depth: N, private readonly jitter: N | null, private readonly steps: number, private readonly lamps: Lamps) {
    this.halo.material.fragmentNode = this.march();
    this.pass.material.fragmentNode = this.compose();
    this.effect = new ScreenEffect([colour, depth], [this.halo, this.pass], (renderer) => {
      if (!this.on) return colour.value;
      const { width, height } = colour.value.image;
      this.halo.draw(renderer, Math.ceil(width / 2), Math.ceil(height / 2));
      this.pass.draw(renderer, width, height);
      return this.pass.target.texture;
    });
    this.output = this.effect.output;
  }

  update({ camera, traveller, active }: Universe, clock: Clock, air: Air): void {
    const { u, drift, last } = this;
    // The dust stays where it is while you pass, and keeps its size on screen while you shrink.
    if (last.distanceToSquared(traveller.pos) < 900 * traveller.size ** 2) drift.addScaledVector(last.sub(traveller.pos), -1 / traveller.size);
    last.copy(traveller.pos);
    for (const k of ['x', 'y', 'z'] as const) drift[k] %= WRAP;
    this.on = air.density > 1e-4 || (air.beam + air.halo) * this.lamps.list.length > 1e-4;
    if (!this.on) return;
    camera.matrixWorld.extractBasis(u.right.value, u.up.value, u.ahead.value);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    u.right.value.multiplyScalar(tan * camera.aspect);
    u.up.value.multiplyScalar(tan);
    u.ahead.value.negate();
    u.planes.value.set(camera.near, camera.far).divideScalar(active.len(traveller.size));
    u.density.value = air.density;
    u.beam.value = air.beam;
    u.halo.value = air.halo;
    u.tint.value.set(air.tint.r, air.tint.g, air.tint.b);
    u.drift.value.copy(drift);
    u.time.value = clock.time % 3600;
    u.turn.value = clock.frame % 64;
    u.corner.value.set(...CORNERS[clock.frame % 4]!);
  }

  dispose(): void {
    this.effect.dispose();
  }

  /** Smoke that hangs in the air and slowly turns over: 0 in the gaps, about 1 on average. */
  private threads(p: N): N {
    const { drift, time } = this.u, q = p.add(drift).toConst();
    const wide = smoke(q.div(WIDE).add(vec3(time.mul(0.004), time.mul(0.006), 0))).toConst();
    const fine = smoke(q.div(FINE).add(vec3(0, time.mul(0.011), time.mul(-0.007))).add(wide.mul(0.35)));
    return smoothstep(0.3, 0.95, wide.mul(0.6).add(fine.mul(0.55))).mul(2.6).add(0.05);
  }

  private distance(at: N): N {
    const { x: near, y: far } = this.u.planes;
    return near.mul(far).div(far.sub(this.depth.load(at).r.mul(far.sub(near))));
  }

  /** Light that the air sends towards the eye, and the distance of what lies behind it. */
  private march(): N {
    const { u, depth, jitter, steps, lamps: { air: table } } = this;
    return Fn(() => {
      const size = vec2(depth.size()).toConst();
      const at = screenCoordinate.xy.floor().mul(2).add(u.corner).min(size.sub(1)).toConst();
      const ndc = at.add(0.5).add(jitter ?? 0).div(size).mul(2).sub(1).toConst();
      const slope = u.ahead.add(u.right.mul(ndc.x)).sub(u.up.mul(ndc.y)).toConst();
      const stretch = length(slope).toConst(), ray = slope.div(stretch).toConst();
      const deep = this.distance(ivec2(at)).toConst(), end = deep.mul(stretch).toConst();
      const glow = vec3(0).toVar(), haze = vec3(0).toVar();

      const far = min(end, FAR).toConst(), shift = fract(interleavedGradientNoise(screenCoordinate.xy).add(u.turn.mul(0.61803399))).toConst();
      If(table.count.greaterThan(0), () => {
        Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
          // Short steps close by, where a beam is narrow.
          const s = float(i).add(shift).div(steps).toConst();
          const t = far.mul(s.mul(s.mul(0.85).add(0.15))).toConst(), wide = far.mul(s.mul(1.7).add(0.15)).div(steps).toConst();
          const p = ray.mul(t).toConst(), dust = this.threads(p).toConst();
          If(mist.on.greaterThan(0), () => { haze.addAssign(glowing(p, dust).mul(wide).mul(exp(t.mul(u.density).negate()))); });
          Loop({ start: int(0), end: int(BEAMS), type: 'int', condition: '<', name: 'k' }, ({ k }: { k: N }) => {
            // The same light is spread ever wider, and the middle of a beam is its brightest part.
            const { distance, light } = table.at(k, p), axis = dot(p.sub(table.rows.place.element(k).xyz), table.rows.aim.element(k).xyz).div(distance);
            const thin = float(THIN).div(distance.add(THIN)).mul(smoothstep(START[0], START[1], t)).mul(smoothstep(table.rows.aim.element(k).w, 1, axis));
            glow.addAssign(light.mul(thin).mul(dust).mul(wide).mul(exp(t.add(distance).mul(u.density).negate())));
          });
        });
        glow.mulAssign(u.beam);
        glow.addAssign(haze);
      });

      // A ball of light: 1 / (h^2 + s^2) summed along the ray, from its nearest point outwards.
      Loop({ start: int(BEAMS), end: table.count, type: 'int', condition: '<', name: 'l' }, ({ l }: { l: N }) => {
        const place = table.rows.place.element(l), shine = table.rows.shine.element(l), show = table.rows.aim.element(l).x;
        const along = dot(place.xyz, ray).toConst(), off = place.xyz.sub(ray.mul(along)).toConst();
        const h = sqrt(dot(off, off).add(shine.w.mul(shine.w))).toConst();
        const sum = atan(end.sub(along).div(h)).add(atan(along.div(h))).div(h).toConst();
        const away = length(place.xyz).toConst(), open = float(1).toVar();
        // Whatever stands nearer than the lamp on the way to it cuts the glow into shafts.
        const front = dot(place.xyz, u.ahead).toConst();
        If(front.greaterThan(0.5).and(dot(shine.xyz, vec3(sum)).mul(show).mul(u.halo).greaterThan(1e-3)), () => {
          const spot = vec2(dot(place.xyz, u.right).div(dot(u.right, u.right)), dot(place.xyz, u.up).div(dot(u.up, u.up)).negate()).div(front).toConst();
          const seen = float(0).toVar();
          Loop({ start: int(0), end: int(LOOKS), type: 'int', condition: '<', name: 'j' }, ({ j }: { j: N }) => {
            const q = mix(ndc, spot, float(j).add(shift).div(LOOKS)).toConst();
            const inside = abs(q).lessThan(1).all();
            seen.addAssign(inside.select(smoothstep(front.mul(0.9), front, this.distance(ivec2(q.mul(0.5).add(0.5).mul(size)))), 1));
          });
          open.assign(mix(0.12, 1, seen.div(LOOKS).pow(1.5)));
        });
        const edge = h.div(place.w).min(1).toConst();
        glow.addAssign(shine.xyz.mul(sum).mul(edge.mul(edge).oneMinus()).mul(exp(away.mul(u.density).mul(-1.2))).mul(u.halo).mul(show).mul(open));
      });
      return vec4(glow, deep);
    })();
  }

  /** Lay the air over the picture; each pixel listens to those neighbours that are as far away as itself. */
  private compose(): N {
    const { u, colour, jitter } = this;
    return Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const picture = colour.load(at).toConst(), here = this.distance(at).toConst();
      const p = vec2(at).sub(u.corner).mul(0.5).toConst();
      const first = p.floor().toConst(), f = p.sub(first).toConst();
      const top = ivec2(this.halo.out[0].size()).sub(1).toConst();
      const sum = vec4(0).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const a = this.halo.out[0].load(ivec2(first).add(ivec2(x, y)).clamp(ivec2(0), top)).toConst();
        const share = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).add(1e-3);
        const apart = abs(a.w.sub(here)).div(here);
        sum.addAssign(vec4(a.rgb, 1).mul(share.div(apart.mul(40).add(1).pow(2))));
      }
      const size = vec2(this.depth.size()), ndc = vec2(at).add(0.5).add(jitter ?? 0).div(size).mul(2).sub(1);
      const away = here.mul(length(vec3(ndc.x.mul(length(u.right)), ndc.y.mul(length(u.up)), 1)));
      const clear = exp(away.mul(u.density).negate()).toConst();
      return vec4(picture.rgb.mul(clear).add(u.tint.mul(clear.oneMinus())).add(sum.rgb.div(sum.w)), picture.a);
    })();
  }
}
