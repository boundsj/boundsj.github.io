import * as THREE from 'three/webgpu';
import { type N, T } from './tsl';

const { Fn, clamp, color, float, fwidth, max, mix, normalLocal, normalize, positionGeometry, smoothstep, texture, transformNormalToView, vec2, vec3 } = T;

/** Texture pixels per side, and the square of board it covers, from src/data/board-art.json. */
const TEXELS = 8192, SPAN = 176, LEFT = 88, REAR = 89.1;

/**
 * The logic board from its artwork: red = copper under the solder mask, green = bare gold,
 * blue = silkscreen. The coverage in the texture is turned back into crisp edges when magnified,
 * so a 0.1 mm trace stays a trace at the height of a capacitor.
 */
export function boardMaterial(top: THREE.Texture, bottom: THREE.Texture): THREE.MeshPhysicalNodeMaterial {
  for (const t of [top, bottom]) {
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
  }
  const uv: N = vec2(positionGeometry.x.add(LEFT), positionGeometry.z.add(REAR)).div(SPAN);
  const perPixel: N = max(fwidth(uv.x), fwidth(uv.y)).mul(TEXELS).toVar();
  const art = (at: N): N => normalLocal.y.greaterThan(0).select(texture(top, at), texture(bottom, at)).rgb;
  const crisp = (v: N): N => {
    const w = clamp(perPixel.mul(0.7), 0.05, 0.5);
    return mix(smoothstep(float(0.5).sub(w), float(0.5).add(w), v), v, smoothstep(0.6, 1.4, perPixel));
  };
  const raw: N = art(uv).toVar();
  const copper: N = crisp(raw.r).toVar(), gold: N = crisp(raw.g).toVar(), ink: N = crisp(raw.b).toVar();

  const m = new THREE.MeshPhysicalNodeMaterial();
  m.name = 'board';
  const mask = mix(vec3(0.0085, 0.0092, 0.0098), vec3(0.0185, 0.0172, 0.0148), copper);
  m.colorNode = mix(mix(mask, color(0xc9ccce), ink), color(0xd8a94a), gold);
  m.metalnessNode = gold;
  m.roughnessNode = mix(mix(mix(float(0.5), float(0.4), copper), float(0.62), ink), float(0.27), gold);

  // Copper stands about 20 um proud under the mask and rounds its edges off.
  m.normalNode = Fn(() => {
    const e = 1 / TEXELS;
    const h = (at: N): N => { const a = art(at); return max(a.r, a.g); };
    const dx = h(uv.add(vec2(e, 0))).sub(h(uv.sub(vec2(e, 0))));
    const dz = h(uv.add(vec2(0, e))).sub(h(uv.sub(vec2(0, e))));
    const k = smoothstep(2.2, 0.5, perPixel).mul(0.55);
    return normalize(transformNormalToView(normalize(normalLocal.sub(vec3(dx, 0, dz).mul(k)))));
  })();
  return m;
}
