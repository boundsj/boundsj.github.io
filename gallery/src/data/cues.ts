/** Resting values for every story channel. See core/cues.ts. */
export const CUE_DEFAULTS: Readonly<Record<string, number>> = {
  // light
  key: 1, rim: 1, fill: 1, led: 1,
  // the small lamp you carry, and how far you hold it out: -1 to the left, 1 to the right
  lamp: 0, lampSide: 0,
  // machine
  lift: 0, fan: 0.35, airflow: 0, heat: 0.2, power: 0.3,
  // the fans run out and stop where the voyage fits between two blades
  rest: 0,
  // chip: its metal lid, then the bulk silicon turning transparent, then the light of the circuitry
  lid: 0, reveal: 0, glow: 0.4,
  // the no-copy demonstration in chapter five
  zerocopy: 0,
  // simulated load per block, 0..1
  'load.cpuSuper': 0.1, 'load.cpuPerf': 0.05, 'load.gpu': 0.05, 'load.ane': 0, 'load.media': 0,
  'load.slc': 0.1, 'load.dram': 0.1, 'load.ssd': 0, 'load.tb': 0, 'load.display': 0.15, 'load.fabric': 0.1,
};
