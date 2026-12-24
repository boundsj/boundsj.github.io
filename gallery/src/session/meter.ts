import type { App } from '../core/app';
import type { Telemetry } from '../ui/model';

/** Pace at which the readable numbers follow the real ones, per frame. */
const EASE = 0.06;

/** What the machine you are sitting at is doing, for the performance panel. */
export class Meter {
  readonly view: Telemetry = {
    fps: 0, frameMs: 0, gpuMs: null, output: [0, 0], internalScale: 1, triangles: 0, particles: 0, backend: 'WebGPU',
  };
  private last = 0;
  private interval = 0;

  update(app: App): void {
    const { view } = this, now = performance.now(), ms = now - this.last;
    this.last = now;
    // A gap this long was a hidden tab, not a slow frame.
    if (ms < 1000) {
      this.interval = this.interval ? this.interval + (ms - this.interval) * EASE : ms;
      view.frameMs = ms;
      view.fps = 1000 / this.interval;
    }
    view.gpuMs = app.gpuMs;
    const { domElement } = app.renderer;
    view.output[0] = domElement.width;
    view.output[1] = domElement.height;
    view.internalScale = app.stack.internalScale;
    view.triangles = app.triangles;
    view.particles = 0;
    for (const s of app.universe.stages) if (s.root.visible) view.particles += s.particles;
    view.backend = app.isWebGPU ? 'WebGPU' : 'WebGL 2';
  }
}
