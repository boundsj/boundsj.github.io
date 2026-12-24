import spec from '../../assets/spec/nano.json';

/**
 * The copper wiring above the transistors and the canyon we cut through it, derived from
 * assets/spec/nano.json. Lengths are nanometres; heights start at the base of the fins. M0 to M9
 * mostly follow published cross-sections of a related process, everything above M9 is illustrative.
 */
export type Axis = 'x' | 'z';

/** A rectangular opening, centre and half-size. */
export interface Opening { x: number; z: number; hx: number; hz: number }

export interface Metal {
  /** 0 for M0, the layer next to the transistors */
  index: number;
  /** the direction its wires run: x is along the fins, z along the gates */
  axis: Axis;
  z0: number;
  t: number;
  w: number;
  pitch: number;
  /** wire centres sit at (k + phase) x pitch */
  phase: number;
  /** the vertical plugs from this layer up to the next */
  via: { z0: number; t: number; w: number };
  /** where the canyon cuts this layer off */
  open: Opening;
  /** level of the insulator on the terrace, with the wires standing proud of it */
  floor: number;
}

interface Row { n: string; dir?: string; z0: number; t: number; w?: number; w_top?: number; w_bot?: number; power_rail_w?: number; pitch?: number; diameter?: number }
const ROWS = spec.layers as Row[];
const row = (name: string): Row => ROWS.find((r) => r.n === name || r.n.startsWith(name + ' '))!;

/** The transistor layer. */
export const DEVICE = {
  finPitch: spec.fin.pitch_Y.use,
  finWidth: spec.fin.width,
  finHeight: spec.fin.height_above_oxide,
  gatePitch: spec.gate.pitch_X,
  gateLength: spec.gate.length_X,
  gateTop: spec.gate.top_Z,
  spacer: spec.gate.side_spacer_each_side,
  contactWidth: spec.source_drain.contact_width_X,
  contactTop: spec.source_drain.contact_top_Z,
  trench: spec.substrate.trench_depth_between_paired_fins,
  trenchWide: spec.substrate.trench_depth_between_device_groups,
  cellHeight: spec.standard_cell.height_Y.use,
  railWidth: row('M0').power_rail_w!,
  lattice: 0.5431,
} as const;

/**
 * The device layer is placed so that the canyon's axis runs down through one gate (x = 0) where it
 * crosses one fin (z = 0). The centre line of that fin's cell is then here.
 */
export const CELL_Z = -(DEVICE.cellHeight / 4 - DEVICE.finPitch / 2);

/** Each terrace is as wide as this many of its own wires, so every scale shows the same amount. */
const TERRACE = 3;
/** The two thick power layers would otherwise push the rim out of sight. */
const TERRACE_THICK = 1.5;
const FLOOR = 0.42;

/** The floor of the canyon: a whole logic cell and parts of its neighbours, cut between two M0 wires. */
const PIT: Opening = { x: 0, z: 7.5, hx: 120, hz: 156 };
/** Where the terraces above it start from. */
const FOOT = 125;

function buildMetals(): Metal[] {
  const out: Metal[] = [];
  let half = FOOT;
  for (let index = 0; index < 16; index++) {
    const m = row('M' + index), v = ROWS.find((r) => r.n === 'V' + index) ?? row('passivation');
    const pitch = m.pitch!, below = out[index - 1];
    let open = PIT, phase = 0;
    if (below) {
      half += below.pitch * (below.pitch > 1000 ? TERRACE_THICK : TERRACE);
      // Cut between two wires, never along one. M1 and M3 have to line up with the contacts.
      const aligned = index === 1 || index === 3;
      const step = aligned ? pitch : pitch / 2;
      const n = Math.round(half / step);
      half = n * step;
      phase = aligned || n % 2 === 0 ? 0.5 : 0;
      open = { x: 0, z: 0, hx: half, hz: half };
    } else phase = CELL_Z / pitch;
    out.push({
      index, axis: m.dir === 'X' ? 'x' : 'z', z0: m.z0, t: m.t, w: m.w_top ?? m.w!, pitch, phase,
      via: { z0: v.z0, t: v.t, w: v.w_bot ?? 1000 }, open, floor: m.z0 + m.t * FLOOR,
    });
  }
  return out;
}
export const METALS = buildMetals();

const pad = row('hybrid bond pad');
const last = METALS[15]!;
const rim = Math.round((last.open.hx + last.pitch * TERRACE_THICK) / (pad.pitch! / 2)) * (pad.pitch! / 2);

/** The top of the stack: insulator with flush round pads that bond to the interposer. */
export const PADS = {
  z0: pad.z0, top: pad.z0 + pad.t, t: pad.t, diameter: pad.diameter!, pitch: pad.pitch!,
  phase: (rim / pad.pitch!) % 1 === 0 ? 0.5 : 0,
  open: { x: 0, z: 0, hx: rim, hz: rim } as Opening,
  passivation: row('passivation').z0,
};

/**
 * Where the drawing of the wiring ends and that of the die begins, micrometres from the micro origin.
 * The die stage cuts a square of this half-size into its surface, which here lies at height y.
 */
export const RIM = { half: 45, y: 6.2 } as const;

/** 0..1, how far the surface of the die has opened above the wiring for somebody of this size in metres. */
export function opened(size: number): number {
  const t = Math.min(1, Math.max(0, (6.8e-5 - size) / 2.6e-5));
  return t * t * (3 - 2 * t);
}

/** The insulator goes on from the last terrace to here, then slopes down to the surface of the die. */
export const PLATE = 38_000;

/**
 * One corner of the transistor layer is cut away down to the bulk silicon, so that a gate and the
 * fins under it show their cross-section: the plane x = 0 through the middle of a gate, and the
 * plane z = z0 between two fins.
 */
export const NOTCH = { x0: 0, x1: PIT.x + PIT.hx, z0: DEVICE.finPitch / 2, z1: PIT.z + PIT.hz, floor: -70 } as const;

/** Centre lines of the fins, front to back: one pair of the cell in front, then the two pairs of ours. */
export const FINS = [119, 91, DEVICE.finPitch, 0, 2 * CELL_Z, 2 * CELL_Z - DEVICE.finPitch] as const;

/** What lies between silicon and gate, from the fin outwards, nanometres. */
export const SHELLS = { oxide: 1, highK: 1.8, workFunction: 3.4 } as const;

/**
 * The fin whose cut end resolves into atoms: the middle of the face it shows, how deep the crystal is
 * drawn, and how far the atoms go on outside it, through the oxide and the high-k layer.
 */
export const LATTICE = {
  x: 0, y: DEVICE.finHeight / 2, z: DEVICE.finPitch, depth: 3 * DEVICE.lattice, shell: SHELLS.oxide + SHELLS.highK,
} as const;
