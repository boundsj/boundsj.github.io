import * as THREE from 'three/webgpu';
import { FRAMES, MM, SOC_ORIGIN } from '../data/layout';
import { Stage, type StageContext } from '../core/stage';
import { applyMaterials, material } from '../render/materials';

/**
 * Development only: ?only=viewer&model=chassis,thermal[&floor=0] shows raw models with their real
 * materials in the real renderer. Positions are world millimetres, drawn in the macro frame (cm).
 */
export class ViewerStage extends Stage {
  readonly id = 'viewer';
  readonly frame = 'macro' as const;
  readonly presenceRange = [0, 0, 10, 20] as const;

  async load(ctx: StageContext): Promise<void> {
    const params = new URLSearchParams(location.search);
    const k = MM / FRAMES.macro.unit;
    for (const name of (params.get('model') ?? '').split(',').filter(Boolean)) {
      const g = (await ctx.assets.model(name)).clone();
      applyMaterials(g);
      g.scale.setScalar(k);
      if (name === 'package' || name === 'die') g.position.copy(SOC_ORIGIN).divideScalar(FRAMES.macro.unit);
      this.root.add(g);
    }
    if (params.get('floor') !== '0') {
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), material('film_black'));
      floor.position.y = -0.01;
      floor.receiveShadow = true;
      this.root.add(floor);
    }
  }
}
