import * as THREE from 'three/webgpu';
import { BUS, type BusId } from '../data/palette';
import { type N, T } from '../render/tsl';

const {
  Fn, If, atomicAdd, atomicStore, cameraNear, cameraProjectionMatrix, clamp, exp, float, floor, fract, instanceIndex, length, max, min, mix,
  modelViewMatrix, positionGeometry, positionPrevious, pow, screenSize, select, smoothstep, storage, uint, uniform, uniformArray, varying, vec2, vec3, vec4,
} = T;

const HUES = Object.keys(BUS) as BusId[];
/** Position of a bus in the colour table. Fractions blend with the next entry, which is how air warms up. */
export const hueOf = (bus: BusId): number => HUES.indexOf(bus);

const palette: N = uniformArray(HUES.map((id) => new THREE.Color(BUS[id].color)), 'color');
/** Linear colour of a bus, from its position in the table. */
export const busColor: N = Fn(([hue]: [N]) => {
  const i = floor(hue);
  return mix(palette.element(i.toInt()), palette.element(min(i.add(1), HUES.length - 1).toInt()), fract(hue));
});

/**
 * The scene pass stores bloom sources in a second target, which by default is overwritten rather
 * than blended. Ask for the material's own blending, or every streak punches a hole in the light
 * underneath it.
 */
const BLEND = new THREE.BlendMode(THREE.MaterialBlending);
export function blendEmissive(renderer: THREE.Renderer): void {
  renderer.getMRT()?.setBlendMode('emissive', BLEND);
}

export interface StreakOptions {
  /** most streaks on screen at once */
  max: number;
  /** thinnest line drawn, in shaded pixels. Anything finer keeps this width and gives up brightness instead. */
  minWidth: number;
  /** widest line, as a fraction of the picture height, so nothing turns into a blurry slab in front of the lens */
  maxWidth: number;
  /** how much of the middle turns white, 0..1 */
  heat: number;
  /** streaks have any colour instead of that of a bus; see paint() */
  painted?: boolean;
  /** nothing hides them */
  through?: boolean;
}

/** Metalness that no solid thing has, together with a roughness of 1. */
export const GHOST = 0.5;

/** Colour and brightness in one number that a float can hold exactly: nine bits for how bright, five for each colour. */
const BRIGHT = 24;
const pack = (light: N): N => {
  const most = max(light.x, max(light.y, light.z)).max(1e-5).toConst(), c = light.div(most).sqrt().mul(31).add(0.5).floor().toConst();
  return most.div(BRIGHT).min(1).sqrt().mul(511).add(0.5).floor().mul(32768).add(c.x.mul(1024)).add(c.y.mul(32)).add(c.z);
};
const unpack = (w: N): { colour: N; gain: N } => {
  const low = w.mod(32768).toConst(), c = vec3(low.div(1024).floor(), low.div(32).floor().mod(32), low.mod(32)).div(31).toConst();
  return { colour: c.mul(c), gain: w.div(32768).floor().div(511).pow(2).mul(BRIGHT) };
};

/**
 * Short lines of light, placed by a compute shader and drawn with one indirect call. A line is a
 * capsule from tail to head in the stage's own units: bright and sharp at the head, fading towards
 * the tail.
 *
 * It is drawn twice. The visible pass adds light. A twin in the pre-pass writes the same shapes as
 * tiny solid objects, so the temporal upscaler knows how they move and the lens how far away they
 * are; without it, anything this thin and fast is averaged away.
 */
export class Streaks {
  readonly object = new THREE.Group();
  /** run this first in every compute submission */
  readonly reset: N;
  /** how far each streak moved since the last frame, as a fraction of its own length */
  readonly uStep: N = uniform(1);
  readonly uGain: N = uniform(1);
  /** Painted ones fainter than this have no solid twin: in front of glowing air it would be all one sees of them, a dark crumb. */
  readonly uSolid: N = uniform(0.25);
  /** for a cell that travels with the eye: where something at rest was a frame ago, p * zoom + shift */
  readonly uZoom: N = uniform(1);
  readonly uShift: N = uniform(new THREE.Vector3());
  private readonly uCull: N = uniform(new THREE.Matrix4());
  private readonly heads: N;
  private readonly tails: N;
  // One node per buffer: every new view would otherwise claim a binding of its own.
  private readonly seenHeads: N;
  private readonly seenTails: N;
  private readonly args: N;
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor(private readonly options: StreakOptions) {
    const g = this.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0, 0]), 1);
    g.setIndirect(args);

    this.heads = T.instancedArray(options.max, 'vec4');
    this.tails = T.instancedArray(options.max, 'vec4');
    this.seenHeads = storage(this.heads.value, 'vec4', options.max).toReadOnly();
    this.seenTails = storage(this.tails.value, 'vec4', options.max).toReadOnly();
    this.args = storage(args, 'uint', 5).toAtomic();
    this.reset = Fn(() => { atomicStore(this.args.element(1), uint(0)); })().compute(1).setName('streaks reset');

    const glow = new THREE.Mesh(g, this.glowMaterial());
    glow.onBeforeRender = (renderer) => {
      g.instanceCount = 1;
      blendEmissive(renderer as unknown as THREE.Renderer);
    };
    glow.frustumCulled = false;
    this.object.add(glow);
    if (options.through) {
      glow.renderOrder = 9;
      return;
    }
    const twin = new THREE.Mesh(g, this.twinMaterial());
    twin.onBeforeRender = (renderer) => {
      g.instanceCount = (renderer as unknown as THREE.Renderer).getMRT()?.has('velocity') ? 1 : 0;
    };
    twin.frustumCulled = false;
    this.object.add(twin);
  }

  /** Call after the camera and the stage root are in place. */
  aim(camera: THREE.PerspectiveCamera, root: THREE.Matrix4): void {
    this.uCull.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(root);
  }

  /** Inside a compute shader: draw this line, unless it is out of the picture. */
  emit(head: N, tail: N, radius: N, gain: N, hue: N): void {
    // brightness and colour share one number: whole part in 1/256ths, fraction in 1/16ths of a hue
    this.add(head, tail, radius, gain.greaterThan(0.004), () => floor(gain.mul(256)).clamp(0, 8191).add(hue.div(16).clamp(0, 0.99)));
  }

  /** The same for painted streaks, in light of any colour. Those with a negative radius have no solid twin. */
  paint(head: N, tail: N, radius: N | number, light: N): void {
    const most = max(light.x, max(light.y, light.z)).toConst(), r = float(radius);
    this.add(head, tail, most.lessThan(this.uSolid).select(r.abs().negate(), r), most.greaterThan(0.002), () => pack(light));
  }

  private add(head: N, tail: N, radius: N, shines: N, code: () => N): void {
    const a = this.uCull.mul(vec4(head, 1)), b = this.uCull.mul(vec4(tail, 1));
    const m = float(1.04);
    const out = a.w.lessThan(0).and(b.w.lessThan(0))
      .or(a.x.greaterThan(a.w.mul(m)).and(b.x.greaterThan(b.w.mul(m)))).or(a.x.lessThan(a.w.mul(m).negate()).and(b.x.lessThan(b.w.mul(m).negate())))
      .or(a.y.greaterThan(a.w.mul(m)).and(b.y.greaterThan(b.w.mul(m)))).or(a.y.lessThan(a.w.mul(m).negate()).and(b.y.lessThan(b.w.mul(m).negate())));
    If(out.not().and(shines), () => {
      const at = atomicAdd(this.args.element(1), uint(1));
      If(at.lessThan(uint(this.options.max)), () => {
        this.heads.element(at).assign(vec4(head, radius));
        this.tails.element(at).assign(vec4(tail, code()));
      });
    });
  }

  /** Shared vertex work: a screen-aligned box around the capsule, and what the fragment needs to cut it out. */
  private capsule(twin = false) {
    const { minWidth, maxWidth, painted } = this.options;
    const line: N = varying(vec4(), 'vStreakLine'); // px along, px across, length px, radius px
    const light: N = varying(vec2(), 'vStreakLight'); // gain, hue
    const tint: N = painted ? varying(vec3(), 'vStreakTint') : null;

    const local: N = Fn(() => {
      const a = this.seenHeads.element(instanceIndex), b = this.seenTails.element(instanceIndex);
      const p = mix(b.xyz, a.xyz, positionGeometry.y);
      const was = p.sub(a.xyz.sub(b.xyz).mul(this.uStep));
      positionPrevious.assign(painted ? was.mul(this.uZoom).add(this.uShift) : was);
      return p;
    })();

    const clip: N = Fn(() => {
      const a = this.seenHeads.element(instanceIndex), b = this.seenTails.element(instanceIndex);
      const h = modelViewMatrix.mul(vec4(a.xyz, 1)).xyz.toVar(), t = modelViewMatrix.mul(vec4(b.xyz, 1)).xyz.toVar();
      // An end behind the lens is pulled forward along the line to just in front of it.
      const near = cameraNear.mul(-1.02);
      const cut = near.sub(t.z).div(select(h.z.sub(t.z).abs().lessThan(1e-9), 1e-9, h.z.sub(t.z)));
      const point = mix(t, h, cut);
      h.assign(select(h.z.greaterThan(near), point, h));
      t.assign(select(t.z.greaterThan(near), point, t));

      const half = screenSize.mul(0.5);
      const ch = cameraProjectionMatrix.mul(vec4(h, 1)).toVar(), ct = cameraProjectionMatrix.mul(vec4(t, 1)).toVar();
      const ph = ch.xy.div(ch.w).mul(half), pt = ct.xy.div(ct.w).mul(half);
      const run = ph.sub(pt), len = length(run).toVar();
      const dir = select(len.greaterThan(1e-3), run.div(max(len, 1e-3)), vec2(0, 1));

      const scale = length(modelViewMatrix.mul(vec4(1, 0, 0, 0)).xyz).mul(cameraProjectionMatrix.element(1).y).mul(half.y);
      const end = positionGeometry.y;
      const w = mix(ct.w, ch.w, end);
      // The tail is finer than the head. A ball has no tail.
      const thick = (painted ? a.w.abs() : a.w).mul(scale).toConst(), fine = painted ? mix(1, 0.45, clamp(len.div(max(thick.div(ch.w), 1e-3)), 0, 1)) : 0.45;
      const real = thick.div(w).mul(mix(fine, 1, end));
      const least = float(minWidth / 2), most = max(screenSize.y.mul(maxWidth / 2), least);
      const r = clamp(real, least, most);

      const pad = r.add(1);
      const across = positionGeometry.x.mul(pad), along = mix(pad.negate(), len.add(pad), end);
      const px = pt.add(dir.mul(along)).add(vec2(dir.y, dir.x.negate()).mul(across));
      line.assign(vec4(along, across, len, r));
      if (painted) {
        const { colour, gain } = unpack(b.w);
        tint.assign(colour);
        light.assign(vec2(gain.mul(min(real.div(least), 1)).mul(this.uGain), 0));
      } else light.assign(vec2(floor(b.w).div(256).mul(min(real.div(least), 1)).mul(this.uGain), fract(b.w).mul(16)));
      // w = 1, so everything handed to the fragment is linear on screen, depth included
      const place = vec4(px.div(half), mix(ct.z.div(ct.w), ch.z.div(ch.w), end), 1);
      return twin && painted ? select(a.w.lessThan(0), vec4(2, 2, 2, 1), place) : place;
    })();
    return { line, light, tint, local, clip };
  }

  private glowMaterial(): THREE.Material {
    const { line, light, tint, local, clip } = this.capsule();
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: !this.options.through, blending: THREE.AdditiveBlending }) as THREE.MeshBasicNodeMaterial & { emissiveNode: N };
    m.name = 'streaks';
    m.positionNode = local;
    m.vertexNode = clip;
    m.colorNode = vec4(0, 0, 0, 1);
    m.emissiveNode = Fn(() => {
      const along = line.x, len = line.z, r = line.w;
      const d = length(vec2(along.sub(clamp(along, 0, len)), line.y));
      // Up close a soft round bolt; at a pixel or two only an antialiased outline is left of that.
      const x = d.div(r), edge = clamp(r.add(0.5).sub(d), 0, 1);
      const body = mix(edge, exp(x.mul(x).mul(-3)).sub(0.05).max(0).mul(edge), smoothstep(1, 4, r));
      const t = clamp(along.div(max(len, 1)), 0, 1), fading = pow(t, 1.4).mul(0.94).add(0.06), flow = tint ? mix(1, fading, clamp(len.div(r), 0, 1)) : fading;
      // White belongs to the core of a bolt you can make out; from afar the colour of the bus has to carry.
      const core = exp(x.mul(x).mul(-9)).mul(flow).mul(this.options.heat).mul(smoothstep(0.4, 2.2, r).mul(0.75).add(0.25));
      const c = tint ?? busColor(light.y);
      return mix(c, vec3(1), core).mul(body.mul(flow).mul(light.x)).mul(core.mul(1.5).add(1));
    })();
    return m;
  }

  private twinMaterial(): THREE.Material {
    const { line, local, clip } = this.capsule(true);
    // They carry a mark, by which the lamps know that this is light and throws no shadow.
    const m = new THREE.MeshStandardNodeMaterial({ metalness: GHOST, roughness: 1, color: 0x000000 });
    m.name = 'streaks motion';
    m.positionNode = local;
    m.vertexNode = clip;
    m.normalNode = vec3(0, 0, 1);
    const along = line.x;
    m.maskNode = length(vec2(along.sub(clamp(along, 0, line.z)), line.y)).lessThan(line.w.mul(0.8).max(0.75));
    return m;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
