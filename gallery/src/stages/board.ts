import * as THREE from 'three/webgpu';
import type { Cues } from '../core/cues';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { inSight, SOC_ORIGIN } from '../data/layout';
import { boardMaterial } from '../render/pcb';
import { applyMaterials, material } from '../render/materials';
import { type N, T } from '../render/tsl';
import { Parts } from './parts';

const { abs, exp, positionGeometry, uniform, vec3 } = T;

/** The seam between the two dies, mm from SOC_ORIGIN, and how far the reveal has to travel. */
export const SEAM = 1.92, REVEAL_REACH = 16.5;
const LID_LIFT = 30;
/** Half the width of the board and of the chip's lid, mm: how far the line that dissolves their covers travels. */
const COVERS = 90, LID = 19.5;
/** the silicon above the circuitry, and the blank pieces beside it that make the top level */
const BULK = ['silicon_cpu', 'silicon_gpu', 'filler'];
const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** The logic board, the SSD module and the chip package. Drawn in millimetres around the chip. */
export class BoardStage extends Stage {
  readonly id = 'board';
  readonly frame = 'board' as const;
  readonly presenceRange = [4e-6, 1.2e-5, 20, 60] as const;
  private readonly parts = new Parts();
  private readonly uFront: N = uniform(0);
  private readonly uLid: N = uniform(0);
  private cues!: Cues;
  private closed: THREE.Object3D[] = [];

  async load(ctx: StageContext): Promise<void> {
    this.cues = ctx.cues;
    const [board, ssd, pack, top, bottom] = await Promise.all([
      ctx.assets.model('board'), ctx.assets.model('ssd'), ctx.assets.model('package'),
      ctx.assets.texture('board_top.png'), ctx.assets.texture('board_bottom.png'),
    ]);
    applyMaterials(board);
    applyMaterials(ssd);
    const glue = material('inductor_grey').clone();
    glue.color.set(0x46484c);
    applyMaterials(pack, { inductor_grey: glue });
    const art = boardMaterial(top, bottom);
    for (const m of [board, ssd]) m.position.copy(SOC_ORIGIN).multiplyScalar(-1000);
    for (const m of [board, ssd, pack]) this.parts.add(m);
    this.repaint('pcb', (m) => (m.name === 'soldermask' ? art : m));

    // What covers the circuitry clears behind a thin warm edge of light: bulk silicon outwards from the
    // seam, and the lids of the shields and of the chip from one side to the other.
    this.clear(BULK, this.uFront.sub(abs(positionGeometry.x.sub(SEAM))), 9, this.uFront);
    this.clear(['can_lids'], this.uLid.mul(2 * COVERS).sub(COVERS).sub(positionGeometry.x), 2.5, this.uLid.mul(20));
    this.clear(['lid'], this.uLid.mul(4 * LID).sub(3 * LID).sub(positionGeometry.x), 7, this.uLid.sub(0.45).mul(20));
    this.root.add(board, ssd, pack);
    this.closed = [board, ssd, pack];
  }

  override update(t: StageTick): void {
    const lift = this.cues.get('lift'), lid = ease(this.cues.get('lid')), reveal = this.cues.get('reveal');
    // t.cam is relative to the chip; the enclosure test wants the desk origin.
    cam.copy(t.cam).multiplyScalar(1e-3).add(SOC_ORIGIN);
    const hidden = inSight(cam, lift) !== 'all';
    for (const o of this.closed) o.visible = !hidden;
    if (hidden) return;
    this.parts.explode(lift);
    const cover = this.parts.get('lid');
    cover.position.y = LID_LIFT * lid;
    cover.rotation.x = -0.16 * lid;
    this.uLid.value = lid;
    cover.visible = this.parts.get('can_lids').visible = lid < 0.999;
    this.uFront.value = reveal * REVEAL_REACH;
    this.parts.show(BULK, reveal < 0.999);
  }

  /** Let some parts dissolve where `gone` (mm) is above zero. `width` sharpens the glowing edge, `on` lights it. */
  private clear(nodes: readonly string[], gone: N, width: number, on: N): void {
    const made = new Map<THREE.Material, THREE.Material>();
    for (const n of nodes) this.repaint(n, (m) => {
      let c = made.get(m) as THREE.MeshPhysicalNodeMaterial | undefined;
      if (!c) {
        made.set(m, c = (m as THREE.MeshPhysicalNodeMaterial).clone());
        c.maskNode = gone.lessThan(0);
        c.emissiveNode = vec3(1, 0.34, 0.14).mul(exp(gone.mul(width)).mul(on.clamp(0, 1)).mul(5));
      }
      return c;
    });
  }

  private repaint(node: string, change: (m: THREE.Material) => THREE.Material): void {
    this.parts.get(node).traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.material = change(mesh.material as THREE.Material);
    });
  }
}
const cam = new THREE.Vector3();
