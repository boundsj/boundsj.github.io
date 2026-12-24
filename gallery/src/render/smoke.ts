import * as THREE from 'three/webgpu';
import { type N, T } from './tsl';

/** Edge of the block, and the sizes of the puffs in it, coarse to fine. */
const EDGE = 48, PUFFS = [3, 6, 12, 24];

/** Grey clouds that repeat without a seam: value noise in four sizes, 0..1 with a mean of about a half. */
function clouds(): Uint8Array<ArrayBuffer> {
  let seed = 7;
  const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out = new Float32Array(EDGE ** 3);
  PUFFS.forEach((n, octave) => {
    const grid = Float32Array.from({ length: n ** 3 }, random), share = 0.55 ** octave;
    // where a voxel lies between the points of the grid, the same along every axis
    const steps = Array.from({ length: EDGE }, (_, i) => {
      const x = (i / EDGE) * n, a = Math.floor(x), f = x - a;
      return { a, b: (a + 1) % n, f: f * f * (3 - 2 * f) };
    });
    let k = 0;
    for (const z of steps) for (const y of steps) {
      const at = (i: number, j: number, l: number): number => grid[(l * n + j) * n + i]!;
      for (const x of steps) {
        const mix = (l: number): number => {
          const low = at(x.a, y.a, l) * (1 - x.f) + at(x.b, y.a, l) * x.f, high = at(x.a, y.b, l) * (1 - x.f) + at(x.b, y.b, l) * x.f;
          return low * (1 - y.f) + high * y.f;
        };
        out[k++]! += (mix(z.a) * (1 - z.f) + mix(z.b) * z.f - 0.5) * share;
      }
    }
  });
  return Uint8Array.from(out, (v) => Math.min(255, Math.max(0, 127.5 + v * 190)));
}

let block: THREE.Data3DTexture | null = null;

/** Density of smoke at a point; it repeats after a length of 1 along every axis. */
export function smoke(p: N): N {
  if (!block) {
    block = new THREE.Data3DTexture(clouds(), EDGE, EDGE, EDGE);
    Object.assign(block, {
      format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, unpackAlignment: 1, needsUpdate: true,
    });
  }
  return T.texture3D(block, p, 0).r;
}
