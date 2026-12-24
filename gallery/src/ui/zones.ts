import './sheets.css';
import { el } from './dom';
import { formatSize } from './format';
import type { HudActions, Zone } from './model';
import { Reveal } from './motion';
import type { Part, View } from './view';

interface Row { zone: Zone; node: HTMLLIElement; group: HTMLElement; words: string }

/**
 * Every place you can go, largest first. Type to narrow it down, arrows to move, Enter to go. The
 * place under the cursor is also pointed out on the altimeter, so you see how far down it is.
 */
export class ZoneMenu implements Part {
  readonly reveal: Reveal;
  private readonly input = el('input');
  private readonly list = el('ul');
  private readonly empty = el('p', 'empty', 'No place by that name.');
  private zones: readonly Zone[] = [];
  private rows: Row[] = [];
  private visible: Row[] = [];
  private at = 0;
  private open = false;

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    const { input, list } = this;
    Object.assign(input, { type: 'text', placeholder: 'Where to?', autocomplete: 'off', spellcheck: false });
    list.id = 'zone-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Places');
    for (const [k, v] of Object.entries({ role: 'combobox', 'aria-label': 'Search places', 'aria-expanded': 'true', 'aria-autocomplete': 'list', 'aria-controls': list.id })) input.setAttribute(k, v);
    input.addEventListener('input', () => this.filter());
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => {
      const row = this.rowAt(e.target);
      if (row) this.go(row);
    });
    list.addEventListener('pointermove', (e) => {
      const row = this.rowAt(e.target);
      if (row) this.select(this.visible.indexOf(row));
    });
    const node = el('section', 'zones sheet', input, list, this.empty);
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', 'Places');
    root.append(node);
    this.reveal = new Reveal(node, { x: -1.5 }, 0.45);
  }

  /** size of the place under the cursor while the menu is open, metres */
  get target(): number | null {
    return this.open ? (this.visible[this.at]?.zone.size ?? null) : null;
  }

  update({ s, dt }: View): void {
    if (s.zoneMenu && this.zones !== s.zones) this.build(s.zones);
    this.reveal.to(s.zoneMenu ? 1 : 0, dt);
    if (this.open === s.zoneMenu) return;
    this.open = s.zoneMenu;
    if (this.open) {
      this.input.value = '';
      this.filter();
      // Start at the place whose size is closest to yours.
      const here = Math.log(s.size);
      const gaps = this.visible.map((r) => Math.abs(Math.log(r.zone.size) - here));
      this.select(Math.max(0, gaps.indexOf(Math.min(...gaps))), true);
      this.input.focus({ preventScroll: true });
    } else this.input.blur();
  }

  /** Returns true when the key was meant for the menu. */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    const last = this.visible.length - 1;
    switch (e.key) {
      case 'ArrowDown': this.select(this.at >= last ? 0 : this.at + 1, true); return true;
      case 'ArrowUp': this.select(this.at <= 0 ? last : this.at - 1, true); return true;
      case 'PageDown': this.select(Math.min(last, this.at + 8), true); return true;
      case 'PageUp': this.select(Math.max(0, this.at - 8), true); return true;
      case 'Enter': if (this.visible[this.at]) this.go(this.visible[this.at]); return true;
      case 'Escape': case 'Tab': this.actions.openZoneMenu(false); return true;
      default:
        // A click beside the menu took the focus away. What is typed still belongs here.
        this.input.focus({ preventScroll: true });
        return false;
    }
  }

  private go(row: Row): void {
    this.actions.jump(row.zone.id);
    this.actions.openZoneMenu(false);
  }

  private rowAt(target: EventTarget | null): Row | undefined {
    const li = (target as Element).closest('li');
    return this.visible.find((r) => r.node === li);
  }

  private build(zones: readonly Zone[]): void {
    this.zones = zones;
    this.rows = zones.toSorted((a, b) => b.size - a.size).map((zone) => {
      const group = el('span', 'group');
      const node = el('li', '', group, el('span', 'name', zone.title), el('span', 'extent', formatSize(zone.size)));
      node.id = `zone-${zone.id}`;
      node.setAttribute('role', 'option');
      const words = `${zone.title} ${zone.group} ${formatSize(zone.size)}`.toLowerCase();
      return { zone, node, group, words: `${words} ${words.replace('µm', 'um')}` };
    });
    this.list.replaceChildren(...this.rows.map((r) => r.node));
    this.filter();
  }

  private filter(): void {
    const terms = this.input.value.toLowerCase().split(/\s+/).filter(Boolean);
    this.visible = this.rows.filter((r) => terms.every((t) => r.words.includes(t)));
    const keep = new Set(this.visible);
    let group = '';
    for (const r of this.rows) {
      r.node.hidden = !keep.has(r);
      if (r.node.hidden) continue;
      // The group is written once, at the head of each run.
      r.group.textContent = r.zone.group === group ? '' : r.zone.group;
      group = r.zone.group;
    }
    this.empty.hidden = this.visible.length > 0;
    this.select(0, true);
  }

  private select(i: number, scroll = false): void {
    this.list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    this.at = i;
    const row = this.visible[i];
    if (!row) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    row.node.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', row.node.id);
    if (scroll) row.node.scrollIntoView({ block: 'nearest' });
  }
}
