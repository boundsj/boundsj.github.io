import * as THREE from 'three/webgpu';
import { QUALITY, type Quality, type QualityId } from './quality';
import { Assets } from './assets';
import { Clock } from './clock';
import { Cues } from './cues';
import type { Stage, StageContext } from './stage';
import { Universe } from './universe';
import { CUE_DEFAULTS } from '../data/cues';
import { compileFor } from '../render/compile';
import { LightRig } from '../render/lighting';
import { DEFAULT_LOOK, type Look } from '../render/look';
import { Governor } from '../render/governor';
import { type Effect, RenderStack, wantsHdr } from '../render/stack';

/** Frames the GPU may have waiting. One more would add nothing but delay between hand and picture. */
const IN_FLIGHT = 2;
/** Frames after a change of preset that may bring shaders it did not need before, and the fade to the new picture, ms. */
const CHANGE = 4, FADE = 300;

/** Anything that wants a turn each frame, in registration order, before the world is placed. */
export interface System {
  update(dt: number, app: App): void;
}

export interface AppOptions {
  canvas: HTMLCanvasElement;
  quality: QualityId;
  off?: ReadonlySet<Effect>;
  forceWebGL?: boolean;
}

/** Owns the renderer and the frame loop. Features plug in as stages (pictures) or systems (behaviour). */
export class App {
  readonly scene = new THREE.Scene();
  readonly clock = new Clock();
  readonly cues = new Cues(CUE_DEFAULTS);
  readonly universe = new Universe();
  readonly assets = new Assets();
  readonly systems: System[] = [];
  readonly look: Look = { ...DEFAULT_LOOK };
  renderer!: THREE.WebGPURenderer;
  stack!: RenderStack;
  lights!: LightRig;
  quality: Quality;
  /** last measured GPU time in ms, null when the backend cannot measure */
  gpuMs: number | null = null;
  /** what the last frame drew, shadows included */
  triangles = 0;
  /** the graphics processor was reset or taken away, and there will be no more pictures */
  onLost: () => void = () => {};
  private governor: Governor | null = null;
  private timer: THREE.GPUTimer | null = null;
  private timing = false;
  private inFlight = 0;
  private last = 0;
  /** the loop is running, so there is a picture on screen to look after */
  private live = false;
  private wanted: QualityId | null = null;
  /** takes away the still that lies over the picture */
  private uncover: (() => void) | null = null;
  private compiling = false;

  constructor(private readonly opts: AppOptions) {
    this.quality = QUALITY[opts.quality];
  }

  get isWebGPU(): boolean {
    return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  }

  async init(stages: Stage[]): Promise<void> {
    const hdr = wantsHdr();
    const r = new THREE.WebGPURenderer({
      canvas: this.opts.canvas, antialias: false, powerPreference: 'high-performance',
      forceWebGL: this.opts.forceWebGL ?? false,
      requiredLimits: {}, ...(hdr && { outputType: THREE.HalfFloatType }),
    } as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
    this.renderer = r;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    // We decide when a frame begins, so stepping by hand and running live take the same path.
    r.frameAutoUpdate = false;
    this.scene.background = new THREE.Color(0x020203);
    await r.init();
    const lost = r.onDeviceLost;
    r.onDeviceLost = (info) => {
      lost.call(r, info);
      void r.setAnimationLoop(null);
      this.onLost();
    };
    this.resize();
    this.timer = new THREE.GPUTimer(r);
    this.lights = new LightRig(r, this.scene, this.cues, this.quality);

    const ctx: StageContext = {
      renderer: r, scene: this.scene, camera: this.universe.camera, assets: this.assets,
      clock: this.clock, cues: this.cues, lamps: this.lights.lamps, internalScale: () => this.stack.internalScale,
    };
    await Promise.all(stages.map(async (s) => {
      await s.load(ctx);
      s.setQuality(this.quality);
      this.universe.add(s);
      this.scene.add(s.root);
    }));
    this.stack = new RenderStack(r, this.scene, this.universe.camera, this.quality, this.lights.lamps, this.opts.off, hdr && this.isWebGPU);
  }

  resize(w = window.innerWidth, h = window.innerHeight): void {
    const cap = Math.sqrt(this.quality.maxOutputPixels / Math.max(1, w * h));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap));
    this.renderer.setSize(w, h, false);
    this.universe.camera.aspect = w / h;
    this.universe.camera.updateProjectionMatrix();
  }

  /** Change the preset: at once when frames are stepped by hand, otherwise after the next picture. */
  setQuality(id: QualityId): void {
    if (this.live) this.wanted = id;
    else this.apply(id);
  }

  private apply(id: QualityId): void {
    this.quality = QUALITY[id];
    for (const s of this.universe.stages) s.setQuality(this.quality);
    this.lights.setQuality(this.quality);
    this.resize();
    this.stack.setQuality(this.quality);
    this.governor?.reset();
  }

  /** A still of the picture just drawn covers the canvas until the new preset has its shaders. */
  private async change(id: QualityId): Promise<void> {
    const { canvas } = this.opts, still = document.createElement('canvas');
    Object.assign(still, { className: 'still', width: canvas.width, height: canvas.height });
    still.getContext('2d')!.drawImage(canvas, 0, 0);
    canvas.after(still);
    this.compiling = true;
    this.apply(id);
    await compileFor(this.renderer, () => { for (let i = 0; i < CHANGE; i++) this.tick(1 / 60); });
    this.compiling = false;
    this.uncover = () => { void still.animate({ opacity: [1, 0] }, { duration: FADE, fill: 'forwards' }).finished.then(() => still.remove()); };
  }

  /** Advance and draw exactly one frame. */
  tick(dt: number): void {
    this.renderer.updateFrame(dt);
    this.clock.advance(dt);
    for (const s of this.systems) s.update(dt, this);
    this.cues.update(dt);
    this.universe.place(this.clock.time, dt);
    this.lights.update(this.universe, this.look.environment, this.clock.frame);
    this.stack.update(this.look, this.universe, this.cues, this.clock);
    if (this.timer && !this.timing) {
      this.timing = true;
      this.timer.begin();
      this.stack.render();
      this.timer.end().then((r) => {
        this.timing = false;
        if (r) this.governor?.sample(r.delta);
        if (r) this.gpuMs = this.gpuMs === null ? r.delta : this.gpuMs * 0.9 + r.delta * 0.1;
      }, () => { this.timing = false; });
    } else this.stack.render();
    this.triangles = this.renderer.info.render.triangles;
  }

  start(): void {
    this.live = true;
    this.last = performance.now();
    this.governor ??= new Governor(this.stack);
    // Browsers do not promise to hold back a page that draws faster than the GPU, so do it here.
    const { queue } = (this.renderer.backend as { device?: GPUDevice }).device ?? {};
    const done = (): void => { this.inFlight--; };
    this.renderer.setAnimationLoop((now: number) => {
      if (this.compiling || !this.governor?.due(now) || this.inFlight >= IN_FLIGHT) return;
      this.governor.frame(now);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
      this.last = now;
      this.tick(dt);
      this.uncover?.();
      this.uncover = null;
      if (this.wanted) {
        void this.change(this.wanted);
        this.wanted = null;
      }
      if (!queue) return;
      this.inFlight++;
      queue.onSubmittedWorkDone().then(done, done);
    });
  }
}
