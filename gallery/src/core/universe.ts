import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { FRAME_ORDER, FRAMES } from '../data/layout';
import type { Frame } from './frames';
import type { Stage, StageLight, StageTick } from './stage';

/** You. Position in absolute metres; size is what the altimeter shows. */
export interface Traveller {
  pos: Vector3;
  quat: Quaternion;
  /** metres; sets speed, clearance, near plane, focus depth and every effect radius */
  size: number;
  /** vertical field of view, degrees */
  fov: number;
}

const HANDOFF_HYSTERESIS = 1.3;
const log01 = (x: number, a: number, b: number): number => {
  if (a <= 0 || b <= 0) return x >= b ? 1 : 0;
  const t = (Math.log(x) - Math.log(a)) / (Math.log(b) - Math.log(a));
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Maps the absolute world into whichever frame is active, and hands the camera from frame to frame
 * without a visible seam: a handoff is a pure change of units, so the picture before and after is
 * the same picture. Lights, shadow volumes and effect radii are rescaled with it.
 */
export class Universe {
  readonly camera = new PerspectiveCamera(35, 16 / 9, 0.1, 1000);
  readonly traveller: Traveller = { pos: new Vector3(0, 0.12, 0.6), quat: new Quaternion(), size: 0.197, fov: 35 };
  readonly stages: Stage[] = [];
  active: Frame = FRAMES.macro;
  /** true on the single frame where units changed */
  handedOff = false;

  private depthSize = 0;
  private readonly tick: StageTick = { time: 0, dt: 0, cam: new Vector3(), size: 1, sizeM: 1, presence: 1 };

  add(stage: Stage): void {
    this.stages.push(stage);
    stage.root.matrixAutoUpdate = false;
    this.placeRoot(stage);
  }

  /**
   * Move the two finest frames under a point on the die, so there is wiring wherever you dive.
   * Refused while either is drawn, because the world would jump, unless you know that it is out of
   * sight, and always from inside.
   */
  anchor(abs: Vector3, unseen = false): boolean {
    if (this.active.id === 'micro' || this.active.id === 'nano') return false;
    if (!unseen) for (const s of this.stages) if ((s.frame === 'micro' || s.frame === 'nano') && this.presence(s) > 0) return false;
    FRAMES.micro.origin.copy(abs);
    FRAMES.nano.origin.copy(abs);
    for (const s of this.stages) if (s.frame === 'micro' || s.frame === 'nano') this.placeRoot(s);
    return true;
  }

  presence(stage: Stage, size = this.traveller.size): number {
    const [a, b, c, d] = stage.presenceRange;
    return log01(size, a, b) * (1 - log01(size, c, d));
  }

  /** The finest frame that covers this place at this size. */
  private choose(): Frame {
    const { pos, size } = this.traveller;
    let best = FRAMES.macro;
    for (const id of FRAME_ORDER) {
      const f = FRAMES[id];
      const slack = FRAME_ORDER.indexOf(this.active.id) >= FRAME_ORDER.indexOf(id) ? HANDOFF_HYSTERESIS : 1;
      if (size <= f.enterSize * slack && pos.distanceTo(f.origin) <= f.reach * slack) best = f;
      else break;
    }
    return best;
  }

  /** Call once per frame after the traveller moved and before anything renders. */
  place(time: number, dt: number): void {
    const next = this.choose();
    this.handedOff = next !== this.active;
    if (this.handedOff) {
      this.active = next;
      for (const s of this.stages) this.placeRoot(s);
      this.depthSize = 0;
    }

    const { camera, traveller, active } = this;
    active.toLocal(traveller.pos, camera.position);
    camera.quaternion.copy(traveller.quat);

    // The depth range follows size in steps, so temporal filters are not disturbed every frame.
    const ratio = traveller.size / (this.depthSize || 1e-30);
    if (this.depthSize === 0 || ratio > 1.25 || ratio < 0.8 || camera.fov !== traveller.fov) {
      if (this.depthSize === 0 || ratio > 1.25 || ratio < 0.8) this.depthSize = traveller.size;
      const floor = active.id === 'macro' || active.id === 'board' ? 0.45 : active.id === 'die' ? 0.12 : 0;
      camera.near = active.len(this.depthSize * 0.015);
      camera.far = active.len(Math.min(25, Math.max(floor, this.depthSize * 1500)));
      camera.fov = traveller.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();

    const t = this.tick;
    t.time = time;
    t.dt = dt;
    t.sizeM = traveller.size;
    for (const s of this.stages) {
      const f = FRAMES[s.frame];
      t.presence = this.presence(s);
      s.root.visible = t.presence > 0.002;
      f.toLocal(traveller.pos, t.cam);
      t.size = f.len(traveller.size);
      s.uCam.value.copy(t.cam);
      s.uSize.value = t.size;
      s.uPresence.value = t.presence;
      if (!s.root.visible) continue;
      s.update(t);
      this.scaleLights(s);
    }
  }

  /** traveller size in active-frame units: the yardstick for every screen-space effect radius */
  get localSize(): number {
    return this.active.len(this.traveller.size);
  }

  private placeRoot(stage: Stage): void {
    const f = FRAMES[stage.frame];
    const k = f.unit / this.active.unit;
    this.active.toLocal(f.origin, stage.root.position);
    stage.root.scale.setScalar(k);
    stage.root.updateMatrix();
    stage.root.updateMatrixWorld(true);
  }

  private scaleLights(stage: Stage): void {
    const k = FRAMES[stage.frame].unit / this.active.unit;
    for (const l of stage.lights) this.applyLight(l, k);
  }

  /** Same illuminance after the unit change: candela grow with k squared, extents with k. */
  private applyLight(l: StageLight, k: number): void {
    const a = l.light as unknown as Record<string, any>;
    const falls = a.isPointLight || a.isSpotLight;
    a.intensity = l.base * l.gain * (falls ? k * k : 1);
    a.visible = l.gain > 1e-4;
    if (falls) a.distance = l.distance * k;
    if (a.isRectAreaLight) {
      a.width = l.width * k;
      a.height = l.height * k;
    }
    const s = l.shadow;
    if (!s || !a.shadow) return;
    const c = a.shadow.camera;
    if (c.isOrthographicCamera) {
      if (c.right === s.right * k && c.far === s.far * k) return;
      c.left = s.left * k; c.right = s.right * k; c.top = s.top * k; c.bottom = s.bottom * k;
    } else if (c.far === s.far * k) return;
    c.near = s.near * k;
    c.far = s.far * k;
    a.shadow.normalBias = s.normalBias * k;
    c.updateProjectionMatrix();
  }
}
