import * as THREE from 'three/webgpu';
import palette from '../data/materials.json';
import { type N, T } from './tsl';

const { Fn, If, clamp, materialColor, dFdx, dFdy, dot, exp2, float, floor, length, log2, max, mix, mx_noise_float, mx_noise_vec3, normalize, normalLocal, positionGeometry, smoothstep, sqrt, transformNormalToView, uniform, vec3 } = T;

interface Spec {
  color: string;
  metalness: number;
  roughness: number;
  surface: string;
  clearcoat?: number;
  emissive?: string;
}
const SPECS = palette.materials as Record<string, Spec>;

/** Millimetres covered by one pixel at this fragment: the yardstick for fading out detail. */
const footprint = (p: N): N => max(length(dFdx(p)), length(dFdy(p)));

interface Micro {
  /** offset added to the unit normal, in object space */
  bend: N;
  /** normal variance lost to distance, returned as extra roughness */
  lost: N;
  /** 0..1 tint variation */
  tint: N;
}

/**
 * Real micro-relief close up, the matching roughness from afar. Each octave of bumps fades out as
 * it nears the size of a pixel and hands its variance to roughness, so nothing sparkles or swims.
 */
function bumps(p: N, wavelengthMm: number, strength: number): Micro {
  const f = 1 / wavelengthMm;
  const keep = smoothstep(wavelengthMm * 0.6, wavelengthMm * 0.16, footprint(p));
  return {
    bend: mx_noise_vec3(p.mul(f)).mul(strength).mul(keep),
    lost: keep.oneMinus().mul(strength * 0.5),
    tint: mx_noise_float(p.mul(f * 0.21)).mul(0.5).add(0.5),
  };
}

/** Closer than this, in millimetres per pixel, the bumps above are too large to look like anything. */
const CLOSE = 0.005;

/** How wide that last grain is, in pixels, and how much there is of it. The voyage comes closer to everything, and takes it finer. */
export const closeUp = { width: uniform(14) as N, strength: uniform(1) as N };

/** However close you come, there is one more grain. It costs nothing from further away. */
const grain: N = Fn(([p, px]: [N, N]) => {
  const bend = vec3(0).toVar();
  If(px.lessThan(CLOSE), () => {
    const level = log2(px.max(1e-9).mul(closeUp.width)).toConst(), whole = floor(level).toConst();
    bend.assign(mix(mx_noise_vec3(p.div(exp2(whole))), mx_noise_vec3(p.div(exp2(whole.add(1)))), level.sub(whole)).mul(smoothstep(CLOSE, CLOSE / 3, px)).mul(closeUp.strength));
  });
  return bend;
});

/** fine grain on top of a broader, gentler unevenness */
const both = (fine: Micro, broad: Micro): Micro => ({ bend: fine.bend.add(broad.bend), lost: fine.lost.add(broad.lost), tint: broad.tint });

const GRAIN: Readonly<Record<string, number>> = { blasted: 0.16, brushed: 0.1, machined: 0.08, moulded: 0.24, soldermask: 0.07, epoxy: 0.14 };

function micro(surface: string, p: N): Micro | null {
  switch (surface) {
    case 'blasted': {
      return both(bumps(p, 0.045, 0.13), bumps(p.add(17.3), 0.14, 0.035));
    }
    case 'brushed': return bumps(p.mul(vec3(0.06, 1, 1)), 0.05, 0.16);
    case 'machined': return bumps(p.mul(vec3(0.03, 1, 1)), 0.08, 0.07);
    case 'moulded': return both(bumps(p, 0.06, 0.075), bumps(p.add(9.1), 0.26, 0.014));
    case 'soldermask': return bumps(p, 0.5, 0.025);
    // glass beads in black resin, a few hundredths of a millimetre across
    case 'epoxy': return both(bumps(p, 0.022, 0.05), bumps(p.add(5.3), 0.1, 0.01));
    default: return null;
  }
}

/**
 * Tilt the shading normal by a micro-surface. p is the position in millimetres.
 * Exposed so stages with their own materials get the same finish.
 */
export function finish(m: THREE.MeshPhysicalNodeMaterial, surface: string, roughness: N, p: N = positionGeometry): void {
  const s = micro(surface, p);
  if (!s) {
    m.roughnessNode = roughness;
    return;
  }
  const n = normalLocal, speck = grain(p, footprint(p)).toVar(), bend = s.bend.add(speck.mul(GRAIN[surface] ?? 0));
  const flat = bend.sub(n.mul(dot(bend, n)));
  m.colorNode ??= materialColor.mul(speck.x.mul(GRAIN[surface] ?? 0).mul(2.2).add(1));
  m.normalNode = normalize(transformNormalToView(normalize(n.add(flat))));
  const r2 = roughness.mul(roughness);
  m.roughnessNode = clamp(sqrt(r2.mul(r2).add(s.lost.mul(s.lost).mul(0.35))), 0.0016, 1).pow(0.5);
}

const cache = new Map<string, THREE.MeshPhysicalNodeMaterial>();

/** The shared material for a palette key. Clone it before changing anything. */
export function material(key: string): THREE.MeshPhysicalNodeMaterial {
  const hit = cache.get(key);
  if (hit) return hit;
  const s = SPECS[key];
  if (!s) throw new Error('unknown material: ' + key);
  const m = new THREE.MeshPhysicalNodeMaterial({ color: s.color, metalness: s.metalness, roughness: s.roughness });
  m.name = key;
  if (s.clearcoat) {
    m.clearcoat = s.clearcoat;
    m.clearcoatRoughness = 0.04;
  }
  if (s.emissive) {
    m.emissive = new THREE.Color(s.emissive);
    m.emissiveIntensity = 1;
  }
  finish(m, s.surface, float(s.roughness));
  cache.set(key, m);
  return m;
}

/** GLB materials are only names ("mst.copper", perhaps with a ".001"). Swap in the real ones. */
export function applyMaterials(root: THREE.Object3D, override: Partial<Record<string, THREE.Material>> = {}): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const swap = (m: THREE.Material): THREE.Material => {
      const key = m.name.replace(/^mst\./, '').replace(/\.\d+$/, '');
      return override[key] ?? material(key);
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    mesh.castShadow = mesh.receiveShadow = true;
  });
}
