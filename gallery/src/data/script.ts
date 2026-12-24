/**
 * The narration, one entry per chapter, in the order it is spoken. Each line is one subtitle and
 * one breath. The voice belongs to somebody who took the machine apart because they like it, not to
 * the people who sell it. docs/fact-check.md says where every number comes from.
 */
export interface Narration { id: string; title: string; lines: string[] }

export const NARRATION: Narration[] = [
  {
    id: 'monolith', title: 'The Monolith',
    lines: [
      'This is a Mac Studio. It’s very good at looking as if it isn’t doing anything.',
      'It’s 20 centimetres across, and about as tall as a coffee mug.',
      'From the front you get two ports, a card slot and one small light. That’s all it’s going to tell you.',
      'The good stuff is round the back.',
      'This is where the rest plugs in. Screens, drives, network, power.',
      'And then there are the holes. 2,625 of them. Yes, I counted.',
      'Any of them will do. In we go.',
    ],
  },
  {
    id: 'dive', title: 'The Shrink Dive',
    lines: [
      'Each hole is a millimetre and a half wide. An ant could just about squeeze through.',
      'We need to be quite a bit smaller than an ant. More like a grain of sand.',
      'Right then. Hold on.',
      'And on the other side of the metal, there’s a canyon.',
    ],
  },
  {
    id: 'breathe', title: 'Breathe',
    lines: [
      'These walls are cooling fins. There are about ninety of them, and all they do, all day long, is get rid of heat.',
      'The wind in here comes from two fans, side by side. Each one breathes in from above and from below, and blows out through the fins.',
      'So we’re flying into the wind.',
      'The air comes in cool, all the way round the foot. It climbs past the power supply and the circuit board, and leaves a good deal warmer, through the holes behind us.',
      'All of this, the fans, the fins, a solid lump of copper, keeps one chip cool, and most days you’d still hear the cat.',
    ],
  },
  {
    id: 'power', title: 'Power and Persistence',
    lines: [
      'Let’s take it apart.',
      'At the bottom is the power supply. They’re usually boxes. This one is a disc, as wide as the foot the machine stands on.',
      'It turns what comes out of your wall into 12 volts, up to 480 watts of it. Your toaster uses more than that.',
      '12 volts would kill a chip like this one. So the board steps it down again, inside these little metal rooms.',
      'This is the storage. There’s room for a million books on this card, and you could lose it down the back of a sofa.',
      'The card doesn’t do much thinking of its own. The main chip runs it, and encrypts every byte on the way in.',
    ],
  },
  {
    id: 'highway', title: 'The Unified Highway',
    lines: [
      'This is the chip that everything else is looking after. It’s called the M5 Max.',
      'It’s really two chips, talked into acting as one, with four packs of memory beside them.',
      'In a PC with a big graphics card, the processor has its own memory, and so does the card. If one needs something from the other, it has to be copied across.',
      'Here, they share.',
      'The CPU writes something down, and the GPU reads it right where it is. Big graphics cards are faster, but this box can run AI models that won’t even fit on most of them.',
      'It’s not slow, mind you. Up to 614 gigabytes a second. That’s about a dozen Blu-rays, every second.',
    ],
  },
  {
    id: 'metropolis', title: 'Silicon Metropolis',
    lines: [
      'To your eyes, silicon is a mirror. To infrared light, it’s a window.',
      'And there’s a city in there. These six blocks are the fastest cores. Apple calls them Super cores, and fair enough.',
      'Twelve smaller ones do the rest, in two teams of six. Over at the far end is the Neural Engine, which can follow a face through a film.',
      'Across the seam is the graphics side. 40 cores, like the ones drawing this for you now. They run the big AI models as well.',
      'Along the edges there’s a cache, to save a trip out to memory. That trip takes about a hundred nanoseconds, long enough for a core to do hundreds of sums.',
      'Right. Smaller.',
      'Down through the wiring. This is my favourite bit. Copper, layer after layer, getting finer all the way.',
      'At the very bottom, the switches. There are billions of them, and these little walls are only three or four strands of DNA thick.',
      'Go any smaller and there’s no machine left. Just atoms, standing in rows.',
    ],
  },
  {
    id: 'symphony', title: 'Symphony in Action',
    lines: [
      'Everything you’ve just seen can work at the same time, in a box the size of a cake tin.',
      'Ask it a question while it draws a frame, and it’ll convert a film on the side.',
      'They all share the same few roads. What changes is which ones get busy.',
      'Go on, pick one. And watch where it goes.',
    ],
  },
];
