import * as THREE from 'three/webgpu';
import { explodeAmount, EXPLODE } from '../data/explode';
import { Stage, type StageContext } from '../core/stage';
import type { Cues } from '../core/cues';
import { finish } from '../render/materials';
import { type N, T } from '../render/tsl';

const { abs, cameraPosition, color, exp, float, length, max, mix, normalize, positionGeometry, positionWorld, positionWorldDirection, pow, smoothstep, vec3 } = T;

/** A dark desk in a dark room. Everything here exists to make the aluminium look good. */
export class StudioStage extends Stage {
  readonly id = 'studio';
  readonly frame = 'macro' as const;
  readonly presenceRange = [3e-4, 8e-4, 20, 60] as const;
  private readonly desk = new THREE.Mesh();
  private cues!: Cues;

  async load(ctx: StageContext): Promise<void> {
    this.cues = ctx.cues;
    // Matte black laminate: a hint of sheen, so the machine stands on a soft reflection of itself.
    const m = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, color: 0x0b0b0d });
    const mm: N = positionGeometry.mul(10);
    // It dims with distance from the machine, so no edge and no horizon ever show.
    const away = exp(pow(length(positionGeometry.xz).div(46), 1.7).negate()).mul(smoothstep(0, 0.07, abs(normalize(positionWorld.sub(cameraPosition)).y)));
    finish(m, 'moulded', float(0.4), mm);
    m.colorNode = color(0x0a0a0c).mul(away);
    m.specularIntensityNode = away.mul(0.62);
    this.desk.geometry = new THREE.CircleGeometry(420, 96).rotateX(-Math.PI / 2);
    this.desk.material = m;
    this.desk.receiveShadow = true;
    this.root.add(this.desk);

    // The room: black overhead, with the rear light just catching the wall behind the machine.
    const dir: N = normalize(positionWorldDirection);
    const low = exp(abs(dir.y.sub(0.02)).mul(-7));
    const behind = smoothstep(-0.2, 1, dir.z.negate());
    (ctx.scene as unknown as { backgroundNode: N }).backgroundNode = mix(vec3(0.0009, 0.001, 0.0013), vec3(0.0062, 0.0076, 0.0104), low.mul(max(behind, 0.12)));
  }

  override update(): void {
    this.desk.position.y = (EXPLODE.desk!.to[1] / 10) * explodeAmount('desk', this.cues.get('lift'));
  }
}
