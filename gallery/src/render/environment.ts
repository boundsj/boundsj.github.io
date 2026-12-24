import * as THREE from 'three/webgpu';
import { T } from './tsl';

const { max, mix, normalize, positionLocal, vec3 } = T;

/**
 * A photographic studio built from light: a large overhead softbox, two strip lights, a dim sheet
 * in front that gives the metal its silver, and a darker room around it. Rendered once into a prefiltered environment map that every metal in the scene reflects.
 */
export function buildStudioEnvironment(renderer: THREE.WebGPURenderer): THREE.Texture {
  const s = new THREE.Scene();
  const panel = (w: number, h: number, x: number, y: number, z: number, color: number, power: number): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  const walls = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  // Light spilled by the overhead softbox, so a mirror pointed past it is grey and not black.
  const up = max(normalize(positionLocal).y, 0);
  walls.colorNode = mix(vec3(0.003, 0.0034, 0.004), vec3(0.3, 0.31, 0.33), up.mul(up).mul(up));
  const room = new THREE.Mesh(new THREE.SphereGeometry(20, 48, 24), walls);
  s.add(room);
  panel(9, 5, 0, 9, 1, 0xfffaf4, 6);
  panel(11, 6, -5, 3.4, 10, 0xf4f7ff, 0.75);
  panel(1.1, 9, -9, 3.2, 2.5, 0xeaf2ff, 7);
  panel(1.1, 9, 9, 3.2, -2.5, 0xfff2e4, 5);
  panel(12, 0.7, 0, 1.4, -10, 0xdfeaff, 5);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(s, 0.02).texture;
  pmrem.dispose();
  return tex;
}
