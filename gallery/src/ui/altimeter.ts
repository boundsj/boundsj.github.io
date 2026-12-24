import './altimeter.css';
import { el } from './dom';
import { Reading } from './format';
import { Ease, FadingText, Reveal, reducedMotion } from './motion';
import type { Box, Part, View } from './view';

/** Familiar things, each at its true size on the tape. */
interface Comparator { size: number; name: string; value: string; like: string }
const COMPARATORS: readonly Comparator[] = [
  { size: 85.6e-3, name: 'Credit card', value: '85.6 mm', like: 'About as wide as a credit card' },
  { size: 6e-3, name: 'Grain of rice', value: '6 mm', like: 'About as long as a grain of rice' },
  { size: 0.5e-3, name: 'Grain of sand', value: '0.5 mm', like: 'About the size of a grain of sand' },
  { size: 70e-6, name: 'Human hair', value: '70 µm', like: 'About as wide as a human hair' },
  { size: 7.5e-6, name: 'Red blood cell', value: '7.5 µm', like: 'About the size of a red blood cell' },
  { size: 530e-9, name: 'Green light', value: '530 nm', like: 'About one wavelength of green light' },
  { size: 100e-9, name: 'Virus', value: '100 nm', like: 'About the size of a virus' },
  { size: 2e-9, name: 'DNA', value: '2 nm', like: 'About as wide as a DNA molecule' },
  { size: 0.2e-9, name: 'Silicon atom', value: '0.2 nm', like: 'About the size of a silicon atom' },
];

const DECADES: readonly [power: number, label: string][] = [
  [0, '1 m'], [-1, '10 cm'], [-2, '1 cm'], [-3, '1 mm'], [-4, '100 µm'], [-5, '10 µm'], [-6, '1 µm'],
  [-7, '100 nm'], [-8, '10 nm'], [-9, '1 nm'], [-10, '0.1 nm'],
];
const TOP = 0, BOTTOM = -10;

/** Within this many decades of a comparator you are "about" its size (a quarter more or less). */
const ALIKE = 0.1;
/** On the voyage the tape comes up when your size changes faster than this, decades per second, and stays for so many seconds. */
const NEWS = 0.05, STAY = 3;
/** Decades per second. Above FAST the reading drops a digit; below CALM it takes it back. */
const FAST = 0.3, CALM = 0.12;

/** All in rem. */
const WIDTH = 22, LABELS = 4.2, READOUT = 13.4;

const enum Rank { Decade, Five, Whole, Fine }
interface Tick { log: number; rank: Rank }
const LENGTH = [1.75, 1.15, 0.8, 0.42];
const LIGHT = [1, 0.72, 0.55, 0.3];

/**
 * One decade divided the way a slide rule is: as finely as there is room for, in tenths, fifths or
 * halves, so the marks crowd together towards each power of ten and then open out again.
 */
function divide(decadePx: number, gap: number): Tick[] {
  const out: Tick[] = [];
  for (let n = 1; n < 10; n++) {
    out.push({ log: Math.log10(n), rank: n === 1 ? Rank.Decade : n === 5 ? Rank.Five : Rank.Whole });
    const parts = [10, 5, 2].find((k) => Math.log10((n + 1) / (n + 1 - 1 / k)) * decadePx >= gap) ?? 1;
    for (let i = 1; i < parts; i++) out.push({ log: Math.log10(n + i / parts), rank: Rank.Fine });
  }
  return out;
}

interface Sprite { image: HTMLCanvasElement; w: number; h: number }
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The scale altimeter. A logarithmic tape from 1 m to 0.1 nm turns like a drum behind a fixed
 * marker. Marks smear along their path when they move fast, as they would on film, so six decades
 * a second read as one smooth sweep instead of a strobe.
 */
export class Altimeter implements Part {
  /** a second size to point out on the tape, metres */
  ghost: number | null = null;
  /** screen area others must keep clear of */
  readonly box: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };

  private readonly canvas = el('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly digits = el('span', 'digits');
  private readonly unit = el('span', 'unit');
  private readonly place = new FadingText(el('p', 'place'));
  private readonly like = new FadingText(el('p', 'like'), 0.5, 0.3);
  private readonly node: HTMLElement;
  private readonly reveal: Reveal;
  private readonly reading = new Reading();
  private readonly ghostEase = new Ease(0, 0.35);

  private w = 0;
  private h = 0;
  private rem = 16;
  private dpr = 0;
  /** pixels per decade at the marker */
  private scale = 200;
  private ticks: Tick[] = [];
  private labels: Sprite[] = [];
  private names: Sprite[] = [];

  /** log10 of the real size, and how far the tape still trails behind it after a jump */
  private actual = NaN;
  private lag = 0;
  private shown = NaN;
  /** decades per second */
  private rate = 0;
  private coarse = false;
  private sinceText = 1;
  /** seconds for which the voyage still shows it */
  private stay = 0;
  private last = 0;
  private ghostAt = 0;

  constructor(root: HTMLElement) {
    this.canvas.setAttribute('aria-hidden', 'true');
    this.node = el('section', 'altimeter',
      this.canvas,
      el('div', 'readout', el('p', 'size', this.digits, this.unit), this.place.node, this.like.node));
    this.node.setAttribute('aria-label', 'Scale');
    this.reveal = new Reveal(this.node, { x: 2 }, 0.6);
    root.append(this.node);
  }

  update(v: View): void {
    const { s, dt } = v;
    const actual = Math.log10(Math.min(2, Math.max(5e-11, s.size)));
    this.stay = Math.abs(actual - this.last) > NEWS * dt ? STAY : this.stay - dt;
    this.last = actual;
    const on = s.mode === 'tour' || s.mode === 'flight' || (s.mode === 'voyage' && (this.stay > 0 || !v.idle));
    if (v.resized) this.layout(v);
    if (!this.reveal.to(on ? 1 : 0, dt)) return;

    const before = this.shown;
    this.follow(actual, dt);
    const moved = this.shown - before;
    if (dt > 0) this.rate += (moved / dt - this.rate) * (1 - Math.exp(-dt / 0.12));
    if (Math.abs(this.rate) < 1e-4) this.rate = 0;

    this.write(dt);
    this.place.set(s.place, dt);
    const twin = Math.abs(this.rate) < FAST ? COMPARATORS.find((c) => Math.abs(Math.log10(c.size) - this.shown) < ALIKE) : undefined;
    this.like.set(twin?.like ?? '', dt);

    if (this.ghost !== null) this.ghostAt = Math.log10(this.ghost);
    const ghostMoved = this.ghostEase.to(this.ghost === null ? 0 : 1, dt);
    if (moved !== 0 || ghostMoved || this.ghostEase.value > 0 || this.rate !== 0 || v.resized) this.draw(reducedMotion() ? 0 : Math.abs(moved) * 0.5);
  }

  /** The tape is the size, exactly, except after a cut: then it spins to the new place and settles. */
  private follow(actual: number, dt: number): void {
    if (Number.isNaN(this.actual)) {
      this.actual = this.shown = actual;
      return;
    }
    const step = actual - this.actual;
    this.actual = actual;
    if (Math.abs(step) > 0.03 + 7 * dt) this.lag -= step;
    // Exponential, plus a small constant speed so that it arrives instead of creeping up for ever.
    this.lag = Math.sign(this.lag) * Math.max(0, Math.abs(this.lag) * Math.exp((-4.6 * dt) / 1.1) - 0.01 * dt);
    this.shown = actual + this.lag;
  }

  /** Digits that change faster than they can be read are noise: fewer of them, and fewer times a second. */
  private write(dt: number): void {
    const speed = Math.abs(this.rate);
    this.coarse = speed > (this.coarse ? CALM : FAST);
    this.sinceText += dt;
    if (this.sinceText < (speed > CALM ? 0.075 : 0.03)) return;
    this.sinceText = 0;
    const { reading } = this;
    const { value, unit } = reading;
    reading.set(10 ** this.shown, this.coarse ? 2 : 3);
    if (reading.value !== value) this.digits.textContent = reading.value;
    if (reading.unit !== unit) this.unit.textContent = reading.unit;
  }

  private layout(v: View): void {
    const dpr = window.devicePixelRatio;
    const snap = (px: number): number => Math.round(px * dpr) / dpr;
    this.rem = v.rem;
    this.dpr = dpr;
    this.w = snap(WIDTH * v.rem);
    // Inside the picture of the film, clear of its edges.
    this.h = snap(Math.min(v.h * 0.64, Math.min(v.h, v.w / 2.39) - 7.6 * v.rem));
    this.scale = this.h * 0.31;
    const left = snap(v.w - this.w - 1.6 * v.rem), top = snap((v.h - this.h) / 2);
    Object.assign(this.node.style, { left: `${left}px`, top: `${top}px`, width: `${this.w}px`, height: `${this.h}px` });
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    Object.assign(this.box, { x0: left + 5 * v.rem, y0: top, x1: v.w, y1: top + this.h });
    this.ticks = divide(this.scale, 0.22 * v.rem);
    this.labels = DECADES.map(([, text]) => this.sprite([[text, 0.94]], 0.84));
    this.names = COMPARATORS.map((c) => this.sprite([[c.name, 0.94], ['  ' + c.value, 0.66]], 0.84));
  }

  /** Text drawn once and then moved as a picture, so it glides between pixels along with the marks. */
  private sprite(runs: [text: string, alpha: number][], size: number): Sprite {
    const image = el('canvas');
    // A canvas takes its font rendering from the page, but only while it is part of it.
    this.node.append(image);
    const ctx = image.getContext('2d')!;
    const px = Math.max(11, size * this.rem) * this.dpr;
    const font = `400 ${px}px -apple-system, system-ui, sans-serif`;
    ctx.font = font;
    const pad = Math.ceil(px * 0.6);
    const widths = runs.map(([text]) => ctx.measureText(text).width);
    image.width = Math.ceil(widths.reduce((a, b) => a + b, 0)) + pad * 2;
    image.height = Math.ceil(px * 1.3) + pad * 2;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgb(2 2 3 / 0.7)';
    ctx.shadowBlur = px * 0.45;
    let x = pad;
    runs.forEach(([text, alpha], i) => {
      ctx.fillStyle = `rgb(255 255 255 / ${alpha})`;
      ctx.fillText(text, x, image.height / 2);
      x += widths[i];
    });
    image.remove();
    return { image, w: image.width / this.dpr, h: image.height / this.dpr };
  }

  /** `smear` is the distance covered while the shutter was open, in decades. */
  private draw(smear: number): void {
    const { ctx, w, h, rem, scale, shown } = this;
    const mid = h / 2;
    const drum = h * 0.58;
    const reach = (drum * Math.asin(mid / drum)) / scale;
    const right = w - LABELS * rem;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';

    const turn = (log: number): number => ((log - shown) * scale) / drum;
    const edge = (y: number): number => smooth(0, 0.3, Math.min(y, h - y) / mid);

    for (let d = Math.max(BOTTOM, Math.floor(shown - reach)); d <= Math.min(TOP, shown + reach); d++) {
      for (const { log, rank } of this.ticks) {
        const at = d + log;
        if (at > TOP + 1e-6) break;
        const angle = turn(at);
        const y = mid - drum * Math.sin(angle);
        if (Math.abs(angle) > 1.5 || y < 0 || y > h) continue;
        const near = Math.exp(-(((y - mid) / (2.6 * rem)) ** 2));
        const blur = smear * scale * Math.cos(angle);
        const length = LENGTH[rank] * rem * (1 + 0.35 * near);
        ctx.globalAlpha = (edge(y) * (LIGHT[rank] + (1 - LIGHT[rank]) * 0.6 * near)) / (1 + blur);
        ctx.fillRect(right - length, y - 0.5 - blur / 2, length, 1 + blur);
      }
    }

    // Letters smear into nothing long before lines do.
    const legible = 1 / (1 + (smear * scale) / (0.5 * rem));
    DECADES.forEach(([power], i) => {
      const angle = turn(power);
      const y = mid - drum * Math.sin(angle);
      if (Math.abs(angle) > 1.5 || y < 0 || y > h) return;
      const { image, w: sw, h: sh } = this.labels[i];
      ctx.globalAlpha = edge(y) * legible;
      ctx.drawImage(image, right + 0.75 * rem - (sh - 1.3 * 0.84 * rem) / 2, y - sh / 2, sw, sh);
    });

    const stem = right - 2.6 * rem;
    COMPARATORS.forEach((c, i) => {
      const angle = turn(Math.log10(c.size));
      const y = mid - drum * Math.sin(angle);
      if (Math.abs(angle) > 1.5 || y < 0 || y > h) return;
      const { image, w: sw, h: sh } = this.names[i];
      // The reading owns the space around the marker.
      const clear = y < mid ? smooth(4.6 * rem, 5.8 * rem, mid - y) : smooth(3.4 * rem, 4.6 * rem, y - mid);
      ctx.globalAlpha = edge(y) * legible * clear;
      ctx.fillRect(stem, y - 0.5, 2.1 * rem, 1);
      ctx.drawImage(image, stem - sw + 0.1 * rem, y - sh / 2, sw, sh);
    });

    this.marker(mid, right, drum);
  }

  /** The fixed line, and beside the tape where you will be a second from now. */
  private marker(mid: number, right: number, drum: number): void {
    const { ctx, rem, scale, dpr } = this;
    const y = Math.round(mid * dpr) / dpr;
    ctx.globalAlpha = 1;
    ctx.fillRect(right - READOUT * rem - 2.6 * rem, y, (READOUT + 2.6) * rem, 1);

    const rail = right + 0.34 * rem;
    const ahead = Math.max(-0.42 * this.h, Math.min(0.42 * this.h, this.rate * scale));
    ctx.globalAlpha = Math.min(1, Math.abs(ahead) / rem);
    ctx.fillRect(rail - 1, ahead > 0 ? y - ahead : y, 2, Math.abs(ahead));

    if (this.ghostEase.value > 0) {
      const angle = Math.max(-1, Math.min(1, ((this.ghostAt - this.shown) * scale) / drum));
      ctx.globalAlpha = this.ghostEase.value;
      ctx.beginPath();
      ctx.arc(rail, mid - drum * Math.sin(angle), 0.24 * rem, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
