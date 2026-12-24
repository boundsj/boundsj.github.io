/**
 * Words people really said, one per chapter. Verbatim from section 8 of docs/hardware-spec.md, which
 * has the sources. Never edit one. Roles are the roles held at the time.
 */
export interface Quote { text: string; speaker: string; role: string; year: string; context: string }

export const QUOTES: Readonly<Record<string, Quote>> = {
  carpenter: {
    text: 'When you\'re a carpenter making a beautiful chest of drawers, you\'re not going to use a piece of plywood on the back, even though it faces the wall and nobody will ever see it.',
    speaker: 'Steve Jobs', role: 'Cofounder and chairman, Apple Computer', year: '1985',
    context: 'Playboy interview, on building the Macintosh',
  },
  world: {
    text: 'I could not stop looking at the images. It was like entering a new world.',
    speaker: 'Gerd Binnig', role: 'Physicist at IBM Zurich, co-inventor of the scanning tunnelling microscope', year: '1986',
    context: 'Nobel lecture, on seeing the atoms of a piece of silicon',
  },
  cat: {
    text: 'If the cat comes up, it sits in my lap. And I want to hear the cat purring, not the sound of the fans in the computer.',
    speaker: 'Linus Torvalds', role: 'Creator of Linux and Git', year: '2016',
    context: 'TED talk, on the room he works in',
  },
  apart: {
    text: 'Progress in physics comes by taking things apart; in computation, by putting things together.',
    speaker: 'Danny Hillis', role: 'Computer designer, co-founder of Thinking Machines', year: '1985',
    context: 'From “The Connection Machine”, his doctoral thesis at MIT',
  },
  hardware: {
    text: 'People who are really serious about software should make their own hardware.',
    speaker: 'Alan Kay', role: 'Computer scientist, Chief Scientist at Atari', year: '1982',
    context: 'From a talk, written down by somebody in the audience',
  },
  nanosecond: {
    text: 'Finally, one morning, in total desperation, I called over to the Engineering building and I said, ‘Please cut off a nanosecond and send it over to me.’',
    speaker: 'Grace Hopper', role: 'Captain, U.S. Navy, and programming pioneer', year: '1982',
    context: 'From a lecture at the NSA. They sent her 30 centimetres of wire: electricity gets no further in a billionth of a second',
  },
  lab: {
    text: 'I was alone in the lab, having only the hum of the instruments to keep me company, and I was intensely happy.',
    speaker: 'Federico Faggin', role: 'Physicist, leader of the design of the Intel 4004', year: '1997',
    context: 'Kyoto Prize lecture, on the night in 1971 when the first microprocessor worked',
  },
};
