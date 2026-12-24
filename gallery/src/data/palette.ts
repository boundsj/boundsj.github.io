/**
 * One colour per kind of traffic, used by pulses, traces, callouts, meters and the HUD alike.
 * Everything else in the interface is white on black.
 */
export const BUS = {
  memory: { label: 'Unified memory', color: '#4fd4ff' },
  ssd: { label: 'SSD', color: '#ff9f3d' },
  tb: { label: 'Thunderbolt 5', color: '#4b86ff' },
  cpu: { label: 'CPU', color: '#6df2b4' },
  gpu: { label: 'GPU', color: '#8f7bff' },
  ane: { label: 'Neural Engine', color: '#ff63b8' },
  media: { label: 'Media engine', color: '#ff6a5b' },
  display: { label: 'Display', color: '#e8f0ff' },
  fabric: { label: 'Fabric', color: '#b9c8e6' },
  power: { label: 'Power', color: '#ffd65c' },
  air: { label: 'Airflow', color: '#9cc8ff' },
  heat: { label: 'Heat', color: '#ff7a45' },
} as const;
export type BusId = keyof typeof BUS;

export const INK = { primary: '#f5f5f7', secondary: '#a1a1a6', faint: '#6e6e73', ground: '#020203' } as const;
