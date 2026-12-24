import { sim } from './telemetry';
import type { HudState, Mode } from './ui/model';

/** Only a live Session observes frames. Warmup drives the underlying systems directly. */
export class Usage {
  private previous: Mode = 'loading';
  private chapter: number | undefined;
  private completed = false;

  ready(): void {
    this.previous = 'title';
    sim('sim_ready', 'title');
  }

  observe({ mode, chapter, resting }: HudState, chapters: readonly { id: string }[]): void {
    if (this.previous === 'loading') return;
    if (mode !== this.previous) {
      sim('sim_mode_change', mode, { mode_from: this.previous });
      this.previous = mode;
    }
    // Chapter objects are mutated in place. Compare indices, including after a seek.
    const index = mode === 'tour' ? chapter?.index : undefined;
    if (index !== undefined && index !== this.chapter) {
      sim('sim_chapter_view', mode, { chapter_id: chapters[index]!.id, chapter_number: index + 1 });
    }
    this.chapter = index;
    if (mode === 'tour' && resting && !this.completed) {
      this.completed = true;
      sim('sim_tour_complete', mode);
    }
  }
}
