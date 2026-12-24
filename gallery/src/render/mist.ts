import * as THREE from 'three/webgpu';
import { type N, T } from './tsl';

const { distance, exp, float, max, sin, smoothstep, texture, uniform, vec2, vec3 } = T;

/** The map covers both dies: its corner, millimetres from the middle of the package, its size, and its texels. */
export const MAP = { x: -14, z: -10.4, wide: 26, deep: 20.8, nx: 104, nz: 84 } as const;
/** Level of the roofs, how quickly the mist thins out above them, and the copper above the city. Millimetres. */
const ROOF = 0.135, THIN = 0.1;

const data = new Uint16Array(MAP.nx * MAP.nz * 4);
const picture = new THREE.DataTexture(data, MAP.nx, MAP.nz, THREE.RGBAFormat, THREE.HalfFloatType);
picture.minFilter = picture.magFilter = THREE.LinearFilter;
picture.needsUpdate = true;

/**
 * The light of the circuitry as it hangs in the air of the voyage, and as the copper above mirrors
 * it. All of it is off, and costs nothing, while `on` is 0. Millimetres from the middle of the package.
 */
export const mist = {
  data, picture,
  on: uniform(0) as N,
  eye: uniform(new THREE.Vector3()) as N,
  /** millimetres per body length */
  unit: uniform(1) as N,
  time: uniform(0) as N,
  /** where the lights went on first, x and z, and how far the news has travelled */
  wake: uniform(new THREE.Vector3(0, 0, 1e3)) as N,
};

/** 0..1, whether the lights have come on yet at a place in the city. */
export const awake = (xz: N): N => smoothstep(0, 1.6, mist.wake.z.sub(distance(xz, mist.wake.xy)));
/** The edge of the wave that switches them on. */
export const waking = (xz: N): N => { const d = mist.wake.z.sub(distance(xz, mist.wake.xy)); return smoothstep(0, 0.12, d).mul(exp(d.max(0).mul(-3.2))); };

const colourAt = (xz: N): N => texture(picture, xz.sub(vec2(MAP.x, MAP.z)).div(vec2(MAP.wide, MAP.deep))).level(0).rgb;

/** Curtains of light that wander across the city with the work on the chip. */
const curtain = (xz: N): N => {
  const s = sin(xz.x.add(xz.y).mul(1.9).sub(mist.time.mul(0.9)).add(sin(xz.x.mul(0.7)).mul(1.3))).mul(0.5).add(0.5);
  return s.pow(5).mul(2.2).add(0.55);
};

/** Light that the mist sends to the eye from a point given in body lengths from it. */
export const glowing = (p: N, dust: N): N => {
  const q = mist.eye.add(p.mul(mist.unit)).toVar(), high = max(q.y.sub(ROOF), 0);
  return colourAt(q.xz).mul(exp(high.div(-THIN))).mul(curtain(q.xz)).mul(dust.mul(0.85).add(0.1)).mul(mist.unit).mul(mist.on).mul(0.3);
};

/** What the brushed copper over the city shows of the light below. p in millimetres. */
export const mirrored = (p: N): N => {
  const c = colourAt(p.xz).add(colourAt(p.xz.add(vec2(1.1, 0.3)))).add(colourAt(p.xz.sub(vec2(0.9, 0.4))));
  return c.mul(vec3(1, 0.62, 0.42)).mul(curtain(p.xz).mul(0.6).add(0.4)).mul(float(0.05)).mul(mist.on);
};
