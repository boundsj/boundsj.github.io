import { Stage, type StageContext, type StageTick } from '../core/stage';
import { type Works, works } from './wiring/canyon';
import { deviceDistance } from './wiring/collide';
import { Lattice } from './wiring/lattice';

const NM = 10;

/** Fins, gates and the finest wires, and the crystal inside one fin. */
export class NanoStage extends Stage {
  readonly id = 'nano';
  readonly frame = 'nano' as const;
  readonly presenceRange = [0, 0, 1e-6, 3e-6] as const;
  private works!: Works;
  private lattice!: Lattice;

  async load(ctx: StageContext): Promise<void> {
    this.works = works(ctx);
    this.lattice = new Lattice(this.works.canyon);
    for (const g of [this.works.fine.group, this.lattice.group]) {
      g.scale.setScalar(1 / NM);
      this.root.add(g);
    }
    this.colliders.push((p) => deviceDistance(p.x * NM, p.y * NM, p.z * NM) / NM);
  }

  override update(t: StageTick): void {
    this.works.update(t, NM);
    this.works.fine.dim(1);
    this.lattice.update();
  }
}
