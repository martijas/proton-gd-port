/**
 * Performance Mode's automatic frame budget: how much of the screen's
 * resolution the game draws at, and how often it draws, picked from how the
 * frames have been keeping up. Nothing here touches the simulation: the loop
 * runs every tick whatever this says, so a level plays the same at any step.
 *
 * Pure, no DOM: the loop feeds it one sample per requestAnimationFrame frame.
 *
 * Only a level being played is measured (`playing`): a menu's frames and a
 * level's loading say nothing about how the level will run.
 *
 * Stepping down. A window is 2 s of drawn frames. One whose frames come 1.5x
 * apart from their target acts at once, a slighter miss (1.2x) when the
 * window before missed too, and frames 2.5x apart are judged after 1 s. What
 * is done depends on what is slow:
 *  - the GPU (its own time for a frame is over the target, or frames were
 *    held back waiting for it): the resolution goes down a step (1, 0.75,
 *    0.5), straight to the lowest on a 2.5x miss. The drawing rate is never
 *    cut for a slow GPU: a cap it cannot hold only costs frames, and each
 *    picture shows a press later.
 *  - the frame's own work: the drawing rate is halved, if the machine can
 *    hold that rate. A half rate that is missed is dropped again.
 * No step down is undone while the level plays.
 *
 * Stepping up waits for a safe moment, because a resize is a visible hitch:
 * after enough windows on target, and only when the GPU's time says the
 * sharper picture has room, an upward step is wanted, and `settle()` (attempt
 * start, pause) takes it. A step up that is followed by a step down did not
 * hold, and the wait before the next one doubles.
 */

/** The resolution steps, as a fraction of the size the game would otherwise draw at. */
export const BUDGET_SCALES: readonly number[] = [1, 0.75, 0.5];

/** A window is at least this much time between drawn frames… */
const WINDOW_MS = 2000;
/** …and at least this many intervals. */
const WINDOW_FRAMES = 20;
/** A window this far over its target (GROSS_MISS) is judged as soon as it is this long. */
const EARLY_MS = 1000;
const EARLY_FRAMES = 8;
/** Drawn frames this much slower than their target are missing it. */
const MISS = 1.2;
/** Drawn frames at most this much slower are on target. */
const ON_TARGET = 1.05;
/** A miss this large acts on its first window. */
const CLEAR_MISS = 1.5;
/**
 * A miss this large is judged early, and on the GPU goes straight to the
 * lowest resolution. (Frames come a whole number of refreshes apart, so a
 * frame only just too slow already reads 2x: 2.5x is the first figure that
 * means far too slow.)
 */
const GROSS_MISS = 2.5;
/** A frame whose own work takes this share of the target is CPU-bound. */
const CPU_SHARE = 0.75;
/** A frame whose GPU time is this many targets is GPU-bound… */
const GPU_MISS = 1.2;
/** …and so is a window where this share of the frames was held back for the GPU. */
const HELD_SHARE = 0.1;
/** A step up is wanted only when what it would cost is under this share of the target. */
const UP_ROOM = 0.7;
/** On target this long before an upward step is wanted; doubles after each one that did not hold, up to UP_WAIT_MAX_MS. */
const UP_WAIT_MS = 5000;
const UP_WAIT_MAX_MS = 80_000;
/** A step up has held once it has gone this long without a step down. */
const TRIAL_MS = 20_000;
/** Drawn frames left out of the window after a change: the resize's own hitch. */
const SETTLE_FRAMES = 2;
/** A gap this long (and several times the window's mean) is a hitch, a load or a hidden tab, not a frame. */
const HITCH_MS = 250;
/** The refresh interval is kept within this range: no screen is taken to be slower than 50 Hz. */
const VSYNC_MIN_MS = 4;
const VSYNC_MAX_MS = 20;
const HZ60_MS = 1000 / 60;
/**
 * The half rate is only taken by a machine that can hold it: one drawing
 * frames at most this share of the half rate's own interval apart (35 fps
 * for a half rate of 30). A slower one would only lose frames to the cap.
 */
const HALF_MAX = 0.85;
/** The same for a machine whose own work is what is slow: every frame two refreshes long is a steady 30 it already holds. */
const HALF_MAX_CPU = 1.1;
/** How long the half rate stays untried after it was missed. */
const BLOCK_MS = 60_000;

interface Level {
  step: number;
  half: boolean;
}

export class FrameBudget {
  private step = 0;
  private half = false;
  private pinned: { scale: number; drawFps: number } | null = null;
  /**
   * Whether a level is being played. Only then are frames measured: menus
   * are light and loading is heavy, and neither is the level. A change
   * starts the window over.
   */
  playing = true;
  private wasPlaying = true;

  /** The smallest rAF-to-rAF interval seen (see `vsyncMs`); NaN until seen. */
  private vsyncSeen = Number.NaN;
  /** The three smallest intervals of the current 2 s, smallest first. */
  private low = [Infinity, Infinity, Infinity];
  private lowSince = Number.NaN;
  private lastRaf = Number.NaN;

  /** The last counted drawn frame; NaN: the next one only starts the count (the window's first frame, or the first after `settle`). */
  private lastDrawn = Number.NaN;
  /** The last interval between drawn frames was a hitch's length: a second in a row is the machine, not a hitch. */
  private longBefore = false;
  /** The window: its intervals between drawn frames, their sum, and the sum of those frames' own work. */
  private intervals = 0;
  private intervalSum = 0;
  private workSum = 0;
  /** Every frame of the window, drawn or not, and those held back for the GPU. */
  private frames = 0;
  private heldFrames = 0;
  private skip = 0;

  /** The level a step up at the last `settle` replaced, until its first window is judged. */
  private probe: Level | null = null;
  /** When the last step up was taken; -Infinity once it has held or failed. */
  private lastUp = Number.NEGATIVE_INFINITY;
  /** Time on target, over the windows in a row that were. */
  private goodMs = 0;
  /** The window before missed its target too. */
  private missedBefore = false;
  private upWait = UP_WAIT_MS;
  private wantUp = false;
  private blockHalfUntil = Number.NEGATIVE_INFINITY;

  /** @param capFps The drawing rate at full speed (Performance Mode's cap). */
  constructor(private readonly capFps = 60) {}

  /** The share of the game's own resolution to draw at. */
  get scale(): number {
    return this.pinned ? this.pinned.scale : BUDGET_SCALES[this.step];
  }

  /**
   * The most frames a second to draw. At half rate a whole fraction of the
   * refresh rate, round(Hz / 30) and at least 2, so every drawn frame is the
   * same number of refreshes apart: 30 on a 60 Hz screen, 28.8 on a 144.
   */
  get drawFps(): number {
    if (this.pinned) return this.pinned.drawFps;
    return this.half ? this.halfFps() : this.capFps;
  }

  private halfFps(): number {
    const hz = 1000 / this.vsyncMs;
    return hz / Math.max(2, Math.round(hz / 30));
  }

  /**
   * The screen's refresh interval, from the shortest gaps between frames. It
   * is the least ever seen, not of the last few seconds, and `reset` keeps
   * it: a game that has fallen behind draws every frame late, and its recent
   * gaps say nothing of the screen (a target that followed them would never
   * be missed). Each 2 s offers its third-shortest gap, so one or two stray
   * short ones do not count. A move to a slower screen keeps the faster
   * figure; while the cap is at or below the new screen's rate the target
   * does not change, and only the half rate's spacing is off.
   *
   * A machine that has never once drawn two frames a 60 Hz refresh apart is
   * not taken for a 30 or 20 Hz screen: gaps of 33 or 50 ms are a 60 Hz
   * screen and a slow game. (Taken at their word they made the half rate 15
   * and 10 frames a second, and a target the game could never miss.) Only a
   * gap that is a multiple of 20 ms and not of 16.67 is read as a 50 Hz
   * screen.
   */
  get vsyncMs(): number {
    let v = this.vsyncSeen;
    if (this.low[2] < Infinity && !(this.low[2] >= v)) v = this.low[2];
    if (Number.isNaN(v)) return 1000 / this.capFps;
    if (v > 18) {
      const k = Math.round(v / 20);
      const fifty = k >= 1 && Math.abs(v - k * 20) < 1 && Math.abs(v - Math.round(v / HZ60_MS) * HZ60_MS) >= 1;
      v = fifty ? 20 : HZ60_MS;
    }
    return Math.min(VSYNC_MAX_MS, Math.max(VSYNC_MIN_MS, v));
  }

  /** Whether an upward step is waiting for `settle`. */
  get upWanted(): boolean {
    return this.wantUp && !this.pinned;
  }

  /**
   * Whether frames are being measured now. The loop then has its pacer time
   * the GPU to a few milliseconds: whether the sharper picture has room, and
   * whether a miss is the GPU's at all, cannot be told from a figure that is
   * only good to a refresh.
   */
  get measuring(): boolean {
    return this.playing && !this.pinned;
  }

  /**
   * One requestAnimationFrame frame: its timestamp, whether it drew, how
   * long its own work took (ticks, update, and drawing when it drew), the
   * GPU's time for a frame as the pacer has it (NaN: not known), and whether
   * the frame was held back because the GPU had not finished the ones before.
   */
  frame(now: number, drawn: boolean, workMs: number, gpuMs = Number.NaN, held = false): void {
    const gap = now - this.lastRaf;
    this.lastRaf = now;
    if (gap > 0) this.seeGap(now, gap);
    if (this.playing !== this.wasPlaying) {
      this.wasPlaying = this.playing;
      this.dropWindow();
    }
    if (this.pinned || !this.playing) return;
    if (!Number.isNaN(this.lastDrawn)) {
      this.frames++;
      if (held) this.heldFrames++;
    }
    if (!drawn) return;
    if (this.skip > 0) {
      this.skip--;
      return;
    }
    if (Number.isNaN(this.lastDrawn)) {
      this.lastDrawn = now;
      return;
    }
    const interval = now - this.lastDrawn;
    this.lastDrawn = now;
    const t = this.target();
    // A window's first interval has no mean of its own to be measured
    // against; the target stands in, or a stall there would always count.
    // Two long ones in a row are a machine that slow, and count.
    const mean = this.intervals > 0 ? this.intervalSum / this.intervals : t;
    const long = interval > HITCH_MS;
    const longBefore = this.longBefore;
    this.longBefore = long;
    if (long && !longBefore && interval > 3 * mean) return;
    this.intervals++;
    this.intervalSum += interval;
    this.workSum += workMs;
    // The window's length is the time it has counted, not the clock's: an
    // attempt that ends before the window is full (`settle`) adds to it.
    const m = this.intervalSum / this.intervals;
    const full = this.intervals >= WINDOW_FRAMES && this.intervalSum >= WINDOW_MS;
    const early = this.intervals >= EARLY_FRAMES && this.intervalSum >= EARLY_MS && m >= GROSS_MISS * t;
    if (!full && !early) return;
    const span = this.intervalSum;
    const w = this.workSum / this.intervals;
    const heldShare = this.frames > 0 ? this.heldFrames / this.frames : 0;
    this.openWindow(now);
    this.judge(now, span, m, w, t, gpuMs, heldShare);
  }

  /**
   * A safe moment for a resize (an attempt starting, the pause menu): takes
   * a wanted upward step, the half rate first, then the resolution. The
   * frames around it (the restart's own work) are left out; what the window
   * has counted so far stays, or a player who never lasts 2 s would never be
   * measured.
   */
  settle(): void {
    if (this.pinned) return;
    if (this.wantUp && !this.probe) {
      const from = this.level();
      if (this.half) this.half = false;
      else if (this.step > 0) this.step--;
      this.wantUp = false;
      this.goodMs = 0;
      if (this.half !== from.half || this.step !== from.step) {
        this.probe = from;
        this.lastUp = this.lastRaf;
        this.dropWindow();
        return;
      }
    }
    this.lastDrawn = Number.NaN;
    this.longBefore = false;
    this.skip = SETTLE_FRAMES;
  }

  /**
   * Forgets how the frames have been doing and goes back to full resolution
   * and rate (the mode switched, the tab shown again). The screen's refresh
   * (`vsyncMs`) and a pin stay.
   */
  reset(): void {
    this.step = 0;
    this.half = false;
    this.low = [Infinity, Infinity, Infinity];
    this.lowSince = Number.NaN;
    this.lastRaf = Number.NaN;
    this.dropWindow();
    this.skip = 0;
    this.probe = null;
    this.lastUp = Number.NEGATIVE_INFINITY;
    this.goodMs = 0;
    this.missedBefore = false;
    this.upWait = UP_WAIT_MS;
    this.wantUp = false;
    this.blockHalfUntil = Number.NEGATIVE_INFINITY;
  }

  /**
   * Fixes the scale and the drawing rate, with the controller off (the
   * benchmark measures each step this way): `pin(0.75)`, `pin(0.5)`,
   * `pin(null, 30)` for full resolution at 30. `pin(null)` lets go.
   */
  pin(scale: number | null, drawFps?: number): void {
    if (scale === null && drawFps === undefined) {
      this.pinned = null;
      this.reset();
      return;
    }
    this.pinned = { scale: scale ?? 1, drawFps: drawFps ?? this.capFps };
  }

  private seeGap(now: number, gap: number): void {
    if (Number.isNaN(this.lowSince)) this.lowSince = now;
    const low = this.low;
    if (gap < low[2]) {
      if (gap < low[0]) low.splice(0, 0, gap);
      else if (gap < low[1]) low.splice(1, 0, gap);
      else low.splice(2, 0, gap);
      low.length = 3;
    }
    if (now - this.lowSince >= WINDOW_MS) {
      if (low[2] < Infinity && !(low[2] >= this.vsyncSeen)) this.vsyncSeen = low[2];
      this.low = [Infinity, Infinity, Infinity];
      this.lowSince = now;
    }
  }

  /** A new window, from the drawn frame at `now`. */
  private openWindow(now: number): void {
    this.lastDrawn = now;
    this.intervals = 0;
    this.intervalSum = 0;
    this.workSum = 0;
    this.frames = 0;
    this.heldFrames = 0;
  }

  /** What the window has counted is thrown away, and the next one starts after the change's own hitch. */
  private dropWindow(): void {
    this.openWindow(Number.NaN);
    this.longBefore = false;
    this.skip = SETTLE_FRAMES;
  }

  private level(): Level {
    return { step: this.step, half: this.half };
  }

  /** The interval between drawn frames the current rate asks for. */
  private target(): number {
    return Math.max(this.vsyncMs, 1000 / this.drawFps);
  }

  /**
   * A finished window: `span` ms of counted frames, mean interval `m`
   * between them against the target `t`, mean work `w` of a drawn frame,
   * the GPU's time `g` for one (NaN: unknown) and the share of all frames
   * that were held back for the GPU.
   */
  private judge(now: number, span: number, m: number, w: number, t: number, g: number, heldShare: number): void {
    const ratio = m / t;
    const probe = this.probe;
    this.probe = null;
    if (probe && ratio > MISS) {
      // The step up missed on its first window: back down, and wait longer before the next.
      this.step = probe.step;
      this.half = probe.half;
      this.failedUp();
      this.goodMs = 0;
      this.missedBefore = false;
      this.dropWindow();
      return;
    }
    if (this.lastUp > Number.NEGATIVE_INFINITY && now - this.lastUp >= TRIAL_MS) {
      // The last step up has held.
      this.upWait = UP_WAIT_MS;
      this.lastUp = Number.NEGATIVE_INFINITY;
    }

    const missedBefore = this.missedBefore;
    this.missedBefore = ratio > MISS;
    if (ratio > MISS) {
      this.goodMs = 0;
      this.wantUp = false;
      // The first window to miss slightly may be half the old load (a level
      // starting part way through it), which says little about what is
      // slow; a second one acts. A clear miss acts at once.
      if (ratio < CLEAR_MISS && !missedBefore) return;
      const known = !Number.isNaN(g);
      const cpuBound = w > CPU_SHARE * t;
      // Without the GPU's own time, a frame that is not slow in its own work
      // is taken to be slow on the GPU.
      const gpuBound = known ? g > GPU_MISS * t || heldShare >= HELD_SHARE : !cpuBound;
      const floor = BUDGET_SCALES.length - 1;
      if (gpuBound && this.step < floor) {
        this.step = ratio >= GROSS_MISS ? floor : this.step + 1;
      } else if (this.half) {
        // The half rate itself is missed: the cap then only costs frames.
        this.half = false;
        this.blockHalfUntil = now + BLOCK_MS;
      } else if (
        // Fewer frames help a machine that is slow in its own work, never
        // one known to be waiting on its GPU. Not knowing, the half rate is
        // also what is left once the lowest resolution still misses.
        (known ? cpuBound && !gpuBound : true) &&
        now >= this.blockHalfUntil &&
        m <= ((cpuBound ? HALF_MAX_CPU : HALF_MAX) * 1000) / this.halfFps()
      ) {
        this.half = true;
      } else {
        // Nothing left that would help (or the frames come late for a reason
        // that is neither: a browser that hands out 30 a second).
        return;
      }
      // A step down soon after a step up: the step up did not hold.
      if (this.lastUp > Number.NEGATIVE_INFINITY) this.failedUp();
      this.missedBefore = false;
      this.dropWindow();
      return;
    }
    if (ratio > ON_TARGET) {
      this.goodMs = 0;
      return;
    }
    this.goodMs += span;
    if (this.goodMs >= this.upWait && this.roomUp(w, g)) this.wantUp = true;
  }

  private failedUp(): void {
    this.upWait = Math.min(UP_WAIT_MAX_MS, this.upWait * 2);
    this.lastUp = Number.NEGATIVE_INFINITY;
  }

  /**
   * Whether the next step up has room, by what it would cost: twice the
   * frames at the full rate, or the GPU's time grown with the pixels (it
   * grows by less, so this errs towards staying put). Without the GPU's
   * time, being on target is all there is to go by.
   */
  private roomUp(w: number, g: number): boolean {
    if (this.half) {
      const full = Math.max(this.vsyncMs, 1000 / this.capFps);
      return w < UP_ROOM * full && !(g >= UP_ROOM * full);
    }
    if (this.step === 0) return false;
    const grow = BUDGET_SCALES[this.step - 1] / BUDGET_SCALES[this.step];
    return !(g * grow * grow >= UP_ROOM * this.target());
  }
}
