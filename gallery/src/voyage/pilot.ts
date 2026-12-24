import { Euler, Quaternion, Vector3 } from 'three/webgpu';
import type { Traveller } from '../core/universe';
import { type Controls, Damped } from '../flight/controls';
import { smoothstep } from '../flight/sdf';
import type { Room } from './room';
import { newSpot, type Route } from './route';

/** Everything about the feel. Lengths are body lengths, times are seconds. */
const FEEL = {
  /** speed with W, with Shift as a factor, backwards as a share, and of the current that carries you when you let go */
  cruise: 2.8, boost: 2.3, back: 0.7, drift: 0.32,
  /** speed across the way */
  side: 2.2,
  /** W gets you on at this share of the speed at least, wherever you look */
  least: 0.45,
  /** how fast speed follows the hand */
  along: 3.2, across: 4.5,
  /** looking this far away from the way counts as wanting to go there, radians */
  meant: 0.4,
  /** seconds without a look around after which the view turns back to the way, and how fast it does */
  rest: 1.4, ease: 0.9,
  /** how fast the view follows the way back once you have turned round, per second, and at most, radians per second */
  follow: 3, swing: 2.5,
  /** pull back to the middle of the way while you go on straight, per second at cruise */
  centre: 0.3,
  /** radians per second for the arrow keys */
  turn: 1.1,
  /** lengths per e-fold of the wheel, and lengths it may save up */
  wheel: 9, saved: 6,
  /** lean in a bend and while drifting sideways, and the most of it, radians */
  bank: 0.075, sway: 0.035, lean: 0.17,
  fov: 66, fast: 9,
} as const;

/** Steepest view, so that up stays up. */
const STEEP = 1.35;
/** You have turned round when you look this far away from the way on and from what it leads your eyes to, and forward again at the other limit (cosines). */
const ROUND = -0.35, FORTH = -0.05;

const angle = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const clamp = (v: number, most: number): number => Math.min(most, Math.max(-most, v));
const euler = new Euler(0, 0, 0, 'YXZ');

/**
 * Flying on rails that you do not notice. You go where you look, as far as there is room, and the way
 * bends and shrinks you as it has to. Nothing ever stops you: a wall only takes away your freedom to
 * drift towards it.
 */
export class VoyagePilot {
  /** body lengths from the start */
  u = 0;
  /** body lengths per second along the way, negative on the way back */
  speed = 0;
  hover = false;
  boost = false;
  /** no leaning, no widening lens, and no current that moves you by itself */
  steady = false;
  /** where you are on the way, and how it looks from its middle */
  readonly spot = newSpot();
  /** sideways from the middle of the way, body lengths: along spot.right and spot.up */
  readonly offset = { a: 0, b: 0 };
  /** how far that may be in the direction you went */
  room = 1;
  /** the player has flown on by hand since the start */
  touched = false;
  /** 0..1: how much of the view is the player's own */
  looking = 0;

  private readonly pull = { a: new Damped(FEEL.across), b: new Damped(FEEL.across) };
  private readonly flow = new Damped(FEEL.along);
  /** the player's own share of the view: totals that the filters chase */
  private readonly asked = { yaw: 0, pitch: 0 };
  private readonly yaw = new Damped(22);
  private readonly pitch = new Damped(22);
  private readonly lean = new Damped(3);
  private readonly fov = new Damped(2.2, FEEL.fov);
  /** lengths that the wheel has asked for and that are still to come */
  private owed = 0;
  /** you turned round, so W takes you back; and where the view rests meanwhile */
  private turnedBack = false;
  private readonly behind = { yaw: 0, pitch: 0 };
  private calm = 9;
  private readonly bend = new Vector3();
  private readonly side = new Vector3();
  private readonly view = new Vector3();
  private readonly own = new Quaternion();

  constructor(readonly route: Route, private readonly walls: Room) {}

  /** Begin at some place on the way, at rest. */
  place(u: number): void {
    this.u = Math.min(this.route.length, Math.max(0, u));
    this.speed = this.owed = 0;
    this.offset.a = this.offset.b = 0;
    this.asked.yaw = this.asked.pitch = 0;
    this.hover = this.boost = this.touched = this.turnedBack = false;
    this.calm = 9;
    for (const d of [this.pull.a, this.pull.b, this.flow, this.yaw, this.pitch, this.lean]) d.reset();
    this.fov.reset(FEEL.fov);
    this.route.sample(this.u, this.spot);
  }

  /** Stay, and only say where that is. */
  hold(t: Traveller): void {
    this.apply(t);
  }

  /** Go on for a moment. `current` scales the pull of the stream when you let go of everything. */
  update(dt: number, c: Controls, t: Traveller, current = 1): void {
    if (dt > 0) this.steer(dt, c, t.fov, current);
    this.apply(t);
  }

  private steer(dt: number, c: Controls, fov: number, current: number): void {
    const { asked, offset, pull, route, spot, walls } = this;
    if (c.ahead || c.zoom) this.touched = true;
    if (c.hover) this.hover = !this.hover;
    if (c.ahead || c.right || c.up) this.hover = false;
    this.boost = c.boost && c.ahead !== 0;

    // Look around. After a while without it, the view swings back to the way.
    const wide = 2 * Math.tan((fov * Math.PI) / 360);
    const turned = Math.abs(c.lookX) + Math.abs(c.lookY) + Math.abs(c.turn) + Math.abs(c.tilt) > 0;
    asked.yaw -= c.lookX * wide + c.turn * FEEL.turn * dt;
    asked.pitch += -c.lookY * wide + c.tilt * FEEL.turn * dt;
    this.calm = turned ? 0 : this.calm + dt;
    if (this.turnedBack) this.follow(dt);
    const base = this.base();
    asked.pitch = Math.min(STEEP - base.pitch, Math.max(-STEEP - base.pitch, asked.pitch));
    const going = Math.min(1, Math.abs(this.speed) / FEEL.cruise);
    const home = smoothstep(FEEL.rest, FEEL.rest + 1.2, this.calm) * going * (1 - Math.exp(-FEEL.ease * dt));
    asked.yaw -= angle(asked.yaw) * home;
    asked.pitch -= asked.pitch * home;
    const yaw = this.yaw.to(asked.yaw, dt), pitch = this.pitch.to(asked.pitch, dt);
    this.own.setFromEuler(euler.set(clampPitch(base.pitch + pitch), base.yaw + yaw, 0));
    const away = Math.hypot(angle(yaw), pitch);
    this.looking = smoothstep(0, FEEL.meant, away);

    // Along the way: at least a good part of the speed, whatever you look at. Turn right round, and W takes you
    // back. The current runs only one way, so whoever lets go is on the way out again.
    const view = this.view.set(0, 0, -1).applyQuaternion(this.own), facing = view.dot(spot.ahead), driven = c.ahead !== 0 || c.zoom !== 0;
    if (this.turnedBack ? facing > FORTH || (!driven && this.calm > FEEL.rest) : driven && facing < ROUND && view.dot(spot.gaze) < ROUND) this.turn();
    const way = this.turnedBack ? -1 : 1;
    const drive = c.ahead * way * (c.ahead < 0 ? FEEL.back : 1) * (FEEL.least + (1 - FEEL.least) * Math.min(1, Math.abs(facing) * 1.25)) * (this.boost ? FEEL.boost : 1);
    const idle = c.ahead === 0 && !this.hover && !this.steady ? FEEL.drift * current : 0;
    this.speed = this.flow.to((drive + idle) * FEEL.cruise * spot.pace, dt);
    this.owed = Math.min(FEEL.saved, Math.max(-FEEL.saved, this.owed - c.zoom * FEEL.wheel * way));
    const roll = this.owed * (1 - Math.exp(-4 * dt));
    this.owed -= roll;
    this.u = Math.min(route.length, Math.max(0, this.u + this.speed * dt + roll * Math.max(1, spot.pace)));
    route.sample(this.u, spot);

    // Across the way: with the keys, and towards what you chose to look at.
    const angleNow = Math.atan2(offset.b, offset.a), out = Math.hypot(offset.a, offset.b);
    const wideHere = Math.min(1.5, Math.max(0.35, 0.5 * (walls.limit(this.u, 0) + walls.limit(this.u, Math.PI)) / 2));
    const { right, up } = spot, s = this.side.set(1, 0, 0).applyQuaternion(this.own);
    let a = c.right * s.dot(right), b = c.right * s.dot(up);
    s.set(0, 1, 0).applyQuaternion(this.own);
    a += c.up * s.dot(right);
    b += c.up * s.dot(up);
    const lead = c.ahead * this.looking;
    a += lead * view.dot(right);
    b += lead * view.dot(up);
    const wish = Math.max(1, Math.hypot(a, b)), pace = FEEL.side * wideHere * (this.boost ? 1.4 : 1);
    a = pull.a.to((a / wish) * pace, dt);
    b = pull.b.to((b / wish) * pace, dt);

    // The nearer the wall, the less of the way out is left; what comes in from the side takes you along.
    const soon = this.u + this.speed * 0.22;
    const limit = Math.min(walls.limit(this.u, angleNow), walls.limit(soon, angleNow) + 0.05);
    if (out > 1e-4) {
      const nx = offset.a / out, ny = offset.b / out, outward = a * nx + b * ny;
      if (outward > 0) {
        const less = outward * smoothstep(0.55, 1, out / Math.max(1e-3, limit));
        a -= less * nx;
        b -= less * ny;
      }
    }
    offset.a += a * dt;
    offset.b += b * dt;
    if (!c.right && !c.up && lead < 0.2) {
      const calmDown = Math.exp(-FEEL.centre * Math.min(2, Math.abs(this.speed) / FEEL.cruise) * dt);
      offset.a *= calmDown;
      offset.b *= calmDown;
    }
    const far = Math.hypot(offset.a, offset.b), theta = Math.atan2(offset.b, offset.a);
    this.room = walls.limit(this.u, theta);
    const most = Math.min(this.room, limit > out ? Infinity : limit + (out - limit) * Math.exp(-9 * dt));
    if (far > most) {
      offset.a *= most / far;
      offset.b *= most / far;
    }

    // Lean into the bends, a little.
    route.bending(this.u, this.bend).multiplyScalar(spot.size);
    s.set(1, 0, 0).applyQuaternion(this.own);
    const lean = -FEEL.bank * this.bend.dot(s) * this.speed * Math.abs(this.speed) * 0.35 - FEEL.sway * (a * right.dot(s) + b * up.dot(s));
    this.lean.to(this.steady ? 0 : Math.min(FEEL.lean, Math.max(-FEEL.lean, lean)), dt);
    this.fov.to(this.steady ? FEEL.fov : FEEL.fov + FEEL.fast * smoothstep(1, 4.5, Math.abs(this.speed) / FEEL.cruise), dt);
  }

  /** Where the view rests: on what the way leads your eyes to or, once you have turned round, on the way back. */
  private base(): Heading {
    return this.turnedBack ? this.behind : headingOf(this.spot.gaze);
  }

  /** Turn round, or forward again. What you see stays as it is; only where the view comes to rest changes. */
  private turn(): void {
    const { asked, behind, bend, pitch, route, spot, yaw } = this, before = this.base();
    this.turnedBack = !this.turnedBack;
    if (this.turnedBack) Object.assign(behind, headingOf(route.back(spot, bend)));
    const after = this.base(), dYaw = angle(before.yaw - after.yaw), dPitch = before.pitch - after.pitch;
    asked.yaw += dYaw;
    yaw.value += dYaw;
    asked.pitch += dPitch;
    pitch.value += dPitch;
  }

  /** On the way back the view takes the bends a moment later, and never whips round. */
  private follow(dt: number): void {
    const { behind, bend, route, spot } = this, to = headingOf(route.back(spot, bend)), k = 1 - Math.exp(-FEEL.follow * dt), most = FEEL.swing * dt;
    behind.yaw += clamp(angle(to.yaw - behind.yaw) * k, most);
    behind.pitch += clamp((to.pitch - behind.pitch) * k, most);
  }

  /** Put the traveller there. */
  private apply(t: Traveller): void {
    const { own, spot, offset } = this, base = this.base();
    t.pos.copy(spot.at).addScaledVector(spot.right, offset.a * spot.size).addScaledVector(spot.up, offset.b * spot.size);
    t.size = spot.size;
    t.fov = this.fov.value;
    own.setFromEuler(euler.set(clampPitch(base.pitch + this.pitch.value), base.yaw + this.yaw.value, this.lean.value));
    t.quat.copy(own);
  }
}

const clampPitch = (p: number): number => clamp(p, STEEP);

interface Heading { yaw: number; pitch: number }

let lastYaw = 0;
/** Direction as turns about the vertical and up. Straight up or down it keeps the last turn. */
function headingOf(d: Vector3): Heading {
  const flat = Math.hypot(d.x, d.z);
  if (flat > 1e-3) lastYaw = Math.atan2(-d.x, -d.z);
  return { yaw: lastYaw, pitch: clampPitch(Math.atan2(d.y, flat)) };
}
