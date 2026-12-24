/**
 * What the player is asking for. FlightInput fills it from keyboard and pointer, a test fills it by
 * hand; the controller cannot tell the difference. "since last frame" values are used up by reading.
 */
export interface Controls {
  /** thrust along the body's own axes, -1..1 */
  right: number;
  up: number;
  ahead: number;
  /** turn keys, -1..1: right, up, clockwise */
  turn: number;
  tilt: number;
  roll: number;
  /** size keys, -1..1: shrink, grow */
  size: number;
  boost: boolean;
  /** pointer travel since last frame, in screen heights: right, down */
  lookX: number;
  lookY: number;
  /** change of size since last frame as a natural logarithm: negative shrinks */
  zoom: number;
  /** hover was pressed since last frame */
  hover: boolean;
  /** what the zoom is centred on, -1..1 across and up the screen; 0, 0 is the reticle */
  aimX: number;
  aimY: number;
}

export const idle = (): Controls => ({
  right: 0, up: 0, ahead: 0, turn: 0, tilt: 0, roll: 0, size: 0, boost: false, lookX: 0, lookY: 0, zoom: 0, hover: false, aimX: 0, aimY: 0,
});

/** True if the player is doing anything at all. */
export const busy = (c: Controls): boolean =>
  c.right !== 0 || c.up !== 0 || c.ahead !== 0 || c.turn !== 0 || c.tilt !== 0 || c.roll !== 0 || c.size !== 0 || c.lookX !== 0 || c.lookY !== 0 || c.zoom !== 0 || c.hover;

/** Follows a target as fast as possible without overshooting. Exact for any time step. */
export class Damped {
  value = 0;
  rate = 0;
  private readonly omega: number;

  /** omega: per second; it is most of the way there after 4 / omega */
  constructor(omega: number, value = 0) {
    this.omega = omega;
    this.value = value;
  }

  to(target: number, dt: number): number {
    const w = this.omega, off = this.value - target, c = this.rate + w * off, e = Math.exp(-w * dt);
    this.value = target + (off + c * dt) * e;
    this.rate = (this.rate - w * c * dt) * e;
    return this.value;
  }

  reset(value = 0): void {
    this.value = value;
    this.rate = 0;
  }
}
