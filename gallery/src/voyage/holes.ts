import * as THREE from 'three/webgpu';
import { material } from '../render/materials';
import { type N, T } from '../render/tsl';

const { dot, float, mx_noise_float, positionGeometry, sin, vec3 } = T;

/** Points of a profile: millimetres along the bore, inwards, and from its middle, and where the metal faces: -1 out, 0 the middle of the bore, 1 in. */
type Profile = readonly (readonly [along: number, radius: number, facing: number])[];

/** A bore cut in half: the rim outside, the wall, the rim inside. */
interface Cut { edge: Profile; wall: Profile; end: Profile }

const INTAKE: Cut = {
  edge: [[-0.064, 0.8, -1], [-0.064, 0.77, -1], [-0.002, 0.708, 0]],
  wall: [[-0.002, 0.708, 0], [1.344, 0.708, 0]],
  end: [[1.344, 0.708, 1], [1.344, 0.745, 1]],
};
const GRILLE: Cut = {
  edge: [[-0.084, 0.83, -1], [-0.084, 0.803, -1], [-0.004, 0.723, 0]],
  wall: [[-0.004, 0.723, 0], [1.844, 0.723, 0]],
  end: [[1.844, 0.723, 0], [1.924, 0.803, 1], [1.924, 0.83, 1]],
};

/** Both patterns as drilled in assets/blender/chassis.py, in millimetres. First the cone of the intake: its lower edge, which way it slopes, its rings of holes, and how deep their rounded mouths are. */
const CONE = { r: 77.4, y: 0.5, out: 0.83624, up: 0.54836, first: 78.7, last: 88.6, rings: 8, holes: 252, mouth: 0.06 } as const;
/** Then the rear wall, whose corners are superellipses, and its rows of holes. */
const REAR = { half: 98.5, corner: 41.7, power: 2.9, top: 89.37, row: 1.65, pitch: 1.9, mouth: 0.08 } as const;
/** Corners of the two bores that you fly through, and of those next to them. */
const FINE = 96, PLAIN = 48;

/** Where a bore begins, at the bottom of its mouth, and which way it leads. */
function bore(x: number, y: number, z: number, into: THREE.Vector3, mouth: number): THREE.Matrix4 {
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), into.normalize());
  return new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(new THREE.Vector3(x, y, z).addScaledVector(into, mouth));
}

/** The holes of the intake that your lamps can reach. The first is yours, in the fourth ring, below the left front corner. */
function intake(): THREE.Matrix4[] {
  const { r, y, out, up, first, last, rings, holes, mouth } = CONE, places: THREE.Matrix4[] = [];
  for (let ring = 0; ring < rings; ring++) {
    const from = first + (ring * (last - first)) / (rings - 1);
    for (let k = -9; k <= 9; k++) {
      // Every other ring is half a step further on.
      const turn = 1.25 * Math.PI + ((2 * k + (ring % 2 ? 0 : 1)) * Math.PI) / holes, c = Math.cos(turn), s = -Math.sin(turn);
      places[ring === 3 && k === 0 ? 'unshift' : 'push'](bore(from * c, y + ((from - r) * up) / out, from * s, new THREE.Vector3(-up * c, out, -up * s), mouth));
    }
  }
  return places;
}

/** The holes of the rear grille around the one that lets you out, which comes first: the 35th from the middle, in the middle row. */
function grille(): THREE.Matrix4[] {
  const { half, corner, power, top, row, pitch, mouth } = REAR, flat = half - corner, places: THREE.Matrix4[] = [];
  for (let i = 8; i <= 20; i++) for (let k = -39; k <= -24; k++) {
    // Every other row is half a step further on. Along the wall it is straight at first, and then goes round the corner.
    const along = pitch * (k + (i % 2) / 2), steps = 50, step = Math.max(-along - flat, 0) / corner / steps;
    let u = 0, v = 1, slope = 0;
    for (let n = 0; n < steps; n++) {
      u += step / Math.hypot(1, slope);
      v = (1 - u ** power) ** (1 / power);
      slope = (u / v) ** (power - 1);
    }
    places[i === 14 && k === -34 ? 'unshift' : 'push'](bore(Math.max(along, -flat) - corner * u, top - row * i, -flat - corner * v, new THREE.Vector3(slope, 0, 1), mouth));
  }
  return places;
}

/** A profile turned round the axis of every bore. Its mouth is shaded as if it were round, like those of the model. */
function turned(profile: Profile, places: readonly THREE.Matrix4[], around: number): THREE.BufferGeometry {
  const row = profile.length, at = new Float32Array(3 * places.length * row * (around + 1)), normal = new Float32Array(at.length);
  const index = new Uint32Array(6 * places.length * (row - 1) * around), p = new THREE.Vector3();
  let n = 0, used = 0;
  for (const m of places) for (let i = 0; i <= around; i++) {
    const t = (i / around) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t);
    for (const [k, [along, r, facing]] of profile.entries()) {
      const flat = 1 - Math.abs(facing);
      p.set(c * r, s * r, along).applyMatrix4(m).toArray(at, 3 * n);
      p.set(-c * flat, -s * flat, facing).transformDirection(m).toArray(normal, 3 * n);
      if (i < around && k + 1 < row) {
        index.set([n, n + 1, n + row, n + row, n + 1, n + row + 1], used);
        used += 6;
      }
      n++;
    }
  }
  const g = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute('position', new THREE.BufferAttribute(at, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  return g.scale(0.1, 0.1, 0.1);
}

/** The drill has left its marks in yours: fine rings that show how fast you go. */
function drilled(wall: THREE.MeshPhysicalNodeMaterial, place: THREE.Matrix4): THREE.MeshPhysicalNodeMaterial {
  const into = new THREE.Vector3().setFromMatrixColumn(place, 2);
  const p: N = positionGeometry.mul(10), deep: N = dot(p, vec3(into.x, into.y, into.z)), wobble: N = mx_noise_float(p.mul(2.5)).mul(0.6);
  const rings: N = sin(deep.mul(34).add(wobble)).mul(0.5).add(0.5);
  wall.roughnessNode = float(0.3).add(rings.mul(0.2)).add(sin(deep.mul(131).add(wobble.mul(5))).mul(0.05));
  wall.colorNode = vec3(0.72, 0.73, 0.75).mul(rings.mul(0.45).add(0.55));
  return wall;
}

/**
 * The machine has more than four thousand holes, each with as many corners as it needs to look round
 * from the outside. The two that you fly through line up with your nose, and those next to them
 * pass close by, so all of these are lined with sleeves that are round from there as well.
 * Centimetres from the middle of the footprint, as in the model.
 */
export function sleeves(): THREE.Group {
  const group = new THREE.Group(), lining = (name: string): THREE.MeshPhysicalNodeMaterial => Object.assign(material(name).clone(), { side: THREE.DoubleSide });
  const rim = lining('alu_blasted'), plain = lining('alu_hole');
  for (const [{ edge, wall, end }, [yours, ...near]] of [[INTAKE, intake()], [GRILLE, grille()]] as const) {
    for (const [places, around, inner] of [[[yours!], FINE, drilled(lining('alu_hole'), yours!)], [near, PLAIN, plain]] as const) {
      for (const [profile, m] of [[edge, rim], [wall, inner], [end, rim]] as const) group.add(new THREE.Mesh(turned(profile, places, around), m));
    }
  }
  return group;
}
