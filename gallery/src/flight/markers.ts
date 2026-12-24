import { Quaternion, Vector2, Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import type { Traveller } from '../core/universe';
import { EXPLODE, explodeAmount } from '../data/explode';
import { type HotspotDef, HOTSPOTS } from '../data/hotspots';
import { FRAMES, MM } from '../data/layout';
import type { ScreenHotspot } from '../ui/model';
import type { CollisionWorld } from './collision';
import type { FlightInput } from './input';
import { smoothstep } from './sdf';

/** One copy of a part. There are 40 GPU cores, but only the best placed one carries a marker. */
interface Spot {
  def: HotspotDef;
  local: Vector3;
  /** absolute metres, with the machine as open as it is now */
  at: Vector3;
  view: ScreenHotspot;
  /** lower is better: near and central */
  rank: number;
  shown: boolean;
  seen: boolean;
  /** frame of the last line-of-sight test */
  tested: number;
}

/** Markers on screen at once, and lines of sight tested per frame. */
const MOST = 12, TESTS = 5;
/** Body sizes at which markers begin to fade, and are gone. */
const FADE = 22, GONE = 48;
/** CSS pixels around a marker that count as pointing at it, with a pointer and with the reticle. */
const POINTER = 26, RETICLE = 44;

/** 0..1 by how well a size fits a range, soft at both ends. */
const fit = ([small, large]: readonly [number, number], size: number): number =>
  smoothstep(small, small * 1.5, size) * (1 - smoothstep(large / 1.4, large, size));

/** The marker's id is the hotspot's, with a number for one of several copies. */
export const hotspotOf = (id: string): string => id.split('.')[0]!;

/** Finds the parts worth opening in the current view and puts markers on them. */
export class Markers {
  readonly view: ScreenHotspot[] = [];
  /** the marker under the pointer, or under the reticle while the pointer is captured */
  hot: string | null = null;

  private readonly parts: Spot[][] = HOTSPOTS.map((def) => def.at.map((at, i) => ({
    def, local: new Vector3(...at), at: new Vector3(), rank: 0, shown: false, seen: false, tested: -1,
    view: { id: def.at.length > 1 ? `${def.id}.${i}` : def.id, title: def.title, line: def.line, x: 0, y: 0, alpha: 0, hot: false },
  })));
  private readonly best: Spot[] = [];
  private readonly screen = new Vector2();
  private readonly unturn = new Quaternion();
  private readonly p = new Vector3();
  private frame = 0;

  constructor(private readonly world: CollisionWorld) {}

  clear(): void {
    this.view.length = this.best.length = 0;
    this.hot = null;
  }

  update({ universe, cues, renderer }: App, input: FlightInput): void {
    const { traveller: t, camera } = universe, { best, view } = this;
    const lift = cues.get('lift');
    renderer.getSize(this.screen);
    this.unturn.copy(t.quat).invert();
    for (const s of best) s.shown = s.seen;
    const before = best.splice(0);
    for (const copies of this.parts) {
      const { def } = copies[0]!, share = fit(def.sizes, t.size);
      if (share === 0 || (def.node === 'lid' && cues.get('lid') > 0.3)) continue;
      let first: Spot | null = null;
      for (const s of copies) {
        this.place(s, lift);
        this.project(s, t, camera.aspect);
        if (s.view.alpha > 0 && (!first || s.rank < first.rank)) first = s;
      }
      if (!first) continue;
      first.view.alpha *= share;
      best.push(first);
    }
    for (const s of before) s.shown = false;
    best.sort((a, b) => a.rank - b.rank);
    best.length = Math.min(best.length, MOST);

    // Whoever has waited longest is looked at first.
    this.frame++;
    for (let i = 0; i < TESTS; i++) {
      let next: Spot | null = null;
      for (const s of best) if (s.tested < this.frame && (!next || s.tested < next.tested)) next = s;
      if (!next) break;
      next.tested = this.frame;
      // Markers sit on surfaces, and the solids behind them are only good to a few millimetres.
      next.seen = this.world.sees(t.pos, next.at, Math.min(0.15 * next.at.distanceTo(t.pos), 4 * MM));
    }
    view.length = 0;
    for (const s of best) if (s.seen) view.push(s.view);
    this.point(input);
  }

  private place(s: Spot, lift: number): void {
    const { def } = s, to = def.node ? EXPLODE[def.node]?.to : undefined;
    FRAMES[def.frame].toAbs(s.local, s.at);
    if (!to) return;
    const k = explodeAmount(def.node!, lift) * MM;
    s.at.set(s.at.x + to[0] * k, s.at.y + to[1] * k, s.at.z + to[2] * k);
  }

  private project(s: Spot, t: Traveller, aspect: number): void {
    const p = this.p.copy(s.at).sub(t.pos).applyQuaternion(this.unturn), { view } = s;
    view.alpha = 0;
    if (p.z > -0.3 * t.size) return;
    const reach = -p.z * Math.tan((t.fov * Math.PI) / 360);
    const x = p.x / (reach * aspect), y = p.y / reach, d = p.length();
    view.x = (0.5 + x / 2) * this.screen.x;
    view.y = (0.5 - y / 2) * this.screen.y;
    view.alpha = (1 - smoothstep(0.82, 0.95, Math.abs(x))) * (1 - smoothstep(0.76, 0.9, Math.abs(y))) * (1 - smoothstep(FADE, GONE, d / t.size));
    // The copy that has the marker keeps it unless another is clearly better.
    s.rank = d * (1 + x * x + y * y) * (s.shown ? 0.7 : 1);
  }

  private point(input: FlightInput): void {
    const { locked, pointer } = input;
    const x = locked ? this.screen.x / 2 : pointer.x, y = locked ? this.screen.y / 2 : pointer.y;
    let nearest = locked ? RETICLE : pointer.inside ? POINTER : 0;
    this.hot = null;
    for (const v of this.view) {
      const d = Math.hypot(v.x - x, v.y - y);
      if (d >= nearest) continue;
      nearest = d;
      this.hot = v.id;
    }
    for (const v of this.view) v.hot = v.id === this.hot;
  }
}
