import * as THREE from 'three/webgpu';
import { depthOf } from '../render/space';
import { type N, T } from '../render/tsl';

const {
  Fn, cameraProjectionMatrix, cameraViewMatrix, context, cross, dot, mix, modelWorldMatrix, normalize, positionGeometry, positionLocal, positionPrevious,
  sqrt, transformDirection, varying, vec3, vec4,
} = T;

/** Two triangles per instance, turned towards the eye by the vertex shader. */
export function cards(count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  return g;
}

/** The true surface is not where the card is, so tell the lights, the lens and the depth where it is. */
function solid(m: THREE.MeshStandardNodeMaterial, at: N, normal: N): void {
  const view = cameraViewMatrix.mul(modelWorldMatrix).mul(vec4(at, 1)).toVar();
  m.normalNode = transformDirection(normal, cameraViewMatrix);
  m.depthNode = depthOf(cameraProjectionMatrix.mul(view));
  (m as unknown as { contextNode: N }).contextNode = context({ positionView: view.xyz });
}

interface Ball {
  centre: N;
  radius: N;
  /** the eye in local units */
  eye: N;
  /** where a point was a frame ago */
  was?: (p: N) => N;
}

/** Draws every instance as a perfect ball. Returns its surface and normal in local units. */
export function ball(m: THREE.MeshStandardNodeMaterial, { centre, radius, eye, was = (p) => p }: Ball): { at: N; normal: N } {
  const middle: N = varying(centre), round: N = varying(radius);
  m.positionNode = Fn(() => {
    const c = centre.toVar(), r = radius.toVar(), to = eye.sub(c).toVar(), l = to.length().max(1e-6).toVar(), w = to.div(l);
    const u = normalize(cross(vec3(0.001, 1, 0), w)), v = cross(w, u);
    // Seen up close a ball shows less than half of itself, and the card has to cover all of that.
    const cover = r.mul(l.div(sqrt(l.mul(l).sub(r.mul(r)).max(1e-6)))).mul(1.02);
    const p = c.add(u.mul(positionGeometry.x).add(v.mul(positionGeometry.y)).mul(cover)).toVar();
    positionPrevious.assign(was(p));
    return p;
  })();
  const ray = normalize(positionLocal.sub(eye)).toVar(), toCentre = middle.sub(eye), along = dot(toCentre, ray), miss = dot(toCentre, toCentre).sub(along.mul(along));
  const chord = round.mul(round).sub(miss).toVar(), at = eye.add(ray.mul(along.sub(sqrt(chord.max(0))))).toVar(), normal = normalize(at.sub(middle)).toVar();
  m.maskNode = chord.greaterThan(0);
  solid(m, at, normal);
  return { at, normal };
}

/** Draws every instance as a round stick between two points. */
export function stick(m: THREE.MeshStandardNodeMaterial, from: N, to: N, radius: N, eye: N, was: (p: N) => N = (p) => p): { at: N; normal: N } {
  const side: N = varying(positionGeometry.x), thick: N = varying(radius), a: N = varying(vec3()), b: N = varying(vec3());
  m.positionNode = Fn(() => {
    const p0 = from.toVar(), p1 = to.toVar(), axis = normalize(p1.sub(p0)), w0 = normalize(eye.sub(p0.add(p1).mul(0.5))), u = normalize(cross(axis, w0)).toVar();
    a.assign(u);
    b.assign(normalize(cross(u, axis)));
    const p = mix(p0, p1, positionGeometry.y.mul(0.5).add(0.5)).add(u.mul(positionGeometry.x).mul(radius)).toVar();
    positionPrevious.assign(was(p));
    return p;
  })();
  const lift = sqrt(side.mul(side).oneMinus().max(0)), facing = dot(b, eye.sub(positionLocal)).sign();
  const normal = normalize(a.mul(side).add(b.mul(lift).mul(facing))).toVar(), at = positionLocal.add(normal.sub(a.mul(side)).mul(thick)).toVar();
  solid(m, at, normal);
  return { at, normal };
}
