import * as THREE from 'three/webgpu';
import type { Cues } from '../core/cues';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { FRAMES, MM, SOC_ORIGIN } from '../data/layout';
import { opened, PADS } from '../data/wiring';
import { OPENING, silicon, siliconMaterial, setLoads, type SiliconKey } from '../render/silicon';
import { REVEAL_REACH, SEAM } from './board';
import { Relief } from './relief';

/** Seconds it takes to open the roof in a new place, for somebody who is already small enough to see it. */
const CUTTING = 0.6;

/** The circuitry of both dies as a city. Drawn in tenths of a millimetre around the chip. */
export class DieStage extends Stage {
  readonly id = 'die';
  readonly frame = 'die' as const;
  readonly presenceRange = [3e-7, 1e-6, 20, 60] as const;
  readonly heights = new Relief();
  private cues!: Cues;
  private city!: THREE.Object3D;
  private time = 0;
  /** where the wiring was, and seconds since it moved there while its opening was in use */
  private readonly spot = FRAMES.micro.origin.clone();
  private since = 1;

  async load(ctx: StageContext): Promise<void> {
    this.cues = ctx.cues;
    const model = await ctx.assets.model('die');
    const made = new Map<string, THREE.Material>();
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const key = (mesh.material as THREE.Material).name.replace(/^mst\./, '') as SiliconKey;
      if (!made.has(key)) made.set(key, siliconMaterial(key));
      mesh.material = made.get(key)!;
      mesh.castShadow = mesh.receiveShadow = true;
      this.heights.add(mesh.geometry, mesh.matrixWorld);
    });
    this.heights.finish();
    model.scale.setScalar(MM / FRAMES.die.unit);
    this.root.add(model);
    this.city = model;
    silicon.seam.value = SEAM;
    const mm = FRAMES.die.unit / MM;
    this.colliders.push((p) => (this.cues.get('reveal') > 0.5 ? this.heights.distance(p.x * mm, p.y * mm, p.z * mm) / mm : Infinity));
  }

  /**
   * Where the wiring can lie so that its top is level with the roof all around: move a point to the
   * nearest such place in view of the eye. False if there is none close by.
   */
  berth(abs: THREE.Vector3, eye: THREE.Vector3): boolean {
    const at = this.heights.level((abs.x - SOC_ORIGIN.x) / MM, (abs.z - SOC_ORIGIN.z) / MM, OPENING, 1.2,
      [(eye.x - SOC_ORIGIN.x) / MM, (eye.y - SOC_ORIGIN.y) / MM, (eye.z - SOC_ORIGIN.z) / MM]);
    if (!at) return false;
    abs.set(at[0], at[1] - PADS.top * 1e-6, at[2]).multiplyScalar(MM).add(SOC_ORIGIN);
    return true;
  }

  override update(t: StageTick): void {
    const o = FRAMES.micro.origin, { hole } = this.heights, open = opened(t.sizeM);
    this.since += t.dt;
    if (!this.spot.equals(o)) {
      this.spot.copy(o);
      this.since = open > 0 ? 0 : 1;
    }
    hole.x = (o.x - SOC_ORIGIN.x) / MM;
    hole.z = (o.z - SOC_ORIGIN.z) / MM;
    hole.half = open * Math.min(1, this.since / CUTTING) * OPENING;
    hole.floor = (o.y - SOC_ORIGIN.y) / MM - 2e-4;
    const reveal = this.cues.get('reveal');
    this.city.visible = reveal > 1e-3;
    if (!this.city.visible) return;
    // Work on the chip slows down as you shrink, or the light would strobe past you.
    this.time += t.dt * Math.min(1, 0.35 + t.size * 0.25);
    silicon.time.value = this.time;
    silicon.glow.value = this.cues.get('glow');
    silicon.front.value = reveal * REVEAL_REACH;
    setLoads((c) => this.cues.get(c));

    silicon.opening.value.set(hole.x, hole.z, hole.half || -1);
  }
}
