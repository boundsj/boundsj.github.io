import type { FrameId } from '../core/frames';
import type { Look } from '../render/look';
import type { BusId } from '../data/palette';
import type { SfxId } from '../audio/types';

/**
 * One camera pose. The camera orbits a target, because that survives a change of scale: distance
 * is interpolated in log space and the target slides in step with it, so a dive from 20 cm to
 * 20 nm keeps one point steady on screen (see tour/path.ts).
 */
export interface CamKey {
  /** seconds from the start of the chapter */
  t: number;
  /** frame whose local units at, dist and focus use */
  frame: FrameId;
  /** the point looked at */
  at: [number, number, number];
  /** degrees around +Y: 0 = seen from the front (+Z), 90 = from +X, 180 = from behind. Not wrapped. */
  az: number;
  /** degrees above the horizon; 90 = straight down on it */
  el: number;
  /** camera to target */
  dist: number;
  roll?: number;
  fov?: number;
  /** traveller size in METRES; default is 0.4 x dist. Sets near plane, effects and altimeter. */
  size?: number;
  /** focus on this point instead of the target */
  focus?: [number, number, number];
}

export interface CueEvent { t: number; name: string; value: number; seconds?: number }
export interface LookKey extends Partial<Look> { t: number; seconds?: number }
export interface SfxEvent { t: number; id: SfxId; gain?: number }

export interface Callout {
  t0: number;
  t1: number;
  frame: FrameId;
  at: [number, number, number];
  title: string;
  detail?: string;
  bus?: BusId;
  side?: 'left' | 'right';
  /** for a label that stands on bright metal the whole time, like the signs printed there */
  ink?: 'dark';
}

export interface Subtitle { t0: number; t1: number; text: string }

export interface Chapter {
  id: string;
  title: string;
  duration: number;
  camera: CamKey[];
  cues: CueEvent[];
  look: LookKey[];
  sfx: SfxEvent[];
  callouts: Callout[];
  /** voice clip runtime/audio/vo/<id>.mp3 starts at this second */
  voiceAt: number;
  subtitles: Subtitle[];
  /** id in data/quotes.ts */
  quote?: { id: string; t0: number; t1: number };
  /** hand control to the player at the end instead of cutting to the next chapter */
  interactive?: boolean;
}
