import type { System } from '../core/app';
import { recall, remember } from '../core/store';
import type { AudioView } from '../ui/model';
import { type Asset, Bank } from './bank';
import { Beds } from './beds';
import { Desk } from './desk';
import { Sweep, Thruster } from './flight';
import { DEFAULT_VIEW, LOUDNESS, SHOTS } from './mix';
import { Motion } from './motion';
import { Narrator } from './narrator';
import { Power } from './power';
import { type PlayOptions, Shots } from './shots';
import { Ear, Space, type World } from './space';
import { AMBIENT, type AmbientId, MUSIC, type MusicId, NOTES, SFX, type ShotId } from './types';
import { type Levels, type Score, VoyageSound } from './voyage';

const STORE = 'mst.audio';
const MUTE = 0.05, UNMUTE = 0.12;

/** Everything that needs a running context. */
interface Rig { desk: Desk; beds: Beds; space: Space; thruster: Thruster; sweep: Sweep; shots: Shots; voyage: VoyageSound }

/**
 * All the sound in the app. Everything else is reached through this class.
 *
 *   const audio = new AudioEngine();            // early: files load behind the title screen
 *   app.systems.push(tour, flight, sim, audio); // last, so it hears this frame and not the previous one
 *   audio.voice(chapter.id, t - chapter.voiceAt);        // every frame of the tour
 *   audio.setFlight(state.flight);                       // every frame; null when nobody is flying
 *   audio.setVoyage(voyage.scorer.score);                // every frame; null when nobody is on the voyage
 *   audio.play('confirm');
 *
 * It reads where you are and how big you are from the universe, and the cues fan, rest, lift and load.*.
 * It writes nothing back, except the time the narration is at.
 *
 * Files are runtime/audio/ambient/<id>.mp3, music/<id>.mp3, sfx/<id>.mp3 and vo/<chapter id>.mp3 (types.ts). They need
 * no preparation: loops are closed, silence is trimmed and loudness is set when they arrive (bank.ts,
 * dsp.ts). Any of them may be missing; it is then silent, and is picked up within a minute of turning up.
 * The blowers, the chip, the storage, the sweeps and every single note are computed and need no files.
 *
 * To rebalance, change mix.ts.
 */
export class AudioEngine implements System {
  private readonly bank = new Bank();
  private readonly narrator = new Narrator(this.bank);
  private readonly motion = new Motion();
  private readonly ear = new Ear();
  private readonly power: Power;
  private readonly beds: Record<AmbientId, Asset>;
  private readonly shots: Record<ShotId, Asset>;
  private readonly thruster: Asset;
  private readonly steam: Asset;
  private readonly music: Record<MusicId, Asset>;
  private readonly computed: Record<'blower' | 'hum' | 'flash' | 'wind' | 'drops' | 'deep', Asset>;
  private settings: Readonly<AudioView> = load();
  private rig: Rig | null = null;
  private flying = false;
  private boost = false;
  private score: Readonly<Score> | null = null;

  constructor() {
    const { bank } = this;
    this.shots = Object.fromEntries([
      ...SFX.map((id) => [id, bank.open(`sfx/${id}`, 'shot', SHOTS[id].loudness)]),
      ...NOTES.map((id) => [id, bank.open(id, 'note', SHOTS[id].loudness)]),
    ]) as Record<ShotId, Asset>;
    this.beds = Object.fromEntries(AMBIENT.map((id) => [id, bank.open(`ambient/${id}`, 'loop', LOUDNESS.bed)])) as Record<AmbientId, Asset>;
    this.thruster = bank.open('sfx/thruster', 'loop', LOUDNESS.thruster);
    this.computed = {
      blower: bank.open('blower', 'computed', LOUDNESS.blower),
      hum: bank.open('hum', 'computed', LOUDNESS.hum),
      flash: bank.open('flash', 'computed', LOUDNESS.flash),
      wind: bank.open('wind', 'computed', LOUDNESS.sweep),
      drops: bank.open('drops', 'computed', LOUDNESS.drops),
      deep: bank.open('deep', 'computed', LOUDNESS.deep),
    };
    // The largest files, and nobody needs them on the title screen: last.
    this.steam = bank.open('sfx/steam', 'loop', LOUDNESS.steam);
    this.music = Object.fromEntries(MUSIC.map((id) => [id, bank.open(`music/${id}`, 'loop', id === 'city' ? LOUDNESS.city : LOUDNESS.theme)])) as Record<MusicId, Asset>;
    this.power = new Power((ctx) => this.build(ctx), (up, seconds) => this.rig?.desk.open(up && !this.settings.muted, seconds));
  }

  update(dt: number, world: World): void {
    this.bank.pump();
    this.motion.update(dt, world.universe.traveller);
    if (!this.rig || !this.power.running) return;
    const { desk, beds, space, thruster, sweep, shots, voyage } = this.rig;
    const { size } = world.universe.traveller, lift = world.cues.get('lift');
    this.narrator.update();
    desk.update(this.settings, this.narrator.speaking);
    desk.room.update(size);
    this.ear.place(world, lift);
    beds.update(dt, size, this.motion.growth, voyage.own);
    space.update(world, lift, voyage.own);
    thruster.update(dt, this.motion, this.flying, this.boost);
    voyage.update(dt, this.score);
    // A recorded dive leads; the sweep only fills in underneath.
    sweep.update(size, this.motion, shots.sounding('shrink') || shots.sounding('grow') ? 0.45 : 1);
  }

  /**
   * Keep the narration in step with the film. Call it every frame with the chapter and the time in
   * seconds since its clip should have started; negative means not yet.
   *
   * Let the time run and it speaks, hold it still to pause, jump it to seek, pass null or stop calling
   * to end. The answer is the time actually being heard, eased so the picture stays smooth: use it as
   * your clock. It is null while there is nothing to follow (no file, no sound allowed yet, paused, just
   * after a jump, before or after the clip), and then the film runs on its own time.
   */
  voice(chapterId: string | null, t = 0): number | null {
    return this.narrator.follow(chapterId, t, this.power.running);
  }

  /** Play an effect once. Silent if its file is not there, or if it was just played. */
  play(id: ShotId, options?: PlayOptions): void {
    this.rig?.shots.play(id, options);
  }

  /** Fade out one effect, or all of them: after a seek, or on the way back to the title. */
  stop(id?: ShotId, seconds?: number): void {
    this.rig?.shots.stop(id, seconds);
  }

  /** The engine you fly with; null on the guided tour. HudState.flight fits. Plays the boost effect by itself. */
  setFlight(state: { boost: boolean } | null): void {
    this.flying = state !== null;
    const boost = state?.boost ?? false;
    if (boost && !this.boost) this.play('boost');
    this.boost = boost;
  }

  /** What the voyage sounds like where you are; null in the other modes. */
  setVoyage(score: Readonly<Score> | null): void {
    this.score = score;
  }

  /** How strong the low, middle and high notes of the chip's music are at this moment; null while no sound may play. */
  get levels(): Readonly<Levels> | null {
    return this.rig && this.power.running ? this.rig.voyage.levels : null;
  }

  setAudio(patch: Partial<AudioView>): void {
    const muted = patch.muted ?? this.settings.muted;
    if (muted !== this.settings.muted) this.rig?.desk.open(!muted, muted ? MUTE : UNMUTE);
    this.settings = sane({ ...this.settings, ...patch });
    save(this.settings);
  }

  /** The same object until something changes. */
  view(): AudioView {
    return this.settings;
  }

  /** Resolves when every sound asked for so far is here or known to be missing. */
  ready(): Promise<void> {
    return this.bank.settled();
  }

  async dispose(): Promise<void> {
    this.rig = null;
    this.bank.dispose();
    await this.power.dispose();
  }

  private build(ctx: BaseAudioContext): void {
    const desk = new Desk(ctx), { ambience, effects } = desk, { computed } = this;
    this.rig = {
      desk,
      beds: new Beds(ctx, this.beds, ambience.dry),
      space: new Space(ctx, this.ear, computed, ambience.dry, ambience.wet),
      thruster: new Thruster(ctx, this.thruster, effects.dry, effects.wet),
      sweep: new Sweep(ctx, computed.wind, effects.dry, effects.wet),
      shots: new Shots(ctx, this.shots, this.ear, effects.dry, effects.wet),
      voyage: new VoyageSound(ctx, { music: this.music, steam: this.steam, ...computed }, ambience.dry, ambience.wet),
    };
    this.narrator.connect(ctx, desk.voice.dry);
  }
}

const unit = (x: unknown, fallback: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : fallback);

/** Whatever comes in, from a slider or from an old version's storage, five valid values come out. */
function sane(v: Partial<Record<keyof AudioView, unknown>>): Readonly<AudioView> {
  const d = DEFAULT_VIEW;
  return Object.freeze({ muted: v.muted === true, master: unit(v.master, d.master), voice: unit(v.voice, d.voice), ambience: unit(v.ambience, d.ambience), effects: unit(v.effects, d.effects) });
}

function load(): Readonly<AudioView> {
  try {
    return sane((JSON.parse(recall(STORE) ?? '{}') ?? {}) as Partial<AudioView>);
  } catch {
    return DEFAULT_VIEW;
  }
}

const save = (view: Readonly<AudioView>): void => remember(STORE, JSON.stringify(view));
