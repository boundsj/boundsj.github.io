import type { App } from '../core/app';
import { compileFor } from '../render/compile';
import type { Jobs, Session } from './session';

/** Moments of each chapter to draw in advance, as shares of its length. */
const MOMENTS = [0.02, 0.35, 0.65, 0.95];

/**
 * Draw a few frames from every chapter and every wonder while the loading screen is up: once to have
 * the shaders compiled, and once more in full. Otherwise each would be a stutter in the middle of a dive.
 */
export async function warmUp(app: App, { tour, voyage, flight }: Session, jobs: Jobs, onProgress: (share: number) => void): Promise<void> {
  const { chapters } = tour.film, device = (app.renderer.backend as { device?: GPUDevice }).device;
  const shots = [
    ...chapters.flatMap((c, i) => MOMENTS.map((share) => () => {
      tour.seek(i, c.duration * share);
      tour.pause();
      tour.update(0, app);
      jobs.update(1 / 60, app);
    })),
    () => void tour.stop(app),
    () => voyage.begin(app),
    ...voyage.wonders.map((w) => () => voyage.begin(app, (w.from + w.to) / 2)),
    () => voyage.end(app),
  ];
  const visit = async (drawn: (share: number) => void): Promise<void> => {
    for (const [i, shoot] of shots.entries()) {
      shoot();
      app.tick(1 / 60);
      await device?.queue.onSubmittedWorkDone();
      drawn((i + 1) / shots.length);
      // Let the loading screen draw.
      await new Promise((next) => requestAnimationFrame(next));
    }
  };
  // Light in the wires is only drawn while something is being moved.
  jobs.run('llm');
  await compileFor(app.renderer, () => visit((share) => onProgress(0.6 * share)), (share) => onProgress(0.6 + 0.2 * share));
  await visit((share) => onProgress(0.8 + 0.2 * share));
  jobs.run(null);
  flight.returnWiring(app.universe);
}
