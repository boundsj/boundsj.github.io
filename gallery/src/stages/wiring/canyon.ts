import * as THREE from 'three/webgpu';
import type { StageContext, StageTick } from '../../core/stage';
import { deviceGeometry } from './devices';
import { wiring } from './layout';
import { Canyon, type CanyonMaterial } from './light';
import { copperGeometry, glassGeometry } from './mesh';
import { Pulses } from './pulses';
import { copper, devices, glass } from './surfaces';

/** The first layer drawn by the micro stage; everything below it belongs to the nano stage. */
const SPLIT = 4;

/** One set of meshes in nanometres, with the brightness of all its materials. */
export class Part {
  readonly group = new THREE.Group();

  constructor(private readonly pieces: [THREE.BufferGeometry, CanyonMaterial][]) {
    for (const [g, m] of pieces) this.group.add(new THREE.Mesh(g, m));
  }

  /** The same meshes for another stage. Geometry and materials are shared, so the picture is identical. */
  twin(): THREE.Group {
    const g = new THREE.Group();
    for (const [geometry, m] of this.pieces) g.add(new THREE.Mesh(geometry, m));
    return g;
  }

  dim(value: number): void {
    for (const [, m] of this.pieces) m.uDim.value = value;
  }
}

/** The whole canyon, built once and drawn by both stages. */
export class Works {
  readonly canyon: Canyon;
  readonly coarse: Part;
  readonly fine: Part;
  private readonly buffer = new THREE.Vector2();

  constructor(private readonly ctx: StageContext) {
    const plan = wiring(), { bars, pillars } = plan;
    this.canyon = new Canyon(ctx.cues, new Pulses(plan.nets), ctx.lamps);
    const metal = [copperGeometry(bars, pillars, 0, SPLIT - 1), copperGeometry(bars, pillars, SPLIT, 15)] as const;
    const walls = [glassGeometry(0, SPLIT - 1), glassGeometry(SPLIT, 15)] as const;
    const floor = deviceGeometry(plan);
    this.canyon.shadow.bake(ctx.renderer, [...metal, ...walls, floor]);
    const { canyon } = this;
    this.fine = new Part([[metal[0], copper(canyon)], [walls[0], glass(canyon, plan.tracks)], [floor, devices(canyon)]]);
    this.coarse = new Part([[metal[1], copper(canyon)], [walls[1], glass(canyon, plan.tracks)]]);
  }

  /** nm = nanometres per unit of the calling stage */
  update(t: StageTick, nm: number): void {
    const { camera, renderer, internalScale } = this.ctx;
    const rows = renderer.getDrawingBufferSize(this.buffer).y * internalScale();
    this.canyon.update(t, nm, (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / rows);
  }
}

let shared: Works | null = null;

export function works(ctx: StageContext): Works {
  return (shared ??= new Works(ctx));
}
