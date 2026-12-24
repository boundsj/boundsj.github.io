import type { App, System } from '../core/app';
import type { Cues } from '../core/cues';
import { CUE_DEFAULTS } from '../data/cues';
import type { BusId } from '../data/palette';
import type { WorkloadView } from '../ui/model';
import type { PulseStage } from './pulses';
import type { BlockId, Flow, Scene, Workload, WorkloadStage } from './types';

/** One transfer, as assets/spec/workloads.json states it: gigabytes a second, shared by all the named routes. */
interface Transfer { routes: readonly string[]; gbs: number; reverse?: boolean }
interface Step extends Omit<WorkloadStage, 'flows'> {
  transfers: Transfer[];
  /** shown beside the meter of a block that has a sourced rate */
  rates?: Partial<Record<BlockId, string>>;
}
interface Job extends Omit<Workload, 'stages'> {
  /**
   * Gigabytes a second in one lane that is completely full. Each job is slowed down by its own
   * factor, or a film stream would be invisible beside a language model; within a job every flow
   * is drawn to the same scale.
   */
  full: number;
  steps: Step[];
}

const many = (name: string, n: number): string[] => Array.from({ length: n }, (_, i) => name + '-' + (i + 1));
const MEMORY = many('mem', 16), FEEDS = many('feed', 16), CORES = many('core', 40), CACHES = many('cache', 4);
const RINGS = ['ring-front', 'ring-back'], MEDIA = many('media', 2), SUPERS = many('super', 6), PERFS = many('perf', 12), NEURAL = many('ane', 8);

const to = (gbs: number, ...chain: (readonly string[])[]): Transfer[] => chain.map((routes) => ({ routes, gbs }));
const back = (gbs: number, ...chain: (readonly string[])[]): Transfer[] => chain.map((routes) => ({ routes, gbs, reverse: true }));

/** From the flash chips to memory, and the same roads the other way. Routes are drawn away from memory, except the ones that enter the chip. */
const fromSsd = (gbs: number): Transfer[] => [...to(gbs, ['ssd0'], ['ssd-in'], ['ssd-fabric'], RINGS), ...back(gbs, ['fabric-front'], MEMORY)];
const toSsd = (gbs: number): Transfer[] => [...to(gbs, MEMORY, ['fabric-front']), ...back(gbs, RINGS, ['ssd-fabric'], ['ssd-in'], ['ssd0'])];
const toGpu = (gbs: number): Transfer[] => to(gbs, MEMORY, FEEDS, CORES);
const fromGpu = (gbs: number): Transfer[] => back(gbs, CORES, FEEDS, MEMORY);
const toMedia = (gbs: number): Transfer[] => [...to(gbs, MEMORY, MEDIA), ...back(gbs, RINGS)];
const fromMedia = (gbs: number): Transfer[] => [...back(gbs, MEDIA, MEMORY), ...to(gbs, RINGS)];
const toNeural = (gbs: number): Transfer[] => [...to(gbs, MEMORY, ['ane-in'], ['ane-memory'], NEURAL), ...back(gbs, ['ring-front'])];
/** What the CPU writes goes out through its cache, over the seam and into memory. */
const fromCpu = (gbs: number): Transfer[] => [...back(gbs, ['super-1', 'super-2'], ['super-l2'], ['fabric-front'], ['mem-9', 'mem-11']), ...to(gbs, ['ring-front'])];

const JOBS: readonly Job[] = [
  {
    id: 'llm', title: 'Run LLM Inference', example: 'Llama 7B, 4-bit, 2,048-token prompt', full: 3.2, loopFrom: 5,
    steps: [
      {
        scene: 'storage', caption: 'Weights are read from flash and decrypted on the way into memory.', figure: '3.79 GB at about 10 GB/s', basis: 'derived', seconds: 6,
        transfers: fromSsd(10), load: { ssd: 1, dram: 0.08, slc: 0.08, fabric: 0.2, cpuPerf: 0.1 }, rates: { ssd: 'About 10 GB/s', dram: 'About 10 GB/s' },
      },
      {
        scene: 'cpu', caption: 'The CPU turns your prompt into tokens.', figure: '2,048 token IDs, about 8 KB', basis: 'derived', seconds: 4.5,
        transfers: fromCpu(0.0001), load: { cpuSuper: 0.6, dram: 0.03, fabric: 0.05, slc: 0.05 },
      },
      {
        scene: 'whole', caption: 'The GPU is pointed at the same memory. Nothing is uploaded.', figure: 'Commands only. 3.79 GB stays where it is', basis: 'derived', seconds: 4.5,
        transfers: to(0.0001, ['commands'], ['hub-front', 'hub-back']), load: { cpuSuper: 0.25, gpu: 0.12, fabric: 0.08 },
      },
      {
        // No published figure for memory traffic in this phase. It is limited by arithmetic, so it is drawn far below decode.
        scene: 'gpu', caption: 'Prefill: the whole prompt at once, on the GPU. llama.cpp leaves the Neural Engine idle.', figure: 'About 0.64 s for 2,048 tokens', basis: 'derived', seconds: 5.5,
        transfers: [...toGpu(90), ...to(20, ['hub-front', 'hub-back'], CACHES)], load: { gpu: 1, dram: 0.2, slc: 0.25, fabric: 0.1, cpuPerf: 0.05 },
      },
      {
        scene: 'memory', caption: 'The model saves its working notes on the prompt.', figure: 'About 1.07 GB for 2,048 tokens', basis: 'derived', seconds: 4.5,
        // 1.07 GB in the 0.64 s of the prefill
        transfers: fromGpu(1.7), load: { gpu: 0.8, dram: 0.08, slc: 0.1 },
      },
      {
        scene: 'whole', caption: 'Decode: nearly every weight is read again for each new token.', figure: 'About 455 of 614 GB/s', basis: 'derived', seconds: 6.5,
        transfers: toGpu(455), load: { gpu: 0.7, dram: 0.74, slc: 0.74, fabric: 0.15, cpuPerf: 0.03 }, rates: { dram: 'About 455 GB/s' },
      },
      {
        scene: 'whole', caption: 'One token comes out. The CPU prints it and the loop repeats.', figure: 'One token about every 8.3 ms', basis: 'derived', seconds: 2.6,
        transfers: [...back(0.0001, ['hub-front', 'hub-back'], ['commands']), ...to(0.0001, ['super-l2'], ['super-3', 'super-4'])], load: { gpu: 0.15, cpuSuper: 0.35, dram: 0.04, slc: 0.05, fabric: 0.08 },
      },
    ],
  },
  {
    id: 'render', title: 'Render 3D Frame', example: '3840 × 2160 at 120 frames a second', full: 1.3, loopFrom: 0,
    steps: [
      {
        scene: 'cpu', caption: 'The CPU writes this frame\'s changes into a shared buffer.', figure: 'About 5 MB per frame', basis: 'estimate', seconds: 4,
        transfers: fromCpu(0.6), load: { cpuSuper: 0.6, cpuPerf: 0.3, dram: 0.04, slc: 0.06, fabric: 0.2 },
      },
      {
        scene: 'whole', caption: 'The GPU reads the shapes from the same memory.', figure: 'About 100 to 300 MB per frame', basis: 'estimate', seconds: 4.5,
        transfers: [...toGpu(24), ...to(0.1, ['commands'])], load: { gpu: 0.5, dram: 0.12, slc: 0.2, fabric: 0.1, cpuSuper: 0.15 },
      },
      {
        scene: 'gpu', caption: 'Triangles are sorted into small screen tiles.', figure: 'Tens of MB of lists', basis: 'estimate', seconds: 4,
        transfers: [...fromGpu(5), ...to(5, ['hub-front', 'hub-back'])], load: { gpu: 0.55, dram: 0.06, slc: 0.12 },
      },
      {
        // Nothing crosses the memory interface here, and that is the point.
        scene: 'gpu', caption: 'Each core takes a tile and drops hidden surfaces before shading.', figure: 'About 100 MB per frame stays on the GPU', basis: 'derived', seconds: 4.5,
        transfers: [...to(12, CORES, CACHES), ...back(12, CORES)], load: { gpu: 0.8, dram: 0.03, slc: 0.05 },
      },
      {
        scene: 'gpu', caption: 'Only visible pixels are shaded. On-chip memory goes to whichever shader needs it.', figure: 'About 0.5 to 1.5 GB of textures per frame', basis: 'estimate', seconds: 5.5,
        transfers: [...toGpu(120), ...to(20, CACHES)], load: { gpu: 1, dram: 0.25, slc: 0.45 },
      },
      {
        // The acceleration structure is read from memory; its traffic is not given, so it is drawn as a small share of the textures.
        scene: 'gpu', caption: 'Dedicated units find what each ray hits and report back.', figure: 'About 8.3 million rays, one per pixel', basis: 'derived', seconds: 4.5,
        transfers: [...toGpu(20), ...back(12, CORES)], load: { gpu: 0.95, dram: 0.1, slc: 0.3 },
      },
      {
        scene: 'memory', caption: 'Each finished tile is written out to main memory.', figure: '33.2 MB per frame, about 4.0 GB/s uncompressed', basis: 'derived', seconds: 4,
        transfers: fromGpu(4), load: { gpu: 0.4, dram: 0.05, slc: 0.08 }, rates: { dram: 'About 4.0 GB/s' },
      },
      {
        scene: 'display', caption: 'The display engine scans out the picture.', figure: 'About 29.9 Gb/s of 10-bit pixels', basis: 'derived', seconds: 4.5,
        transfers: [...to(4, MEMORY, ['fabric-back'], ['display-in']), ...back(4, ['ring-back']), ...to(3.7, ['display-out']), ...back(3.7, ['tb-2'], ['tb2'])],
        load: { display: 0.9, tb: 0.4, dram: 0.05, slc: 0.05, fabric: 0.2, gpu: 0.05 }, rates: { dram: 'About 4.0 GB/s', tb: 'About 29.9 Gb/s' },
      },
    ],
  },
  {
    id: 'prores', title: '8K ProRes Transcode', example: '8192 × 4320 at 30 frames a second', full: 0.27, loopFrom: 0,
    steps: [
      {
        scene: 'storage', caption: 'The compressed movie streams in, under a tenth of the SSD\'s speed.', figure: '0.47 GB/s', basis: 'sourced', seconds: 5,
        transfers: fromSsd(0.47), load: { ssd: 0.25, dram: 0.03, slc: 0.03, fabric: 0.08, cpuPerf: 0.05 }, rates: { ssd: '0.47 GB/s', dram: '0.47 GB/s' },
      },
      {
        scene: 'media', caption: 'Fixed-function hardware decodes ProRes, not the CPU cores.', figure: 'About 15.7 MB per frame', basis: 'derived', seconds: 4.5,
        transfers: toMedia(0.47), load: { media: 0.8, dram: 0.03, slc: 0.03, fabric: 0.06, cpuPerf: 0.03 }, rates: { dram: '0.47 GB/s' },
      },
      {
        scene: 'media', caption: 'Unpacked, each frame is about nine times larger.', figure: 'About 141.6 MB per frame, 4.25 GB/s', basis: 'derived', seconds: 5,
        transfers: fromMedia(4.25), load: { media: 1, dram: 0.08, slc: 0.08, fabric: 0.25, cpuPerf: 0.03 }, rates: { dram: 'About 4.25 GB/s' },
      },
      {
        scene: 'gpu', caption: 'Optional: the GPU applies colour or effects in place, with no upload.', figure: 'About 4.25 GB/s in, 4.25 GB/s out', basis: 'derived', seconds: 5,
        transfers: [...toGpu(4.25), ...fromGpu(4.25)], load: { gpu: 0.3, dram: 0.12, slc: 0.12, cpuPerf: 0.03 }, rates: { dram: 'About 8.5 GB/s' },
      },
      {
        // How much of each frame the analysis reads is not published, so it is drawn as a fraction of the full picture.
        scene: 'neural', caption: 'Optional: the Neural Engine follows a face or an object through the same frames.', figure: 'As in Final Cut Pro’s Object Tracker', basis: 'sourced', seconds: 5,
        transfers: toNeural(0.6), load: { ane: 0.7, dram: 0.03, slc: 0.03, fabric: 0.1, cpuPerf: 0.05 },
      },
      {
        scene: 'media', caption: 'A ProRes engine compresses the frame again.', figure: 'About 4.25 GB/s', basis: 'derived', seconds: 5,
        transfers: toMedia(4.25), load: { media: 1, dram: 0.08, slc: 0.08, fabric: 0.25, cpuPerf: 0.03 }, rates: { dram: 'About 4.25 GB/s' },
      },
      {
        scene: 'memory', caption: 'The new, smaller stream lands in memory.', figure: '0.31 GB/s', basis: 'sourced', seconds: 4,
        transfers: fromMedia(0.31), load: { media: 0.7, dram: 0.03, slc: 0.03, fabric: 0.06, cpuPerf: 0.03 }, rates: { dram: '0.31 GB/s' },
      },
      {
        scene: 'storage', caption: 'It is encrypted on the way to flash.', figure: '0.31 GB/s', basis: 'sourced', seconds: 4.5,
        transfers: toSsd(0.31), load: { ssd: 0.2, dram: 0.03, slc: 0.03, fabric: 0.08, cpuPerf: 0.05 }, rates: { ssd: '0.31 GB/s', dram: '0.31 GB/s' },
      },
    ],
  },
];

const BLOCKS: readonly { id: BlockId; label: string; bus: BusId }[] = [
  { id: 'cpuSuper', label: 'Super cores', bus: 'cpu' }, { id: 'cpuPerf', label: 'Performance cores', bus: 'cpu' }, { id: 'gpu', label: 'GPU', bus: 'gpu' },
  { id: 'ane', label: 'Neural Engine', bus: 'ane' }, { id: 'media', label: 'Media engine', bus: 'media' }, { id: 'slc', label: 'System cache', bus: 'memory' },
  { id: 'dram', label: 'Unified memory', bus: 'memory' }, { id: 'ssd', label: 'SSD', bus: 'ssd' }, { id: 'tb', label: 'Thunderbolt', bus: 'tb' },
  { id: 'display', label: 'Display engine', bus: 'display' }, { id: 'fabric', label: 'Fabric', bus: 'fabric' },
];
/** How busy a block is has no published figure for most of them, so the meters say it in words. */
const inWords = (load: number): string => (load < 0.015 ? 'Idle' : load < 0.3 ? 'Light' : load < 0.75 ? 'Busy' : 'Full');

/**
 * Anything that moves can be seen. A few kilobytes of tokens next to 455 GB/s would be nothing at
 * all, so every transfer sends at least a packet now and then, however many roads share it.
 */
const least = (routes: number): number => 0.02 + 0.22 / routes;

/**
 * What drives each road while no job runs: a share of one load cue. The tour and free flight set the
 * loads, the light follows, and a machine that is just on shows a few packets.
 */
const RESTING: readonly { routes: readonly string[]; cue: string; share: number; reverse?: boolean }[] = [
  { routes: MEMORY, cue: 'load.dram', share: 0.75 }, { routes: MEMORY, cue: 'load.dram', share: 0.25, reverse: true },
  { routes: FEEDS, cue: 'load.gpu', share: 0.7 }, { routes: CORES, cue: 'load.gpu', share: 0.6 }, { routes: CORES, cue: 'load.gpu', share: 0.2, reverse: true },
  { routes: ['hub-front', 'hub-back', ...CACHES, 'commands'], cue: 'load.gpu', share: 0.4 },
  { routes: ['fabric-front', 'fabric-back', ...RINGS], cue: 'load.fabric', share: 0.6 }, { routes: ['fabric-front', 'fabric-back', ...RINGS], cue: 'load.fabric', share: 0.3, reverse: true },
  { routes: ['super-l2', ...SUPERS], cue: 'load.cpuSuper', share: 0.6 }, { routes: ['super-l2', ...SUPERS], cue: 'load.cpuSuper', share: 0.3, reverse: true },
  { routes: ['perf-l2-a', 'perf-l2-b', ...PERFS], cue: 'load.cpuPerf', share: 0.6 }, { routes: ['perf-l2-a', 'perf-l2-b', ...PERFS], cue: 'load.cpuPerf', share: 0.3, reverse: true },
  { routes: ['ane-in', 'ane-memory', ...NEURAL], cue: 'load.ane', share: 0.8 },
  { routes: MEDIA, cue: 'load.media', share: 0.6 }, { routes: MEDIA, cue: 'load.media', share: 0.4, reverse: true },
  { routes: ['ssd-in', 'ssd-fabric', 'ssd0'], cue: 'load.ssd', share: 0.8 }, { routes: ['tb-1', 'tb-fabric', 'tb1'], cue: 'load.tb', share: 0.8 },
  { routes: ['display-in', 'display-out'], cue: 'load.display', share: 0.6 }, { routes: ['tb-2', 'tb2'], cue: 'load.display', share: 0.5, reverse: true },
];
/** Not data, but it flows: 12 volts in, the chip's own voltages out. */
const POWER = ['power_in', 'vrm_a', 'vrm_b', 'vrm_c', 'vrm_d'];

/** The three jobs of the last chapter: which roads carry what, how hard each block works, and what to say about it. */
export class Workloads implements System {
  /** called when a job enters a step, with what the step is about, and with null when it stops */
  onStage: (scene: Scene | null) => void = () => {};
  private job: Job | null = null;
  private index = 0;
  private left = 0;
  /** a change that still has to reach the cues, which are only at hand during update */
  private pending: 'start' | 'stop' | null = null;
  private readonly rest: { flow: Flow; cue: string; share: number }[] = [];
  private readonly resting: Flow[];
  private readonly power: Flow[] = POWER.map((route) => ({ route, rate: 0 }));
  /** all flows of the current step, including the power that never stops */
  private flows: Flow[] = [];
  private readonly shown: WorkloadView & { meters: WorkloadView['meters'] };
  private readonly lanes = new Map<string, number>();

  constructor(private readonly die: PulseStage, private readonly board: PulseStage) {
    for (const r of [...die.routes, ...board.routes]) this.lanes.set(r.id, r.lanes);
    for (const { routes, cue, share, reverse = false } of RESTING) for (const route of routes) this.rest.push({ flow: { route, rate: 0, reverse }, cue, share });
    this.resting = [...this.rest.map((r) => r.flow), ...this.power];
    this.shown = {
      active: null, stage: null,
      options: JOBS.map(({ id, title, example }) => ({ id, title, example })),
      meters: BLOCKS.map((b) => ({ ...b, load: 0, value: 'Idle' })),
    };
  }

  get active(): Workload['id'] | null {
    return this.job?.id ?? null;
  }

  /** Start a job from its first step, or stop with null. */
  run(id: string | null): void {
    const job = JOBS.find((j) => j.id === id) ?? null;
    if (!job) return this.idle();
    this.job = job;
    this.enter(0);
  }

  /** Back to a machine that is just on. The load cues return to their resting values and belong to the tour again. */
  idle(): void {
    if (!this.job) return;
    this.job = null;
    this.pending = 'stop';
    this.shown.active = this.shown.stage = null;
    this.onStage(null);
  }

  /** For the interface. The object is reused from frame to frame. */
  view(): WorkloadView {
    return this.shown;
  }

  update(dt: number, app: App): void {
    const { cues } = app;
    if (this.job && (this.left -= dt) <= 0) this.enter(this.index + 1 < this.job.steps.length ? this.index + 1 : this.job.loopFrom);
    if (this.pending) this.brief(cues);
    for (const p of this.power) p.rate = 0.4 * cues.get('power');
    if (!this.job) {
      // The demonstration of shared memory needs the stage to itself.
      const quiet = 1 - 0.9 * cues.get('zerocopy');
      for (const r of this.rest) r.flow.rate = r.share * cues.get(r.cue) * quiet;
    }
    const flows = this.job ? this.flows : this.resting;
    this.die.setFlows(flows);
    this.board.setFlows(flows);

    const rates = this.job?.steps[this.index]!.rates;
    for (let i = 0; i < BLOCKS.length; i++) {
      const m = this.shown.meters[i]!, id = BLOCKS[i]!.id;
      m.load = cues.get('load.' + id);
      m.value = rates?.[id] ?? inWords(m.load);
    }
  }

  private enter(index: number): void {
    const job = this.job!, step = job.steps[index]!;
    this.index = index;
    this.left = step.seconds;
    this.pending = 'start';
    this.flows = [...this.power];
    for (const { routes, gbs, reverse = false } of step.transfers) {
      for (const route of routes) this.flows.push({ route, reverse, rate: Math.min(1, Math.max(least(routes.length), gbs / routes.length / (this.lanes.get(route)! * job.full))) });
    }
    const { caption, figure, scene } = step;
    this.shown.active = job.id;
    this.shown.stage = { index, count: job.steps.length, caption, figure };
    this.onStage(scene);
  }

  /** Tell every block how hard it works now. */
  private brief(cues: Cues): void {
    const step = this.job?.steps[this.index];
    for (const { id } of BLOCKS) cues.set('load.' + id, step ? step.load[id] ?? 0 : CUE_DEFAULTS['load.' + id]!, step ? 0.9 : 2);
    this.pending = null;
  }
}
