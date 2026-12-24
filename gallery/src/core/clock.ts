import { uniform } from 'three/tsl';

/**
 * Simulation time. Everything animated reads this, never performance.now(), so a frame is a pure
 * function of (time, state). That is what lets the harness and the video capture step the app
 * frame by frame and get identical pictures.
 */
export class Clock {
  time = 0;
  dt = 1 / 60;
  frame = 0;
  readonly uTime = uniform(0);
  readonly uDt = uniform(1 / 60);

  advance(dt: number): void {
    this.dt = dt;
    this.time += dt;
    this.frame++;
    this.uTime.value = this.time;
    this.uDt.value = dt;
  }
}
