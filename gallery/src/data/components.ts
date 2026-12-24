import type { ComponentEntry } from '../ui/model';

/**
 * The words behind the hotspots. Everything here comes from docs/hardware-spec.md and
 * assets/spec/*.json; docs/fact-check.md lists the sums and the few textbook statements.
 *
 * Each fact is written with the way we know it. Where evidence is mixed, the weakest counts.
 *   apple      stated by Apple
 *   measured   read or timed on the reference machine, or counted or scaled in a photograph
 *   teardown   reported by someone who opened the machine or the chip
 *   estimate   inferred, or worked out from other figures
 *   published  a standard, a review or a reference work, named in the text itself
 */
type Fact = ComponentEntry['facts'][number];
type Words = Omit<ComponentEntry, 'id'>;

/** Keep a number on one line with its unit, and a product in one piece. */
const tie = (s: string): string => s
  .replace(/(?<=\d) (?=[×÷=]|[A-Za-zµ]{1,4}\b)|(?<=[×÷=]) (?=\d)/g, '\u00a0')
  .replace(/(?<=\d)-(?=[a-z])/g, '\u2011');

const by = (basis?: Fact['basis']) => (label: string, value: string): Fact => ({ label, value: tie(value), basis });
const apple = by('Apple');
const measured = by('measured');
const teardown = by('teardown');
const estimate = by('estimate');
const published = by();

const WORDS = {
  // ---- outside ----
  enclosure: {
    title: 'Enclosure',
    summary: 'One piece of aluminium, hollowed out and open underneath, so everything inside goes in from below.',
    facts: [
      apple('Size', '19.7 × 19.7 × 9.5 cm'),
      apple('Weight', '2.7 kg, with everything inside'),
      apple('Metal', '100% recycled aluminium'),
      measured('Corners', 'Each curve begins about 40 mm from the corner'),
    ],
  },
  'rear-grille': {
    title: 'Rear grille',
    summary: 'Warm air leaves through these holes, set in staggered rows that pack tighter than a square grid.',
    facts: [
      measured('Holes', '2,625, in 29 rows that alternate 91 and 90'),
      measured('Each hole', '1.47 mm wide, with centres 1.90 mm apart'),
      estimate('Open area', 'About 54%; a square grid with the same spacing gives 47%'),
      measured('Extent', 'About 171 × 48 mm, wrapping on to the corners'),
    ],
    note: 'We counted them in a photograph. Twice.',
  },
  'intake-ring': {
    title: 'Air intake',
    summary: 'Cool air enters all the way round the foot, through rings of small holes in a band that slopes up from the desk.',
    facts: [
      measured('Holes', '2,016, in 8 rings of 252'),
      measured('Slope', 'About 33 degrees'),
      measured('Each hole', 'About 1.45 mm across'),
      estimate('Open area', 'About 33 cm², against 45 cm² at the rear grille'),
    ],
  },
  foot: {
    title: 'Foot',
    summary: 'The plastic ring that the machine stands on; it hides the four screws that hold the bottom cover.',
    facts: [
      measured('Ring', '153 mm across, 139 mm inside'),
      measured('Body', 'Starts 8.5 mm above the desk, with the air intake below'),
      apple('Screws', 'Four, Torx Plus'),
    ],
  },
  'usb-c-front': {
    title: 'Front USB-C',
    summary: 'Two ports shaped like the four at the back, but on this model they are not Thunderbolt.',
    facts: [
      apple('Speed', 'Up to 10 Gb/s; the rear ports reach 120'),
      measured('Opening', '8.4 × 2.6 mm, standing upright'),
      measured('Height', '24.2 mm above the desk, level with every other port'),
    ],
  },
  'sd-slot': {
    title: 'SD card slot',
    summary: 'Takes the memory cards used in cameras; a reader chip passes what is on them to the M5 Max.',
    facts: [
      apple('Cards', 'SDXC, UHS-II'),
      measured('Reader chip', 'Genesys Logic, on PCI Express'),
      measured('Slot', '26.6 × 2.5 mm'),
    ],
  },
  'status-light': {
    title: 'Status light',
    summary: 'A small white light that shows the machine is on, with no hole to be seen when it is off.',
    facts: [
      measured('Lit spot', '2.9 mm across'),
      measured('Height', '24.2 mm above the desk, level with the ports'),
    ],
  },
  'thunderbolt-5': {
    title: 'Thunderbolt 5',
    summary: 'Carries display signals, USB and PCI Express data together through a single cable.',
    facts: [
      apple('Ports', 'Four, each with its own controller on the chip'),
      apple('Top speed', 'Up to 120 Gb/s'),
      published('Normal mode', '80 Gb/s each way, by the Thunderbolt standard'),
      apple('Displays', 'Up to four, each 6K at 60 Hz or 4K at 165 Hz'),
      teardown('Power out', '15 W from each port'),
    ],
    note: 'To reach 120, the link borrows one of the two lanes that lead back, so the way back drops from 80 to 40.',
  },
  ethernet: {
    title: 'Ethernet',
    summary: 'A wired network port that runs at up to 10 gigabits a second and steps down to match slower networks.',
    facts: [
      apple('Speeds', '10, 5, 2.5 or 1 Gb/s'),
      estimate('In bytes', '1.25 GB/s at most, about an eighth of the SSD’s speed'),
      measured('Controller', 'A separate chip, the Realtek 8127'),
    ],
  },
  'power-inlet': {
    title: 'Power inlet',
    summary: 'Mains electricity enters here and passes through a filter in a metal can on its way to the power supply.',
    facts: [
      measured('Socket', 'Three pins in a cloverleaf, 21.8 × 16.7 mm'),
      apple('Wall power', '7 W idle and 200 W at most, with the 32-core GPU'),
      apple('Rating', '480 W, continuous'),
    ],
  },
  'usb-a': {
    title: 'USB-A',
    summary: 'Two of the older, larger USB sockets, for the keyboards, drives and cables that still use them.',
    facts: [
      apple('Speed', 'Up to 5 Gb/s'),
      measured('Opening', '12.75 × 5.2 mm, standing upright'),
      teardown('Shares a board with', 'HDMI and the headphone jack'),
    ],
  },
  hdmi: {
    title: 'HDMI',
    summary: 'Sends picture and sound to a television or monitor, and adds a fifth display to the four that Thunderbolt can run.',
    facts: [
      apple('Version', 'HDMI 2.1'),
      apple('Limit', '5K at 60 Hz on this model'),
      apple('2025 model', '8K at 60 Hz, or 4K at 240 Hz'),
    ],
    note: 'Odd, but true: on paper this port does less than the one it replaced.',
  },
  'headphone-jack': {
    title: 'Headphone jack',
    summary: 'An analogue sound output that also suits high-impedance headphones, which need a higher voltage than most.',
    facts: [
      apple('Plug', '3.5 mm'),
      measured('Opening', '4.0 mm across'),
      teardown('Shares a board with', 'USB-A and HDMI'),
    ],
  },
  'power-button': {
    title: 'Power button',
    summary: 'Turns the Mac on: a round button, flush with the metal, where the back curves into the corner.',
    facts: [
      measured('Size', '9 mm across'),
      measured('Tilt', 'About 20 degrees, following the curve'),
      measured('Height', '24.2 mm above the desk, level with the ports'),
    ],
  },

  // ---- power, frame and small parts ----
  'power-supply': {
    title: 'Power supply',
    summary: 'Turns mains electricity into a single 12-volt supply, on a round board that sits low in the case, directly above the foot.',
    facts: [
      teardown('Output', '12.1 V, up to 39.67 A'),
      apple('Rating', '480 W, the same for M5 Max and M5 Ultra'),
      apple('Wall power', '200 W at most, with the 32-core GPU'),
      estimate('Size', 'About 154 mm across and 21 mm tall'),
      teardown('Maker', 'Lite-On'),
    ],
  },
  'common-mode-choke': {
    title: 'Common-mode choke',
    summary: 'Copper wound on a ring, which lets the mains current through but blocks electrical noise.',
    facts: [
      teardown('Looks like', 'A copper ring in a black frame'),
      estimate('Size', 'About 28 × 25 × 16 mm'),
    ],
  },
  'pfc-inductor': {
    title: 'PFC inductors',
    summary: 'Two coils that shape the current drawn from the wall to follow the mains voltage, a job called power factor correction.',
    facts: [
      teardown('Wound with', 'Litz wire, many thin strands twisted together'),
      estimate('Size', 'About 32 × 25 × 17 mm and 31 × 22 × 18 mm'),
    ],
  },
  'high-voltage-capacitors': {
    title: 'High-voltage capacitors',
    summary: 'Two cans that store charge, to keep power flowing each time the mains voltage swings through zero.',
    facts: [
      estimate('Size', 'About 16 mm across, 41 and 45 mm long'),
      estimate('Laid flat', 'Upright, they would be about twice as tall as the supply'),
    ],
  },
  transformer: {
    title: 'Transformer',
    summary: 'Passes power from one coil to another by magnetism, so no wire joins the mains side to the 12-volt side.',
    facts: [
      teardown('Circuit', 'LLC, a resonant converter'),
      teardown('Output', '12.1 V'),
      estimate('Size', 'About 38 × 32 × 18 mm'),
    ],
  },
  'output-capacitors': {
    title: 'Output capacitors',
    summary: 'Small cans that smooth out the last ripple before the 12 volts leaves the supply.',
    facts: [
      measured('Count', '10'),
      teardown('Output', '12.1 V, up to 39.67 A'),
      teardown('Beside them', 'Two heat sink blocks over the output rectifiers'),
    ],
  },
  'bus-bar': {
    title: 'Bus bar',
    summary: 'Metal blades, screwed down at both ends, that carry the whole 12-volt supply up to the logic board.',
    facts: [
      teardown('Carries', 'Up to 39.67 A'),
      estimate('Why so heavy', 'At only 12 V, 480 W means about 40 A'),
      estimate('Made of', 'Metal blades in a black sleeve'),
    ],
  },
  'internal-frame': {
    title: 'Internal frame',
    summary: 'A slotted aluminium ring, screwed into the housing, that holds the power supply on four arms.',
    facts: [
      measured('Size', '177 mm square'),
      apple('Screws', 'Eight, into the housing'),
      estimate('Air', 'Rises through the slots and round the power supply'),
    ],
  },
  speaker: {
    title: 'Speaker',
    summary: 'The built-in speaker: one driver in a black box, facing down.',
    facts: [
      measured('Place', 'Rear left, seen from the front'),
      estimate('Box', 'About 42 × 31 × 15 mm'),
      apple('Behind it', 'The clock battery'),
    ],
  },
  antennas: {
    title: 'Antennas',
    summary: 'Three antennas for Wi-Fi, Bluetooth and Thread, set low along the edges of the case and facing down.',
    facts: [
      apple('Wireless', 'Wi-Fi 7, Bluetooth 6 and Thread'),
      apple('Radio chip', 'Apple N1'),
      estimate('Length', 'About 68 mm each'),
    ],
    note: 'Metal blocks radio waves, so they sit low, next to a rim of plastic in the base.',
  },
  'clock-battery': {
    title: 'Clock battery',
    summary: 'A coin cell that keeps the clock running while the machine is unplugged.',
    facts: [
      apple('Cell', 'BR1632A'),
      published('Size', '16 mm across and 3.2 mm thick, as its type number says'),
      apple('Place', 'Under a metal cover, behind the speaker'),
    ],
  },

  // ---- logic board and storage ----
  'logic-board': {
    title: 'Logic board',
    summary: 'The main circuit board, which all data ports connect to, with the M5 Max on its upper face against the heat sink.',
    facts: [
      measured('Size', 'About 171 × 152 mm, plus two tabs'),
      measured('Upper face', 'The M5 Max and eight shield cans'),
      measured('Underside', 'Two SSD slots and seven shield cans'),
    ],
  },
  'shield-cans': {
    title: 'Shield cans',
    summary: 'Thin metal boxes that keep the electrical noise of the circuits inside from reaching their neighbours.',
    facts: [
      measured('Count', 'Eight on the chip side, seven underneath'),
      estimate('Made of', 'A metal frame with a black film lid'),
      estimate('Height', 'About 2.3 mm'),
    ],
  },
  'voltage-regulators': {
    title: 'Voltage regulators',
    summary: 'Chips that step the 12 volts from the power supply down to the lower voltages the M5 Max runs on.',
    facts: [
      teardown('Behind the M5 Max', 'Two Apple power chips, marked 343S00876 and 343S00877'),
      estimate('Distance to it', 'The thickness of the board, about 1.7 mm'),
      measured('What the cores get', 'About 0.6 V at their slowest, just over 1 V flat out'),
    ],
  },
  'ethernet-controller': {
    title: 'Ethernet controller',
    summary: 'A separate chip that runs the network port and passes its traffic to the M5 Max over PCI Express.',
    facts: [
      measured('Part', 'Realtek 8127'),
      measured('Link', 'One lane of PCI Express 4, at 16 GT/s'),
      teardown('Place', 'Chip side of the board, near the rear edge'),
    ],
  },
  'ssd-module': {
    title: 'SSD module',
    summary: 'A small card of flash memory and power parts, run by a controller that sits inside the M5 Max.',
    facts: [
      measured('In this machine', '1 TB'),
      published('Speed at 1 TB', 'About 10 GB/s, in a review by AppleInsider'),
      apple('Fitted', 'One module up to 2 TB, two above that'),
      apple('To swap it', 'One screw, then a restore from a second Mac'),
      measured('Size', '33 × 34 mm'),
    ],
  },
  'ssd-empty-slot': {
    title: 'Empty SSD slot',
    summary: 'A second connector, filled only in machines with more than 2 TB.',
    facts: [
      apple('Slots', 'Two, under the front corners of the logic board'),
      apple('Fitted at 1 TB', 'One module'),
      estimate('Left empty', 'The slot at the front left, seen from the front'),
    ],
  },

  // ---- cooling ----
  'heat-sink': {
    title: 'Heat sink',
    summary: 'Takes heat from the chip to the fins, and is also the frame that the logic board and the fans are fixed to.',
    facts: [
      measured('Plate', 'About 168 × 164 mm, bolted to the case'),
      teardown('Metals', 'Copper where it meets the chip, aluminium fins'),
      published('M5 Ultra version', 'Copper fins and a copper vapour chamber, says Tom’s Hardware'),
    ],
  },
  fins: {
    title: 'Fins',
    summary: 'Thin plates that spread the heat over a large surface, lined up with the air the fans push between them.',
    facts: [
      measured('Count', 'About 90, one every 1.9 mm'),
      measured('Stack', '170 × 65 × 43 mm'),
      teardown('Metal', 'Aluminium'),
      estimate('Surface', 'About half a square metre, counting both sides'),
    ],
  },
  'heat-pipes': {
    title: 'Heat pipes',
    summary: 'Sealed copper tubes in which a little water boils above the chip, moves to the fins as steam and condenses there, giving up its heat.',
    facts: [
      published('Pump', 'None. The vapour moves by itself, and the copper draws the water back'),
      published('The trick', 'The air is pumped out, so the water boils well below 100 °C'),
      estimate('Size', 'About 10 mm wide and 3 mm thick'),
    ],
  },
  'copper-block': {
    title: 'Copper block',
    summary: 'Presses on the chip’s lid and draws off its heat, in copper because it conducts heat better than aluminium.',
    facts: [
      measured('Size', 'About 36 × 57 mm, nearly as large as the lid'),
      teardown('Between the two', 'Thermal grease in the centre, thermal gel along two edges'),
    ],
  },
  blowers: {
    title: 'Blowers',
    summary: 'Two fans side by side; each draws air in through its top and its bottom and blows it towards the rear, through the fins.',
    facts: [
      published('Speed', 'About 1,000 to 3,625 rpm, from Linux driver data'),
      published('In a demanding game', 'Up to 1,939 rpm, about half of full speed'),
      measured('Inlets', 'About 45 mm across, top and bottom'),
      teardown('Fan unit', 'Nidec, 12 V, 19.2 W'),
    ],
    note: 'Slowed down here, so that you can see the blades.',
  },
  impeller: {
    title: 'Impeller',
    summary: 'The turning part of a blower: a ring of blades that flings air outwards and so draws more in at the middle.',
    facts: [
      measured('Size', 'About 54 mm across, with blades 27 mm tall'),
      published('Speed', 'About 1,000 to 3,625 rpm, from Linux driver data'),
      apple('2022 model', 'A divider partway up, with a different blade pitch on each side'),
    ],
    note: 'Slowed down here, so that you can see the blades.',
  },

  // ---- the package ----
  'm5-max-package': {
    title: 'M5 Max',
    summary: 'Two pieces of silicon and four packages of memory, joined into one part under a metal lid.',
    facts: [
      measured('CPU', '18 cores: 6 Super and 12 Performance'),
      apple('GPU', '40 cores here, 32 in the base version'),
      apple('Memory', '64 GB here, at up to 614 GB/s'),
      teardown('Process', 'TSMC N3P'),
      measured('Size', 'About 38 × 59 mm'),
    ],
  },
  'package-lid': {
    title: 'Package lid',
    summary: 'A metal cover over both dies and all four memory packages, which passes their heat up to the copper block.',
    facts: [
      measured('Size', 'About 38 × 59 mm, long side front to back'),
      measured('Marking', 'An Apple logo about 7 mm tall'),
      teardown('On top', 'Thermal grease in the centre, thermal gel along two edges'),
    ],
  },
  substrate: {
    title: 'Substrate',
    summary: 'A small circuit board that spreads the chip’s very fine connections out to a size the logic board can reach.',
    facts: [
      estimate('Size', 'About 58 × 37 mm'),
      measured('Carries', 'The interposer, four memory packages and a row of 15 capacitors'),
    ],
  },
  interposer: {
    title: 'Interposer',
    summary: 'A slice of silicon beneath both dies, holding the wires that join them.',
    facts: [
      teardown('Joint', 'Copper pads bonded straight to copper pads, with no solder'),
      estimate('Size', 'About 20 × 25 mm'),
    ],
  },
  'memory-package': {
    title: 'Unified memory',
    summary: 'One of four packages that form a single pool, used by the CPU, GPU, Neural Engine and media engine alike.',
    facts: [
      measured('In this machine', '64 GB, made by Samsung'),
      estimate('Each package', '16 GB, a quarter of the total'),
      apple('Speed', 'Up to 614 GB/s, all four together'),
      measured('Wait', 'About 105 to 120 ns from a Super core'),
      measured('Size', 'About 14.4 × 13.4 mm'),
    ],
  },

  // ---- the CPU die ----
  'cpu-die': {
    title: 'CPU die',
    summary: 'The smaller piece of silicon, with the CPU cores, the Neural Engine and the circuits behind the ports.',
    facts: [
      measured('CPU cores', '6 Super and 12 Performance'),
      teardown('Area', 'About 168 mm²'),
      teardown('Outline', '9.3 × 18.0 mm, measured on an M5 Pro'),
      teardown('Also used in', 'M5 Pro'),
      teardown('Process', 'TSMC N3P'),
    ],
  },
  'super-core': {
    title: 'Super core',
    summary: 'Runs a program’s instructions; of the two kinds of CPU core this is the larger, with more fast memory of its own.',
    facts: [
      measured('Count', '6, sharing one 16 MB cache'),
      measured('First cache', '192 KB for instructions, 128 KB for data'),
      teardown('Second cache', '1 MB of its own, which macOS does not report'),
      measured('Wait for data', 'About 0.7 ns from first cache, 105 to 120 ns from memory'),
      measured('Size', 'About 2.2 × 1.5 mm, over twice the area of a Performance core'),
    ],
  },
  'super-l2': {
    title: 'Super core L2 cache',
    summary: 'Fast memory shared by the six Super cores and set between them, with two on one side and four on the other.',
    facts: [
      measured('Size', '16 MB, in two banks'),
      measured('Wait', 'About 2.5 ns for small sets of data, 7 to 11 ns for 2 to 8 MB'),
      measured('Main memory', 'About 105 to 120 ns away'),
      measured('Moves data in', 'Lines of 128 bytes'),
    ],
  },
  'performance-core': {
    title: 'Performance core',
    summary: 'The smaller of the two kinds of CPU core, twelve of them, so that many pieces of work can run side by side.',
    facts: [
      measured('Count', '12, in two groups of 6'),
      measured('First cache', '128 KB for instructions, 64 KB for data'),
      measured('Size', 'About 1.2 × 1.2 mm, less than half the area of a Super core'),
      measured('Efficiency cores', 'None on this chip'),
    ],
    note: 'Earlier Apple chips paired performance cores with efficiency cores. This one pairs them with Super cores.',
  },
  'performance-l2': {
    title: 'Performance core L2 cache',
    summary: 'Each group of six Performance cores has its own block of fast memory, set between its two rows of three.',
    facts: [
      measured('Size', '8 MB for each group'),
      measured('Main memory', 'About 130 to 170 ns away, at background priority'),
      measured('Moves data in', 'Lines of 128 bytes'),
    ],
  },
  'l2-cache': {
    title: 'Level 2 cache',
    summary: 'Fast memory that a whole group of CPU cores shares, set in the middle of the group.',
    facts: [
      measured('Super cores', '16 MB, shared by all six'),
      measured('Performance cores', '8 MB for each group of six'),
      measured('Wait', 'About 2.5 to 11 ns from a Super core'),
      measured('Moves data in', 'Lines of 128 bytes'),
    ],
  },
  'matrix-unit': {
    title: 'Matrix unit',
    summary: 'Multiplies whole blocks of numbers at once, for the group of CPU cores that shares it.',
    facts: [
      measured('Count', 'Three, one beside the L2 cache of each group'),
      measured('Instructions', 'SME2'),
      measured('Size', 'About 1 × 2 mm for the Super cores, 0.6 to 0.7 × 1.4 mm for the others'),
    ],
  },
  'neural-engine': {
    title: 'Neural Engine',
    summary: 'A processor for neural networks, separate from the CPU cores and from the accelerators inside the GPU.',
    facts: [
      measured('Cores', '16, in eight pairs'),
      apple('Used for', 'Following faces and objects in Final Cut Pro, among other things'),
      published('Language models', 'MLX, llama.cpp and Ollama run them on the GPU instead'),
      published('Seen at work', 'Running Apple’s own model on an M3 Max, by Hoxton Macs'),
    ],
  },
  'image-signal-processor': {
    title: 'Image signal processor',
    summary: 'Turns the raw signal from a camera into a finished picture.',
    facts: [
      teardown('Place', 'The CPU die, beside the Super cores'),
      measured('Size', 'About 2.7 × 1.3 mm'),
      teardown('Same die', 'Also used in M5 Pro'),
    ],
    note: 'A Mac Studio has no camera of its own.',
  },
  'display-engine': {
    title: 'Display engine',
    summary: 'Reads each finished picture out of memory and sends it to a display.',
    facts: [
      measured('Controllers', 'Five, as listed by macOS'),
      apple('Displays', 'Up to five: four over Thunderbolt and one over HDMI'),
      estimate('Example', '4K at 120 frames a second means reading about 4 GB/s'),
    ],
  },
  'thunderbolt-controller': {
    title: 'Thunderbolt controller',
    summary: 'One of four blocks that pack display, USB and PCI Express traffic into a cable and unpack what comes back.',
    facts: [
      apple('Count', 'One for each Thunderbolt 5 port'),
      teardown('Place', 'The edge of the CPU die farthest from the GPU die'),
      measured('Size', 'About 1.9 × 1.5 mm, nearly twice the area of a Performance core'),
    ],
  },
  pcie: {
    title: 'PCI Express',
    summary: 'The general-purpose link from the chip to helpers on the logic board, such as the Ethernet controller and the card reader.',
    facts: [
      measured('Uses it', 'Ethernet, Wi-Fi, the card reader and a USB chip'),
      measured('The SSD', 'Has PCI Express links all to itself'),
      teardown('Lanes', '16, in four groups of four'),
    ],
  },
  'ssd-controller': {
    title: 'SSD controller',
    summary: 'Runs the flash chips on the SSD module from inside the M5 Max, so the module needs no main controller of its own.',
    facts: [
      teardown('Die', 'The CPU die'),
      measured('Link', 'PCI Express to the flash, Apple Fabric to the rest of the chip'),
      apple('On the way', 'An AES-256 engine encrypts every write and decrypts every read'),
    ],
  },
  'secure-enclave': {
    title: 'Secure Enclave',
    summary: 'A separate processor that guards the keys used to encrypt what is on the SSD.',
    facts: [
      apple('With the SSD', 'It only sends keys; another engine does the encrypting'),
      apple('FileVault off', 'The drive is encrypted all the same'),
      apple('FileVault on', 'Your password also protects the key'),
    ],
  },
  'always-on-processor': {
    title: 'Always-on processor',
    summary: 'A small processor made to keep watch while the rest of the chip sleeps.',
    facts: [
      teardown('Place', 'The CPU die, beside a group of Performance cores'),
      measured('Size', 'About 2.4 × 1.2 mm'),
    ],
  },
  'unidentified-block': {
    title: 'Unidentified block',
    summary: 'Four matching quarters. Nobody outside Apple seems to know what they do.',
    facts: [
      measured('Place', 'The CPU die, beside a group of Performance cores'),
      measured('Size', 'About 2.0 × 1.0 mm'),
    ],
  },

  // ---- between the dies ----
  'die-to-die-link': {
    title: 'Link between the dies',
    summary: 'The strip along the seam where the two dies talk to each other, through wires in the interposer beneath them.',
    facts: [
      apple('Apple’s name', 'Fusion Architecture, for two dies joined into one chip'),
      measured('Length', 'About 11 mm, or 60% of the edge they share'),
      teardown('Pad spacing', 'Below 10 µm for this kind of joint'),
      estimate('Crossed by', 'Everything the CPU fetches from memory'),
    ],
  },
  'bond-pads': {
    title: 'Bond pads',
    summary: 'Flat copper pads that meet matching pads on the interposer and bond to them directly, with no solder.',
    facts: [
      teardown('Spacing', 'Below 10 µm with this kind of bond'),
      teardown('Solder in M3 Ultra', 'Bumps 25 µm apart'),
    ],
  },

  // ---- the GPU die ----
  'gpu-die': {
    title: 'GPU die',
    summary: 'The larger piece of silicon, with the GPU cores in the middle and the memory interface along two edges.',
    facts: [
      measured('GPU cores', '40, in four groups of 10'),
      teardown('Area', 'About 300 mm²'),
      measured('Outline', 'About 19.6 × 15.3 mm'),
      teardown('Process', 'TSMC N3P'),
    ],
  },
  'gpu-core': {
    title: 'GPU core',
    summary: 'Draws the picture one small tile at a time, and is also where language models usually run on a Mac.',
    facts: [
      apple('Count', '40 here, 32 in the base version'),
      apple('In each core', 'A Neural Accelerator, for multiplying matrices'),
      apple('Dynamic Caching', 'Gives each shader the on-chip memory it needs at that moment'),
      measured('Size', 'About 1.5 × 2.0 mm'),
    ],
  },
  'neural-accelerator': {
    title: 'Neural Accelerator',
    summary: 'Multiplies matrices inside a GPU core, the arithmetic that sets how fast a language model reads your prompt.',
    facts: [
      apple('Count', '40, one in each GPU core'),
      published('Reading a prompt', 'About 3,220 tokens a second with Llama 7B, in the llama.cpp results'),
      apple('Writing the answer', 'Limited by memory speed instead'),
      measured('Not the same as', 'The Neural Engine, which is on the other die'),
    ],
  },
  'gpu-cache': {
    title: 'GPU cache',
    summary: 'Memory inside the GPU, shared by the cores around it, which saves trips to main memory.',
    facts: [
      teardown('Blocks', 'Four, one to each group of 10 cores'),
      measured('Size', 'About 1.7 × 1.9 mm each'),
    ],
  },
  'gpu-front-end': {
    title: 'GPU front end',
    summary: 'The hub of the GPU: it hands out work to the cores around it and passes data between them.',
    facts: [
      teardown('Place', 'The middle of the GPU die, between the four groups of cores'),
      measured('Size', 'About 4.5 × 3.2 mm, the largest block we draw'),
    ],
  },
  'system-level-cache': {
    title: 'System level cache',
    summary: 'The last stop before main memory: a cache for the whole chip, cut into slices beside the memory interface.',
    facts: [
      teardown('Size', '48 MB'),
      measured('Slices', '16, eight along each side of the GPU die'),
      estimate('Each slice', 'About 3 MB'),
    ],
  },
  'memory-interface': {
    title: 'Memory interface',
    summary: 'The circuits that carry every byte to and from memory, along the two edges of the die that face the memory packages.',
    facts: [
      teardown('Width', '512 bits'),
      teardown('Rate', 'LPDDR5X, at 9,600 million transfers a second'),
      estimate('Check', '512 × 9.6 ÷ 8 = 614 GB/s, the figure Apple gives'),
      apple('Base version', '460 GB/s, with the 32-core GPU'),
    ],
  },
  'media-engine': {
    title: 'Media engine',
    summary: 'Fixed hardware that packs and unpacks video, a repetitive job, so that the CPU cores mostly only coordinate.',
    facts: [
      apple('Engines', 'One video decode, two video encode, two ProRes'),
      apple('Also decodes', 'AV1'),
      apple('8K playback', 'Up to 19 streams of ProRes 422, at 30 frames a second'),
      teardown('Place', 'Beside the link to the CPU die'),
    ],
  },
  'second-die-link': {
    title: 'Second die-to-die link',
    summary: 'Another link along the outer edge of the GPU die, connected to nothing in M5 Max.',
    facts: [
      apple('M5 Ultra', 'Two of these chips, joined at over 4.4 TB/s'),
      measured('Length', 'About 18 mm, most of that edge'),
    ],
  },

  // ---- wiring and transistors ----
  'power-wires': {
    title: 'Power wires',
    summary: 'The widest wires on the chip, made thick so that power reaches the transistors with little loss.',
    facts: [
      estimate('Width', 'A few micrometres, hundreds of times the width of a fin'),
      teardown('In a phone chip', 'One every 4.2 µm'),
    ],
  },
  'signal-wires': {
    title: 'Signal wires',
    summary: 'Copper wires that join the transistors into circuits, each layer running at right angles to the one below.',
    facts: [
      teardown('Finest', 'About 15 nm wide, repeating about every 26 nm'),
      measured('Higher up', 'Repeating every 34, then 90, then 130 nm'),
      measured('First ten layers', 'About 0.9 µm tall, all together'),
      published('For comparison', 'Over 38 km in IBM’s Telum II, a chip of 600 mm²'),
    ],
    note: 'In a real chip the space between the wires is filled with a kind of glass. We left it out, so that you can fly through.',
  },
  via: {
    title: 'Via',
    summary: 'A small upright plug of metal that joins a wire on one layer to a wire on the next.',
    facts: [
      measured('Lowest ones', 'About 18 nm wide and 18 to 29 nm tall'),
      published('For comparison', '165 billion in IBM’s Telum II, a chip of 600 mm²'),
    ],
  },
  transistor: {
    title: 'Transistor',
    summary: 'A switch: a strip of metal called the gate lies across thin fins of silicon, and lets current through them or stops it.',
    facts: [
      teardown('Spacing', '48 nm from one gate to the next'),
      estimate('For scale', 'About 1,450 gates across a hair 70 µm wide'),
      teardown('Process', 'TSMC N3P'),
    ],
  },
  fin: {
    title: 'Fin',
    summary: 'An upright blade of silicon that carries the current, with the gate wrapped round three of its sides.',
    facts: [
      estimate('Width', 'About 7 nm'),
      measured('Height', '55 to 60 nm'),
      measured('Spacing', 'Just under 30 nm from one to the next'),
      estimate('For scale', 'As wide as three or four DNA molecules side by side'),
    ],
  },
  gate: {
    title: 'Gate',
    summary: 'A strip of metal draped over the fins, which switches the current in them on and off.',
    facts: [
      teardown('Spacing', '48 nm from one to the next'),
      published('Length', '12 to 14 nm in the first of TSMC’s 3-nanometre processes'),
      estimate('For scale', 'A red blood cell spans about 150 of them'),
    ],
  },
  'silicon-lattice': {
    title: 'Silicon crystal',
    summary: 'The regular pattern of atoms in a silicon fin.',
    facts: [
      published('Repeats every', '0.5431 nm, from NIST'),
      estimate('Across one fin', 'About 13 repeats'),
      estimate('Against light', 'The shortest visible wave is about 700 repeats long'),
    ],
  },
} satisfies Record<string, Words>;

export type ComponentId = keyof typeof WORDS;

export const COMPONENTS: Record<string, ComponentEntry> = Object.fromEntries(
  Object.entries<Words>(WORDS).map(([id, w]) => [id, { ...w, id, summary: tie(w.summary), note: w.note && tie(w.note) }]),
);

/** Where data/hotspots.ts has its own name for a part. */
const HOTSPOT_NAMES: Readonly<Record<string, ComponentId>> = {
  front_usb_c: 'usb-c-front', thunderbolt: 'thunderbolt-5', headphone: 'headphone-jack', intake: 'intake-ring', blower: 'blowers',
  psu: 'power-supply', psu_choke: 'common-mode-choke', psu_inductors: 'pfc-inductor', psu_capacitors: 'high-voltage-capacitors',
  psu_transformer: 'transformer', psu_output: 'output-capacitors', battery: 'clock-battery', ssd_empty: 'ssd-empty-slot',
  lid: 'package-lid', memory: 'memory-package', image_processor: 'image-signal-processor', always_on: 'always-on-processor',
  die_link: 'die-to-die-link', system_cache: 'system-level-cache', metal_layers: 'signal-wires', lowest_wires: 'signal-wires',
};

/** The entry for a hotspot, by its id in either spelling, or null. */
export const componentFor = (id: string): ComponentEntry | null =>
  COMPONENTS[HOTSPOT_NAMES[id] ?? id.replaceAll('_', '-')] ?? null;
