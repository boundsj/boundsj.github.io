import * as THREE from 'three/webgpu';
import type { Clock } from '../core/clock';
import type { Cues } from '../core/cues';
import type { Universe } from '../core/universe';
import { explodeAmount } from '../data/explode';
import { REAR_LIGHT } from '../data/lights';
import { ScreenEffect, ScreenPass } from './lens';
import type { Look } from './look';
import { type N, T } from './tsl';

const {
  Fn, If, Loop, abs, ceil, dot, exp, float, fract, int, interleavedGradientNoise, ivec2, length, max, min, mix, mod, pow,
  round, screenCoordinate, sign, sin, smoothstep, step, uniform, vec2, vec3, vec4,
} = T;

/** World millimetres, from assets/spec/exterior.json and internals.json. */
const GRILLE = { front: -98.5, back: -96.5, top: 89.37, rows: 29, row: 1.65, pitch: 1.9, radius: 0.735, half: 86.2, bottom: 43.19 } as const;
const FINS = { rear: -86, bottom: 47.2, top: 90, half: 85, pitch: 1.9101, thickness: 0.28 } as const;
/** The rear wall is flat up to `flat`, then follows a superellipse; at `end` it has come forward by `rise`. */
const BEND = { flat: 56.8, side: 41.7, power: 2.9, end: 27.9, stretch: 0.8 } as const;
/** The slanted beam strikes a fin at the latest this far in; nothing is directly lit in front of it. */
const REACH = -68;

const DIR = new THREE.Vector3(...REAR_LIGHT.dir).normalize();
const SLANT = new THREE.Vector2(DIR.x / DIR.z, DIR.y / DIR.z);
/** tangent of the angular radius of the lamp, as in the light rig */
const SOFT = 0.02;
/** Share of the grille the light gets through: the overlap of a hole's front and back rim. */
const OPEN = (() => {
  const d = SLANT.length() * (GRILLE.back - GRILLE.front), r = GRILLE.radius;
  return (2 * r * r * Math.acos(d / (2 * r)) - (d / 2) * Math.sqrt(4 * r * r - d * d)) / (GRILLE.pitch * GRILLE.row);
})();
/** Brightness of the rear light for a traveller between the parts, see render/lighting.ts. */
const POWER = 3.2;
const CORNERS = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;
/** forward scattering of fine dust */
const G = 0.55;

/**
 * Light made visible by the haze inside the closed machine. The rear light comes through the holes
 * of the grille and is cut into slices by the fins. Both are regular, so instead of looking up a
 * shadow map every step asks the pattern itself, which stays sharp at any distance. One
 * pixel of every four is marched, another each frame; the result goes onto the picture before the
 * upscaler, which averages the noise away.
 */
export class Haze {
  readonly output: N;
  private readonly effect: ScreenEffect;
  private readonly air = new ScreenPass('haze.air');
  private readonly pass = new ScreenPass('haze');
  private readonly light = new THREE.Color(REAR_LIGHT.color);
  private strength = 0;
  private readonly u = {
    eye: uniform(new THREE.Vector3()), right: uniform(new THREE.Vector3()), up: uniform(new THREE.Vector3()), ahead: uniform(new THREE.Vector3()),
    /** near and far planes, millimetres */
    planes: uniform(new THREE.Vector2(1, 2)), light: uniform(new THREE.Vector3()), density: uniform(0), veil: uniform(0), time: uniform(0), turn: uniform(0),
    /** which pixel of every 2x2 is marched */
    corner: uniform(new THREE.Vector2()),
  };

  constructor(private readonly colour: N, private readonly depth: N, private readonly jitter: N | null, private readonly steps: number) {
    this.air.material.fragmentNode = this.march();
    this.pass.material.fragmentNode = this.compose();
    this.effect = new ScreenEffect([colour, depth], [this.air, this.pass], (renderer) => {
      if (this.strength < 1e-3) return colour.value;
      const { width, height } = colour.value.image;
      this.air.draw(renderer, Math.ceil(width / 2), Math.ceil(height / 2));
      this.pass.draw(renderer, width, height);
      return this.pass.target.texture;
    });
    this.output = this.effect.output;
  }

  update(look: Look, { camera, traveller, active }: Universe, cues: Cues, clock: Clock): void {
    const { u } = this, { size, pos } = traveller;
    // With the housing off there is no dark room for the light to fall into.
    const shut = 1 - Math.min(1, explodeAmount('housing', cues.get('lift')) * 20);
    this.strength = size > 6e-5 ? look.haze * shut * cues.get('rim') : 0;
    if (this.strength < 1e-3) return;
    u.eye.value.copy(pos).multiplyScalar(1000);
    camera.matrixWorld.extractBasis(u.right.value, u.up.value, u.ahead.value);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    u.right.value.multiplyScalar(tan * camera.aspect);
    u.up.value.multiplyScalar(tan);
    u.ahead.value.negate();
    u.planes.value.set(camera.near, camera.far).multiplyScalar(active.unit * 1000);
    // Seen from close by there is less air in view, so there has to be more in it. The far air sinks
    // back behind the near, or the shafts of a hundred rows would add up to an even fog.
    u.density.value = look.haze * 0.007 * Math.min(14, (0.01 / size) ** 0.5);
    u.veil.value = 1 / Math.max(3, size * 2600);
    u.light.value.set(this.light.r, this.light.g, this.light.b).multiplyScalar(POWER * shut * cues.get('rim'));
    u.time.value = clock.time % 3600;
    u.turn.value = clock.frame % 64;
    u.corner.value.set(...CORNERS[clock.frame % 4]!);
  }

  dispose(): void {
    this.effect.dispose();
  }

  /** How much of one rim of the drilled plate is open at a point in its plane, blurred by `soft`. */
  private static hole(at: N, soft: N): N {
    const row = round(float(GRILLE.top).sub(at.y).div(GRILLE.row)).clamp(0, GRILLE.rows - 1).toConst();
    // Holes are spaced along the wall, which is a little longer than x once it starts to bend.
    const bend = abs(at.x).sub(BEND.flat).max(0).div(BEND.end).toConst();
    const along = at.x.add(sign(at.x).mul(pow(bend, 4.8)).mul(BEND.stretch)).div(GRILLE.pitch).sub(mod(row, 2).mul(0.5)).toConst();
    const off = vec2(along.sub(round(along)).mul(GRILLE.pitch), at.y.sub(float(GRILLE.top).sub(row.mul(GRILLE.row))));
    return smoothstep(soft, soft.negate(), length(off).sub(GRILLE.radius));
  }

  /** Follow the beam back from a point behind the grille to the lamp: 1 = in the light. */
  private static lit(p: N, spread: N): N {
    const slant = vec2(SLANT.x, SLANT.y);
    const bend = abs(p.x).sub(BEND.flat).max(0).div(BEND.side).toConst();
    const wall = pow(float(1).sub(pow(bend, BEND.power)).max(0), 1 / BEND.power).oneMinus().mul(BEND.side).toConst();
    const deep = p.z.sub(GRILLE.front).sub(wall).toConst();
    const front = p.xy.sub(slant.mul(deep)).toConst();
    const back = p.xy.sub(slant.mul(deep.sub(GRILLE.back - GRILLE.front))).toConst();
    const soft = max(deep.mul(SOFT), spread).toConst();
    const holes = Haze.hole(front, soft).mul(Haze.hole(back, soft));
    const area = smoothstep(GRILLE.half + 0.5, GRILLE.half - 0.5, abs(front.x)).mul(smoothstep(GRILLE.bottom - 1, GRILLE.bottom, back.y)).mul(smoothstep(GRILLE.top + 1, GRILLE.top, front.y));
    // Far from the plate, or in steps wider than a hole, only the average is left.
    const pattern = mix(holes, OPEN, smoothstep(0.3, 0.9, soft));

    // Between the fins: has the beam crossed the next plate on the lamp's side since it entered?
    const within = p.z.sub(FINS.rear).max(0).toConst();
    const cell = p.x.add(FINS.half).div(FINS.pitch);
    const plate = ceil(cell).mul(FINS.pitch).sub(FINS.half).sub(FINS.thickness / 2);
    const entered = p.x.sub(within.mul(SLANT.x));
    const blur = within.mul(SOFT).add(0.03);
    const free = within.greaterThan(0).select(smoothstep(blur.negate(), blur, plate.sub(entered)), 1);
    return pattern.mul(area).mul(free).mul(step(0, deep.sub(GRILLE.back - GRILLE.front)));
  }

  /** Slow threads of denser and thinner air, about 1. */
  private static threads(p: N, time: N): N {
    const a = p.div(6.5).add(vec3(time.mul(0.05), time.mul(0.03), time.mul(0.11))).toConst();
    const b = p.yzx.div(1.7).add(a.mul(0.6)).toConst();
    const coarse = sin(a.x.add(sin(a.z.mul(1.7)))).mul(sin(a.y.mul(1.3).add(sin(a.x.mul(1.1)))));
    const fine = sin(b.x.add(sin(b.y.mul(1.9)))).mul(sin(b.z.mul(1.4).add(sin(b.x))));
    return coarse.mul(0.45).add(fine.mul(0.25)).add(1);
  }

  private distance(at: N): N {
    const { x: near, y: far } = this.u.planes;
    return near.mul(far).div(far.sub(this.depth.load(at).r.mul(far.sub(near))));
  }

  /** (scattered light, what is left of the picture, distance), at half size. */
  private march(): N {
    const { u, depth, jitter, steps } = this;
    return Fn(() => {
      const size = vec2(depth.size()).toConst();
      const at = screenCoordinate.xy.floor().mul(2).add(u.corner).min(size.sub(1)).toConst();
      const ndc = at.add(0.5).add(jitter ?? 0).div(size).mul(2).sub(1).toConst();
      const ray = u.ahead.add(u.right.mul(ndc.x)).sub(u.up.mul(ndc.y)).toConst();
      const surface = this.distance(ivec2(at)).toConst();
      const stretch = length(ray).toConst();
      const cos = dot(ray, vec3(DIR.x, DIR.y, DIR.z)).div(stretch).negate();
      const phase = float(1 - G * G).div(pow(cos.mul(-2 * G).add(1 + G * G), 1.5));

      // Distances along the ray at which it is inside a box, up to the first surface.
      const safe = mix(vec3(1e-6), ray, step(1e-6, abs(ray))).toConst();
      const cross = (lo: THREE.Vector3, hi: THREE.Vector3): { from: N; to: N } => {
        const a = vec3(lo.x, lo.y, lo.z).sub(u.eye).div(safe).toConst(), b = vec3(hi.x, hi.y, hi.z).sub(u.eye).div(safe).toConst();
        const first = min(a, b).toConst(), last = max(a, b).toConst();
        return { from: max(max(first.x, first.y), max(first.z, 0)).toConst(), to: min(min(last.x, last.y), min(last.z, surface)).toConst() };
      };
      const glow = float(0).toVar(), path = float(0).toVar();

      const beam = cross(new THREE.Vector3(-90, 41, GRILLE.back), new THREE.Vector3(90, 91.5, REACH));
      If(beam.to.greaterThan(beam.from), () => {
        const span = beam.to.sub(beam.from).toConst();
        const shift = fract(interleavedGradientNoise(screenCoordinate.xy).add(u.turn.mul(0.61803399))).toConst();
        const slide = ray.xy.sub(vec2(SLANT.x, SLANT.y).mul(ray.z)).length().mul(span).div(steps).toConst();
        Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
          // Steps grow with distance, as things get smaller in the picture.
          const s = float(i).add(shift).div(steps).toConst();
          const wide = s.mul(1.4).add(0.3).toConst();
          const t = beam.from.add(span.mul(s.mul(s.mul(0.7).add(0.3)))).toConst();
          const p = u.eye.add(ray.mul(t)).toConst();
          const light = Haze.lit(p, slide.mul(wide).mul(0.12)).toConst();
          If(light.greaterThan(0.002), () => { glow.addAssign(light.mul(wide).mul(Haze.threads(p, u.time)).mul(exp(t.mul(stretch).mul(u.veil).negate()))); });
        });
        glow.mulAssign(span.mul(stretch).div(steps));
        path.addAssign(span.mul(stretch));
      });

      // What the walls of the fins pass on, and the lit air just outside: both fall off along z, so
      // their sum along the ray has a closed form.
      const fall = (box: { from: N; to: N }, start: number, length_: number, amount: number): void => {
        If(box.to.greaterThan(box.from), () => {
          const k = ray.z.div(length_).toConst();
          const height = (t: N): N => exp(u.eye.z.add(ray.z.mul(t)).sub(start).div(length_).min(0));
          const flat = box.to.sub(box.from);
          const sum = abs(k).lessThan(1e-4).select(flat.mul(height(box.from)), height(box.to).sub(height(box.from)).div(k));
          glow.addAssign(sum.mul(stretch).mul(amount));
        });
      };
      fall(cross(new THREE.Vector3(-FINS.half, FINS.bottom, FINS.rear), new THREE.Vector3(FINS.half, FINS.top, -20)), FINS.rear, -16, 0.05);
      fall(cross(new THREE.Vector3(-GRILLE.half, GRILLE.bottom, -130), new THREE.Vector3(GRILLE.half, GRILLE.top, GRILLE.front)), GRILLE.front, 7, 0.02);

      return vec4(glow.mul(phase).mul(u.density), exp(path.mul(u.density).mul(-0.25)), surface, 1);
    })();
  }

  /** Lay the air over the picture; each pixel listens to those neighbours that are as far away as itself. */
  private compose(): N {
    const { u, colour } = this;
    return Fn(() => {
      const at = ivec2(screenCoordinate.xy).toConst();
      const picture = colour.load(at).toConst(), here = this.distance(at).toConst();
      const p = vec2(at).sub(u.corner).mul(0.5).toConst();
      const first = p.floor().toConst(), f = p.sub(first).toConst();
      const top = ivec2(this.air.out[0].size()).sub(1).toConst();
      const sum = vec3(0).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const a = this.air.out[0].load(ivec2(first).add(ivec2(x, y)).clamp(ivec2(0), top)).toConst();
        const share = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).add(1e-3);
        const apart = abs(a.z.sub(here)).div(here);
        sum.addAssign(vec3(a.xy, 1).mul(share.div(apart.mul(100).add(1).pow(2))));
      }
      const air = sum.xy.div(sum.z).toConst();
      return vec4(picture.rgb.mul(air.y).add(u.light.mul(air.x)), picture.a);
    })();
  }
}
