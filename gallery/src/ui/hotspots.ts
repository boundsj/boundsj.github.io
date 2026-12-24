import './hotspots.css';
import { button, el, Label } from './dom';
import type { HudActions, ScreenHotspot } from './model';
import { Ease } from './motion';
import { type Box, overlaps, type View } from './view';

/** A place this present on screen is near enough to be named before you point at it. */
const NEAR = 0.8;

interface Spot {
  at: ScreenHotspot;
  node: HTMLButtonElement;
  ring: HTMLElement;
  name: HTMLElement;
  title: Label;
  line: Label;
  w: number;
  h: number;
  hot: Ease;
  named: Ease;
  alpha: Ease;
  live: boolean;
  box: Box;
  drawn: string;
}

/** Tiny rings on things worth opening. The one you point at grows and says what it is. */
export class Hotspots {
  private readonly layer = el('div', 'hotspots');
  private readonly spots = new Map<string, Spot>();

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    root.append(this.layer);
  }

  update({ s, dt, rem, resized }: View, frame: Box, avoid: readonly Box[]): void {
    for (const p of this.spots.values()) p.live = false;
    for (const h of s.hotspots) this.spot(h).live = true;
    if (this.spots.size === 0) return;
    const focused = this.layer.querySelector('.hotspot:focus-visible');
    const taken: Box[] = [];
    // The one being pointed at is named first; after that, names already up keep their place.
    for (const pass of [0, 1, 2]) {
      for (const p of this.spots.values()) {
        const hot = p.at.hot || p.node === focused, rank = hot ? 0 : p.named.value > 0 ? 1 : 2;
        if (rank !== pass) continue;
        if (resized) this.measure(p);
        this.place(p, rem);
        const wanted = p.live && (hot || p.at.alpha > NEAR);
        const free = this.inside(p.box, frame) && ![...taken, ...avoid].some((b) => overlaps(b, p.box, 0.3 * rem));
        const show = wanted && (free || hot);
        if (show) taken.push(p.box);
        p.named.to(show ? 1 : 0, dt);
        p.hot.to(p.live && hot ? 1 : 0, dt);
        const { x, y } = p.at, covered = !hot && avoid.some((b) => x > b.x0 - 2 * rem && x < b.x1 + 2 * rem && y > b.y0 - rem && y < b.y1 + rem);
        p.alpha.to(p.live && !covered ? p.at.alpha : 0, dt);
        this.draw(p);
        if (p.live || p.alpha.value > 0) continue;
        p.node.remove();
        this.spots.delete(p.at.id);
      }
    }
  }

  private inside(b: Box, f: Box): boolean {
    return b.x0 > f.x0 && b.x1 < f.x1 && b.y0 > f.y0 && b.y1 < f.y1;
  }

  private spot(h: ScreenHotspot): Spot {
    let p = this.spots.get(h.id);
    if (!p) {
      const ring = el('i', 'ring'), title = new Label(el('b')), line = new Label(el('span'));
      const name = el('div', 'name', title.node, line.node);
      const node = button('hotspot', () => this.actions.inspect(h.id), ring, name);
      p = {
        at: h, node, ring, name, title, line, w: 0, h: 0, live: true, drawn: '',
        hot: new Ease(0, 0.35), named: new Ease(0, 0.4), alpha: new Ease(0, 0.4), box: { x0: 0, y0: 0, x1: 0, y1: 0 },
      };
      this.spots.set(h.id, p);
      this.layer.append(node);
    }
    const changed = p.w === 0 || p.at.title !== h.title || p.at.line !== h.line;
    p.at = h;
    if (changed) {
      p.title.set(h.title);
      p.line.set(h.line);
      this.measure(p);
    }
    return p;
  }

  private measure(p: Spot): void {
    p.w = p.name.offsetWidth;
    p.h = p.name.offsetHeight;
  }

  private place(p: Spot, rem: number): void {
    const { x, y } = p.at;
    p.box.x0 = x + 1.3 * rem;
    p.box.x1 = p.box.x0 + p.w;
    p.box.y0 = y - 0.75 * rem;
    p.box.y1 = p.box.y0 + p.h;
  }

  private draw(p: Spot): void {
    const { style } = p.node;
    const key = `${p.alpha.value.toFixed(3)} ${p.hot.value.toFixed(3)} ${p.named.value.toFixed(3)}`;
    if (key !== p.drawn) {
      p.drawn = key;
      style.opacity = p.alpha.value.toFixed(3);
      style.visibility = p.alpha.value > 0 ? '' : 'hidden';
      style.setProperty('--hot', p.hot.value.toFixed(3));
      style.setProperty('--named', p.named.value.toFixed(3));
    }
    style.transform = `translate3d(${p.at.x.toFixed(2)}px,${p.at.y.toFixed(2)}px,0)`;
  }
}
