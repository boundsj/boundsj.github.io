import type { Stage } from '../core/stage';

/** Every stage the app can show, apart from the traffic (main.ts). ?only=a,b loads just those, which keeps development quick. */
const REGISTRY: Record<string, () => Promise<Stage>> = {
  viewer: async () => new (await import('./viewer')).ViewerStage(),
  studio: async () => new (await import('./studio')).StudioStage(),
  machine: async () => new (await import('./machine')).MachineStage(),
  board: async () => new (await import('./board')).BoardStage(),
  die: async () => new (await import('./die')).DieStage(),
  micro: async () => new (await import('./micro')).MicroStage(),
  nano: async () => new (await import('./nano')).NanoStage(),
  air: async () => new (await import('../sim/air')).AirStage(),
  zerocopy: async () => new (await import('../sim/zerocopy')).ZeroCopy(),
};
const DEFAULT = ['studio', 'machine', 'board', 'die', 'micro', 'nano', 'air', 'zerocopy'];

export async function loadStages(only: string | null): Promise<Stage[]> {
  const ids = only ? only.split(',').filter(Boolean) : DEFAULT;
  return Promise.all(ids.map((id) => {
    const make = REGISTRY[id];
    if (!make) throw new Error('unknown stage: ' + id);
    return make();
  }));
}
