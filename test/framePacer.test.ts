// FramePacer with a made-up GPU: fences that finish when the test says, and
// timers the test fires, so each rule can be seen on its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FramePacer, type PacerTimers } from "../src/engine/gl/framePacer";
import { fakeClock, type FakeClock } from "./loopClock";

interface Sync {
  done: boolean;
  deleted: boolean;
  failed?: boolean;
}

class FakeGl {
  readonly SYNC_GPU_COMMANDS_COMPLETE = 0x9117;
  readonly ALREADY_SIGNALED = 0x911a;
  readonly TIMEOUT_EXPIRED = 0x911b;
  readonly CONDITION_SATISFIED = 0x911c;
  readonly WAIT_FAILED = 0x911d;
  readonly syncs: Sync[] = [];
  flushes = 0;
  /** The context is lost: no fence can be made. */
  lost = false;

  fenceSync(): Sync | null {
    if (this.lost) return null;
    const s = { done: false, deleted: false };
    this.syncs.push(s);
    return s;
  }
  flush(): void {
    this.flushes++;
  }
  clientWaitSync(s: Sync): number {
    assert.equal(s.deleted, false, "a deleted fence is never asked about");
    if (s.failed) return this.WAIT_FAILED;
    return s.done ? this.ALREADY_SIGNALED : this.TIMEOUT_EXPIRED;
  }
  deleteSync(s: Sync): void {
    s.deleted = true;
  }
}

class Rig {
  readonly clock: FakeClock = fakeClock(1000);
  readonly gl = new FakeGl();
  /** The timer the pacer has set, if any. */
  pending: (() => void) | null = null;
  timersSet = 0;
  readonly pacer: FramePacer;

  constructor() {
    const timers: PacerTimers = {
      set: (fn) => {
        assert.equal(this.pending, null, "one timer at a time");
        this.pending = fn;
        this.timersSet++;
        return fn;
      },
      clear: () => {
        this.pending = null;
      },
    };
    this.pacer = new FramePacer(this.gl as unknown as WebGL2RenderingContext, timers);
  }

  /** Moves the clock on and fires the pending timer. */
  tick(ms = 3): void {
    this.clock.t += ms;
    const fn = this.pending;
    this.pending = null;
    fn?.();
  }

  /** A frame at the clock's time: true when it drew. */
  frame(): boolean {
    if (this.pacer.begin(this.clock.t)) return false;
    this.pacer.drawn(this.clock.t);
    return true;
  }

  /**
   * A frame that draws, whose fence finishes `gpuMs` later with the pacer
   * looking every 3 ms meanwhile (as its timer does while a frame is held).
   */
  timed(gpuMs: number): void {
    this.worked(0, gpuMs);
  }

  /** The same, with `workMs` of the page's own work between the frame's start and its fence. */
  worked(workMs: number, gpuMs: number): void {
    assert.equal(this.pacer.begin(this.clock.t), false);
    this.clock.t += workMs;
    this.pacer.drawn(this.clock.t);
    const sync = this.gl.syncs[this.gl.syncs.length - 1];
    for (let waited = 0; waited < gpuMs; waited += 1) {
      this.clock.t += 1;
      if (waited + 1 >= gpuMs) sync.done = true;
      this.pacer.begin(this.clock.t);
    }
  }

  done(): void {
    this.clock.restore();
  }
}

function withRig(body: (rig: Rig) => void): void {
  const rig = new Rig();
  try {
    body(rig);
  } finally {
    rig.done();
  }
}

test("no more than two frames are left unfinished: the third is held until one is done", () => {
  withRig((rig) => {
    assert.equal(rig.frame(), true);
    rig.clock.t += 8;
    assert.equal(rig.frame(), true, "one unfinished frame holds nothing");
    assert.equal(rig.pacer.unfinished, 2);
    assert.equal(rig.gl.flushes, 2, "each fence is flushed");
    rig.clock.t += 8;
    assert.equal(rig.frame(), false);
    assert.equal(rig.gl.syncs.length, 2, "a held frame makes no fence");
    rig.clock.t += 8;
    assert.equal(rig.frame(), false, "still held");
    rig.gl.syncs[0].done = true;
    rig.clock.t += 8;
    assert.equal(rig.frame(), true);
    assert.equal(rig.gl.syncs[0].deleted, true);
    assert.equal(rig.pacer.unfinished, 2);
    assert.equal(rig.pacer.depth, 2);
  });
});

test("fences are taken in oldest first: a later one is not asked about before the earlier is done", () => {
  withRig((rig) => {
    rig.frame();
    rig.clock.t += 16;
    rig.frame();
    rig.gl.syncs[1].done = true;
    rig.clock.t += 16;
    assert.equal(rig.frame(), false);
    assert.equal(rig.pacer.unfinished, 2);
    rig.gl.syncs[0].done = true;
    rig.clock.t += 16;
    assert.equal(rig.frame(), true);
    assert.equal(rig.pacer.unfinished, 1);
  });
});

test("while a frame is held a timer looks at the fences, and stops once the GPU is free", () => {
  withRig((rig) => {
    rig.frame();
    rig.clock.t += 8;
    rig.frame();
    assert.equal(rig.pending, null, "nothing held: no timer");
    rig.clock.t += 8;
    assert.equal(rig.frame(), false);
    assert.notEqual(rig.pending, null);
    rig.tick();
    rig.tick();
    assert.notEqual(rig.pending, null, "still behind: the timer goes on");
    assert.equal(rig.gl.syncs.length, 2, "the timer never draws");
    rig.gl.syncs[0].done = true;
    rig.tick();
    assert.equal(rig.pacer.unfinished, 1);
    assert.equal(rig.pacer.gpuMs, 25, "seen done by the timer, 25 ms after it was handed over");
    assert.equal(rig.pending, null, "free: the timer stops");
    assert.equal(rig.frame(), true, "the next frame finds the GPU free");
  });
});

test("the GPU's time runs from when it could start a frame to when the frame is seen done", () => {
  withRig((rig) => {
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
    // Frame A at 1000, B at 1016; A is done by 1030, B by 1050.
    // (Looked at every few ms, as the timer does while a frame is held.)
    rig.frame();
    rig.clock.t = 1016;
    rig.frame();
    rig.clock.t = 1026;
    rig.pacer.begin(rig.clock.t);
    rig.clock.t = 1030;
    rig.gl.syncs[0].done = true;
    rig.pacer.begin(rig.clock.t);
    assert.equal(rig.pacer.gpuMs, 30);
    // B could not start before A finished: 20 ms, not the 34 since it was handed over.
    rig.clock.t = 1046;
    rig.pacer.begin(rig.clock.t);
    rig.clock.t = 1050;
    rig.gl.syncs[1].done = true;
    rig.pacer.begin(rig.clock.t);
    assert.ok(Math.abs(rig.pacer.gpuMs - (30 + 0.2 * (20 - 30))) < 1e-9);
  });
});

test("a look long after the one before gives no figure: the frame finished at some moment in between", () => {
  // A page 50 ms over each frame, on a GPU that takes 12: every fence is
  // seen done a whole frame's work after it was made. Read as the GPU's
  // time, that is 54 ms a frame, and a page waiting on nothing but itself
  // would be held to one frame at a time.
  withRig((rig) => {
    for (let i = 0; i < 40; i++) {
      assert.equal(rig.pacer.begin(rig.clock.t), false, "never held");
      if (i > 0) rig.gl.syncs[i - 1].done = true;
      rig.clock.t += 50;
      rig.pacer.drawn(rig.clock.t);
      rig.clock.t += 4;
    }
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
    assert.equal(rig.pacer.depth, 2);
  });
  // Two seen done in one look: the second could have started at any moment since the look before.
  withRig((rig) => {
    rig.frame();
    rig.clock.t += 2;
    rig.frame();
    rig.clock.t += 2;
    rig.pacer.begin(rig.clock.t);
    rig.clock.t += 2;
    rig.gl.syncs[0].done = true;
    rig.gl.syncs[1].done = true;
    rig.pacer.begin(rig.clock.t);
    assert.equal(rig.pacer.unfinished, 0);
    assert.equal(rig.pacer.gpuMs, 6, "the first one's figure alone");
  });
});

test("a figure that is no longer borne out is forgotten", () => {
  withRig((rig) => {
    for (let i = 0; i < 3; i++) rig.timed(60);
    assert.equal(rig.pacer.depth, 1);
    // From here every frame is seen done long after the look before: nine say nothing new…
    const blindFrame = () => {
      rig.pacer.begin(rig.clock.t);
      rig.pacer.drawn(rig.clock.t);
      rig.gl.syncs[rig.gl.syncs.length - 1].done = true;
      rig.clock.t += 50;
    };
    for (let i = 0; i < 10; i++) blindFrame();
    assert.ok(rig.pacer.gpuMs > 40);
    assert.equal(rig.pacer.depth, 1);
    // …the tenth, that the old figure is not to be gone by.
    blindFrame();
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
    assert.equal(rig.pacer.depth, 2);
  });
});

test("one frame at a time only where the GPU is what is slow: not while the page takes as long over a frame", () => {
  withRig((rig) => {
    // 60 ms on the GPU, 50 ms of the page's own work a frame: no frame waits behind another.
    for (let i = 0; i < 12; i++) rig.worked(50, 60);
    assert.ok(rig.pacer.gpuMs > 40);
    assert.equal(rig.pacer.depth, 2);
    // The page gets quicker (10 ms): now the GPU is what frames wait for.
    for (let i = 0; i < 12; i++) rig.worked(10, 60);
    assert.equal(rig.pacer.depth, 1);
    // Between the marks (60 against 1.5 and 2 times 35) it stays at one…
    for (let i = 0; i < 20; i++) rig.worked(35, 60);
    assert.equal(rig.pacer.depth, 1);
    // …and goes back to two once the page is the slow one again.
    for (let i = 0; i < 20; i++) rig.worked(50, 60);
    assert.equal(rig.pacer.depth, 2);
  });
});

test("above 40 ms a frame only one may be unfinished; back to two below 30 ms", () => {
  withRig((rig) => {
    assert.equal(rig.pacer.depth, 2);
    rig.timed(39);
    assert.equal(rig.pacer.depth, 2, "39 ms is not above the mark");
    for (let i = 0; i < 3; i++) rig.timed(60);
    assert.ok(rig.pacer.gpuMs > 40);
    assert.equal(rig.pacer.depth, 1);
    // One unfinished frame now holds the next.
    assert.equal(rig.frame(), true);
    rig.clock.t += 16;
    assert.equal(rig.frame(), false);
    rig.gl.syncs[rig.gl.syncs.length - 1].done = true;
    rig.clock.t += 16;
    rig.pacer.begin(rig.clock.t);
    // Between the marks it stays at one.
    while (rig.pacer.gpuMs > 31) rig.timed(30);
    assert.equal(rig.pacer.depth, 1);
    while (rig.pacer.gpuMs >= 30) rig.timed(10);
    assert.equal(rig.pacer.depth, 2);
  });
});

test("a fence that never finishes is dropped after a second", () => {
  withRig((rig) => {
    rig.frame();
    rig.clock.t += 16;
    rig.frame();
    for (let i = 0; i < 70; i++) {
      rig.clock.t += 16;
      const drew = rig.frame();
      if (rig.clock.t - 1000 < 1000) assert.equal(drew, false, `held at ${rig.clock.t - 1000} ms`);
    }
    assert.equal(rig.gl.syncs[0].deleted, true);
    assert.equal(rig.gl.syncs[1].deleted, true);
    assert.ok(rig.gl.syncs.length > 2, "frames draw again");
    assert.ok(Number.isNaN(rig.pacer.gpuMs), "a dropped fence says nothing of the GPU's time");
  });
});

test("fences that never finish at all stop the pacing: one is still watched, and nothing is held for it", () => {
  withRig((rig) => {
    let drawn = 0;
    for (let i = 0; i < 60 * 10; i++) {
      if (rig.frame()) drawn++;
      rig.clock.t += 1000 / 60;
    }
    // Three fences waited out (2 s of two frames a second at worst), then every frame draws.
    assert.ok(drawn >= 60 * 10 - 130, `${drawn} of 600 frames drew`);
    // The three given up on, the one in flight with the third, and the one
    // that is watched: no more are made, however long it takes.
    assert.equal(rig.gl.syncs.length, 5);
    assert.equal(rig.pacer.unfinished, 1);
    assert.equal(rig.gl.syncs.filter((s) => !s.deleted).length, 1);
    assert.equal(rig.pending, null, "no timer looks at it, fine timing or not");
    rig.pacer.fine = true;
    assert.equal(rig.frame(), true);
    assert.equal(rig.pending, null);
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
    // A reset (the loop stopped) lets that one go and does not start the pacing again.
    rig.pacer.reset();
    assert.equal(rig.gl.syncs.every((s) => s.deleted), true);
    for (let i = 0; i < 10; i++) {
      assert.equal(rig.frame(), true);
      rig.clock.t += 1000 / 60;
    }
    assert.equal(rig.gl.syncs.length, 6, "one fence again, and only one");
  });
});

test("a GPU that stood still for seconds is not taken for fences that never finish: pacing starts again with the first one seen done", () => {
  withRig((rig) => {
    // 4 s with nothing finishing (a level's art going in): pacing is given up on.
    for (let i = 0; i < 60 * 4; i++) {
      rig.frame();
      rig.clock.t += 1000 / 60;
    }
    assert.equal(rig.pacer.unfinished, 1);
    const watched = rig.gl.syncs[rig.gl.syncs.length - 1];
    assert.equal(rig.frame(), true, "nothing is held meanwhile");
    // The GPU comes back: the watched fence is done, long after it was made.
    rig.clock.t += 16;
    watched.done = true;
    assert.equal(rig.frame(), true);
    assert.equal(watched.deleted, true);
    assert.ok(Number.isNaN(rig.pacer.gpuMs), "the fence that ends the stretch gives no figure");
    assert.equal(rig.pacer.depth, 2);
    // Frames are held again.
    rig.clock.t += 16;
    assert.equal(rig.frame(), true);
    rig.clock.t += 16;
    assert.equal(rig.frame(), false, "two unfinished: the third is held");
    assert.notEqual(rig.pending, null, "and the timer looks again");
  });
});

test("one slow stretch does not stop the pacing: a fence finishing in between starts the count over", () => {
  withRig((rig) => {
    for (let round = 0; round < 5; round++) {
      rig.frame();
      rig.clock.t += 16;
      rig.frame();
      const [a, b] = rig.gl.syncs.slice(-2);
      // Both waited out…
      for (let i = 0; i < 70; i++) {
        rig.clock.t += 16;
        rig.pacer.begin(rig.clock.t);
      }
      assert.equal(a.deleted && b.deleted, true);
      // …then one that finishes.
      rig.timed(20);
    }
    const made = rig.gl.syncs.length;
    assert.equal(rig.frame(), true);
    assert.equal(rig.gl.syncs.length, made + 1, "still pacing");
  });
});

test("no fence (a lost context) is a no-op: nothing is held", () => {
  withRig((rig) => {
    rig.gl.lost = true;
    for (let i = 0; i < 10; i++) {
      assert.equal(rig.frame(), true);
      rig.clock.t += 16;
    }
    assert.equal(rig.pacer.unfinished, 0);
    assert.equal(rig.gl.flushes, 0);
    assert.equal(rig.pending, null);
  });
});

test("a fence that fails is let go without a figure", () => {
  withRig((rig) => {
    rig.frame();
    rig.gl.syncs[0].failed = true;
    rig.clock.t += 16;
    rig.pacer.begin(rig.clock.t);
    assert.equal(rig.pacer.unfinished, 0);
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
  });
});

test("a look after a stall takes no figure from what finished during it", () => {
  withRig((rig) => {
    rig.timed(10);
    assert.equal(rig.pacer.gpuMs, 10);
    // A frame, then nothing for 600 ms (a load): its fence finished some time in there.
    rig.frame();
    rig.gl.syncs[rig.gl.syncs.length - 1].done = true;
    rig.clock.t += 600;
    assert.equal(rig.frame(), true);
    assert.equal(rig.pacer.unfinished, 1);
    assert.equal(rig.pacer.gpuMs, 10);
    assert.equal(rig.pacer.depth, 2);
  });
});

test("fine timing looks between frames even when nothing is held", () => {
  withRig((rig) => {
    rig.pacer.fine = true;
    rig.frame();
    assert.notEqual(rig.pending, null);
    rig.tick();
    assert.notEqual(rig.pending, null);
    rig.gl.syncs[0].done = true;
    rig.tick();
    assert.equal(rig.pacer.gpuMs, 6, "seen done 6 ms on, not at the next frame");
    assert.equal(rig.pending, null, "nothing in flight: no timer");
    rig.clock.t += 10;
    assert.equal(rig.frame(), true);
  });
  // Off, a machine that keeps up never sets a timer.
  withRig((rig) => {
    for (let i = 0; i < 100; i++) {
      assert.equal(rig.frame(), true);
      rig.gl.syncs[i].done = true;
      rig.clock.t += 16;
    }
    assert.equal(rig.timersSet, 0);
    assert.ok(Number.isNaN(rig.pacer.gpuMs), "and a look a whole refresh later is not a figure");
  });
});

test("reset lets every fence go, stops the timer and forgets the GPU's time", () => {
  withRig((rig) => {
    for (let i = 0; i < 3; i++) rig.timed(60);
    rig.frame();
    rig.clock.t += 16;
    assert.equal(rig.frame(), false);
    assert.notEqual(rig.pending, null);
    rig.pacer.reset();
    assert.equal(rig.pacer.unfinished, 0);
    assert.equal(rig.gl.syncs.every((s) => s.deleted), true);
    assert.equal(rig.pending, null);
    assert.ok(Number.isNaN(rig.pacer.gpuMs));
    assert.equal(rig.pacer.depth, 2);
    assert.equal(rig.frame(), true);
  });
});
