import { uniform } from 'three/tsl';
import type { N } from '../render/tsl';

/**
 * Named scalar channels that drive lighting, animation and simulated load. The tour timeline, the
 * workload simulator and free-flight all write targets here; stages and shaders only read. This is
 * the one place "story state" lives.
 *
 * Rates are exponential: `seconds` is roughly how long a change takes to settle.
 */
interface Channel {
  value: number;
  target: number;
  seconds: number;
  node: N;
}

export class Cues {
  private readonly channels = new Map<string, Channel>();

  constructor(defaults: Readonly<Record<string, number>>) {
    for (const [name, value] of Object.entries(defaults)) this.channel(name).value = this.channel(name).target = value;
    this.flush();
  }

  private channel(name: string): Channel {
    let c = this.channels.get(name);
    if (!c) {
      c = { value: 0, target: 0, seconds: 0, node: uniform(0) };
      this.channels.set(name, c);
    }
    return c;
  }

  get(name: string): number {
    return this.channel(name).value;
  }

  target(name: string): number {
    return this.channel(name).target;
  }

  set(name: string, value: number, seconds = 0): void {
    const c = this.channel(name);
    c.target = value;
    c.seconds = seconds;
    if (seconds <= 0) {
      c.value = value;
      c.node.value = value;
    }
  }

  /** TSL uniform that always holds the current value */
  u(name: string): N {
    return this.channel(name).node;
  }

  names(): string[] {
    return [...this.channels.keys()];
  }

  update(dt: number): void {
    for (const c of this.channels.values()) {
      if (c.value === c.target) continue;
      const k = c.seconds <= 0 ? 1 : 1 - Math.exp((-4.6 * dt) / c.seconds);
      c.value += (c.target - c.value) * k;
      if (Math.abs(c.target - c.value) < 1e-4 * Math.max(1, Math.abs(c.target))) c.value = c.target;
      c.node.value = c.value;
    }
  }

  private flush(): void {
    for (const c of this.channels.values()) c.node.value = c.value;
  }
}
