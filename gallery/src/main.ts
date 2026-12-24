import './ui/base.css';
import { dismissShell, fatal } from './site';
import { App } from './core/app';
import { QUALITY, type QualityId } from './core/quality';
import type { Effect } from './render/stack';
import { savedQuality, Session } from './session/session';
import { warmUp } from './session/warmup';
import { PulseStage } from './sim/pulses';
import { Workloads } from './sim/workloads';
import { loadStages } from './stages';
import { ArteryStage } from './voyage/artery';
import { CityStage } from './voyage/city';
import { VoyageStage } from './voyage/stage';

/** What loading the models counts for on the progress line; the rest is compiling shaders. */
const FILES = 0.6;

const params = new URLSearchParams(import.meta.env.DEV ? location.search : '');
const canvas = document.querySelector<HTMLCanvasElement>('#view')!, ui = document.querySelector<HTMLElement>('#ui')!;
const asked = params.get('quality');
const app = new App({
  canvas,
  quality: asked && asked in QUALITY ? (asked as QualityId) : savedQuality() ?? 'ultra',
  off: new Set((params.get('off') ?? '').split(',').filter(Boolean) as Effect[]),
  forceWebGL: params.has('webgl'),
});
window.addEventListener('resize', () => app.resize());
watchDensity();

/** ?harness holds the clock for scripts; with &session they drive the whole app, without it only a camera. */
const stepped = params.has('harness');
if (stepped && !params.has('session')) {
  await app.init(await loadStages(params.get('only')));
  dismissShell();
  await expose();
} else await run();
document.documentElement.dataset.ready = 'true';

/** A window that moves to another screen may keep its size and still get finer pixels. */
function watchDensity(): void {
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => {
    window.dispatchEvent(new Event('resize'));
    watchDensity();
  }, { once: true });
}

async function run(): Promise<void> {
  // Traffic runs in the chip and on the board at once, and the jobs steer both.
  const traffic = [new PulseStage('die'), new PulseStage('board')] as const;
  const artery = new ArteryStage(app), city = new CityStage(app), wonders = new VoyageStage(app, artery, city);
  const jobs = new Workloads(...traffic), session = new Session(app, canvas, ui, jobs, wonders);
  let progress = 0, last = performance.now(), loading = true;
  app.onLost = () => {
    loading = false;
    void session.audio.dispose();
    fatal('lost', session.state.mode);
  };
  const draw = (now: number): void => {
    if (!loading) return;
    session.loading(progress, Math.min(0.1, (now - last) / 1000));
    dismissShell();
    last = now;
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  // The total grows while models name their textures, but the line only ever moves forward.
  app.assets.onProgress = (loaded, total) => { progress = Math.max(progress, (FILES * loaded) / total); };
  const only = params.get('only');
  const stages = await loadStages(only).catch(error => {
    loading = false;
    fatal('load', session.state.mode);
    throw error;
  });
  try {
    await app.init(only ? stages : [...stages, ...traffic, wonders, artery, city]);
    if (!stepped || params.has('warm')) await warmUp(app, session, jobs, (share) => { progress = Math.max(progress, FILES + (1 - FILES) * share); });
    if (!loading) throw new Error('Device lost during initialization');
  } catch (e) {
    fatal('init', session.state.mode);
    throw e;
  } finally {
    loading = false;
    dismissShell();
  }
  app.systems.push(session);
  session.open();
  if (stepped) await expose(session);
  else app.start();
}

async function expose(session?: Session): Promise<void> {
  const { Harness } = await import('./dev/harness');
  Object.assign(window, { __mst: { app, session, harness: new Harness(app) } });
}
