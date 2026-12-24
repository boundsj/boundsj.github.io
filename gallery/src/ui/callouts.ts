import './callouts.css';
import { BUS } from '../data/palette';
import { el, Label } from './dom';
import type { ScreenCallout } from './model';
import { Ease } from './motion';
import { type Box, overlaps, type View } from './view';

/** All in rem. Every leader leaves its point at the same angle, then runs level to the words. */
const SLOPE = 0.6, RUN = 1.4, GAP = 0.55, FIRST = 1.9, STEP = 1.35, STEPS = 8;
/** Clear space between labels: more when choosing a place than when keeping one, so nothing dithers. */
const CHOOSE = 0.7, KEEP = 0.2;

/** Where a label stands: which side of its point, and how far above (negative) or below it. */
interface Slot { side: 1 | -1; rise: number }

interface Pin {
  at: ScreenCallout;
  node: HTMLElement;
  title: Label;
  detail: Label;
  w: number;
  h: number;
  slot: Slot | null;
  /** the slot stopped working: fade out, then choose again */
  leaving: boolean;
  words: Ease;
  alpha: Ease;
  live: boolean;
  drawn: string;
}

const covers = (b: Box, p: { x: number; y: number }, gap: number): boolean =>
  p.x > b.x0 - gap && p.x < b.x1 + gap && p.y > b.y0 - gap && p.y < b.y1 + gap;

/**
 * Labels pinned to the world. A label keeps its place relative to its point, so it moves with the
 * picture like part of it. Only when that place stops working, because another label or the frame
 * is in the way, does it fade out and come back somewhere better. It is never drawn over another.
 */
export class Callouts {
  private readonly layer = el('div', 'callouts');
  private readonly pins = new Map<string, Pin>();
  private rem = 16;
  /** height of the title line, px */
  private line = 20;

  constructor(root: HTMLElement) {
    root.append(this.layer);
  }

  /** `frame` is the free part of the picture; `avoid` are other things already written on it. */
  update({ s, dt, rem, resized }: View, frame: Box, avoid: readonly Box[]): void {
    for (const p of this.pins.values()) p.live = false;
    for (const c of s.callouts) this.pin(c).live = true;
    if (this.pins.size === 0) return;
    if (resized) {
      this.rem = rem;
      for (const p of this.pins.values()) this.measure(p);
    }

    for (const p of this.pins.values()) {
      const { x, y } = p.at;
      const inside = x > frame.x0 - 2 * rem && x < frame.x1 + 2 * rem && y > frame.y0 - 2 * rem && y < frame.y1 + 2 * rem;
      p.alpha.to(p.live && inside ? p.at.alpha : 0, dt);
      if (!p.live && p.alpha.value === 0) {
        p.node.remove();
        this.pins.delete(p.at.id);
        continue;
      }
      if (p.slot && !p.leaving && !this.fits(p, p.slot, frame, avoid, KEEP * rem)) p.leaving = true;
      if ((!p.slot || (p.leaving && p.words.value === 0)) && p.live) {
        p.slot = this.choose(p, frame, avoid);
        p.leaving = false;
        if (p.slot) this.arrange(p, p.slot);
      }
      p.words.to(p.slot && !p.leaving ? 1 : 0, dt);
      this.draw(p);
    }
  }

  private pin(c: ScreenCallout): Pin {
    let p = this.pins.get(c.id);
    if (!p) {
      const title = new Label(el('b')), detail = new Label(el('span'));
      const node = el('div', 'callout', el('i', 'dot'), el('i', 'stem'), el('i', 'rule'), el('div', 'words', title.node, detail.node));
      p = {
        at: c, node, title, detail, w: 0, h: 0, slot: null, leaving: false,
        words: new Ease(0, 0.35), alpha: new Ease(0, 0.4), live: true, drawn: '',
      };
      this.pins.set(c.id, p);
      this.layer.append(node);
    }
    const changed = p.w === 0 || p.at.title !== c.title || p.at.detail !== c.detail;
    p.at = c;
    if (changed) {
      p.title.set(c.title);
      p.detail.set(c.detail ?? '');
      if (c.bus) p.node.style.setProperty('--bus', BUS[c.bus].color);
      if (c.ink) p.node.dataset.ink = c.ink;
      this.measure(p);
    }
    return p;
  }

  private measure(p: Pin): void {
    const words = p.node.lastElementChild as HTMLElement;
    p.w = words.offsetWidth;
    p.h = words.offsetHeight;
    this.line = p.title.node.offsetHeight;
    if (p.slot) this.arrange(p, p.slot);
  }

  /** Screen box of the words when this pin stands in this slot. */
  private box(p: Pin, { side, rise }: Slot): Box {
    const near = p.at.x + side * (Math.abs(rise) * SLOPE + RUN + GAP) * this.rem;
    const y0 = p.at.y + rise * this.rem - this.line / 2;
    return { x0: side > 0 ? near : near - p.w, x1: side > 0 ? near + p.w : near, y0, y1: y0 + p.h };
  }

  private fits(p: Pin, slot: Slot, frame: Box, avoid: readonly Box[], gap: number): boolean {
    const b = this.box(p, slot);
    if (b.x0 < frame.x0 || b.x1 > frame.x1 || b.y0 < frame.y0 || b.y1 > frame.y1) return false;
    if (avoid.some((a) => overlaps(a, b, gap))) return false;
    for (const q of this.pins.values()) if (q !== p && q.slot && overlaps(this.box(q, q.slot), b, gap)) return false;
    return true;
  }

  /** The nearest free place, preferring above, the requested side, and leaders that cross nothing. */
  private choose(p: Pin, frame: Box, avoid: readonly Box[]): Slot | null {
    const wanted = p.at.side === 'right' ? 1 : -1;
    let best: Slot | null = null;
    let least = Infinity;
    for (let i = 0; i < STEPS * 4; i++) {
      const side = (i & 1 ? -wanted : wanted) as 1 | -1;
      const down = (i & 2) !== 0;
      const level = i >> 2;
      const slot: Slot = { side, rise: (FIRST + level * STEP) * (down ? 1 : -1) };
      let cost = level + (down ? 0.6 : 0) + (side === wanted ? 0 : 5);
      if (cost >= least || !this.fits(p, slot, frame, avoid, CHOOSE * this.rem)) continue;
      const mine = this.box(p, slot);
      for (const q of this.pins.values()) {
        if (q === p) continue;
        if (covers(mine, q.at, 0.4 * this.rem)) cost += 4;
        if (q.slot && (this.crosses(p, slot, this.box(q, q.slot)) || this.crosses(q, q.slot, mine))) cost += 4;
      }
      if (cost < least) {
        least = cost;
        best = slot;
      }
    }
    return best;
  }

  /** Does this pin's leader run through the box? Sampled, which is plenty for a line this short. */
  private crosses(p: Pin, { side, rise }: Slot, b: Box): boolean {
    const { x, y } = p.at;
    for (let k = 0; k <= 8; k++) {
      const px = x + (side * Math.abs(rise) * SLOPE * this.rem * k) / 8, py = y + (rise * this.rem * k) / 8;
      if (px > b.x0 && px < b.x1 && py > b.y0 && py < b.y1) return true;
    }
    return false;
  }

  /** Lay out the leader and the words around the point. Runs when the slot changes, not every frame. */
  private arrange(p: Pin, { side, rise }: Slot): void {
    const dx = Math.abs(rise) * SLOPE;
    const { style, dataset } = p.node;
    dataset.side = side > 0 ? 'right' : 'left';
    style.setProperty('--x', `${(side * dx).toFixed(3)}rem`);
    style.setProperty('--y', `${rise.toFixed(3)}rem`);
    style.setProperty('--length', `${Math.hypot(dx, rise).toFixed(3)}rem`);
    style.setProperty('--angle', `${Math.atan2(rise, side * dx).toFixed(4)}rad`);
  }

  private draw(p: Pin): void {
    const words = p.node.style;
    const key = `${p.alpha.value.toFixed(3)} ${p.words.value.toFixed(3)}`;
    if (key !== p.drawn) {
      p.drawn = key;
      words.opacity = p.alpha.value.toFixed(3);
      words.setProperty('--words', p.words.value.toFixed(3));
    }
    words.transform = `translate3d(${p.at.x.toFixed(2)}px,${p.at.y.toFixed(2)}px,0)`;
  }
}
