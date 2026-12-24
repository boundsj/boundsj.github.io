import type { FrameId } from '../core/frames';
import floorplan from './floorplan.json';
import solids from './solids.json';
import { CELL_Z, DEVICE, LATTICE, METALS } from './wiring';

export type Vec3 = [number, number, number];

/**
 * A point you can open in free flight. The id is also the key of its long-form entry in
 * data/components.ts. Every line restates docs/hardware-spec.md, which also says how sure each of
 * them is.
 */
export interface HotspotDef {
  id: string;
  title: string;
  line: string;
  frame: FrameId;
  /** frame units. Things that exist several times list every copy; the marker uses the best placed one. */
  at: Vec3[];
  /** traveller sizes in metres at which it can be seen, [smallest, largest] */
  sizes: [number, number];
  /** GLB node it travels with when the machine opens (data/explode.ts) */
  node?: string;
}

/** World millimetres to macro units, and millimetres from SOC_ORIGIN to die units. */
const mm = (x: number, y: number, z: number): Vec3 => [x / 10, y / 10, z / 10];
const mid = (r: number[]): number => (r[0] + r[1]) / 2;

/** The roof centre of every block of the given kinds, die units. */
const roofs = solids.die.roof as Record<string, number>;
const blocks = (...kinds: string[]): Vec3[] => floorplan.blocks
  .filter((b) => kinds.includes(b.kind))
  .map((b) => [mid(b.x) * 10, (solids.die.ground + roofs[b.kind]) * 10, mid(b.z) * 10]);

/** Nanometres from the foot of the transistors to micro and to nano units. */
const micro = (x: number, y: number, z: number): Vec3 => [x / 1000, y / 1000, z / 1000];
const nano = (x: number, y: number, z: number): Vec3 => [x / 10, y / 10, z / 10];
const metal = (i: number) => METALS[i]!;
const crown = (i: number): number => metal(i).z0 + metal(i).t;
const beside = metal(15).open.hz + 1900;

/** The end of the wall that a memory package turns to the gap between it and its neighbour. */
const wall = ({ x, z }: { x: number[]; z: number[] }): Vec3 => {
  const near = ([a, b]: number[]): number => (Math.abs(a) < Math.abs(b) ? a : b);
  return [near(x), 0.5, near(z) + 1.5 * Math.sign(near(z))];
};

const OUTSIDE: [number, number] = [2e-3, 0.45];
const INSIDE: [number, number] = [8e-4, 0.12];
const BOARD: [number, number] = [4e-4, 0.05];
const PACKAGE: [number, number] = [3e-4, 0.02];
const DIE: [number, number] = [2.5e-5, 4e-3];

export const HOTSPOTS: HotspotDef[] = [
  // The outside
  { id: 'enclosure', title: 'Enclosure', line: '19.7 cm square, 9.5 cm tall, hollowed out of one piece of aluminium. Everything goes in from below.', frame: 'macro', at: [mm(-58, 95, 52)], sizes: [0.03, 0.45], node: 'housing' },
  { id: 'status_light', title: 'Status light', line: 'A lit spot 2.9 mm across. There is no visible hole.', frame: 'macro', at: [mm(65.25, 24.24, 98.4)], sizes: OUTSIDE, node: 'status_led' },
  { id: 'front_usb_c', title: 'USB-C', line: 'Two ports, up to 10 Gb/s. On the M5 Max model these are not Thunderbolt.', frame: 'macro', at: [mm(-65.19, 24.24, 98.4), mm(-50.62, 24.24, 98.5)], sizes: OUTSIDE, node: 'io_front_usb' },
  { id: 'sd_slot', title: 'SD card slot', line: 'SDXC cards at UHS-II speed. The reader is a separate chip on PCIe.', frame: 'macro', at: [mm(-24.06, 24.24, 98.5)], sizes: OUTSIDE, node: 'io_sd' },
  { id: 'thunderbolt', title: 'Thunderbolt 5', line: 'Four ports, up to 120 Gb/s. Each has its own controller on the chip.', frame: 'macro', at: [66.84, 57.3, 47.77, 38.24].map((x) => mm(x, 24.24, -98.4)), sizes: OUTSIDE, node: 'io_thunderbolt' },
  { id: 'ethernet', title: '10Gb Ethernet', line: 'Also runs at 1, 2.5 and 5 Gb/s.', frame: 'macro', at: [mm(23.91, 24.24, -98.5)], sizes: OUTSIDE, node: 'io_ethernet' },
  { id: 'power_inlet', title: 'Power inlet', line: 'Mains comes straight in. The power supply is inside the machine.', frame: 'macro', at: [mm(0, 24.24, -98.5)], sizes: OUTSIDE, node: 'io_power_inlet' },
  { id: 'usb_a', title: 'USB-A', line: 'Two ports, up to 5 Gb/s.', frame: 'macro', at: [mm(-20.64, 24.24, -98.5), mm(-32.99, 24.24, -98.5)], sizes: OUTSIDE, node: 'io_combo' },
  { id: 'hdmi', title: 'HDMI', line: 'HDMI 2.1. Up to 5K at 60 Hz on this model.', frame: 'macro', at: [mm(-49.94, 24.24, -98.5)], sizes: OUTSIDE, node: 'io_combo' },
  { id: 'headphone', title: 'Headphone jack', line: '3.5 mm, with support for high-impedance headphones.', frame: 'macro', at: [mm(-66.27, 24.24, -98.3)], sizes: OUTSIDE, node: 'io_combo' },
  { id: 'power_button', title: 'Power button', line: '9 mm across, flush with the curve of the corner.', frame: 'macro', at: [mm(-79.7, 24.24, -96)], sizes: OUTSIDE, node: 'power_button' },
  { id: 'rear_grille', title: 'Rear grille', line: '2,625 holes, each 1.47 mm wide. Warm air leaves here.', frame: 'macro', at: [mm(0, 66.27, -98.5), mm(-26.6, 66.27, -98.5), mm(53.2, 66.27, -98.5)], sizes: [5e-4, 0.45], node: 'housing' },
  { id: 'intake', title: 'Intake ring', line: '2,016 holes around the foot, in 8 rings. Cool air enters here.', frame: 'macro', at: [mm(59, 4.5, 59), mm(-59, 4.5, 59), mm(59, 4.5, -59), mm(-59, 4.5, -59)], sizes: [5e-4, 0.3], node: 'base' },

  // Cooling
  { id: 'fins', title: 'Fin stack', line: 'About 90 aluminium plates, roughly 1.9 mm apart.', frame: 'macro', at: [mm(-26.74, 66.3, -86), mm(26.74, 66.3, -86), mm(-26.74, 66.3, -20.5), mm(26.74, 66.3, -20.5), mm(-25.9, 66.1, -66.5), mm(25.9, 66.1, -66.5)], sizes: [3e-4, 0.12], node: 'fins' },
  { id: 'blower', title: 'Blower', line: 'One of two, side by side. Air goes in through the top and the bottom.', frame: 'macro', at: [mm(-48.5, 84.3, 66), mm(48.5, 84.3, 66)], sizes: INSIDE, node: 'fan_housing' },
  { id: 'impeller', title: 'Impeller', line: 'About 54 mm across. Runs at about 1,000 to 3,625 rpm.', frame: 'macro', at: [mm(-48.5, 81.4, 37), mm(48.5, 81.4, 37), mm(-50.4, 73, 9.7), mm(50.4, 73, 9.7)], sizes: INSIDE, node: 'impeller_l' },
  { id: 'copper_block', title: 'Copper contact block', line: 'The face that presses on the chip and takes its heat.', frame: 'macro', at: [mm(0, 40.3, 0.5)], sizes: INSIDE, node: 'heatsink' },
  { id: 'heat_pipes', title: 'Heat pipes', line: 'Sealed tubes with a little water in them. It boils at one end and condenses at the other, over and over.', frame: 'macro', at: [mm(5.5, 47.1, 6), mm(-5.5, 47.1, 6)], sizes: INSIDE, node: 'heatsink' },

  // Power
  { id: 'psu', title: 'Power supply', line: 'Up to 480 W, on a round board about 154 mm across.', frame: 'macro', at: [mm(-26, 11.6, 5)], sizes: INSIDE, node: 'psu' },
  { id: 'psu_choke', title: 'Common-mode choke', line: 'Copper wound on a ring. It stops electrical noise from passing.', frame: 'macro', at: [mm(-41, 27.1, -34)], sizes: INSIDE, node: 'psu' },
  { id: 'psu_capacitors', title: 'High-voltage capacitors', line: 'Two, lying on their sides. They carry the supply between mains peaks.', frame: 'macro', at: [mm(0, 27.6, -20.8), mm(0, 27.6, 26.5)], sizes: INSIDE, node: 'psu' },
  { id: 'psu_transformer', title: 'Main transformer', line: 'Turns high voltage into low and keeps the mains isolated from the rest.', frame: 'macro', at: [mm(37.5, 29.6, 1.8)], sizes: INSIDE, node: 'psu' },
  { id: 'psu_inductors', title: 'Input inductors', line: 'Two coils that smooth the current drawn from the wall.', frame: 'macro', at: [mm(-55, 28.1, 17), mm(-26, 29.6, 45.5)], sizes: INSIDE, node: 'psu' },
  { id: 'psu_output', title: 'Low-voltage output', line: 'About 12 V leaves here, at up to 39.67 A. That’s three times the current of a kettle.', frame: 'macro', at: [mm(38.3, 23.1, 32)], sizes: INSIDE, node: 'psu' },
  { id: 'bus_bar', title: 'Bus bar', line: 'Metal blades that carry 12 V up to the logic board.', frame: 'macro', at: [mm(36, 35.6, 70.9)], sizes: INSIDE, node: 'busbar' },
  { id: 'speaker', title: 'Speaker', line: 'One driver, facing down.', frame: 'macro', at: [mm(-69.5, 29.7, -57)], sizes: INSIDE, node: 'speaker' },
  { id: 'antennas', title: 'Antennas', line: 'Three, for Wi-Fi 7, Bluetooth 6 and Thread.', frame: 'macro', at: [mm(-88.9, 15.4, -44.3), mm(88.9, 15.4, -44.3), mm(44.5, 15.4, 88.9)], sizes: INSIDE, node: 'antennas' },

  // Logic board
  { id: 'logic_board', title: 'Logic board', line: 'About 171 by 152 mm. The chip is on its upper side.', frame: 'macro', at: [mm(-77, 37.6, 2)], sizes: [2e-3, 0.12], node: 'pcb' },
  { id: 'voltage_regulators', title: 'Voltage regulators', line: 'Shielded rooms where 12 V is stepped down for the chip.', frame: 'macro', at: [mm(46.1, 39.8, 0.6), mm(-46.9, 39.8, 0.5)], sizes: BOARD, node: 'can_frames' },
  { id: 'ethernet_controller', title: 'Ethernet controller', line: 'Realtek 8127, on one lane of PCIe Gen 4.', frame: 'macro', at: [mm(21.7, 38.4, -63.7)], sizes: BOARD, node: 'parts_top' },
  { id: 'ssd_module', title: 'SSD module', line: '1 TB of flash. Its controller is inside the main chip.', frame: 'macro', at: [mm(67.4, 33.5, 59)], sizes: BOARD, node: 'ssd_module' },
  { id: 'ssd_empty', title: 'Empty SSD slot', line: 'A 1 TB machine has one module, so this connector is unused.', frame: 'macro', at: [mm(-51, 32.6, 59)], sizes: BOARD, node: 'ssd_connectors' },
  { id: 'battery', title: 'Clock battery', line: 'A BR1632A coin cell under a metal cover.', frame: 'macro', at: [mm(-67.4, 30.9, -46.7)], sizes: BOARD, node: 'battery' },

  // The package
  { id: 'lid', title: 'Metal lid', line: 'About 38 by 59 mm. It covers both dies and all four memory packages.', frame: 'board', at: [[0, 1.72, 14]], sizes: [1e-3, 0.05], node: 'lid' },
  { id: 'memory', title: 'Unified memory', line: 'One of four packages. This machine has 64 GB, at up to 614 GB/s.', frame: 'board', at: floorplan.dram.flatMap((d) => [[mid(d.x), 0.92, mid(d.z)], wall(d)]), sizes: PACKAGE },
  { id: 'gpu_die', title: 'GPU die', line: 'About 300 mm². Graphics cores, system cache and the memory interface.', frame: 'board', at: [[mid(floorplan.dies.gpu.x), 0.92, 0]], sizes: [2e-3, 0.03] },
  { id: 'cpu_die', title: 'CPU die', line: 'About 168 mm². CPU cores, Neural Engine and the ports.', frame: 'board', at: [[mid(floorplan.dies.cpu.x), 0.92, 0]], sizes: [2e-3, 0.03] },
  { id: 'interposer', title: 'Interposer', line: 'Silicon under both dies. They are bonded to it copper to copper, without solder.', frame: 'board', at: [[floorplan.interposer.x[1], 0.06, 0], [floorplan.interposer.x[0], 0.06, 0]], sizes: [1e-4, 6e-3] },

  // Circuitry, one entry per kind of block
  { id: 'super_core', title: 'Super core', line: 'One of six, with 192 KB of instruction cache and 128 KB of data cache.', frame: 'die', at: blocks('cpuSuper'), sizes: DIE },
  { id: 'performance_core', title: 'Performance core', line: 'One of twelve, in two groups of six. Smaller than a Super core, and there are twice as many.', frame: 'die', at: blocks('cpuPerf'), sizes: DIE },
  { id: 'l2_cache', title: 'Level 2 cache', line: '16 MB shared by the Super cores, 8 MB for each group of Performance cores.', frame: 'die', at: blocks('l2'), sizes: DIE },
  { id: 'matrix_unit', title: 'Matrix unit', line: 'One per CPU cluster, for SME2 instructions.', frame: 'die', at: blocks('sme'), sizes: DIE },
  { id: 'neural_engine', title: 'Neural Engine', line: '16 cores, in eight pairs. Among other things, it can follow a face through a film.', frame: 'die', at: blocks('ane'), sizes: DIE },
  { id: 'image_processor', title: 'Image signal processor', line: 'Turns the raw signal of a camera into a finished picture.', frame: 'die', at: blocks('isp'), sizes: DIE },
  { id: 'display_engine', title: 'Display engine', line: 'Reads each finished picture out of memory and sends it to a screen. There are five.', frame: 'die', at: blocks('display'), sizes: DIE },
  { id: 'thunderbolt_controller', title: 'Thunderbolt controller', line: 'One of four, one for each port, on the edge farthest from the GPU die.', frame: 'die', at: blocks('tb'), sizes: DIE },
  { id: 'pcie', title: 'PCI Express', line: 'The road to the Ethernet chip and the card reader.', frame: 'die', at: blocks('io'), sizes: DIE },
  { id: 'ssd_controller', title: 'SSD controller', line: 'Runs the SSD from in here. In most computers this part sits on the SSD itself.', frame: 'die', at: blocks('ssd'), sizes: DIE },
  { id: 'secure_enclave', title: 'Secure Enclave', line: 'Guards the keys that lock everything on the SSD.', frame: 'die', at: blocks('sep'), sizes: DIE },
  { id: 'always_on', title: 'Always-on processor', line: 'A small processor made to keep watch while the rest of the chip sleeps.', frame: 'die', at: blocks('dsp'), sizes: DIE },
  { id: 'unidentified_block', title: 'Unidentified block', line: 'Four matching quarters. Nobody outside Apple seems to know what they do.', frame: 'die', at: blocks('unknown'), sizes: DIE },
  { id: 'die_link', title: 'Link between the dies', line: 'A strip about 11 mm long, along about 60% of the shared edge.', frame: 'die', at: blocks('d2d'), sizes: DIE },
  { id: 'gpu_core', title: 'GPU core', line: 'One of 40. Each has its own Neural Accelerator.', frame: 'die', at: blocks('gpu'), sizes: DIE },
  { id: 'gpu_cache', title: 'GPU cache', line: 'One of four. It saves the cores around it a trip to memory.', frame: 'die', at: blocks('gpuL2'), sizes: DIE },
  { id: 'gpu_front_end', title: 'GPU front end and fabric', line: 'The middle of the GPU. Work arrives here and is dealt out to the cores around it.', frame: 'die', at: blocks('hub'), sizes: DIE },
  { id: 'system_cache', title: 'System level cache', line: 'One of 16 slices, 48 MB in all. The last stop before memory.', frame: 'die', at: blocks('slc'), sizes: DIE },
  { id: 'memory_interface', title: 'Memory interface', line: '512 bits wide, along two edges of the GPU die.', frame: 'die', at: blocks('ddr'), sizes: DIE },
  { id: 'media_engine', title: 'Media engine', line: 'One video decoder, two encoders and two ProRes engines.', frame: 'die', at: blocks('media'), sizes: DIE },
  { id: 'second_die_link', title: 'Second die-to-die interface', line: 'Connected to nothing here. An M5 Ultra is two of these chips, joined together.', frame: 'die', at: blocks('d2dUltra'), sizes: DIE },

  // Wiring and transistors
  { id: 'power_wires', title: 'Power wires', line: 'The widest wires on the chip. They bring the power in.', frame: 'micro', at: [-beside, beside].map((z) => micro(-metal(15).pitch / 2, crown(15), z)), sizes: [1.5e-6, 2.5e-5] },
  { id: 'metal_layers', title: 'Metal layers', line: 'Copper wires. Each layer runs at right angles to the one below.', frame: 'micro', at: [-1, 1].map((side) => micro(side * (metal(9).open.hx + 200), crown(9), 0)), sizes: [2e-7, 6e-6] },
  { id: 'lowest_wires', title: 'Lowest wires', line: 'About 26 nm from wire to wire, and about 15 nm wide.', frame: 'nano', at: [-150, 60].map((x) => nano(x, crown(0), CELL_Z)), sizes: [2e-8, 4e-7] },
  { id: 'via', title: 'Via', line: 'A plug of metal that carries the signal down to the gate.', frame: 'nano', at: [nano(0, 98, CELL_Z)], sizes: [1.5e-8, 2.5e-7] },
  { id: 'transistor', title: 'Transistor', line: 'Current runs from contact to contact, if the gate between them allows it.', frame: 'nano', at: [nano(-1.5 * DEVICE.gatePitch, DEVICE.contactTop, 6)], sizes: [1.5e-8, 2.5e-7] },
  { id: 'gate', title: 'Gate', line: '48 nm from one to the next. It wraps three sides of every fin.', frame: 'nano', at: [nano(0, DEVICE.gateTop, 4)], sizes: [6e-9, 2.5e-7] },
  { id: 'fin', title: 'Fin', line: 'About 7 nm wide and 55 to 60 nm tall. The current runs along it.', frame: 'nano', at: [nano(24, DEVICE.finHeight, 0)], sizes: [6e-9, 2.5e-7] },
  { id: 'silicon_lattice', title: 'Silicon crystal', line: 'The pattern repeats every 0.543 nm, about 13 times across the fin.', frame: 'nano', at: [8, DEVICE.finHeight / 2 - 5.5].map((up) => nano(LATTICE.x, LATTICE.y + up, LATTICE.z)), sizes: [5e-10, 1.2e-8] },
];
