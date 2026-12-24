import './nav.css';
import { button, el, Label } from './dom';
import type { AudioView, HudActions, HudState } from './model';
import { Reveal } from './motion';
import type { Part, View } from './view';

type Level = Exclude<keyof AudioView, 'muted'>;
const LEVELS: readonly [Level, string][] = [['master', 'Master'], ['voice', 'Voice'], ['ambience', 'Ambience'], ['effects', 'Effects']];

interface Item {
  node: HTMLButtonElement;
  label: Label;
  text: (s: HudState) => string;
  shown: (s: HudState) => boolean;
  current?: (s: HudState) => boolean;
}

/** The row of plain words at the top left: where you can go, and the sound. */
export class Nav implements Part {
  /** the mixer is open */
  mixing = false;
  private readonly items: Item[] = [];
  private readonly row = el('div', 'row');
  private readonly reveal: Reveal;
  private readonly mixer: Mixer;
  private readonly sound: HTMLButtonElement;

  constructor(root: HTMLElement, actions: HudActions, showKeys: () => void) {
    const flying = (s: HudState): boolean => s.mode === 'flight';
    this.add('home', () => 'Mac Studio', '', () => actions.backToTitle(), () => true);
    this.add('', () => 'Tour', '', () => actions.startTour(), () => true, (s) => s.mode === 'tour');
    this.add('', () => 'Voyage', 'G', () => actions.startVoyage(), () => true, (s) => s.mode === 'voyage');
    this.add('', () => 'Fly free', 'F', () => actions.startFlight(), () => true, flying);
    this.add('', () => 'Places', 'Tab', () => actions.openZoneMenu(true), flying);
    this.add('', (s) => (s.open ? 'Close the machine' : 'Open the machine'), 'O', () => actions.toggleOpen(), flying);
    this.add('', () => 'Keys', 'K', showKeys, () => true);
    this.sound = this.add('', (s) => (s.audio.muted ? 'Sound off' : 'Sound'), '', () => { this.mixing = !this.mixing; }, () => true);
    this.mixer = new Mixer(actions);
    const node = el('nav', 'nav', this.row, this.mixer.reveal.node);
    node.setAttribute('aria-label', 'Main');
    root.append(node);
    this.reveal = new Reveal(node, { y: -0.8 });
  }

  private add(cls: string, text: Item['text'], key: string, run: () => void, shown: Item['shown'], current?: Item['current']): HTMLButtonElement {
    const label = new Label(el('span'));
    const node = button(cls, run, label.node);
    if (key) {
      const hint = el('kbd', '', key);
      hint.setAttribute('aria-hidden', 'true');
      node.append(hint);
      node.setAttribute('aria-keyshortcuts', key);
    }
    this.row.append(node);
    this.items.push({ node, label, text, shown, current });
    return node;
  }

  update({ s, dt, idle }: View): void {
    const on = ((s.mode === 'tour' || s.mode === 'voyage') && !idle) || s.mode === 'flight';
    if (!on) this.mixing = false;
    if (!this.reveal.to(on ? 1 : 0, dt)) return;
    for (const item of this.items) {
      item.label.set(item.text(s));
      const hidden = !item.shown(s);
      if (item.node.hidden !== hidden) item.node.hidden = hidden;
      if (item.current) {
        const current = item.current(s) ? 'page' : 'false';
        if (item.node.getAttribute('aria-current') !== current) item.node.setAttribute('aria-current', current);
      }
    }
    if (this.sound.ariaExpanded !== String(this.mixing)) this.sound.ariaExpanded = String(this.mixing);
    this.mixer.update(s.audio, this.mixing, dt);
  }
}

/** Four levels and a mute. */
class Mixer {
  readonly reveal: Reveal;
  private readonly sliders: [Level, HTMLInputElement][];
  private readonly mute: Label;

  constructor(actions: HudActions) {
    const mute = button('', () => actions.setAudio({ muted: this.mute.node.dataset.muted !== 'true' }));
    this.mute = new Label(mute);
    this.sliders = LEVELS.map(([id]) => {
      const input = el('input');
      Object.assign(input, { type: 'range', min: '0', max: '1', step: '0.01' });
      input.addEventListener('input', () => actions.setAudio({ [id]: input.valueAsNumber }));
      input.addEventListener('pointerup', () => input.blur());
      return [id, input];
    });
    const node = el('div', 'mixer', ...this.sliders.map(([, input], i) => el('label', '', el('span', '', LEVELS[i][1]), input)), mute);
    this.reveal = new Reveal(node, { y: -0.6 }, 0.4);
  }

  update(a: AudioView, open: boolean, dt: number): void {
    if (!this.reveal.to(open ? 1 : 0, dt)) return;
    for (const [id, input] of this.sliders) {
      const value = a[id].toFixed(2);
      if (input.style.getPropertyValue('--level') === value) continue;
      input.style.setProperty('--level', value);
      input.value = value;
    }
    this.mute.node.dataset.muted = String(a.muted);
    this.mute.set(a.muted ? 'Turn sound on' : 'Mute');
  }
}
