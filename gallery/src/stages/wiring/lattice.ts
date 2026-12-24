import * as THREE from 'three/webgpu';
import { DEVICE, LATTICE, SHELLS } from '../../data/wiring';
import { depthOf } from '../../render/space';
import { type N, T } from '../../render/tsl';
import { FIN_ROUND } from './devices';
import { GATE_NETS, random } from './layout';
import { type Canyon, CanyonMaterial, rgb } from './light';

const {
  attribute, cameraProjectionMatrix, cameraViewMatrix, cross, dot, exp, float, Fn, fract, hash, mix, modelWorldMatrix, normalize, positionGeometry,
  positionLocal, positionPrevious, sin, smoothstep, sqrt, transformDirection, uint, varying, vec3, vec4,
} = T;

const A = DEVICE.lattice;
/** The eight atoms of the diamond cubic cell, in fractions of its side. */
const BASIS = [[0, 0, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0], [0.25, 0.25, 0.25], [0.25, 0.75, 0.75], [0.75, 0.25, 0.75], [0.75, 0.75, 0.25]] as const;
/** From an atom of the first four to its neighbours in the other four. */
const BONDS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as const;

/** Drawn radii, nanometres: small enough that the bonds between them show. */
const RADIUS = { silicon: 0.062, hafnium: 0.088, oxygen: 0.04, oxideSilicon: 0.054, bond: 0.0135 } as const;
const COLOR = { silicon: '#a9bdd6', hafnium: '#c4a670', oxygen: '#83413f', oxideSilicon: '#5d7086' } as const;

/** Distance from the silicon, for a point on the cut face. */
function outside(y: number, z: number): number {
  const h = DEVICE.finWidth / 2 - FIN_ROUND, a = Math.abs(z) - h, b = y - (DEVICE.finHeight - FIN_ROUND);
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - FIN_ROUND;
}

/**
 * The cut end of one fin, atom by atom: silicon in its real diamond structure and, around it, oxide
 * and hafnium oxide, which have no order. Spheres and bonds are ray-traced on camera-facing cards,
 * so they are perfectly round at any distance and cost two triangles each.
 */
export class Lattice {
  readonly group = new THREE.Group();

  constructor(private readonly canyon: Canyon) {
    const atoms: number[] = [], tints: number[] = [], bonds: number[] = [];
    const tint = (c: string): [number, number, number] => new THREE.Color(c).toArray() as [number, number, number];
    const shades = { silicon: tint(COLOR.silicon), hafnium: tint(COLOR.hafnium), oxygen: tint(COLOR.oxygen), oxideSilicon: tint(COLOR.oxideSilicon) };
    const put = (x: number, y: number, z: number, what: keyof typeof shades): void => {
      atoms.push(x, y, z, RADIUS[what]);
      tints.push(...shades[what], what === 'silicon' ? 1 : 0);
    };

    const across = Math.round(DEVICE.finWidth / A), up = Math.ceil(DEVICE.finHeight / A), deep = Math.round(LATTICE.depth / A);
    const x0 = -LATTICE.depth, z0 = (-across / 2) * A;
    for (let i = 0; i < deep; i++) for (let j = 0; j < up; j++) for (let k = 0; k < across; k++) {
      BASIS.forEach((b, n) => {
        const x = x0 + (i + b[0]) * A, y = (j + b[1]) * A, z = z0 + (k + b[2]) * A;
        if (outside(y, z) > -0.03) return;
        put(x, y, LATTICE.z + z, 'silicon');
        if (n > 3) return;
        for (const d of BONDS) {
          const s = A / 4, ex = x + d[0] * s, ey = y + d[1] * s, ez = z + d[2] * s;
          if (outside(ey, ez) > -0.03 || ex < x0 || ex > 0) continue;
          bonds.push(x, y, LATTICE.z + z, ex, ey, LATTICE.z + ez);
        }
      });
    }
    this.shell(put);

    this.group.add(this.spheres(atoms, tints), this.sticks(bonds));
    this.group.visible = false;
  }

  /** Atoms without order: thrown at random, but never closer together than they could be. */
  private shell(put: (x: number, y: number, z: number, what: 'hafnium' | 'oxygen' | 'oxideSilicon') => void): void {
    const rnd = random(0xa70), cell = 0.2, taken = new Set<string>();
    const reach = DEVICE.finWidth / 2 + LATTICE.shell, top = DEVICE.finHeight + LATTICE.shell;
    const nx = Math.floor(LATTICE.depth / cell);
    for (let i = 0; i < nx; i++) for (let y = 0; y < top; y += cell) for (let z = -reach; z < reach; z += cell) {
      const px = -LATTICE.depth + (i + 0.15 + rnd() * 0.7) * cell, py = y + (0.15 + rnd() * 0.7) * cell, pz = z + (0.15 + rnd() * 0.7) * cell;
      const d = outside(py, pz), pick = rnd();
      if (d < 0.07 || d > LATTICE.shell - 0.05) continue;
      const inOxide = d < SHELLS.oxide, heavy = inOxide ? 0.2 : 0.27, light = inOxide ? 0.62 : 0.8;
      if (pick > light) continue;
      const isHeavy = pick < heavy;
      if (isHeavy) {
        // heavy atoms keep their distance from each other
        const key = [Math.floor(px / 0.27), Math.floor(py / 0.27), Math.floor(pz / 0.27)].join();
        if (taken.has(key)) continue;
        taken.add(key);
      }
      put(px, py, LATTICE.z + pz, isHeavy ? (inOxide ? 'oxideSilicon' : 'hafnium') : 'oxygen');
    }
  }

  private card(count: number): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = count;
    const middle = new THREE.Vector3(-LATTICE.depth / 2, LATTICE.y, LATTICE.z);
    g.boundingSphere = new THREE.Sphere(middle, DEVICE.finHeight);
    return g;
  }

  /** Shared look of atoms and bonds. at = the true surface point, n its normal, both in nanometres. */
  private finish(m: CanyonMaterial, at: N, n: N, ground: N): void {
    m.placeNode = at;
    m.buried = true;
    m.normalNode = transformDirection(n, cameraViewMatrix);
    m.depthNode = depthOf(cameraProjectionMatrix.mul(cameraViewMatrix).mul(modelWorldMatrix).mul(vec4(at, 1)));
    m.metalnessNode = float(0.6);
    m.roughnessNode = float(0.26);
    // Atoms further into the crystal are dimmer, as if seen through what is in front of them.
    const near = smoothstep(-LATTICE.depth - 0.2, -0.05, at.x);
    m.colorNode = ground.mul(near.mul(near).mul(0.9).add(0.1));
    m.aoNode = near.mul(0.9).add(0.1);
  }

  private spheres(atoms: number[], tints: number[]): THREE.Mesh {
    const g = this.card(atoms.length / 4), { canyon } = this;
    g.setAttribute('aAtom', new THREE.InstancedBufferAttribute(new Float32Array(atoms), 4));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tints), 4));
    const m = new CanyonMaterial(canyon), atom = attribute('aAtom', 'vec4'), tint = attribute('aTint', 'vec4');
    const centre: N = varying(atom.xyz), radius: N = varying(atom.w);
    m.positionNode = Fn(() => {
      const to = canyon.uCam.sub(atom.xyz).toVar(), l = to.length().toVar(), w = to.div(l);
      const u = normalize(cross(vec3(0, 1, 0.001), w)), v = cross(w, u);
      // Seen up close a ball shows less than half of itself, and the card has to cover all of that.
      const cover = atom.w.mul(l.div(sqrt(l.mul(l).sub(atom.w.mul(atom.w)).max(1e-6)))).mul(1.02);
      const p = atom.xyz.add(u.mul(positionGeometry.x).add(v.mul(positionGeometry.y)).mul(cover)).toVar();
      positionPrevious.assign(p);
      return p;
    })();
    const ray = normalize(positionLocal.sub(canyon.uCam)).toVar();
    const toCentre = centre.sub(canyon.uCam), along = dot(toCentre, ray), miss = dot(toCentre, toCentre).sub(along.mul(along));
    const chord = radius.mul(radius).sub(miss);
    const at = canyon.uCam.add(ray.mul(along.sub(sqrt(chord.max(0)))));
    const n = normalize(at.sub(centre));
    m.maskNode = chord.greaterThan(0);
    this.finish(m, at, n, tint.rgb);
    // One value for a whole atom: it is what lights up, and there are far fewer atoms than pixels.
    m.emit(varying(this.sparks(atom.xyz).mul(tint.w.mul(0.8).add(0.2))));
    const mesh = new THREE.Mesh(g, m);
    return mesh;
  }

  /** Electrons on their way through the crystal light the atoms they pass. */
  private readonly sparks: N = Fn(([p]: N[]) => {
    const { pulses } = this.canyon, t = pulses.uTime, sum = vec3(0).toVar();
    for (let i = 0; i < 9; i++) {
      const a = i * 2.399, turn = t.mul(0.9 + (i % 3) * 0.23).add(a * 3.1), lap = fract(turn);
      const round = uint(turn.floor()).add(uint(i * 97));
      const x = lap.mul(LATTICE.depth + 0.5).sub(LATTICE.depth + 0.25);
      const y = this.canyon.uCam.y.clamp(3, DEVICE.finHeight - 3).add(hash(round).sub(0.5).mul(this.canyon.uSize.mul(2.4).clamp(1, 14))).add(sin(turn.mul(9)).mul(0.12));
      const z = float(LATTICE.z).add(hash(round.add(uint(5077))).sub(0.5).mul(DEVICE.finWidth - 1));
      const d = p.sub(vec3(x, y, z)), near = dot(d, d);
      sum.addAssign(vec3(0.72, 0.95, 1).mul(exp(near.mul(-26)).mul(3.4).add(exp(near.mul(-5)).mul(0.16))));
    }
    return sum.mul(pulses.open(GATE_NETS.a));
  });

  private sticks(bonds: number[]): THREE.Mesh {
    const g = this.card(bonds.length / 6), { canyon } = this, flat = new THREE.InstancedInterleavedBuffer(new Float32Array(bonds), 6);
    g.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(flat, 3, 0));
    g.setAttribute('aTo', new THREE.InterleavedBufferAttribute(flat, 3, 3));
    const m = new CanyonMaterial(canyon), from = attribute('aFrom', 'vec3'), to = attribute('aTo', 'vec3'), r = RADIUS.bond;
    const side: N = varying(positionGeometry.x), axis = to.sub(from).normalize();
    const w0 = normalize(canyon.uCam.sub(from.add(to).mul(0.5))), u0 = normalize(cross(axis, w0));
    m.positionNode = Fn(() => {
      const p = mix(from, to, positionGeometry.y.mul(0.5).add(0.5)).add(u0.mul(positionGeometry.x).mul(r)).toVar();
      positionPrevious.assign(p);
      return p;
    })();
    const u: N = varying(u0), w: N = varying(normalize(cross(u0, axis)));
    const lift = sqrt(side.mul(side).oneMinus().max(0)), n = normalize(u.mul(side).add(w.mul(lift).mul(dot(w, canyon.uCam.sub(positionLocal)).sign())));
    const at = positionLocal.add(n.sub(u.mul(side)).mul(r));
    this.finish(m, at, n, rgb(new THREE.Color('#55657a')));
    return new THREE.Mesh(g, m);
  }

  update(): void {
    this.group.visible = this.canyon.uAtoms.value > 0;
  }
}
