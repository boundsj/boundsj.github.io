type Child = Node | string;

/** createElement with a class and children. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

/**
 * A real button: reachable with the keyboard, named by its text. A mouse press does not move focus
 * to it, otherwise the space bar would press it again instead of pausing the tour.
 */
export function button(cls: string, onClick: () => void, ...children: Child[]): HTMLButtonElement {
  const node = el('button', cls, ...children);
  node.type = 'button';
  node.addEventListener('mousedown', (e) => e.preventDefault());
  node.addEventListener('click', onClick);
  return node;
}

/** Line art on a 20 x 20 grid, drawn with the text colour. */
export function icon(paths: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  svg.innerHTML = paths;
  return svg;
}

/** Text that is written only when it changed, because writing is what costs. */
export class Label {
  private last = '';

  constructor(readonly node: HTMLElement) {}

  set(text: string): void {
    if (text === this.last) return;
    this.last = text;
    this.node.textContent = text;
  }
}
