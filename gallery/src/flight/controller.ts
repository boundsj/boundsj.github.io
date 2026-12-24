import { Quaternion, Vector3 } from 'three/webgpu';
import type { App, System } from '../core/app';
import type { Traveller, Universe } from '../core/universe';
import type { OrbitPose } from '../core/zoom';
import floorplan from '../data/floorplan.json';
import { FRAMES, MM, SOC_ORIGIN } from '../data/layout';
import type { CollisionWorld } from './collision';
import { busy, type Controls, Damped, idle } from './controls';
import { Descent } from './descent';
import { smoothstep } from './sdf';
import { Trip } from './trip';

/** Everything about the feel. Lengths are body sizes, so it is the same drone at 20 cm and at 20 nm. */
const FEEL = {
  /** steady speed beside a surface two sizes away, and with Shift */
  cruise: 2.4, boost: 4.5,
  /** how fast speed builds, fades and is braked, per second */
  push: 3, coast: 1.9, brake: 5,
  /** radians per second for the arrow keys and for Q and E */
  turn: 0.9, roll: 1.25,
  /** pull of the cushion, how far it reaches beyond the body, and its drag on the way in and out */
  cushion: 9, reach: 0.6, dragIn: 14, dragOut: 6,
  /** turning the view this fast, radians per second, counts as steering */
  steer: 0.6,
  /** fastest change of size, e-folds per second, fastest dive towards the thing you look at, and climb to where there is room to grow */
  zoom: 4.2, dive: 45, rise: 3,
  /** e-folds of size per second while a size key is held */
  grow: 1.8,
  /** lean per radian per second of yaw and per size per second of drift, and the most it may lean */
  leanTurn: 0.085, leanDrift: 0.011, lean: 0.12,
  fov: 40, boostFov: 0.1,
} as const;

/** Metres from the machine at which flying on outwards begins to slow, and where it ends. Past that there is only the dark. */
const LEASH = 1.3, END = 2;

/** The body is a ball whose diameter is the number on the altimeter. */
const RADIUS = 0.5;
export const LARGEST = 0.4;
/** Nothing is modelled finer than this, except above the dies: there it is a hair, and in the wiring a few atoms. */
const FINEST = 3e-4, FINEST_ON_DIE = 6e-5, FINEST_IN_WIRING = 3e-9;

/** Where the wishes come from: FlightInput, or a script. */
export interface Pilot {
  enabled: boolean;
  read(): Controls;
  /** forget keys that are held */
  clear(): void;
}

/** Physics runs in slices no longer than this, so a slow display flies the same path as a fast one. */
const SLICE = 1 / 240;

const X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1), WORLD_UP = new Vector3(0, 1, 0);

/**
 * Free flight: a small, heavy, precise drone in thick air. Owns the traveller while enabled.
 * Register it in app.systems before anything that reads the traveller.
 */
export class FlightController implements System {
  /** speed in body sizes per second */
  speed = 0;
  hover = false;
  boost = false;
  /** 0..1: how hard something is pushing back */
  pressure = 0;
  /** e-folds of size per second, negative while shrinking: for sound */
  zoomRate = 0;
  /** the last flight to a place reached it; false if the player took over on the way */
  arrived = false;
  /** The machine opens around you, and what lifts off must not take you along: you stay with the chip. Lasts until it is open. */
  stays = false;

  private readonly world: CollisionWorld;
  private readonly input: Pilot;
  private on = false;
  private trip: Trip | null = null;
  private controls: Controls = idle();
  /** the traveller was moved by somebody else, so take over its attitude */
  private adopt = true;
  /** pointer travel during a trip; a nudged mouse should not end it */
  private nudged = 0;

  /** where the nose points, before leaning into turns */
  private readonly attitude = new Quaternion();
  /** body sizes per second, world axes */
  private readonly velocity = new Vector3();
  private readonly thrust = [new Damped(13), new Damped(13), new Damped(13)];
  private readonly throttle = new Damped(6);
  private readonly pace = new Damped(5, 1);
  private readonly keys = { turn: new Damped(9), tilt: new Damped(9), roll: new Damped(8) };
  private readonly yaw = new Damped(24);
  private readonly pitch = new Damped(24);
  private readonly zoom = new Damped(7.5);
  private readonly lean = new Damped(5);
  private readonly fov = new Damped(3, FEEL.fov);
  /** what the pointer and the wheel ask for: running totals, which the filters chase, and per second */
  private readonly asked = { yaw: 0, pitch: 0, zoom: 0 };
  private readonly rate = { yaw: 0, pitch: 0, zoom: 0 };
  /** direction and distance of what the zoom closes in on, and how fast it may go there */
  private readonly aim = new Vector3();
  private reach = 0;
  private zoomLimit: number = FEEL.zoom;
  private sinceRoll = 9;

  /** the way down into the wiring, and 0..1 how much the player is steering instead */
  private readonly descent = new Descent();
  private readonly steering = new Damped(5);

  private readonly up = new Vector3();
  private readonly want = new Vector3();
  private readonly move = new Vector3();
  /** the way out of the cushion, felt over a third of the body, and the nearest surface's normal */
  private readonly soft = new Vector3();
  private readonly wall = new Vector3();
  private readonly q = new Quaternion();
  private readonly home = FRAMES.micro.origin.clone();
  /** moves a point on the die to where the wiring below it can be opened; false if that is nowhere near */
  berth: ((abs: Vector3, eye: Vector3) => boolean) | null = null;

  constructor(world: CollisionWorld, input: Pilot) {
    this.world = world;
    this.input = input;
  }

  get enabled(): boolean {
    return this.on;
  }

  set enabled(on: boolean) {
    if (on === this.on) return;
    this.on = this.input.enabled = on;
    this.rest();
  }

  /** true while flyTo is on its way */
  get travelling(): boolean {
    return this.trip !== null;
  }

  /** Drop all momentum. Call it after moving the traveller from outside. */
  rest(): void {
    this.trip = null;
    this.adopt = true;
    this.hover = this.stays = false;
    this.speed = this.pressure = this.zoomRate = 0;
    this.velocity.set(0, 0, 0);
    for (const d of [...this.thrust, this.throttle, this.keys.turn, this.keys.tilt, this.keys.roll, this.lean, this.steering]) d.reset();
    this.yaw.reset(this.asked.yaw);
    this.pitch.reset(this.asked.pitch);
    this.zoom.reset(this.asked.zoom);
  }

  /** Take over from a camera that was already moving, at this many metres per second. */
  carry(velocity: Vector3, size: number): void {
    this.velocity.copy(velocity).divideScalar(size).clampLength(0, 3);
  }

  /**
   * Travel to a pose. The route pulls back just far enough to see both ends, and goes through walls.
   * Any input from the player ends it on the spot.
   * @param size body size on arrival, metres; 0.4 of the distance unless given
   */
  flyTo(pose: OrbitPose, seconds?: number, size = pose.dist * 0.4): void {
    const trip = new Trip(pose, size, this.velocity, seconds);
    this.rest();
    this.input.clear();
    this.nudged = 0;
    this.arrived = false;
    this.trip = trip;
  }

  update(dt: number, app: App): void {
    const { universe } = app, t = universe.traveller;
    if (app.cues.get('lift') > 0.99) this.stays = false;
    this.world.sync(app.cues, t.size, this.on && !this.trip && !this.stays ? t.pos : undefined);
    // Rates are per second, so a frame that takes no time has nothing to say.
    if (!this.on || dt === 0) return;
    if (this.adopt) {
      this.adopt = false;
      this.attitude.copy(t.quat);
      this.fov.reset(t.fov);
    }
    const c = (this.controls = this.input.read());
    if (this.trip) {
      this.nudged += Math.abs(c.lookX) + Math.abs(c.lookY);
      if (!busy(c) || (this.nudged > 0 && this.nudged < 0.03)) {
        this.arrived = this.trip.advance(dt, t, this.world);
        if (this.arrived) this.rest();
        return;
      }
      this.takeOver(t);
    }
    this.listen(dt, c, t, universe.camera.aspect);
    const slices = Math.max(1, Math.ceil(dt / SLICE - 1e-6));
    for (let i = 0; i < slices; i++) this.slice(dt / slices, t);
    t.quat.copy(this.attitude).multiply(this.q.setFromAxisAngle(Z, this.lean.value));
    this.speed = this.velocity.length();
    // The lens opens up a little with speed. Standing still it stays as it is, whoever set it.
    if (this.speed > 0.02) t.fov = this.fov.to(FEEL.fov * (1 + FEEL.boostFov * this.throttle.value * Math.min(1, this.speed / 4)), dt);
    else this.fov.reset(t.fov);
    this.settleWiring(universe);
  }

  /** Take in this frame's wishes. Pointer travel is spread over the frame, as the hand did it. */
  private listen(dt: number, c: Controls, t: Traveller, aspect: number): void {
    const { rate } = this, view = 2 * Math.tan((t.fov * Math.PI) / 360);
    rate.yaw = (-c.lookX * view) / dt;
    rate.pitch = (-c.lookY * view) / dt;
    rate.zoom = c.zoom / dt + c.size * FEEL.grow;
    if (c.hover) this.hover = !this.hover;
    if (c.right || c.up || c.ahead || c.roll) this.hover = false;
    this.boost = c.boost && (c.right !== 0 || c.up !== 0 || c.ahead !== 0);
    const keys = Math.hypot(c.right, c.up, c.ahead, c.turn, c.tilt, c.roll);
    this.steering.to(Math.min(1, keys + Math.hypot(rate.yaw, rate.pitch) / FEEL.steer), dt);
    if (rate.zoom !== 0 || Math.abs(this.asked.zoom - this.zoom.value) > 1e-4) this.aimZoom(dt, c, t, view / 2, aspect);
  }

  /**
   * Shrinking alone would not change the picture, so the zoom is centred on whatever is under the
   * reticle (or the pointer): it swells as you shrink towards it and keeps its place on screen.
   */
  private aimZoom(dt: number, c: Controls, t: Traveller, tan: number, aspect: number): void {
    this.aim.set(c.aimX * tan * aspect, c.aimY * tan, -1).normalize().applyQuaternion(t.quat);
    const hit = this.world.trace(t.pos, this.aim, 3), d = hit === Infinity ? 0 : hit;
    // Edges pass under the reticle on the way; do not lurch at each one.
    this.reach += (d - this.reach) * (Math.abs(this.zoom.rate) < 0.05 ? 1 : 1 - Math.exp(-14 * dt));
    this.zoomLimit = Math.min(FEEL.zoom, (FEEL.dive * t.size) / Math.max(this.reach, t.size));
  }

  /** One slice of physics. Every filter in here is exact in h, and h is always small. */
  private slice(h: number, t: Traveller): void {
    const { world, controls: c, velocity: v, wall } = this;
    this.turn(h, c);

    const near = world.distance(t.pos);
    const room = near / t.size;
    const gap = room - RADIUS;
    const close = gap < FEEL.reach;

    // Thrust, in open air faster than beside a wall.
    const [right, up, ahead] = this.thrust;
    const push = Math.max(1, Math.hypot(c.right, c.up, c.ahead));
    const want = this.want.set(right.to(c.right / push, h), up.to(c.up / push, h), -ahead.to(c.ahead / push, h));
    const effort = Math.min(1, want.length());
    const pace = this.pace.to(Math.min(3.2, Math.max(0.6, Math.max(0, room / 2) ** 0.45)), h);
    want.applyQuaternion(this.attitude).multiplyScalar(FEEL.cruise * pace * (1 + (FEEL.boost - 1) * this.throttle.to(this.boost ? 1 : 0, h)));

    // The cushion: a push that grows as the gap closes, with enough drag that nothing bounces.
    this.pressure = close ? Math.min(1, 1 - gap / FEEL.reach) : 0;
    if (close) {
      // It gives way when you lean into it, so whatever is small enough can be made to fit.
      const firm = FEEL.cushion * (1 - 0.4 * effort) * this.pressure ** 2;
      v.addScaledVector(world.gradient(t.pos, 0.3 * t.size, this.soft), firm * h);
      world.gradient(t.pos, 0.05 * t.size, wall).normalize();
      const out = v.dot(wall);
      v.addScaledVector(wall, -out * (1 - Math.exp(-(out > 0 ? FEEL.dragOut : FEEL.dragIn) * this.pressure * h)));
    }

    // Exponential approach to the wanted speed, integrated exactly.
    const k = this.hover ? FEEL.brake : FEEL.coast + (FEEL.push - FEEL.coast) * effort;
    const fade = Math.exp(-k * h);
    const move = this.move.copy(v).sub(want).multiplyScalar((1 - fade) / k).addScaledVector(want, h).multiplyScalar(t.size);
    v.sub(want).multiplyScalar(fade).add(want);
    this.resize(h, t, near);
    this.turnBack(t.pos);

    // The last bit of the way in gets ever slower, so you never feel the wall itself. If something
    // has moved into you, or you have grown into it, the same rule eases you out.
    if (close) {
      const least = -gap * t.size * (1 - Math.exp(-(gap > 0 ? 12 : 16) * h));
      const short = least - move.dot(wall);
      if (short > 0) {
        move.addScaledVector(wall, short);
        v.addScaledVector(wall, Math.min(0, least / (h * t.size)) - Math.min(0, v.dot(wall)));
      }
    }
    if (near < 0.1 * t.size) {
      t.pos.add(move);
      return;
    }
    world.slide(t.pos, move, Math.min(RADIUS * t.size, near * 0.999));
    if (world.touched) v.addScaledVector(world.normal, -Math.min(0, v.dot(world.normal)));
  }

  /** Far from the machine, the part of a step that leads further away gets shorter, down to nothing. */
  private turnBack(pos: Vector3): void {
    const far = pos.length();
    if (far < LEASH) return;
    const away = this.up.copy(pos).divideScalar(far), slack = 1 - smoothstep(LEASH, END, far);
    this.move.addScaledVector(away, -(1 - slack) * Math.max(0, this.move.dot(away)));
    this.velocity.addScaledVector(away, -(1 - slack) * Math.max(0, this.velocity.dot(away)));
  }

  /** Change size by this slice's share of the zoom, and add the dive to this.move. */
  private resize(h: number, t: Traveller, near: number): void {
    const { asked, zoom } = this, before = zoom.value, most = this.zoomLimit * h;
    // Momentum, not a queue: scrolling far ahead of the zoom is not saved up.
    const ahead = Math.max(0.25, 0.6 * this.zoomLimit);
    asked.zoom = Math.min(before + ahead, Math.max(before - ahead, asked.zoom + this.rate.zoom * h));
    let z = zoom.to(asked.zoom, h) - before;
    if (Math.abs(z) > most) {
      z = Math.sign(z) * most;
      zoom.value = before + z;
      zoom.rate = z / h;
    }
    let size = t.size * Math.exp(z);
    // Out of the wiring you have to grow again, because nothing out there is that fine.
    const floor = smallest(t.pos);
    if (size < floor) size = Math.max(size, t.size * Math.exp(Math.min(2.5, Math.log(floor / t.size)) * (1 - Math.exp(-3 * h))));
    if (size > LARGEST) size = Math.max(t.size, LARGEST);
    // No room to grow: the body may fill the gap, not burst it. Streets on the die are open above.
    if (size > t.size && size > near / RADIUS) {
      size = Math.max(t.size, near / RADIUS);
      if (overDie(t.pos)) this.move.y += FEEL.rise * t.size * h;
    }
    this.zoomRate = Math.log(size / t.size) / h;
    // On the die, everything finer lies at the bottom of the wiring, so that is where shrinking leads.
    const { descent, move } = this;
    const led = size < t.size && overDie(t.pos) ? descent.lead(t.pos, this.attitude, t.size, size, 1 - this.steering.value) : 0;
    const closer = this.reach * (1 - size / t.size);
    move.addScaledVector(this.aim, closer * (1 - led)).addScaledVector(descent.eye.sub(t.pos), led);
    this.reach += (led ? led * (descent.distance - this.reach) : 0) - closer * (1 - led);
    t.size = size;
  }

  /** Look, roll, and keep the horizon where a careful pilot would. */
  private turn(h: number, c: Controls): void {
    const { attitude: q, asked, yaw, pitch, keys } = this;
    const y0 = yaw.value, p0 = pitch.value;
    asked.yaw += this.rate.yaw * h;
    asked.pitch += this.rate.pitch * h;
    const dYaw = yaw.to(asked.yaw, h) - y0 - keys.turn.to(c.turn, h) * FEEL.turn * h;
    const dPitch = pitch.to(asked.pitch, h) - p0 + keys.tilt.to(c.tilt, h) * FEEL.turn * h;
    this.sinceRoll = c.roll ? 0 : this.sinceRoll + h;
    let dRoll = -keys.roll.to(c.roll, h) * FEEL.roll * h;

    // World up as the camera sees it. Upside down counts as level too, so nothing ever flips you over.
    const up = this.up.copy(WORLD_UP).applyQuaternion(this.q.copy(q).invert());
    if (up.y < 0) up.negate();
    const tilted = Math.atan2(up.x, up.y);
    const flat = smoothstep(0.12, 0.35, Math.hypot(up.x, up.y));
    const nearly = (1 - smoothstep(0.08, 0.26, Math.abs(tilted))) * flat;
    // Nearly level: turn about the vertical, so the horizon stays true. Otherwise about your own axis.
    up.multiplyScalar(nearly);
    up.y += 1 - nearly;
    q.multiply(this.q.setFromAxisAngle(up.normalize(), dYaw)).multiply(this.q.setFromAxisAngle(X, dPitch));
    const settle = this.hover ? 3 * flat : this.sinceRoll > 0.8 ? 0.8 * nearly : 0;
    dRoll -= tilted * (1 - Math.exp(-settle * h));
    q.multiply(this.q.setFromAxisAngle(Z, dRoll)).normalize();

    const drift = this.velocity.dot(this.want.copy(X).applyQuaternion(q));
    const lean = (FEEL.leanTurn * dYaw) / h - FEEL.leanDrift * drift;
    this.lean.to(Math.min(FEEL.lean, Math.max(-FEEL.lean, lean)), h);
  }

  /** The player has the controls again, in mid-flight: keep some of the way on. */
  private takeOver(t: Traveller): void {
    const { velocity } = this.trip!;
    this.rest();
    this.adopt = false;
    this.attitude.copy(t.quat);
    this.velocity.copy(velocity).divideScalar(t.size).clampLength(0, 3);
  }

  /**
   * The two finest frames wait on Super core 2 for the guided tour. While you are above the die and
   * still too big to see them, or have left them behind you, slide them under whatever you are
   * heading for.
   */
  private settleWiring(universe: Universe): void {
    const { pos, size, quat } = universe.traveller, o = FRAMES.micro.origin;
    if (size > 2e-4 || !this.berth || !overDie(pos)) return;
    const back = this.want.copy(o).sub(pos), away = back.length();
    const unseen = away > 12 * size && back.dot(this.up.set(0, 0, -1).applyQuaternion(quat)) < 0.6 * away;
    if (size < 5.5e-5 && !unseen) return;
    const under = this.want.copy(pos);
    if (this.zoomRate !== 0) under.addScaledVector(this.aim, this.reach);
    if (!overDie(under)) under.copy(pos);
    if (this.berth(under, pos)) universe.anchor(under, unseen);
  }

  /** Put the finest frames back where the tour expects them. False while they are on screen elsewhere. */
  returnWiring(universe: Universe): boolean {
    return FRAMES.micro.origin.equals(this.home) || universe.anchor(this.home);
  }
}

const { cpu, gpu } = floorplan.dies;

/** Within the outline of the dies and less than a millimetre above them. */
function overDie(p: Vector3): boolean {
  const x = (p.x - SOC_ORIGIN.x) / MM, y = (p.y - SOC_ORIGIN.y) / MM, z = (p.z - SOC_ORIGIN.z) / MM;
  return y > 0 && y < 1 && x > gpu.x[0] && x < cpu.x[1] && Math.abs(z) < gpu.z[1];
}

/** The smallest size with anything to see at this place, metres. */
function smallest(p: Vector3): number {
  if (!overDie(p)) return FINEST;
  const o = FRAMES.micro.origin;
  const away = Math.hypot(p.x - o.x, p.y - o.y, p.z - o.z);
  return Math.min(FINEST_ON_DIE, Math.max(FINEST_IN_WIRING, away * 0.02));
}
