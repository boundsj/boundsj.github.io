import type { Subtitle } from './types';

/**
 * One chapter of narration, as tools/audio.mjs writes it to src/data/voice.json. The clip starts with
 * the chapter and already holds every pause, so its seconds are chapter seconds.
 */
export interface VoiceClip {
  duration: number;
  lines: [number, number][];
  /** the silence left for a quotation */
  quote: [number, number] | null;
}

/** A moment tied to the narration, so that retiming the voice retimes the picture. */
export interface Mark {
  line: number;
  /** seconds after the line starts, or after it ends when `from` says so */
  offset?: number;
  from?: 'start' | 'end';
}

const WORDS_PER_SECOND = 2.35, WORDS_READ_PER_SECOND = 3.2;
const LEAD = 3, TAIL = 4, BREATH = 0.35, PAUSE = 1.6;

/** "2,625" is one word on screen and six out loud. */
function spokenWords(token: string): number {
  const m = /^(\d[\d,]*)(?:\.(\d+))?$/.exec(token.replace(/[.,!?]+$/, ''));
  if (!m) return 1;
  const count = (n: number): number =>
    n >= 1000 ? count(Math.floor(n / 1000)) + 1 + (n % 1000 ? count(n % 1000) : 0)
      : n >= 100 ? 2 + (n % 100 ? 2 : 0) : 1;
  return count(Number(m[1]!.replaceAll(',', ''))) + (m[2] ? 1 + m[2].length : 0);
}

const words = (s: string): string[] => s.split(/\s+/);

/** Stand-in timing for a chapter that has no recording yet. A quote is shown after the given line; -1 is before the first. */
export function estimate(lines: readonly string[], quote?: { text: string; after: number }): VoiceClip {
  let t = LEAD;
  let gap: [number, number] | null = null;
  const leaveRoom = (i: number): void => {
    if (quote?.after !== i) return;
    gap = [t, t += words(quote.text).length / WORDS_READ_PER_SECOND + 2.5];
  };
  leaveRoom(-1);
  const spans = lines.map((line, i): [number, number] => {
    const breaths = (line.match(/[.!?](?=\s)/g) ?? []).length;
    const t0 = t;
    t += words(line).reduce((n, w) => n + spokenWords(w), 0) / WORDS_PER_SECOND + breaths * BREATH;
    const span: [number, number] = [t0, t];
    leaveRoom(i);
    t += i < lines.length - 1 ? PAUSE : TAIL;
    return span;
  });
  return { duration: t, lines: spans, quote: gap };
}

/** When everything in one chapter happens, in seconds from its start. Chapters are written against this. */
export class Timing {
  readonly duration: number;

  constructor(private readonly text: readonly string[], private readonly clip: VoiceClip) {
    this.duration = clip.duration;
  }

  /** {line: 3, offset: 0.4} -> seconds */
  at({ line, offset = 0, from = 'start' }: Mark): number {
    return this.clip.lines[line]![from === 'start' ? 0 : 1] + offset;
  }

  start(line: number, offset = 0): number {
    return this.at({ line, offset });
  }

  end(line: number, offset = 0): number {
    return this.at({ line, offset, from: 'end' });
  }

  /** a point inside a line, 0 = its first word, 1 = its last */
  during(line: number, share: number): number {
    return this.start(line) + (this.end(line) - this.start(line)) * share;
  }

  /** a point between the end of one line and the start of the next */
  after(line: number, share: number): number {
    const next = this.clip.lines[line + 1]?.[0] ?? this.duration;
    return this.end(line) + (next - this.end(line)) * share;
  }

  /** first and last moment of the quotation, clear of the voice on both sides */
  get quote(): { t0: number; t1: number } | null {
    const q = this.clip.quote;
    return q && { t0: q[0] + 0.7, t1: q[1] - 0.5 };
  }

  subtitles(): Subtitle[] {
    return this.clip.lines.map(([t0, t1], i) => ({
      t0: t0 - 0.05, t1: Math.min(t1 + 0.6, (this.clip.lines[i + 1]?.[0] ?? Infinity) - 0.1), text: this.text[i]!,
    }));
  }
}
