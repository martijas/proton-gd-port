/**
 * Performance Mode's automatic frame budget: how much of the screen's
 * resolution the game draws at, and how often it draws, picked from how the
 * frames have been keeping up. Nothing here touches the simulation: the loop
 * runs every tick whatever this says, so a level plays the same at any step.
 *
 * Pure, no DOM: the loop feeds it one sample per requestAnimationFrame frame.
 *
 * Stepping down, at most once every STEP_GAP_MS: a 2 s window whose drawn
 * frames come more than 1.2x apart from their target lowers the resolution a
 * step (1, 0.75, 0.5) when the GPU is what is slow, and halves the drawing
 * rate when the CPU is (fewer pixels would not help it) or the resolution is
 * already at its floor. The window after a step checks it helped; if not, it
 * is undone and not tried again for a minute.
 *
 * Stepping up waits for a safe moment, because a resize is a visible hitch:
 * after enough windows on target an upward step is only wanted, and
 * `settle()` (attempt start, pause, a menu) takes it. A probe that misses
 * its next window goes back down, and the wait before the next one doubles.
 */

/** The resolution steps, as a fraction of the size the game would otherwise draw at. */
export const BUDGET_SCALES: readonly number[] = [1, 0.75, 0.5];

/** A window lasts at least this long… */
const WINDOW_MS = 2000;
/** …and holds at least this many intervals between drawn frames. */
const WINDOW_FRAMES = 20;
/** Drawn frames this much slower than their target are missing it. */
const MISS = 1.2;
/** Drawn frames at most this much slower are on target. */
const ON_TARGET = 1.05;
/** A frame whose own work takes this share of the target is CPU-bound. */
const CPU_SHARE = 0.75;
/** A step down has to cut the frame interval (against its target) by this much to stay. */
const MIN_GAIN = 0.1;
/** The least time between two steps down. */
const STEP_GAP_MS = 3000;
/** How long a step down that did not help stays untried. */
const BLOCK_MS = 60_000;
/** On target this long before an upward step is wanted; doubles after each failed probe, up to UP_WAIT_MAX_MS. */
const UP_WAIT_MS = 5000;
const UP_WAIT_MAX_MS = 80_000;
/** Drawn frames left out of the window after a change: the resize's own hitch. */
const SETTLE_FRAMES = 2;
/** A gap this long (and several times the window's mean) is a hitch, a load or a hidden tab, not a frame. */
const HITCH_MS = 250;
/** The refresh interval is kept within this range. */
const VSYNC_MIN_MS = 4;
const VSYNC_MAX_MS = 50;

interface Level {
  step: number;
  half: boolean;
}

/** The step being checked by the window after it. */
interface Check {
  up: boolean;
  /** What it replaced, to go back to. */
  from: Level;
  /** M / T of the window before a step down. */
  ratio: number;
}

export class FrameBudget {
  private step = 0;
  private half = false;
  private pinned: { scale: number; drawFps: number } | null = null;

  /** The smallest rAF-to-rAF interval seen (see `vsyncMs`); NaN until seen. */
  private vsyncSeen = Number.NaN;
  /** The three smallest intervals of the current window, smallest first. */
  private low = [Infinity, Infinity, Infinity];
  private lowSince = Number.NaN;
  private lastRaf = Number.NaN;

  /** The window: from its first counted drawn frame. NaN: starts at the next one. */
  private winStart = Number.NaN;
  private lastDrawn = Number.NaN;
  /** The last interval between drawn frames was a hitch's length: a second in a row is the machine, not a hitch. */
  private longBefore = false;
  private intervals = 0;
  private intervalSum = 0;
  private workSum = 0;
  private works = 0;
  private skip = 0;

  private lastChange = Number.NEGATIVE_INFINITY;
  private check: Check | null = null;
  private blockScaleUntil = Number.NEGATIVE_INFINITY;
  private blockHalfUntil = Number.NEGATIVE_INFINITY;
  /** Start of the run of on-target windows; NaN while the last one was not. */
  private goodSince = Number.NaN;
  /** The window before missed its target too. */
  private missedBefore = false;
  private upWait = UP_WAIT_MS;
  private wantUp = false;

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
    if (!this.half) return this.capFps;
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
   */
  get vsyncMs(): number {
    let v = this.vsyncSeen;
    if (this.low[2] < Infinity && !(this.low[2] >= v)) v = this.low[2];
    if (Number.isNaN(v)) return 1000 / this.capFps;
    return Math.min(VSYNC_MAX_MS, Math.max(VSYNC_MIN_MS, v));
  }

  /** Whether an upward step is waiting for `settle`. */
  get upWanted(): boolean {
    return this.wantUp && !this.pinned;
  }

  /**
   * One requestAnimationFrame frame: its timestamp, whether it drew, and how
   * long its own work took (ticks, update, and drawing when it drew).
   */
  frame(now: number, drawn: boolean, workMs: number): void {
    const gap = now - this.lastRaf;
    this.lastRaf = now;
    if (gap > 0) this.seeGap(now, gap);
    if (this.pinned || !drawn) return;

    if (this.skip > 0) {
      this.skip--;
      return;
    }
    if (Number.isNaN(this.winStart)) {
      this.openWindow(now);
      return;
    }
    const interval = now - this.lastDrawn;
    this.lastDrawn = now;
    // A window's first interval has no mean of its own to be measured
    // against; the target stands in, or a stall there would always count.
    // Two long ones in a row are a machine that slow, and count.
    const mean = this.intervals > 0 ? this.intervalSum / this.intervals : this.target();
    const long = interval > HITCH_MS;
    const longBefore = this.longBefore;
    this.longBefore = long;
    if (long && !longBefore && interval > 3 * mean) return;
    this.intervals++;
    this.intervalSum += interval;
    this.works++;
    this.workSum += workMs;
    if (this.intervals < WINDOW_FRAMES || now - this.winStart < WINDOW_MS) return;
    const start = this.winStart;
    const m = this.intervalSum / this.intervals;
    const w = this.workSum / this.works;
    this.openWindow(now);
    this.judge(now, start, m, w);
  }

  /**
   * A safe moment for a resize (an attempt starting, the pause menu, a menu):
   * takes a wanted upward step, half rate first, then the resolution. The
   * next window is its probe.
   */
  settle(): void {
    if (!this.upWanted || this.check) return;
    const from = this.level();
    if (this.half) this.half = false;
    else if (this.step > 0) this.step--;
    else {
      this.wantUp = false;
      return;
    }
    this.changed(this.lastRaf, { up: true, from, ratio: 0 });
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
    this.winStart = Number.NaN;
    this.lastDrawn = Number.NaN;
    this.longBefore = false;
    this.skip = 0;
    this.lastChange = Number.NEGATIVE_INFINITY;
    this.check = null;
    this.blockScaleUntil = Number.NEGATIVE_INFINITY;
    this.blockHalfUntil = Number.NEGATIVE_INFINITY;
    this.goodSince = Number.NaN;
    this.missedBefore = false;
    this.upWait = UP_WAIT_MS;
    this.wantUp = false;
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

  private openWindow(now: number): void {
    this.winStart = now;
    this.lastDrawn = now;
    this.intervals = 0;
    this.intervalSum = 0;
    this.works = 0;
    this.workSum = 0;
  }

  private level(): Level {
    return { step: this.step, half: this.half };
  }

  /** A change made: the window starts over after the resize's hitch, and the next one checks it. */
  private changed(now: number, check: Check | null): void {
    this.lastChange = now;
    this.check = check;
    this.wantUp = false;
    this.goodSince = Number.NaN;
    this.winStart = Number.NaN;
    this.skip = SETTLE_FRAMES;
  }

  private target(): number {
    return Math.max(this.vsyncMs, 1000 / this.drawFps);
  }

  /** A finished window: mean interval `m` between drawn frames, mean work `w` of a drawn frame. */
  private judge(now: number, start: number, m: number, w: number): void {
    const t = this.target();
    const ratio = m / t;
    const check = this.check;
    this.check = null;
    if (check?.up && ratio > MISS) {
      // The probe missed: back down, and wait longer before the next.
      this.step = check.from.step;
      this.half = check.from.half;
      this.upWait = Math.min(UP_WAIT_MAX_MS, this.upWait * 2);
      this.changed(now, null);
      return;
    }
    if (check && !check.up && ratio > (1 - MIN_GAIN) * check.ratio) {
      // The step down did not help: undo it, and leave it alone for a while.
      if (this.half !== check.from.half) this.blockHalfUntil = now + BLOCK_MS;
      else this.blockScaleUntil = now + BLOCK_MS;
      this.step = check.from.step;
      this.half = check.from.half;
      this.changed(now, null);
      return;
    }
    if (check?.up) this.upWait = UP_WAIT_MS;

    const missedBefore = this.missedBefore;
    this.missedBefore = ratio > MISS;
    if (ratio > MISS) {
      this.goodSince = Number.NaN;
      this.wantUp = false;
      // The first window to miss after one that did not may be half the old
      // load (a level starting part way through it), which says little about
      // what is slow; the next one acts.
      if (!missedBefore || now - this.lastChange < STEP_GAP_MS) return;
      const from = this.level();
      const cpuBound = w > CPU_SHARE * t;
      if (!cpuBound && this.step < BUDGET_SCALES.length - 1 && now >= this.blockScaleUntil) this.step++;
      else if (!this.half && now >= this.blockHalfUntil) this.half = true;
      else return;
      this.changed(now, { up: false, from, ratio });
      return;
    }
    if (ratio > ON_TARGET) {
      this.goodSince = Number.NaN;
      return;
    }
    if (Number.isNaN(this.goodSince)) this.goodSince = start;
    if ((this.step > 0 || this.half) && now - this.goodSince >= this.upWait) this.wantUp = true;
  }
}
