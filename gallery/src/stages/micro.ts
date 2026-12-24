import type { Group } from 'three/webgpu';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { PADS, RIM } from '../data/wiring';
import { OPENING, silicon } from '../render/silicon';
import { type Works, works } from './wiring/canyon';
import { canyonDistance } from './wiring/collide';

const NM = 1000;
/** Traveller size in metres above which NanoStage is not on screen and its share is drawn here. */
const NANO_GONE = 2.8e-6;
/** How far the wiring waits below the surface of the die, micrometres, until the opening is complete. */
const SUNK = PADS.top / NM - RIM.y + 0.8;

/** The stepped canyon through the metal layers above the transistors. */
export class MicroStage extends Stage {
  readonly id = 'micro';
  readonly frame = 'micro' as const;
  readonly presenceRange = [2e-9, 1e-8, 6.8e-5, 8e-5] as const;
  private works!: Works;
  private fine!: Group;

  async load(ctx: StageContext): Promise<void> {
    this.works = works(ctx);
    this.fine = this.works.fine.twin();
    for (const g of [this.works.coarse.group, this.fine]) {
      g.scale.setScalar(1 / NM);
      this.root.add(g);
    }
    this.colliders.push((p) => canyonDistance(p.x * NM, p.y * NM, p.z * NM) / NM);
  }

  override update(t: StageTick): void {
    this.works.update(t, NM);
    const up = SUNK * Math.min(0, (Math.max(0, silicon.opening.value.z) / OPENING) * 5 - 5);
    for (const g of this.root.children) g.position.y = up;
    this.works.coarse.dim(t.presence);
    this.fine.visible = t.sizeM > NANO_GONE;
    if (this.fine.visible) this.works.fine.dim(t.presence);
  }
}
