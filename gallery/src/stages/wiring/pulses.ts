import * as THREE from 'three/webgpu';
import { type BusId, BUS } from '../../data/palette';
import { type N, T } from '../../render/tsl';
import type { Net } from './layout';

const { exp, float, floor, Fn, fract, int, max, smoothstep, uint, uniform, uniformArray, vec3 } = T;

/** Seconds between two chances for a pulse on one wire. */
const BEAT = 1.7;
/** Seconds of wire a pulse leaves glowing behind it. */
const TAIL = 0.055;
/** Seconds a frame is exposed for. */
const SHUTTER = 0.018;

/** The same hash in JavaScript and in the shader, so that lamps ride exactly on the pulses. */
const chance = (net: number, beat: number): number => {
  let h = (Math.imul(net + 1, 374761393) + Math.imul(beat, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Signals on the wires. A pulse enters at the top of a net and rides it down to the transistors. */
export class Pulses {
  readonly uTime: N = uniform(0);
  /** share of beats that carry a pulse */
  readonly uBusy: N = uniform(0.4);
  readonly uPower: N = uniform(1);
  readonly color = new THREE.Color();
  private readonly uColor: N = uniform(this.color);
  private readonly phases: N;

  constructor(readonly nets: Net[], bus: BusId = 'cpu') {
    this.color.set(BUS[bus].color);
    this.phases = uniformArray(nets.map((n) => n.phase), 'float');
  }

  /** How long ago a pulse passed a point: net index and the time the wire needs to reach it. */
  private readonly since: N = Fn(([net, delay]: N[]) => {
    const t = this.uTime.add(this.phases.element(int(net))).sub(delay).div(BEAT);
    const beat = floor(t);
    const h = uint(int(net).add(1)).mul(uint(374761393)).add(uint(int(beat)).mul(uint(668265263))).toVar();
    h.assign(h.bitXor(h.shiftRight(uint(13))).mul(uint(1274126177)));
    const roll = float(h.bitXor(h.shiftRight(uint(16)))).div(4294967296);
    return roll.lessThan(this.uBusy).select(fract(t).mul(BEAT), 99);
  });

  /** Light of a wire. id is the net plus one, zero for a wire that carries nothing. */
  emission(id: N, delay: N, shape: N): N {
    const age = this.since(max(id.sub(1), 0), delay).toVar();
    const core = exp(age.div(-0.016)), tail = exp(age.div(-TAIL));
    // Rising over one frame is what a shutter would record, and leaves no edge for the temporal filter to keep.
    const light = vec3(1, 0.97, 0.92).mul(core.mul(26)).add(vec3(this.uColor).mul(tail.mul(5).add(exp(age.div(-0.3)).mul(0.05))));
    return light.mul(smoothstep(0, SHUTTER, age)).mul(shape).mul(this.uPower).mul(id.greaterThan(0.5).select(1, 0));
  }

  /** 0..1 how open a transistor is after its gate has been reached. */
  open(net: number): N {
    const age = this.since(float(net), float(this.nets[net]!.length + 0.05)).toVar();
    return smoothstep(0, 0.12, age).mul(smoothstep(1.25, 0.8, age));
  }

  /** The charge washing along a gate from its contact. away is the distance in nanometres. */
  wash(net: number, away: N): N {
    const age = this.since(float(net), float(this.nets[net]!.length + 0.05).add(away.mul(0.0016))).toVar();
    return vec3(this.uColor).mul(exp(age.div(-0.3)).mul(0.06)).add(vec3(1, 0.97, 0.92).mul(exp(age.div(-0.025)).mul(0.35))).mul(smoothstep(0, SHUTTER * 3, age)).mul(this.uPower);
  }

  /** Calls back for every pulse under way: position in nanometres and the width of its wire. */
  each(time: number, visit: (x: number, y: number, z: number, width: number, strength: number) => void): void {
    const busy = this.uBusy.value as number;
    for (let i = 0; i < this.nets.length; i++) {
      const net = this.nets[i]!, now = (time + net.phase) / BEAT, last = Math.floor(now);
      for (let beat = last; (now - beat) * BEAT < net.length + 0.3; beat--) {
        if (chance(i, beat) >= busy) continue;
        const age = (now - beat) * BEAT, { path, width } = net;
        let k = 0;
        while (k < path.length - 2 && path[k + 1]![3] < age) k++;
        const a = path[k]!, b = path[k + 1]!, f = Math.min(1, Math.max(0, (age - a[3]) / (b[3] - a[3] || 1)));
        const fade = Math.min(1, age / 0.1) * Math.min(1, Math.max(0, (net.length + 0.3 - age) / 0.3));
        visit(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, width[k]!, fade);
      }
    }
  }
}
