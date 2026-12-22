// The audio visualizer's level taps: how loud the music and the sound effects
// are right now, as the game's audio engine meters them for the two meters
// at the left of the screen (src/render/levelVisualizer.ts).
//
// The game reads FMOD's metering on each bus every engine update while the
// option is on; here an AnalyserNode per channel on each bus stands in for
// FMOD's peak meter. [gdp FMODAudioEngine::update :74817-74818 (only while
// +1168 is set) -> sub_2F3C28 :63858-63900]

/** One bus's reading, as the engine keeps it. [gdp FMODAudioEngine +1172..+1180 (music), +1184..+1192 (sfx)] */
export class BusMeter {
  /** The level the meter's bars show: eased towards the input while under the falling peak. (+1180) */
  smoothed = 0;
  /** The last peak held. (+1176) */
  peak = 0;
  /** The engine time the peak was taken at, in seconds. (+1172) */
  peakTime = 0;

  /**
   * Takes one update's level. The held peak falls at half a unit a second;
   * a level at or under it eases in at a tenth a step, one over it (or
   * any level while the clock has gone back) becomes the new peak at once.
   * [gdp sub_2F3C28 :63879-63889]
   */
  update(level: number, now: number): void {
    const decay = (now - this.peakTime) * 0.5;
    if (level <= this.peak - decay && decay >= 0) {
      this.smoothed = level * 0.1 + this.smoothed * 0.9;
    } else {
      this.peak = level;
      this.peakTime = now;
      this.smoothed = level;
    }
  }

  /** How long ago the peak was taken. [gdp GJBaseGameLayer::updateAudioVisualizer :434233-434236] */
  peakAge(now: number): number {
    return now - this.peakTime;
  }

  reset(): void {
    this.smoothed = 0;
    this.peak = 0;
    this.peakTime = 0;
  }
}

/**
 * A bus's level from its channels' peaks: their mean for stereo, else the
 * first channel's, taken back to what it was before the bus's volume unless
 * that is 1. A silent bus (volume 0) reads 0 here rather than the game's
 * 0 / 0. [gdp sub_2F3C28 :63870-63878]
 */
export function busLevel(peaks: readonly number[], volume: number): number {
  let level = peaks.length === 2 ? (peaks[0] + peaks[1]) * 0.5 : (peaks[0] ?? 0);
  if (volume !== 1) level = volume > 0 ? level / volume : 0;
  return level;
}

/** The largest absolute sample. */
export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

/** One bus's tap: the bus forced to stereo, split, and an analyser on each side. */
class BusTap {
  private readonly stereo: GainNode;
  private readonly split: ChannelSplitterNode;
  private readonly sides: AnalyserNode[];
  private readonly buffer: Float32Array<ArrayBuffer>;
  /** Each side's peak, refilled by every level(). */
  private readonly peaks = [0, 0];

  constructor(
    ctx: BaseAudioContext,
    private readonly bus: GainNode,
    sink: AudioNode,
  ) {
    // A mono source is copied to both sides, so its mean is its own peak.
    this.stereo = ctx.createGain();
    this.stereo.channelCount = 2;
    this.stereo.channelCountMode = "explicit";
    this.stereo.channelInterpretation = "speakers";
    this.split = ctx.createChannelSplitter(2);
    this.sides = [ctx.createAnalyser(), ctx.createAnalyser()];
    this.buffer = new Float32Array(1024);
    this.stereo.connect(this.split);
    this.sides.forEach((a, i) => {
      a.fftSize = 1024;
      this.split.connect(a, i);
      a.connect(sink);
    });
    bus.connect(this.stereo);
  }

  level(): number {
    const peaks = this.peaks;
    for (let i = 0; i < this.sides.length; i++) {
      this.sides[i].getFloatTimeDomainData(this.buffer);
      peaks[i] = peakOf(this.buffer);
    }
    return busLevel(peaks, this.bus.gain.value);
  }

  detach(): void {
    this.bus.disconnect(this.stereo);
  }
}

/**
 * The two buses' taps and meters. Off, nothing is connected and the meters
 * stay where they were. [gdp GJBaseGameLayer::toggleAudioVisualizer
 * :434284 (engine +1168)]
 */
export class LevelTap {
  readonly music = new BusMeter();
  readonly sfx = new BusMeter();
  private taps: { music: BusTap; sfx: BusTap; sink: GainNode } | null = null;

  constructor(private readonly engine: { ctx: BaseAudioContext; musicBus: GainNode; sfxBus: GainNode }) {}

  get on(): boolean {
    return this.taps !== null;
  }

  setOn(on: boolean): void {
    if (on === this.on) return;
    if (on) {
      const ctx = this.engine.ctx;
      // The analysers are pulled through a silent node, so they run without
      // being heard twice.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      sink.connect(ctx.destination);
      this.taps = { music: new BusTap(ctx, this.engine.musicBus, sink), sfx: new BusTap(ctx, this.engine.sfxBus, sink), sink };
    } else if (this.taps) {
      this.taps.music.detach();
      this.taps.sfx.detach();
      this.taps.sink.disconnect();
      this.taps = null;
    }
  }

  /**
   * The engine's clock, in seconds: every update's delta added up.
   * [gdp FMODAudioEngine::update :74802 (+436)]
   */
  time = 0;

  /**
   * One engine update `dt` seconds on: the clock, then music, then the
   * sound effects. [gdp FMODAudioEngine::update :74802, :74817-74818 ->
   * sub_2F3C28 :63866-63898]
   */
  update(dt: number): void {
    this.time += dt;
    if (!this.taps) return;
    this.music.update(this.taps.music.level(), this.time);
    this.sfx.update(this.taps.sfx.level(), this.time);
  }
}
