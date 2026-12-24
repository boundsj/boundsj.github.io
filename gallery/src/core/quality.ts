export type QualityId = 'high' | 'ultra' | 'overdrive';

export interface Quality {
  readonly id: QualityId;
  readonly label: string;
  /** cap on output pixels; the drawing buffer never exceeds this */
  readonly maxOutputPixels: number;
  /** shading resolution relative to output; TAAU reconstructs the rest */
  readonly internalScale: number;
  /** floor for the adaptive governor */
  readonly minInternalScale: number;
  readonly gi: { slices: number; steps: number };
  readonly ssr: { quality: number; refine: boolean };
  readonly dofTaps: number;
  readonly volumetricSteps: number;
  readonly shadowMapSize: number;
  readonly dataPulses: number;
  readonly airParticles: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  high: {
    id: 'high', label: 'High',
    maxOutputPixels: 2560 * 1440, internalScale: 0.67, minInternalScale: 0.5,
    gi: { slices: 1, steps: 8 }, ssr: { quality: 0.25, refine: false },
    dofTaps: 32, volumetricSteps: 16, shadowMapSize: 2048,
    dataPulses: 60_000, airParticles: 40_000,
  },
  ultra: {
    id: 'ultra', label: 'Ultra',
    maxOutputPixels: 3840 * 2160, internalScale: 0.6, minInternalScale: 0.45,
    gi: { slices: 2, steps: 8 }, ssr: { quality: 0.4, refine: true },
    dofTaps: 56, volumetricSteps: 32, shadowMapSize: 4096,
    dataPulses: 200_000, airParticles: 120_000,
  },
  overdrive: {
    id: 'overdrive', label: 'M5 Max Overdrive',
    maxOutputPixels: 5120 * 2880, internalScale: 0.6, minInternalScale: 0.36,
    gi: { slices: 3, steps: 12 }, ssr: { quality: 0.6, refine: true },
    dofTaps: 96, volumetricSteps: 64, shadowMapSize: 4096,
    dataPulses: 600_000, airParticles: 300_000,
  },
};
