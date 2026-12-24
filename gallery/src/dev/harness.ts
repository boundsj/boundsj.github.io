import { Matrix4, Vector3 } from 'three/webgpu';
import { FRAMES } from '../data/layout';
import type { App } from '../core/app';
import type { FrameId } from '../core/frames';
import type { Look } from '../render/look';

/** A camera pose for tests and stills. Coordinates are in the named frame's local units. */
export interface Shot {
  frame?: FrameId;
  pos: [number, number, number];
  look: [number, number, number];
  roll?: number;
  fov?: number;
  /** metres; defaults to the distance to the look point */
  size?: number;
  lens?: Partial<Look>;
  cues?: Record<string, number>;
}

/** Scripted control for headless verification and video capture. Only loaded with ?harness. */
export class Harness {
  constructor(private readonly app: App) {}

  shot(s: Shot): void {
    const f = FRAMES[s.frame ?? 'macro'];
    const t = this.app.universe.traveller;
    f.toAbs(new Vector3(...s.pos), t.pos);
    const look = f.toAbs(new Vector3(...s.look));
    const up = new Vector3(0, 1, 0);
    if (Math.abs(look.clone().sub(t.pos).normalize().y) > 0.995) up.set(0, 0, -1);
    t.quat.setFromRotationMatrix(new Matrix4().lookAt(t.pos, look, up));
    if (s.roll) t.quat.multiply(t.quat.clone().identity().setFromAxisAngle(new Vector3(0, 0, 1), s.roll));
    const d = t.pos.distanceTo(look);
    t.size = s.size ?? d * 0.4;
    t.fov = s.fov ?? 35;
    Object.assign(this.app.look, { focus: d }, s.lens);
    for (const [k, v] of Object.entries(s.cues ?? {})) this.app.cues.set(k, v);
  }

  /** Render `frames` frames at a fixed step so temporal effects converge, then wait for the GPU. */
  async step(frames = 1, dt = 1 / 60): Promise<void> {
    for (let i = 0; i < frames; i++) {
      this.app.tick(dt);
      if (i % 4 === 3) await this.flush();
    }
    await this.flush();
    await this.presented();
  }

  /** Resolves once the compositor has shown the last frame, so a screenshot sees it. */
  presented(): Promise<void> {
    return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }

  async flush(): Promise<void> {
    const dev = (this.app.renderer.backend as { device?: GPUDevice }).device;
    if (dev) await dev.queue.onSubmittedWorkDone();
    else await new Promise((r) => setTimeout(r, 0));
  }

  /** Mean GPU milliseconds over `frames` frames. */
  async bench(frames = 60): Promise<{ gpuMs: number | null; cpuMs: number; wallMs: number; calls: number; triangles: number; buffer: number[] }> {
    await this.step(20);
    this.app.gpuMs = null;
    let cpu = 0;
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      const a = performance.now();
      this.app.tick(1 / 60);
      cpu += performance.now() - a;
      await this.flush();
    }
    const info = this.app.renderer.info.render as unknown as { drawCalls: number; triangles: number };
    const c = this.app.renderer.domElement;
    return { gpuMs: this.app.gpuMs, cpuMs: cpu / frames, wallMs: (performance.now() - t0) / frames, calls: info.drawCalls, triangles: info.triangles, buffer: [c.width, c.height, this.app.stack.internalScale] };
  }
}
