import { returnHome, sim, type ReturnLocation } from './telemetry';
import type { Mode } from './ui/model';

// Clone the shell's relative ../ link so the title and recovery views also respect Hugo's base path.
const original = document.querySelector<HTMLAnchorElement>('#shell .home-link')!;
export function homeLink(location: ReturnLocation): HTMLAnchorElement {
  const link = location === 'sim_shell' ? original : original.cloneNode(true) as HTMLAnchorElement;
  link.addEventListener('click', () => returnHome(location));
  link.addEventListener('auxclick', (event) => { if (event.button === 1) returnHome(location); });
  return link;
}

export function dismissShell(): void {
  document.getElementById('shell')?.remove();
}

export function fatal(reason: 'load' | 'init' | 'lost', mode: Mode): void {
  // A rejected module can already have displayed a more specific renderer failure.
  if (document.querySelector('.fatal')) return;
  dismissShell();
  const error = document.createElement('section');
  error.className = 'fatal';
  error.setAttribute('role', 'alert');
  const message = document.createElement('p');
  message.textContent = {
    load: 'The simulator could not finish downloading. Check your connection and reload the page.',
    init: 'This browser gave no access to the graphics processor. Try a current version of Chrome.',
    lost: 'The graphics processor has let go of the picture.',
  }[reason];
  const retry = document.createElement('a');
  retry.href = '';
  retry.textContent = 'Start again';
  error.append(homeLink('sim_error'), message, retry);
  // The HUD may be hidden with V when the graphics device is lost.
  document.getElementById('ui')!.replaceChildren();
  document.body.append(error);
  sim('sim_error', mode, { reason });
}
