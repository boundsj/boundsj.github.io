/**
 * How the machine comes apart when the cue `lift` runs from 0 to 1. Offsets are world millimetres;
 * each part moves during its own window of the cue, so layers leave one after another. The logic
 * board never moves, because the silicon frames hang from it. Names are GLB node names.
 */
export interface Explode { to: [number, number, number]; window: [number, number] }

const HOUSING: Explode = { to: [0, 190, 0], window: [0, 0.6] };
const THERMAL: Explode = { to: [0, 95, 0], window: [0.25, 0.85] };
const FRAME: Explode = { to: [0, -40, 0], window: [0.15, 0.7] };
const PSU: Explode = { to: [0, -62, 0], window: [0.1, 0.65] };
const BASE: Explode = { to: [0, -95, 0], window: [0, 0.55] };
const REAR_IO: Explode = { to: [0, 0, -18], window: [0.4, 0.9] };
const FRONT_IO: Explode = { to: [0, 0, 18], window: [0.4, 0.9] };

export const EXPLODE: Record<string, Explode> = {
  housing: HOUSING, logo_top: HOUSING, labels_rear: HOUSING, power_button: HOUSING, status_led: HOUSING,
  base: BASE, foot_ring: BASE,
  heatsink: THERMAL, fins: THERMAL, fin_cap: THERMAL, fan_housing: THERMAL, impeller_l: THERMAL, impeller_r: THERMAL,
  psu: PSU, busbar: PSU, ac_filter: PSU, psu_insulator: { to: [0, -72, 0], window: [0.05, 0.6] },
  frame: FRAME, speaker: FRAME, antennas: FRAME, frame_plate: { to: [0, -16, 0], window: [0.25, 0.8] },
  io_thunderbolt: REAR_IO, io_ethernet: REAR_IO, io_combo: REAR_IO, io_power_inlet: REAR_IO,
  io_sd: FRONT_IO, io_front_usb: FRONT_IO,
  can_lids: { to: [0, 34, 0], window: [0.6, 1] },
  ssd_module: { to: [46, 0, 0], window: [0.55, 1] },
  desk: { to: [0, -115, 0], window: [0, 0.55] },
};

const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** 0..1 progress of one part for a value of the cue. */
export function explodeAmount(name: string, lift: number): number {
  const e = EXPLODE[name];
  if (!e) return 0;
  return ease(Math.min(1, Math.max(0, (lift - e.window[0]) / (e.window[1] - e.window[0]))));
}
