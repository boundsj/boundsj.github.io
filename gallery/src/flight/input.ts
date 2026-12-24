import { type Controls, idle } from './controls';

type Axis = 'right' | 'up' | 'ahead' | 'turn' | 'tilt' | 'roll' | 'size';

/** By position on the keyboard, so it is the same hand shape on every layout. */
const KEYS: Readonly<Record<string, readonly [Axis, 1 | -1]>> = {
  KeyW: ['ahead', 1], KeyS: ['ahead', -1], KeyD: ['right', 1], KeyA: ['right', -1], Space: ['up', 1], KeyC: ['up', -1],
  KeyE: ['roll', 1], KeyQ: ['roll', -1], ArrowRight: ['turn', 1], ArrowLeft: ['turn', -1], ArrowUp: ['tilt', 1], ArrowDown: ['tilt', -1],
  Minus: ['size', -1], Equal: ['size', 1], NumpadSubtract: ['size', -1], NumpadAdd: ['size', 1],
};

/** Screen heights of view per screen height of travel: a dragged point stays under the pointer. */
const DRAG = 1, LOCKED = 2;
/** e-folds of size per pixel of scrolling, and per pixel of a pinch */
const WHEEL = 0.0021, PINCH = 0.011;
/** pixels a press may wander and still be a click */
const SLOP = 4;

const clamp = (v: number, most: number): number => Math.min(most, Math.max(-most, v));

/** Text belongs to its field. Sliders and choices need the arrows, and a button reached with the keyboard needs Space and Enter. */
function busyElsewhere({ target, code }: KeyboardEvent): boolean {
  if (target instanceof HTMLInputElement) return target.type === 'text' || code.startsWith('Arrow');
  return target instanceof HTMLButtonElement && target.matches(':focus-visible') && (code === 'Space' || code === 'Enter');
}

/** Keyboard, mouse and trackpad, turned into Controls. Listens only while enabled. */
export class FlightInput {
  /** pointer in CSS pixels from the top left of the canvas; meaningless while locked */
  readonly pointer = { x: 0, y: 0, inside: false };
  /** a click that was not a drag; return true if something was under it, false to take hold of the pointer */
  onClick: () => boolean = () => false;

  private readonly canvas: HTMLElement;
  private readonly held = new Set<string>();
  private readonly out: Controls = idle();
  private readonly pending = { lookX: 0, lookY: 0, zoom: 0, hover: false, shift: false };
  private press: { id: number; x: number; y: number; dragging: boolean } | null = null;
  private pinch = 1;
  private listeners: AbortController | null = null;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  get enabled(): boolean {
    return this.listeners !== null;
  }

  set enabled(on: boolean) {
    if (on === this.enabled) return;
    if (on) {
      this.listen(this.listeners = new AbortController());
      return;
    }
    this.listeners!.abort();
    this.listeners = null;
    this.clear();
    this.release();
    this.canvas.style.cursor = '';
  }

  /** Give the pointer back, for a menu. */
  release(): void {
    if (this.locked) document.exitPointerLock();
  }

  /** Let go of everything. A key still down has to be pressed again. */
  clear(): void {
    this.held.clear();
    this.press = null;
    Object.assign(this.pending, { lookX: 0, lookY: 0, zoom: 0, hover: false, shift: false });
  }

  /** This frame's wishes. Pointer travel, zoom and hover are handed out once. */
  read(): Controls {
    const { out, pending: p, canvas } = this;
    out.right = out.up = out.ahead = out.turn = out.tilt = out.roll = out.size = 0;
    for (const code of this.held) {
      const [axis, sign] = KEYS[code];
      out[axis] += sign;
    }
    out.boost = p.shift;
    out.lookX = p.lookX;
    out.lookY = p.lookY;
    out.zoom = p.zoom;
    out.hover = p.hover;
    const free = !this.locked && this.pointer.inside;
    out.aimX = free ? (this.pointer.x / canvas.clientWidth) * 2 - 1 : 0;
    out.aimY = free ? 1 - (this.pointer.y / canvas.clientHeight) * 2 : 0;
    p.lookX = p.lookY = p.zoom = 0;
    p.hover = false;
    return out;
  }

  private look(dx: number, dy: number, gain: number): void {
    // Browsers sometimes report one wild jump when the pointer is captured.
    this.pending.lookX += (clamp(dx, 200) * gain) / this.canvas.clientHeight;
    this.pending.lookY += (clamp(dy, 200) * gain) / this.canvas.clientHeight;
  }

  private listen({ signal }: AbortController): void {
    const { canvas, held, pending, pointer } = this;
    canvas.style.cursor = 'grab';

    window.addEventListener('keydown', (e) => {
      // macOS never reports the release of a key that goes up while Command is down.
      if (e.metaKey) held.clear();
      if (e.metaKey || e.ctrlKey || e.altKey || busyElsewhere(e)) return;
      pending.shift = e.shiftKey;
      if (e.code === 'KeyH' && !e.repeat) pending.hover = true;
      if (!KEYS[e.code]) return;
      e.preventDefault();
      // Whatever was pressed last keeps the focus, and Space would press it again.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      held.add(e.code);
    }, { signal });
    window.addEventListener('keyup', (e) => {
      pending.shift = e.shiftKey;
      held.delete(e.code);
      if (e.key === 'Meta') held.clear();
    }, { signal });
    window.addEventListener('blur', () => this.clear(), { signal });
    document.addEventListener('visibilitychange', () => this.clear(), { signal });

    // Markers are buttons that lie over the picture, so a drag or a scroll may well begin on one.
    const overView = (e: Event): boolean => e.target === canvas || (e.target instanceof Element && e.target.closest('.hotspot') !== null);
    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !overView(e)) return;
      this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false };
      if (!this.locked && e.target === canvas) canvas.setPointerCapture(e.pointerId);
    }, { signal });
    window.addEventListener('pointermove', (e) => {
      pending.shift = e.shiftKey;
      if (this.locked) {
        this.look(e.movementX, e.movementY, LOCKED);
        return;
      }
      const box = canvas.getBoundingClientRect(), p = this.press;
      pointer.x = e.clientX - box.left;
      pointer.y = e.clientY - box.top;
      pointer.inside = overView(e);
      if (!p || p.id !== e.pointerId) return;
      if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) < SLOP) return;
      p.dragging = true;
      canvas.style.cursor = 'grabbing';
      this.look(p.x - e.clientX, p.y - e.clientY, DRAG);
      p.x = e.clientX;
      p.y = e.clientY;
    }, { signal });
    window.addEventListener('pointerup', (e) => {
      const p = this.press;
      if (!p || p.id !== e.pointerId) return;
      this.press = null;
      canvas.style.cursor = 'grab';
      if (!p.dragging) {
        if (e.target === canvas && !this.onClick() && !this.locked) this.capture();
      } else if (e.target !== canvas) {
        // The end of a drag is not a click on the marker below.
        const swallow = (click: Event): void => click.stopPropagation();
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true));
      }
    }, { signal });
    window.addEventListener('pointercancel', () => { this.press = null; }, { signal });
    document.addEventListener('pointerleave', () => { pointer.inside = false; }, { signal });

    window.addEventListener('wheel', (e) => {
      if (!overView(e)) return;
      e.preventDefault();
      pending.shift = e.shiftKey;
      // With Shift held, macOS turns a mouse wheel sideways.
      const travel = e.shiftKey && !e.deltaY ? e.deltaX : e.deltaY;
      const pixels = travel * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      // A trackpad pinch arrives as a wheel with Control held.
      pending.zoom += e.ctrlKey ? clamp(pixels, 40) * PINCH : clamp(pixels, 240) * WHEEL;
    }, { signal, passive: false });
    // Safari reports a pinch as a gesture instead.
    canvas.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      this.pinch = 1;
    }, { signal });
    canvas.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const { scale } = e as Event & { scale: number };
      pending.zoom -= Math.log(scale / this.pinch);
      this.pinch = scale;
    }, { signal });
  }

  /** Ask for the pointer. If the browser says no, dragging still works. */
  private capture(): void {
    const asked: unknown = this.canvas.requestPointerLock();
    if (asked instanceof Promise) asked.catch(() => {});
  }
}
