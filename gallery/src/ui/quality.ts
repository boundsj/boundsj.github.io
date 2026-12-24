import { QUALITY, type QualityId } from '../core/quality';
import { el } from './dom';

/** The three presets as one native radio group. Used on the title screen and beside the telemetry. */
export class QualityChoice {
  readonly node = el('fieldset', 'quality', el('legend', 'sr', 'Picture quality'));
  private readonly inputs = new Map<QualityId, HTMLInputElement>();
  private current: QualityId | null = null;

  constructor(name: string, pick: (id: QualityId) => void) {
    for (const { id, label } of Object.values(QUALITY)) {
      const input = el('input', 'sr');
      Object.assign(input, { type: 'radio', name, value: id });
      input.addEventListener('change', () => pick(id));
      // After a mouse click the keys belong to the app again; reached with the keyboard, the arrows stay here.
      input.addEventListener('click', () => { if (!input.matches(':focus-visible')) input.blur(); });
      this.inputs.set(id, input);
      this.node.append(el('label', '', input, el('span', '', label)));
    }
  }

  set(id: QualityId): void {
    if (id === this.current) return;
    this.current = id;
    this.inputs.get(id)!.checked = true;
  }
}
