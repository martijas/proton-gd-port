/**
 * Keeps the page from drawing faster than the GPU finishes.
 *
 * WebGL calls return at once: the browser queues a frame's commands, and a
 * page that hands frames over faster than a small GPU draws them sees every
 * picture, and so the result of every press, several frames late. A fence
 * after each drawn frame tells when the GPU has finished it, and a frame is
 * held (its ticks still run, it draws nothing: the loop's capped-frame path)
 * while too many earlier ones are unfinished. Nothing here reads or changes
 * the simulation, and a frame that does draw is drawn exactly as before.
 *
 * Two unfinished frames are allowed, because a fence's state is only
 * refreshed once per task and a GPU that keeps up would otherwise be held now
 * and then; one, once a frame costs the GPU more than STRICT_ABOVE_MS, where
 * a second frame in the queue is that much more delay for no more frames.
 * Only one whose GPU is what is slow, though: where the page takes as long
 * over a frame as the GPU does, no frame ever waits behind another, and
 * holding one back until the GPU is idle only costs frames (measured, a page
 * 56 ms a frame on a GPU 33 ms a frame: 16.9 frames a second down to 13.4,
 * with nothing shown sooner).
 */

/** The most frames left unfinished on the GPU before the next is held. */
const DEPTH = 2;
/** …and 1 while a frame's GPU time is above this, until it is back below RELAX_BELOW_MS… */
const STRICT_ABOVE_MS = 40;
const RELAX_BELOW_MS = 30;
/**
 * …and is this many times the page's own time for a frame, until it is back
 * below RELAX_OVER_WORK times. One frame at a time means the GPU waits while
 * the page makes the next: at twice the page's time that costs a third of the
 * frames and shows a press two fifths sooner; nearer, it costs more frames
 * than it saves time.
 */
const STRICT_OVER_WORK = 2;
const RELAX_OVER_WORK = 1.5;
/** A fence this old is given up on (a lost context, a driver that never signals). */
const STALE_MS = 1000;
/** How often a held frame's fences are looked at between frames. */
const POLL_MS = 3;
/** The weight of the newest frame in `gpuMs`. */
const EMA = 0.2;
/**
 * This many fences in a row given up on, none finishing in between: fences
 * are not working, and pacing stops until one is seen to finish again.
 */
const STALE_LIMIT = 3;
/**
 * A look says only that a frame finished at some moment since the look
 * before. A figure is taken when that pins it down to this many ms, or to
 * this share of the figure. Otherwise none: a page that is busy for 50 ms
 * between looks would read every frame as 50 ms on the GPU, however fast the
 * GPU is, and be taken for one that is waiting on its GPU.
 */
const SURE_MS = 8;
const SURE_SHARE = 0.25;
/** This many frames in a row finished with no figure taken: the last figure is out of date, and the GPU's time is unknown again. */
const UNSURE_LIMIT = 10;

/** setTimeout and clearTimeout, or a test's stand-ins. */
export interface PacerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: PacerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface Fence {
  sync: WebGLSync;
  /** When its frame was handed over. */
  at: number;
}

export class FramePacer {
  /** The frames handed over and not yet seen finished, oldest first. */
  private readonly fences: Fence[] = [];
  private ema = Number.NaN;
  /** The page's own time for a frame that drew, from its start to its fence, averaged as `ema` is; NaN while unknown. */
  private work = Number.NaN;
  /** When the current frame started. */
  private beganAt = Number.NaN;
  /** When the last fence was seen finished: the GPU could not start the next frame before it. */
  private lastSignal = Number.NEGATIVE_INFINITY;
  /** When the fences were last looked at. */
  private lastLook = Number.NEGATIVE_INFINITY;
  private strict = false;
  /** The last frame was held: the timer looks at the fences until one is free. */
  private waiting = false;
  private timer: unknown = null;
  /** Fences given up on in a row. */
  private staleRun = 0;
  /** Frames in a row that finished with no figure taken. */
  private unsureRun = 0;
  /**
   * Fences are not finishing: nothing is held. Without it every frame would
   * wait out its second on a browser or driver whose fences never signal, and
   * the game would draw two frames a second. A GPU that stood still for a
   * couple of seconds (a level's art going in on a small machine) looks the
   * same, though, so one fence at a time is still made and looked at once a
   * frame, however long it takes: the first to finish starts the pacing
   * again. `reset` keeps it.
   */
  private broken = false;
  /**
   * Also look at the fences between frames while nothing is held, so `gpuMs`
   * is good to a few milliseconds and not to a refresh (a fence is otherwise
   * first looked at by the next frame). Performance Mode's budget asks for it
   * while a level plays; off, a machine that keeps up runs no timer at all.
   */
  fine = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly timers: PacerTimers = realTimers,
  ) {}

  /**
   * A frame's GPU time in ms, averaged over the last few: from when the GPU
   * could start it (handed over, and the frame before finished) to when it
   * was seen finished. NaN while unknown.
   */
  get gpuMs(): number {
    return this.ema;
  }

  /** Frames handed over and not yet seen finished. */
  get unfinished(): number {
    return this.fences.length;
  }

  /** How many frames may be unfinished before the next is held. */
  get depth(): number {
    return this.strict ? 1 : DEPTH;
  }

  /**
   * The start of a frame: takes in the fences that have finished. True when
   * this frame must not draw, the GPU still being behind.
   */
  begin(now: number): boolean {
    this.reap(now);
    this.beganAt = now;
    if (this.broken) return false;
    this.waiting = this.fences.length >= this.depth;
    this.schedule();
    return this.waiting;
  }

  /** After a frame that drew: marks where its commands end. */
  drawn(now: number): void {
    // Given up on: only the one fence that is watched for, no more.
    if (this.broken && this.fences.length > 0) return;
    const gl = this.gl;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    // No fence (the context is lost): nothing to wait for, nothing held.
    if (!sync) return;
    // Without a flush the fence may sit in the page's own buffer and never signal.
    gl.flush();
    this.fences.push({ sync, at: now });
    const work = now - this.beganAt;
    if (work >= 0) this.work = Number.isNaN(this.work) ? work : this.work + EMA * (work - this.work);
    this.schedule();
  }

  /** Forgets every frame in flight and what the GPU's time was (the loop stopped, the picture's size or source changed). */
  reset(): void {
    for (const f of this.fences) this.gl.deleteSync(f.sync);
    this.fences.length = 0;
    this.forget();
    this.work = Number.NaN;
    this.beganAt = Number.NaN;
    this.lastSignal = Number.NEGATIVE_INFINITY;
    this.lastLook = Number.NEGATIVE_INFINITY;
    this.waiting = false;
    this.staleRun = 0;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  /** Takes in every finished fence, oldest first. */
  private reap(now: number): void {
    const gl = this.gl;
    const looked = this.lastLook;
    this.lastLook = now;
    while (this.fences.length > 0) {
      const f = this.fences[0];
      const state = gl.clientWaitSync(f.sync, 0, 0);
      const finished = state !== gl.TIMEOUT_EXPIRED;
      const old = now - f.at >= STALE_MS;
      // (With pacing given up on, the one fence kept is never too old to wait for.)
      if (!finished && (this.broken || !old)) break;
      if (!finished) {
        this.staleRun++;
      } else {
        // One too old says nothing of the GPU's time, nor does the one that
        // ends a stretch of fences not finishing.
        if (!old && !this.broken && state !== gl.WAIT_FAILED) {
          // The GPU could start it at `from`, and finished it between the
          // look before and this one.
          const from = Math.max(f.at, this.lastSignal);
          const ms = now - from;
          if (ms > 0 && now - Math.max(looked, from) <= Math.max(SURE_MS, SURE_SHARE * ms)) this.sample(ms);
          else if (++this.unsureRun >= UNSURE_LIMIT) this.forget();
        }
        this.lastSignal = now;
        this.staleRun = 0;
        this.broken = false;
      }
      gl.deleteSync(f.sync);
      this.fences.shift();
    }
    if (this.staleRun >= STALE_LIMIT) {
      this.reset();
      this.broken = true;
    }
  }

  /** The GPU's time is not known (any more): two frames may be unfinished, as at the start. */
  private forget(): void {
    this.ema = Number.NaN;
    this.strict = false;
    this.unsureRun = 0;
  }

  private sample(ms: number): void {
    this.unsureRun = 0;
    this.ema = Number.isNaN(this.ema) ? ms : this.ema + EMA * (ms - this.ema);
    // (The page's time not known yet: the GPU's alone decides.)
    const g = this.ema;
    if (!this.strict) this.strict = g > STRICT_ABOVE_MS && !(g <= STRICT_OVER_WORK * this.work);
    else if (g < RELAX_BELOW_MS || g < RELAX_OVER_WORK * this.work) this.strict = false;
  }

  /**
   * Between frames a timer only looks: a fence's state changes once per
   * task, so a frame that looked for itself would find the GPU free a whole
   * frame after it was (measured: 16-33% of the frame rate). Nothing is ever
   * drawn from the timer.
   */
  private schedule(): void {
    if (this.timer !== null || this.broken || this.fences.length === 0 || !(this.waiting || this.fine)) return;
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.reap(performance.now());
      if (this.fences.length < this.depth) this.waiting = false;
      this.schedule();
    }, POLL_MS);
  }
}
