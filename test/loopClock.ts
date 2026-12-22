// A fake requestAnimationFrame and performance.now for driving GameLoop in
// node: the test decides when each frame comes and how long its work takes.

export interface FakeClock {
  /** The clock, in ms; performance.now() returns it. */
  t: number;
  /** Delivers the pending requestAnimationFrame callback at time `at`. */
  frame(at: number): void;
  /** Puts the real performance.now and the absent rAF back. */
  restore(): void;
}

export function fakeClock(start = 1000): FakeClock {
  const g = globalThis as unknown as Record<string, unknown>;
  const realNow = performance.now;
  const hadRaf = "requestAnimationFrame" in g;
  const realRaf = g.requestAnimationFrame;
  const realCancel = g.cancelAnimationFrame;
  let pending: ((now: number) => void) | null = null;
  const clock: FakeClock = {
    t: start,
    frame(at: number) {
      clock.t = at;
      const cb = pending;
      pending = null;
      cb?.(at);
    },
    restore() {
      performance.now = realNow;
      if (hadRaf) {
        g.requestAnimationFrame = realRaf;
        g.cancelAnimationFrame = realCancel;
      } else {
        delete g.requestAnimationFrame;
        delete g.cancelAnimationFrame;
      }
    },
  };
  performance.now = () => clock.t;
  g.requestAnimationFrame = (cb: (now: number) => void) => {
    pending = cb;
    return 1;
  };
  g.cancelAnimationFrame = () => {
    pending = null;
  };
  return clock;
}
