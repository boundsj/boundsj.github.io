import * as THREE from 'three/webgpu';
import type { Cues } from '../core/cues';
import { Stage, type StageContext, type StageTick } from '../core/stage';
import { FRAMES, inSight, MM } from '../data/layout';
import { applyMaterials, material } from '../render/materials';
import { Parts } from './parts';

/** What is inside the shell, and only drawn while it can be seen. The fins always are: they are a single mesh. */
const COOLER = ['heatsink', 'fan_housing', 'impeller_l', 'impeller_r', 'frame_plate'];
const BELOW = ['psu', 'psu_insulator', 'frame', 'busbar', 'speaker', 'antennas', 'ac_filter'];
/** radians per second at full fan speed, close up and from a distance */
const SLOW = 0.7, FAST = 2.4;
/** angle between two blades, radians */
const BLADES = (2 * Math.PI) / 67;

/** The enclosure, the cooling, the power supply and the ports. */
export class MachineStage extends Stage {
  readonly id = 'machine';
  readonly frame = 'macro' as const;
  readonly presenceRange = [1.2e-4, 3e-4, 20, 60] as const;
  private readonly parts = new Parts();
  private cues!: Cues;
  private angle = 0;

  async load(ctx: StageContext): Promise<void> {
    this.cues = ctx.cues;
    const models = await Promise.all(['chassis', 'thermal', 'power', 'io'].map((n) => ctx.assets.model(n)));
    for (const m of models) {
      applyMaterials(m);
      this.parts.add(m);
      m.scale.setScalar(MM / FRAMES.macro.unit);
      this.root.add(m);
    }
  }

  override update(t: StageTick): void {
    const lift = this.cues.get('lift');
    this.parts.explode(lift);
    material('led').emissiveIntensity = this.cues.get('led') * 3;
    const seen = inSight(eye.copy(t.cam).multiplyScalar(FRAMES.macro.unit), lift);
    this.parts.show(COOLER, seen !== 'shell');
    this.parts.show(BELOW, seen === 'all');
    // Shown far slower than life. At full speed the blades pass faster than any screen can draw them,
    // and seem to stand still or run backwards. Close up they turn slower still, as large things do.
    const pace = SLOW + (FAST - SLOW) * THREE.MathUtils.smoothstep(t.sizeM, 0.01, 0.06);
    const rest = this.cues.get('rest');
    this.angle += t.dt * this.cues.get('fan') * pace * (1 - rest) ** 2;
    if (rest > 0) this.angle += (Math.round(this.angle / BLADES) * BLADES - this.angle) * rest ** 3 * (1 - Math.exp(-5 * t.dt));
    // The two impellers are mirror images and turn in opposite directions.
    this.parts.get('impeller_l').rotation.y = this.angle;
    this.parts.get('impeller_r').rotation.y = -this.angle;
  }
}
const eye = new THREE.Vector3();
