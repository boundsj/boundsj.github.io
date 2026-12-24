import type { LegId } from '../voyage/keys';

/** A place on the way: a leg of the voyage and the number of one of its bends. */
export type Anchor = readonly [LegId, number];

/** The sights of the voyage, in the order in which you meet them. `plain` is what the card says where nothing can be painted in light. */
export const WONDERS = [
  { id: 'coil', title: 'The Coil', line: 'The current from the wall crosses this ring twice, there and back, so its magnetism cancels out. Only the noise gets caught.', from: ['supply', 6], to: ['supply', 9] },
  { id: 'clock', title: 'The Clock', line: 'A coin cell keeps the time while the machine is unplugged. This is the time where you are.', plain: 'A coin cell keeps the time while the machine is unplugged.', from: ['gallery', 2], to: ['gallery', 4] },
  { id: 'rain', title: 'The Rain', line: 'Current for the chip. It arrives at about one volt, so it takes a flood of it.', from: ['gallery', 6], to: ['gallery', 11] },
  { id: 'library', title: 'The Library', line: 'Everything you save hangs here on strings of cells, as electrons that stay put when the power is off.', from: ['storage', 0], to: ['storage', 3] },
  { id: 'city', title: 'The City', line: 'The chip, awake. Every picture you see here is worked out in a place like this.', from: ['city', 1], to: ['city', 9] },
  { id: 'canyon', title: 'The Canyon', line: 'The wires get finer on the way down. The last ones are a few dozen atoms wide.', from: ['wiring', 1], to: ['crystal', 2] },
  { id: 'crystal', title: 'The Crystal', line: 'Silicon, atom by atom. The glowing ones are strangers, and they are what makes it conduct.', from: ['crystal', 5], to: ['crystal', 11] },
  { id: 'artery', title: 'The Artery', line: 'Inside a heat pipe. Water boils above the chip, rushes off as steam, and creeps back through the copper.', from: ['artery', 1], to: ['wheel', 0] },
  { id: 'wheel', title: 'The Wheel', line: 'A fan, with time almost stopped, so that you fit between two blades.', from: ['wheel', 5], to: ['wheel', 11] },
  { id: 'harp', title: 'The Harp', line: 'The cooling fins. Every one that you pass plays a note.', plain: 'The cooling fins. There are about ninety, and you fly between two of them.', from: ['fins', 1], to: ['fins', 7] },
  { id: 'daylight', title: 'Daylight', line: 'And that was the way you came.', from: ['out', 3], to: ['out', 7] },
] as const satisfies readonly { id: string; title: string; line: string; plain?: string; from: Anchor; to: Anchor }[];

export type WonderId = (typeof WONDERS)[number]['id'];

/** What is written next to the stars at the end, and on which side of them. Three are in the same place, and too small to tell apart from out there. */
export const NAMES: Readonly<Partial<Record<WonderId, { title: string; side: 'left' | 'right' }>>> = {
  coil: { title: 'The Coil', side: 'right' }, clock: { title: 'The Clock', side: 'right' }, rain: { title: 'The Rain', side: 'right' }, library: { title: 'The Library', side: 'left' },
  city: { title: 'The City, the Canyon, the Crystal', side: 'left' }, artery: { title: 'The Artery', side: 'left' }, wheel: { title: 'The Wheel', side: 'left' }, harp: { title: 'The Harp', side: 'right' },
};
