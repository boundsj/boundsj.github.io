import { Quaternion, Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import { NAMES, WONDERS } from '../data/wonders';
import { smoothstep } from '../flight/sdf';
import type { ScreenCallout } from '../ui/model';
import type { Daylight } from './wonders/daylight';

/** Seconds for a name to come up. */
const SLOW = 1.2;

/** Writes the names of the places you have been to next to their stars, while you look back at the machine. */
export class Names {
  readonly shown: ScreenCallout[] = [];
  private readonly all = WONDERS.slice(0, -1).map((w, mark) => ({ mark, name: NAMES[w.id], alpha: 0, view: { id: `voyage.${w.id}`, title: '', side: 'right', ...NAMES[w.id], x: 0, y: 0, alpha: 0 } as ScreenCallout }));
  private readonly p = new Vector3();
  private readonly q = new Quaternion();

  update(dt: number, app: App, daylight: Daylight | undefined): void {
    this.shown.length = 0;
    if (!daylight || daylight.strength === 0) {
      for (const o of this.all) o.alpha = 0;
      return;
    }
    const { traveller: t, camera } = app.universe, { clientWidth: w, clientHeight: h } = app.renderer.domElement, tan = Math.tan((t.fov * Math.PI) / 360);
    this.q.copy(t.quat).invert();
    for (const o of this.all) {
      const mark = daylight.marks[o.mark]!;
      o.alpha = Math.min(1, Math.max(0, o.alpha + (daylight.drawn > mark.share ? dt : -dt) / SLOW));
      if (!o.name || o.alpha === 0) continue;
      const p = this.p.copy(mark.at).sub(t.pos).applyQuaternion(this.q);
      if (p.z > -t.size) continue;
      const x = p.x / (-p.z * tan * camera.aspect), y = p.y / (-p.z * tan), { view } = o;
      view.x = (0.5 + x / 2) * w;
      view.y = (0.5 - y / 2) * h;
      view.alpha = o.alpha * daylight.strength * (1 - smoothstep(0.86, 0.97, Math.max(Math.abs(x), Math.abs(y))));
      if (view.alpha > 0) this.shown.push(view);
    }
  }
}
