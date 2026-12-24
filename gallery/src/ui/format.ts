/** How numbers are written. Lengths use the units printed on the altimeter's tape. */
const UNITS: readonly (readonly [metres: number, name: string])[] = [[1, 'm'], [1e-2, 'cm'], [1e-3, 'mm'], [1e-6, 'µm'], [1e-9, 'nm']];
const LAST = UNITS.length - 1;

/** A value that would round up to the next unit already belongs to it, so "1000 µm" is never printed. */
const ROUNDS_UP = 0.9995;
/** How far below a boundary the old unit is kept while shrinking. */
const HOLD = 0.95;

/** 0.197 -> "19.7 cm", 7e-5 -> "70 µm" */
export function formatSize(metres: number, digits = 3): string {
  const i = UNITS.findIndex(([m]) => metres >= m * ROUNDS_UP);
  const [m, name] = UNITS[i < 0 ? LAST : i];
  return `${Number((metres / m).toPrecision(digits))}\xa0${name}`;
}

/**
 * What the altimeter prints. The unit and the number of decimals stay put until the value is
 * clearly past a boundary, so hovering at one millimetre does not flicker between "1.00 mm" and
 * "999 µm".
 */
export class Reading {
  value = '';
  unit = '';
  private index = 0;
  /** place value of the leading digit: 1, 10 or 100 */
  private lead = 1;

  set(metres: number, digits: number): void {
    while (this.index > 0 && metres >= UNITS[this.index - 1][0] * ROUNDS_UP) this.index--;
    while (this.index < LAST && metres < UNITS[this.index][0] * HOLD) this.index++;
    const [m, name] = UNITS[this.index];
    const v = metres / m;
    while (v >= this.lead * 10 * ROUNDS_UP) this.lead *= 10;
    while (this.lead > 1 && v < this.lead * HOLD) this.lead /= 10;
    const whole = Math.round(Math.log10(this.lead)) + 1;
    this.value = v.toFixed(Math.max(0, digits - whole));
    this.unit = name;
  }
}

const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** 8132456 -> "8.13M" */
export const compact = (n: number): string => compactFormat.format(n);

/** 102.4 -> "1:42" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
