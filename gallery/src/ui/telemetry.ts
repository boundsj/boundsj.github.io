import './telemetry.css';
import { el, Label } from './dom';
import { compact } from './format';
import type { HudActions, Telemetry } from './model';
import { Reveal } from './motion';
import { QualityChoice } from './quality';
import type { Part, View } from './view';

/** Numbers are rewritten this often; the graph shows every frame. */
const REFRESH = 0.25;
/** The top of the graph, in ms. */
const CEILING = 25;

/** Frame timings and what is being drawn. The graph sweeps like an oscilloscope, one column a frame. */
export class TelemetryPanel implements Part {
  /** pinned or put away by its key; until then it shows in flight, and in the film only while you move */
  wanted: boolean | null = null;
  private readonly canvas = el('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly fps = new Label(el('span', 'fps'));
  private readonly times = new Label(el('span'));
  private readonly output = new Label(el('span'));
  private readonly load = new Label(el('span'));
  private readonly quality: QualityChoice;
  private readonly reveal: Reveal;
  private shown = false;
  private column = 0;
  private level = 0;
  private since = REFRESH;

  constructor(root: HTMLElement, actions: HudActions) {
    this.quality = new QualityChoice('quality-live', (id) => actions.setQuality(id));
    this.canvas.setAttribute('aria-hidden', 'true');
    const node = el('section', 'telemetry',
      el('p', '', this.canvas, this.fps.node, this.times.node),
      el('p', '', this.output.node, this.load.node),
      this.quality.node);
    node.setAttribute('aria-label', 'Performance');
    root.append(node);
    this.reveal = new Reveal(node, { y: -0.8 });
  }

  toggle(): void {
    this.wanted = !this.shown;
  }

  update(v: View): void {
    const { s, dt } = v;
    const on = s.mode === 'flight' ? this.wanted !== false : s.mode === 'tour' ? this.wanted ?? !v.idle : s.mode === 'voyage' && this.wanted === true;
    if (v.resized) this.resize();
    this.shown = on;
    if (!this.reveal.to(on ? 1 : 0, dt)) return;
    this.quality.set(s.quality);
    this.plot(s.telemetry.frameMs);
    this.since += dt;
    if (this.since < REFRESH) return;
    this.since = 0;
    this.write(s.telemetry);
  }

  private write(t: Telemetry): void {
    this.fps.set(`${Math.round(t.fps)} fps`);
    const gpu = t.gpuMs === null ? '' : `, GPU ${t.gpuMs.toFixed(1)} ms`;
    this.times.set(`${t.frameMs.toFixed(1)} ms${gpu}`);
    const [w, h] = t.output;
    const shaded = `${Math.round(w * t.internalScale)} × ${Math.round(h * t.internalScale)}`;
    this.output.set(t.internalScale < 1 ? `${w} × ${h} from ${shaded}` : `${w} × ${h}`);
    this.load.set(`${compact(t.triangles)} triangles, ${compact(t.particles)} particles, ${t.backend}`);
  }

  private resize(): void {
    const { canvas } = this;
    const dpr = window.devicePixelRatio;
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
    this.column = 0;
  }

  private plot(ms: number): void {
    const { ctx, canvas: { width, height } } = this;
    const step = Math.max(1, Math.round(window.devicePixelRatio));
    const x = this.column;
    this.column = x + step >= width ? 0 : x + step;
    ctx.clearRect(x, 0, step * 8, height);
    const y = Math.round((1 - Math.min(1, ms / CEILING)) * (height - step));
    const from = this.column === 0 || x === 0 ? y : this.level;
    this.level = y;
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(x, Math.min(y, from), step, Math.abs(y - from) + step);
  }
}
