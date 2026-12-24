import type { QualityId } from '../core/quality';
import type { BusId } from '../data/palette';

/**
 * The whole contract between the app and its interface. The session keeps one HudState up to date and
 * hands it to Hud.update() every frame; the HUD never reaches into the renderer and never keeps story state.
 */
export type Mode = 'loading' | 'title' | 'tour' | 'flight' | 'voyage';

export interface Telemetry {
  fps: number;
  frameMs: number;
  /** null when the backend cannot time the GPU */
  gpuMs: number | null;
  /** output pixels, and the fraction of them actually shaded before temporal upscaling */
  output: [number, number];
  internalScale: number;
  triangles: number;
  particles: number;
  backend: 'WebGPU' | 'WebGL 2';
}

/** A label pinned to a point in the world, already projected to CSS pixels. */
export interface ScreenCallout {
  id: string;
  title: string;
  /** optional second line, a measured fact */
  detail?: string;
  bus?: BusId;
  x: number;
  y: number;
  /** which way the leader line runs */
  side: 'left' | 'right';
  /** dark letters, on bright metal */
  ink?: 'dark';
  /** 0..1 */
  alpha: number;
}

export interface ScreenHotspot {
  id: string;
  title: string;
  line: string;
  x: number;
  y: number;
  /** 0..1, falls off with distance and near the screen edge */
  alpha: number;
  /** under the pointer or the centre reticle */
  hot: boolean;
}

export interface QuoteView {
  text: string;
  speaker: string;
  role: string;
  year: string;
  context: string;
  alpha: number;
}

/** Long-form entry shown when a hotspot is opened. Content lives in src/data/components.ts. */
export interface ComponentEntry {
  id: string;
  title: string;
  /** one sentence, plain words */
  summary: string;
  facts: { label: string; value: string; basis?: 'Apple' | 'measured' | 'teardown' | 'estimate' }[];
  note?: string;
}

export interface WorkloadView {
  /** null before anything runs */
  active: string | null;
  options: { id: string; title: string; example: string }[];
  stage: { index: number; count: number; caption: string; figure: string } | null;
  /** 0..1 per block, drives the small meters */
  meters: { id: string; label: string; bus: BusId; load: number; value: string }[];
}

export interface AudioView {
  muted: boolean;
  master: number;
  voice: number;
  ambience: number;
  effects: number;
}

export interface Zone {
  id: string;
  title: string;
  /** metres, shown next to the name */
  size: number;
  group: string;
}

/** Where you are on the voyage. */
export interface VoyageView {
  /** 0..1 along the way */
  share: number;
  /** the sights in the order in which you meet them; `at` is the share of the way at which each lies */
  wonders: { id: string; title: string; line: string; at: number; seen: boolean }[];
  /** the one you are in the middle of */
  wonder: number | null;
  /** names pinned to where you have been, once you look back at it */
  names: ScreenCallout[];
  /** nobody has flown on by hand yet */
  waiting: boolean;
  /** counts up whenever you are put somewhere instead of flying there */
  visit: number;
  /** you are out again */
  over: boolean;
}

export interface HudState {
  mode: Mode;
  /** 0..1 while loading */
  progress: number;
  /** seconds since launch */
  time: number;
  /** traveller size in metres: the number on the altimeter */
  size: number;
  /** where you are, e.g. "Rear exhaust" or "Super core 3" */
  place: string;
  telemetry: Telemetry;
  quality: QualityId;
  /** the film is over and rests on its last picture, where the jobs are */
  resting: boolean;
  /** `card`: the second at which its title is due */
  chapter: { index: number; count: number; title: string; t: number; duration: number; card: number } | null;
  chapters: { title: string; duration: number }[];
  paused: boolean;
  /** 0..1 */
  letterbox: number;
  subtitle: string | null;
  quote: QuoteView | null;
  callouts: ScreenCallout[];
  hotspots: ScreenHotspot[];
  inspect: ComponentEntry | null;
  flight: { speed: number; hover: boolean; locked: boolean; boost: boolean } | null;
  voyage: VoyageView | null;
  workload: WorkloadView | null;
  audio: AudioView;
  zones: Zone[];
  zoneMenu: boolean;
  /** the machine is opened up into its layers */
  open: boolean;
  /** the picture alone, for screenshots */
  clean: boolean;
}

export interface HudActions {
  startTour(chapter?: number): void;
  startFlight(): void;
  /** from where you left it, or from just before one of its sights */
  startVoyage(wonder?: string): void;
  togglePause(): void;
  seek(chapter: number, t?: number): void;
  setQuality(id: QualityId): void;
  jump(zone: string): void;
  openZoneMenu(open: boolean): void;
  inspect(id: string | null): void;
  runWorkload(id: string | null): void;
  toggleOpen(): void;
  setAudio(patch: Partial<AudioView>): void;
  toggleClean(): void;
  backToTitle(): void;
}
