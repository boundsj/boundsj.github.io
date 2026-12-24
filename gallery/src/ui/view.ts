import type { HudState } from './model';

/** What every part of the interface is told each frame. One object, reused. */
export interface View {
  s: HudState;
  /** seconds since the last update, on the app's clock */
  dt: number;
  /** CSS pixels */
  w: number;
  h: number;
  /** one rem in CSS pixels: the unit all type and spacing is set in */
  rem: number;
  /** height of one letterbox bar as it stands now */
  bar: number;
  /** true for one update after the window or the pixel ratio changed */
  resized: boolean;
  /** nobody has touched the pointer or the keys for a while, so controls may step back */
  idle: boolean;
  /** a list or a description lies over the left of the picture */
  sheet: boolean;
}

export interface Part {
  update(v: View): void;
}

/** A rectangle in CSS pixels. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

export const overlaps = (a: Box, b: Box, gap = 0): boolean =>
  a.x0 - gap < b.x1 && a.x1 + gap > b.x0 && a.y0 - gap < b.y1 && a.y1 + gap > b.y0;

export const boxOf = (node: Element): Box => {
  const r = node.getBoundingClientRect();
  return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
};
