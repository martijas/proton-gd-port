/**
 * Notices a machine that cannot keep a level running smoothly, so the game
 * can offer Performance Mode once. Pure: it only reads when frames were
 * drawn, and nothing in the simulation reads it.
 *
 * The rule: 2 s windows of the gaps between drawn frames while a level
 * plays; five in a row with a mean gap over 25 ms (under 40 frames a second
 * for 10 s) is slow. A stretch that is not play (a pause, a menu, loading)
 * starts the count over, so the 10 s are 10 s of one go at the level.
 *
 * The game keeps a second, quicker one over everything it draws, menus
 * included, to ask the page it is framed in to keep still (Game.hostWatch):
 * the same rule with fewer windows, and fewer gaps to a window so that a
 * machine drawing two pictures a second is not left waiting for eight.
 */

/** A window lasts at least this long… */
const WINDOW_MS = 2000;
/** …and holds at least this many gaps between drawn frames, unless the watch is made with another figure. */
const WINDOW_GAPS = 8;
/** A window whose mean gap is over this is slow: under 40 frames a second. */
const SLOW_MS = 25;
/** This many slow windows in a row make the machine slow, unless the watch is made with another figure. */
const SLOW_WINDOWS = 5;
/** A gap this long (and several times the window's mean) is a hitch, not a frame: the frame budget's rule. */
const HITCH_MS = 250;

export class SlowWatch {
  /** The window: from its first drawn frame. NaN: the next one starts it. */
  private winStart = Number.NaN;
  private lastDrawn = Number.NaN;
  private gaps = 0;
  private gapSum = 0;
  /** The last gap was a hitch's length: a second in a row is the machine, not a hitch. */
  private longBefore = false;
  /** Slow windows in a row. */
  private run = 0;
  private latched = false;

  /**
   * @param windows Slow windows in a row that make the machine slow.
   * @param minGaps The fewest gaps between drawn frames a window holds.
   */
  constructor(
    private readonly windows = SLOW_WINDOWS,
    private readonly minGaps = WINDOW_GAPS,
  ) {}

  /** Whether the machine has been found slow. Stays true until `reset`. */
  get slow(): boolean {
    return this.latched;
  }

  /** One frame: its timestamp, whether it drew, and whether a level was being played. */
  frame(now: number, drawn: boolean, playing: boolean): void {
    if (this.latched) return;
    if (!playing) {
      this.winStart = Number.NaN;
      this.longBefore = false;
      this.run = 0;
      return;
    }
    if (!drawn) return;
    if (Number.isNaN(this.winStart)) {
      this.open(now);
      return;
    }
    const gap = now - this.lastDrawn;
    this.lastDrawn = now;
    // As in the frame budget: one long gap is a hitch and is left out, the
    // window's first measured against the slow mark for want of a mean; two
    // long ones in a row are a machine that slow, and count.
    const mean = this.gaps > 0 ? this.gapSum / this.gaps : SLOW_MS;
    const long = gap > HITCH_MS;
    const longBefore = this.longBefore;
    this.longBefore = long;
    if (long && !longBefore && gap > 3 * mean) return;
    this.gaps++;
    this.gapSum += gap;
    if (this.gaps < this.minGaps || now - this.winStart < WINDOW_MS) return;
    this.run = this.gapSum / this.gaps > SLOW_MS ? this.run + 1 : 0;
    if (this.run >= this.windows) this.latched = true;
    this.open(now);
  }

  /** Starts over, the finding included. */
  reset(): void {
    this.winStart = Number.NaN;
    this.longBefore = false;
    this.run = 0;
    this.latched = false;
  }

  private open(now: number): void {
    this.winStart = now;
    this.lastDrawn = now;
    this.gaps = 0;
    this.gapSum = 0;
  }
}

/**
 * Whether a graphics renderer's name (WEBGL_debug_renderer_info's
 * UNMASKED_RENDERER_WEBGL) is one that draws on the CPU: SwiftShader,
 * Mesa's llvmpipe and softpipe, Microsoft's Basic Render Driver.
 */
export function softwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}
