import { initTelemetry } from './telemetry';
import { fatal, homeLink } from './site';

initTelemetry();
homeLink('sim_shell');

async function load(): Promise<void> {
  try {
    await import('./main');
  } catch (error) {
    fatal('load', 'loading');
    console.error(error);
  }
}

if (matchMedia('(pointer: coarse)').matches) {
  const button = document.querySelector<HTMLButtonElement>('#shell button')!;
  button.hidden = false;
  button.addEventListener('click', () => {
    button.disabled = true;
    button.textContent = 'Loading…';
    void load();
  }, { once: true });
} else void load();
