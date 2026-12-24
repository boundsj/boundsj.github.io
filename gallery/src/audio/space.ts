import { Vector3 } from 'three/webgpu';
import type { App } from '../core/app';
import { EXPLODE, explodeAmount } from '../data/explode';
import floorplan from '../data/floorplan.json';
import { MM, SOC_ORIGIN } from '../data/layout';
import type { Asset } from './bank';
import { BLOWER_RPM } from './dsp';
import { Loop } from './loop';
import { dB } from './mix';

/** What the sound engine reads from the app. */
export type World = Pick<App, 'cues' | 'universe'>;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const mm = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z).multiplyScalar(MM);

const CASE_CENTRE = mm(0, 51.75, 0), CASE_HALF = mm(98.5, 43.25, 98.5);
/** What four millimetres of aluminium leave of a sound: this much level, and nothing above this. */
const SHUT_LEVEL = -14, SHUT_HZ = 420;
const OPEN_HZ = 19000;
/** From behind you hear half way in through the grille; from the front you hear this much of what leaves it. */
const THROUGH = 0.5, AROUND = 0.35;
/** Level starts to fall at this many of your own lengths, and more slowly than in free air: inside, walls help. */
const CLOSE = 4, FALLOFF = 0.7;
/** The top end is gone at this distance, in lengths. */
const AIR = 60;
/** The edge of the picture is about this far to the side. Hard left and right belong to headphones. */
const SPREAD = 1.4, WIDTH = 0.8;

/**
 * Your ears. Everything is measured in absolute metres, in doubles, and then divided by your size.
 * Frame units would work too, but they change at every handoff; your own length never jumps. The
 * audio graph therefore only sees a level, a colour and a side.
 */
export class Ear {
  gain = 0;
  cutoff = OPEN_HZ;
  side = 0;
  /** How little is in the way, 0 closed aluminium to 1 nothing: to the inside of the machine, and to its grille. */
  inside = 1;
  grille = 1;
  private size = 1;
  private readonly pos = new Vector3();
  private readonly right = new Vector3();
  private readonly back = new Vector3();
  private readonly offset = new Vector3();

  /** Once per frame, before anything is listened to. `lift` is the cue that takes the machine apart. */
  place({ universe: { traveller: t } }: World, lift: number): void {
    this.pos.copy(t.pos);
    this.size = t.size;
    this.right.set(1, 0, 0).applyQuaternion(t.quat);
    this.back.set(0, 0, 1).applyQuaternion(t.quat);

    const p = this.offset.copy(t.pos).sub(CASE_CENTRE);
    const depth = Math.min(CASE_HALF.x - Math.abs(p.x), CASE_HALF.y - Math.abs(p.y), CASE_HALF.z - Math.abs(p.z)) / t.size;
    const entered = smooth((depth + 0.5) / 1.5);
    const behind = smooth((-p.z / Math.hypot(p.x, p.y, p.z, 1e-9) - 0.2) / 0.7);
    this.inside = 1 - (1 - entered) * (1 - THROUGH * behind) * (1 - explodeAmount('housing', lift));
    this.grille = AROUND + (1 - AROUND) * behind;
  }

  /** Fill in gain, cutoff and side for a thing at `at` that reaches `half` each way, with `open` as above. */
  listen(at: Vector3, half: Vector3, open: number): void {
    const o = this.offset.copy(at).sub(this.pos);
    // You hear a thing from its nearest point, so a chip you are standing on is all around you.
    o.set(shorten(o.x, half.x), shorten(o.y, half.y), shorten(o.z, half.z)).divideScalar(this.size);
    const d = o.length();
    this.side = WIDTH * Math.max(-1, Math.min(1, (SPREAD * o.dot(this.right)) / (d + 0.7)));
    // Two loudspeakers cannot put a sound behind you. Losing a little top end can.
    const behind = clamp01(o.dot(this.back) / (d + 0.7));
    this.gain = (1 + d / CLOSE) ** -FALLOFF * dB(SHUT_LEVEL * (1 - open));
    this.cutoff = (SHUT_HZ * (OPEN_HZ / SHUT_HZ) ** open * (1 - 0.4 * behind)) / (1 + d / AIR);
  }
}

const shorten = (x: number, by: number): number => Math.sign(x) * Math.max(0, Math.abs(x) - by);

interface Source {
  loop: Loop;
  /** assembled position, metres */
  rest: Vector3;
  half: Vector3;
  /** node in data/explode.ts that carries it when the machine opens, or null if it stays */
  part: string | null;
  at: Vector3;
}

const die = (d: { x: number[]; z: number[] }): { rest: Vector3; half: Vector3 } => ({
  rest: mm((d.x[0]! + d.x[1]!) / 2, 0.5, (d.z[0]! + d.z[1]!) / 2).add(SOC_ORIGIN),
  half: mm((d.x[1]! - d.x[0]!) / 2, 0.4, (d.z[1]! - d.z[0]!) / 2),
});

/** Sound with a place: the two blowers, the grille they breathe out through, both halves of the chip, and the storage card. */
export class Space {
  private readonly blowers: Source[];
  private readonly exhaust: Source;
  private readonly gpu: Source;
  private readonly cpu: Source;
  private readonly ssd: Source;

  constructor(ctx: BaseAudioContext, private readonly ear: Ear, assets: { blower: Asset; wind: Asset; hum: Asset; flash: Asset }, out: AudioNode, room: AudioNode) {
    const send = new GainNode(ctx, { gain: 0.3 });
    send.connect(room);
    const source = (asset: Asset, rest: Vector3, half: Vector3, part: string | null = null): Source => ({
      loop: new Loop(ctx, asset, { glide: 0.04, panned: true }).connect(out, send), rest, half, part, at: rest.clone(),
    });
    this.blowers = [-48.5, 48.5].map((x) => source(assets.blower, mm(x, 67.8, 37), mm(27, 13.5, 27), 'impeller_l'));
    // As wide as the grille itself, so passing through a hole puts you in the middle of the stream.
    this.exhaust = source(assets.wind, mm(0, 66.3, -98.5), mm(85, 24, 2), 'housing');
    const gpu = die(floorplan.dies.gpu), cpu = die(floorplan.dies.cpu);
    this.gpu = source(assets.hum, gpu.rest, gpu.half);
    this.cpu = source(assets.hum, cpu.rest, cpu.half);
    this.ssd = source(assets.flash, mm(67.4, 31.1, 59), mm(16.5, 2.3, 17), 'ssd_module');
  }

  /** `own`: how much of the chip's hum there may be, 0 while there is music instead. */
  update({ cues }: World, lift: number, own = 1): void {
    // Published range is about 1,000 to 3,625 rpm. Pitch follows speed; loudness roughly its square.
    // On the voyage the wheel is stopped, or as good as, and you hear it run down.
    const { ear } = this, turning = 1 - 0.95 * cues.get('rest'), rpm = (1000 + 2625 * clamp01(cues.get('fan'))) * turning, effort = (rpm / turning / 3625) ** 1.8 * (0.25 + 0.75 * turning);
    this.blowers.forEach((b, i) => {
      // Two fans are never quite in step, and the slow beat between them is what gives them away.
      this.emit(b, lift, ear.inside, effort, (rpm / BLOWER_RPM) * (i ? 1.006 : 0.994), OPEN_HZ);
    });
    // Air is forced through the holes only while the shell is on.
    this.emit(this.exhaust, lift, ear.grille, 0.8 * effort * (1 - explodeAmount('housing', lift)), 1, 2200 + 5000 * effort);

    const memory = 0.25 * cues.get('load.dram');
    this.hum(this.gpu, lift, 1, Math.max(cues.get('load.gpu'), 0.7 * cues.get('load.media')) + memory, own);
    // A fourth above, so the two halves of the chip can be told apart without disagreeing.
    this.hum(this.cpu, lift, 4 / 3, Math.max(cues.get('load.cpuSuper'), 0.8 * cues.get('load.cpuPerf'), 0.8 * cues.get('load.ane')) + memory, own);

    const ssd = clamp01(cues.get('load.ssd'));
    this.emit(this.ssd, lift, ear.inside, ssd ** 0.7, 0.92 + 0.16 * ssd, 2500 * 2 ** (2 * ssd));
  }

  /** More work is louder, brighter and a shade higher. */
  private hum(s: Source, lift: number, rate: number, work: number, share: number): void {
    const load = clamp01(work);
    this.emit(s, lift, this.ear.inside, (0.12 + 0.88 * load ** 0.8) * share, rate * (1 + 0.04 * load), 170 * 2 ** (4.6 * load));
  }

  private emit(s: Source, lift: number, open: number, level: number, rate: number, cutoff: number): void {
    if (s.part) {
      const [x, y, z] = EXPLODE[s.part]!.to, k = explodeAmount(s.part, lift) * MM;
      s.at.set(s.rest.x + x * k, s.rest.y + y * k, s.rest.z + z * k);
    }
    this.ear.listen(s.at, s.half, open);
    s.loop.set(level * this.ear.gain, rate, Math.min(cutoff, this.ear.cutoff), this.ear.side);
  }
}
