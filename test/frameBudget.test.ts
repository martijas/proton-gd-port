// Performance Mode's automatic frame budget, driven through the real GameLoop
// with a fake clock and a made-up machine: how long a frame's own work takes
// (CPU), how long its picture takes to draw (GPU, by resolution), and
// whether the GPU's time is known to the budget (a pacer is attached).

import { test } from "node:test";
import assert from "node:assert/strict";
import { GameLoop } from "../src/engine/loop";
import { FrameBudget } from "../src/engine/frameBudget";
import type { FramePacer } from "../src/engine/gl/framePacer";
import { fakeClock, type FakeClock } from "./loopClock";

interface Machine {
  hz: number;
  /** A drawn frame's own work, ms. */
  cpu: number;
  /** A frame that skips its picture still runs its ticks. */
  skipCpu?: number;
  /** The picture at a scale, ms of GPU after the work; `n` counts drawn frames. */
  gpu: (scale: number, n: number) => number;
  /** Time before the next frame that is neither (a browser that hands frames out slowly). */
  other?: number;
}

interface Change {
  at: number;
  scale: number;
  drawFps: number;
}

/** A light menu at `hz`, enough for the budget to see the screen's refresh. */
const menu = (hz: number): Machine => ({ hz, cpu: 2, gpu: () => 2 });

interface RigOptions {
  /** The budget is told the GPU's time for a frame, as with a pacer attached. */
  gpuKnown?: boolean;
  /** Which frames the pacer holds back, by frame number. */
  hold?: (frame: number) => boolean;
}

class Rig {
  readonly clock: FakeClock;
  readonly budget = new FrameBudget(60);
  readonly loop: GameLoop;
  readonly changes: Change[] = [];
  machine: Machine;
  /** When the next frame comes. */
  private next = 0;
  private cost = 0;
  private drawnFrames = 0;
  private frames = 0;
  private gpuMs = Number.NaN;

  constructor(machine: Machine, opt: RigOptions = {}) {
    this.machine = machine;
    this.clock = fakeClock(0);
    this.loop = new GameLoop(
      () => {},
      (_a, _d, draw) => {
        // As Game does: the cap follows the budget, the resolution too on a drawn frame.
        this.loop.drawFps = this.budget.drawFps;
        const m = this.machine;
        const cpu = draw ? m.cpu : (m.skipCpu ?? 1);
        this.clock.t += cpu;
        this.cost = cpu;
        if (draw) {
          const gpu = m.gpu(this.budget.scale, this.drawnFrames++);
          this.cost += gpu + (m.other ?? 0);
          if (opt.gpuKnown) this.gpuMs = gpu;
        }
      },
    );
    this.loop.budget = this.budget;
    if (opt.gpuKnown || opt.hold) {
      const rig = this;
      const pacer = {
        fine: false,
        begin: () => opt.hold?.(rig.frames++) ?? false,
        drawn: () => {},
        reset: () => {},
        get gpuMs() {
          return rig.gpuMs;
        },
      };
      this.loop.pacer = pacer as unknown as FramePacer;
    }
    this.loop.start();
  }

  /**
   * Runs `ms` of frames. Frames come on the screen's refreshes: the next one
   * a refresh later, or on the first refresh after the last is drawn.
   */
  run(ms: number): this {
    const end = this.next + ms;
    while (this.next < end) {
      const at = this.next;
      const was = this.state();
      this.clock.frame(at);
      const now = this.state();
      if (now.scale !== was.scale || now.drawFps !== was.drawFps) this.changes.push({ at, ...now });
      const refresh = 1000 / this.machine.hz;
      this.next = at + refresh * Math.max(1, Math.ceil(this.cost / refresh - 1e-6));
    }
    return this;
  }

  /** A menu: light frames that are not play. */
  menu(ms: number, hz = this.machine.hz): this {
    this.budget.playing = false;
    this.machine = menu(hz);
    return this.run(ms);
  }

  /** A level on `machine`, for `ms`. */
  play(machine: Machine, ms: number): this {
    this.budget.playing = true;
    this.machine = machine;
    return this.run(ms);
  }

  /** Nothing for `ms`: a load, a hidden tab. */
  stall(ms: number): this {
    this.next += ms;
    return this;
  }

  /** The budget's values, the rate to a hundredth (the refresh estimate settles in its last digits). */
  state(): { scale: number; drawFps: number } {
    return { scale: this.budget.scale, drawFps: Math.round(this.budget.drawFps * 100) / 100 };
  }

  steps(): [number, number][] {
    return this.changes.map((c) => [c.scale, c.drawFps]);
  }

  done(): void {
    this.loop.stop();
    this.clock.restore();
  }
}

/** Runs `body` on a rig that has shown a 60 Hz menu for 3 s, and puts the clock back. */
function withRig(opt: RigOptions, body: (rig: Rig) => void, hz = 60): void {
  const rig = new Rig(menu(hz), opt);
  try {
    rig.menu(3000);
    body(rig);
  } finally {
    rig.done();
  }
}

/** A GPU far behind at full resolution (15 fps), and still short of 60 at the lowest (30 fps). */
const gpuBound: Machine = { hz: 60, cpu: 2, gpu: (s) => 12 + 40 * s * s };
/** A GPU a little behind: 30 fps at full resolution and at 0.75, 60 at 0.5. */
const gpuShort: Machine = { hz: 60, cpu: 2, gpu: (s) => 8 + 22 * s * s };
/** Slow in its own work, at a pace half rate can hold. */
const cpuBound: Machine = { hz: 60, cpu: 25, skipCpu: 3, gpu: () => 2 };
const light: Machine = { hz: 60, cpu: 2, gpu: () => 2 };

test("a machine that keeps up stays at full resolution and 60", () => {
  for (const gpuKnown of [false, true]) {
    const rig = new Rig({ hz: 60, cpu: 4, gpu: () => 6 }, { gpuKnown });
    try {
      rig.run(60_000);
      assert.equal(rig.budget.scale, 1);
      assert.equal(rig.budget.drawFps, 60);
      assert.deepEqual(rig.changes, []);
      assert.ok(Math.abs(rig.budget.vsyncMs - 1000 / 60) < 0.01);
    } finally {
      rig.done();
    }
  }
});

test("a GPU far behind goes straight to the lowest resolution within 1-3 s, and never to a lower rate", () => {
  for (const gpuKnown of [false, true]) {
    withRig({ gpuKnown }, (rig) => {
      rig.play(gpuBound, 60_000);
      assert.deepEqual(rig.steps(), [[0.5, 60]], `GPU time ${gpuKnown ? "known" : "unknown"}`);
      const after = rig.changes[0].at - 3000;
      assert.ok(after >= 1000 && after <= 3000, `stepped ${after} ms into the level`);
    });
  }
});

test("a GPU a little behind steps down a window at a time: 0.75, then 0.5", () => {
  for (const gpuKnown of [false, true]) {
    withRig({ gpuKnown }, (rig) => {
      rig.play(gpuShort, 30_000);
      assert.deepEqual(rig.steps(), [[0.75, 60], [0.5, 60]]);
      // A clear miss (2x) acts on its first 2 s window.
      assert.ok(rig.changes[0].at - 3000 <= 2500, `first step ${rig.changes[0].at - 3000} ms in`);
      assert.ok(rig.changes[1].at - rig.changes[0].at <= 2500);
    });
  }
});

test("a slight miss has to come twice before anything is done", () => {
  // Every third frame takes two refreshes: frames 1.33x apart.
  const slight: Machine = { hz: 60, cpu: 2, gpu: (s, n) => (n % 3 === 0 ? 30 * s * s : 4) };
  withRig({}, (rig) => {
    rig.play(slight, 3000);
    assert.deepEqual(rig.steps(), [], "the first window only notes it");
    rig.run(2500);
    assert.deepEqual(rig.steps(), [[0.75, 60]]);
  });
});

test("menus and loading are not measured", () => {
  withRig({}, (rig) => {
    // A heavy menu and a level loading: slow frames, none of them play.
    rig.budget.playing = false;
    rig.machine = { hz: 60, cpu: 2, gpu: () => 60 };
    rig.run(10_000);
    rig.machine = { hz: 60, cpu: 300, gpu: () => 0 };
    rig.run(5000);
    assert.deepEqual(rig.changes, []);
    // The level itself is light: what came before leaves no mark on it.
    rig.play(light, 20_000);
    assert.deepEqual(rig.changes, []);
  });
});

test("the frames before a level do not count against it", () => {
  // The window open when play starts holds nothing of the menu: a level that
  // misses by a little is judged on its own frames, not on a mix of both.
  withRig({}, (rig) => {
    rig.budget.playing = false;
    rig.machine = { hz: 60, cpu: 300, gpu: () => 0 };
    rig.run(1900);
    rig.play(light, 1000);
    assert.deepEqual(rig.changes, []);
  });
});

test("a slow CPU halves the rate and leaves the resolution alone", () => {
  for (const gpuKnown of [false, true]) {
    withRig({ gpuKnown }, (rig) => {
      rig.play(cpuBound, 20_000);
      assert.deepEqual(rig.steps(), [[1, 30]]);
    });
  }
});

test("half rate is not taken by a machine that could not hold it", () => {
  for (const gpuKnown of [false, true]) {
    withRig({ gpuKnown }, (rig) => {
      // 45 ms of work a frame: 20 fps. A cap of 30 would only cost frames.
      rig.play({ hz: 60, cpu: 45, skipCpu: 3, gpu: () => 2 }, 30_000);
      assert.deepEqual(rig.steps(), []);
    });
  }
});

test("half rate is a whole fraction of the screen's refresh", () => {
  const rig = new Rig(menu(144));
  try {
    rig.menu(3000);
    rig.play({ hz: 144, cpu: 25, skipCpu: 3, gpu: () => 2 }, 20_000);
    assert.ok(Math.abs(rig.budget.drawFps - 28.8) < 0.01, `drawFps ${rig.budget.drawFps}`);
  } finally {
    rig.done();
  }
});

test("a half rate that is missed is dropped, and left alone for a minute", () => {
  withRig({}, (rig) => {
    rig.play(cpuBound, 6000);
    assert.deepEqual(rig.steps(), [[1, 30]]);
    // Heavier: 50 ms a frame, which misses 30 too.
    const dropAt = rig.clock.t;
    rig.play({ hz: 60, cpu: 45, skipCpu: 3, gpu: () => 2 }, 6000);
    assert.deepEqual(rig.steps(), [[1, 30], [1, 60]]);
    // Back to what 30 could hold: not tried again inside the minute.
    rig.play(cpuBound, 50_000);
    assert.equal(rig.changes.length, 2);
    rig.run(20_000);
    assert.deepEqual(rig.steps(), [[1, 30], [1, 60], [1, 30]]);
    assert.ok(rig.changes[2].at - dropAt >= 60_000);
  });
});

test("a machine known to be waiting on its GPU never has its rate cut", () => {
  withRig({ gpuKnown: true }, (rig) => {
    // Frames 1.5x apart at the lowest resolution, where an unknown GPU time would try half rate.
    const m: Machine = { hz: 60, cpu: 2, gpu: (s, n) => (s > 0.5 ? 60 : n % 2 ? 26 : 12) };
    rig.play(m, 120_000);
    assert.deepEqual(rig.steps(), [[0.5, 60]]);
  });
  // Nor when its own work is heavy as well: 33 ms frames at the lowest
  // resolution, the GPU taking 20.5 ms of each and the work 12.6.
  withRig({ gpuKnown: true }, (rig) => {
    rig.play({ hz: 60, cpu: 12.6, skipCpu: 3, gpu: (s) => (s > 0.5 ? 60 : 20.5) }, 120_000);
    assert.deepEqual(rig.steps(), [[0.5, 60]]);
  });
  // The same frames as the first with the GPU's time unknown: half rate is what is left.
  withRig({}, (rig) => {
    const m: Machine = { hz: 60, cpu: 2, gpu: (s, n) => (s > 0.5 ? 60 : n % 2 ? 26 : 12) };
    rig.play(m, 30_000);
    assert.deepEqual(rig.steps(), [[0.5, 60], [0.5, 30]]);
  });
});

test("slow frames that are neither the GPU's nor the game's own work change nothing", () => {
  // A browser that hands out 30 frames a second: the GPU finishes each in
  // 3 ms and the work takes 2. Fewer pixels or frames would gain nothing.
  withRig({ gpuKnown: true }, (rig) => {
    rig.play({ hz: 60, cpu: 2, gpu: () => 3, other: 20 }, 120_000);
    assert.deepEqual(rig.steps(), []);
  });
});

test("frames held back for the GPU mark it as the limit, whatever its measured time", () => {
  // One frame in three is held: the GPU is behind, though the figure for
  // one frame (10 ms) is under the mark on its own.
  withRig({ gpuKnown: true, hold: (n) => n % 3 === 2 }, (rig) => {
    rig.play({ hz: 60, cpu: 2, gpu: () => 10 }, 10_000);
    assert.equal(rig.budget.scale < 1, true);
    assert.equal(rig.budget.drawFps, 60);
  });
});

test("no step down is undone while the level plays", () => {
  withRig({}, (rig) => {
    // Slow whatever the resolution: the steps do not help, and stay.
    rig.play({ hz: 60, cpu: 2, gpu: () => 30 }, 60_000);
    assert.deepEqual(rig.steps(), [[0.75, 60], [0.5, 60]]);
  });
  withRig({}, (rig) => {
    rig.play(gpuBound, 5000);
    assert.equal(rig.budget.scale, 0.5);
    // Light for a long time: still no change until a safe moment.
    rig.play(light, 60_000);
    assert.equal(rig.budget.scale, 0.5);
    assert.equal(rig.changes.length, 1);
    assert.equal(rig.budget.upWanted, true);
    rig.budget.settle();
    assert.equal(rig.budget.scale, 0.75);
    rig.run(10_000);
    assert.equal(rig.budget.scale, 0.75, "the step up holds while the frames keep up");
  });
});

test("a step up is wanted only when the GPU's time leaves room for it", () => {
  for (const [gpu, wanted] of [[8, false], [5, true]] as const) {
    withRig({ gpuKnown: true }, (rig) => {
      rig.play(gpuShort, 5000);
      assert.equal(rig.budget.scale, 0.5);
      // On target at 0.5 with `gpu` ms a frame. At 0.75 that is 2.25x: 18 ms
      // (no room in a 16.7 ms frame) or 11.25 ms (room).
      rig.play({ hz: 60, cpu: 2, gpu: () => gpu }, 30_000);
      assert.equal(rig.budget.upWanted, wanted, `${gpu} ms`);
      rig.budget.settle();
      assert.equal(rig.budget.scale, wanted ? 0.75 : 0.5);
    });
  }
});

test("settle() takes back half rate before the resolution, and only once its work fits", () => {
  withRig({ gpuKnown: true }, (rig) => {
    rig.play(gpuShort, 3000);
    assert.equal(rig.budget.scale, 0.75);
    // Then the game's own work is what is slow.
    rig.play({ hz: 60, cpu: 25, skipCpu: 3, gpu: () => 3 }, 6000);
    assert.deepEqual(rig.state(), { scale: 0.75, drawFps: 30 });
    // On target at 30, but a frame's work still does not fit 60.
    rig.play({ hz: 60, cpu: 14, skipCpu: 3, gpu: () => 3 }, 20_000);
    assert.equal(rig.budget.upWanted, false);
    rig.play({ hz: 60, cpu: 2, gpu: () => 3 }, 8000);
    assert.equal(rig.budget.upWanted, true);
    rig.budget.settle();
    assert.deepEqual(rig.state(), { scale: 0.75, drawFps: 60 });
    rig.run(8000);
    rig.budget.settle();
    assert.deepEqual(rig.state(), { scale: 1, drawFps: 60 });
  });
});

test("a step up that misses goes back down, and the next waits twice as long", () => {
  withRig({}, (rig) => {
    rig.play(gpuShort, 3000);
    assert.equal(rig.budget.scale, 0.75);
    // Light again: an upward step is wanted after 5 s of good windows.
    rig.play(light, 8000);
    assert.ok(rig.budget.upWanted);
    // Heavy at the step up: it misses and is taken back.
    rig.machine = gpuShort;
    rig.budget.settle();
    assert.equal(rig.budget.scale, 1);
    rig.run(4000);
    assert.equal(rig.budget.scale, 0.75);
    // The next is wanted only after 10 s of good windows, not 5.
    rig.machine = light;
    const from = rig.clock.t;
    let wantedAt = Number.NaN;
    for (let i = 0; i < 300 && Number.isNaN(wantedAt); i++) {
      rig.run(100);
      if (rig.budget.upWanted) wantedAt = rig.clock.t;
    }
    assert.ok(wantedAt - from >= 10_000, `wanted after ${wantedAt - from} ms`);
    assert.ok(wantedAt - from < 16_000, `wanted after ${wantedAt - from} ms`);
  });
});

test("a step down within 20 s of a step up doubles the wait too", () => {
  const wait = (rig: Rig): number => {
    const from = rig.clock.t;
    for (let i = 0; i < 400; i++) {
      rig.run(100);
      if (rig.budget.upWanted) return rig.clock.t - from;
    }
    return Number.NaN;
  };
  withRig({}, (rig) => {
    rig.play(gpuShort, 3000);
    rig.play(light, 8000);
    rig.budget.settle();
    assert.equal(rig.budget.scale, 1);
    // Its first window is fine; the level turns heavy 6 s later.
    rig.run(6000);
    assert.equal(rig.budget.scale, 1);
    rig.play(gpuShort, 3000);
    assert.equal(rig.budget.scale, 0.75);
    rig.machine = light;
    const waited = wait(rig);
    assert.ok(waited >= 10_000 && waited < 16_000, `wanted after ${waited} ms`);
  });
});

test("attempts shorter than a window still add up to one", () => {
  // Dying every 1.5 s: each restart is a settle, and no single attempt
  // fills a 2 s window.
  withRig({}, (rig) => {
    rig.budget.playing = true;
    rig.machine = gpuShort;
    for (let i = 0; i < 4 && rig.changes.length === 0; i++) {
      rig.run(1500);
      rig.budget.settle();
    }
    assert.deepEqual(rig.steps(), [[0.75, 60]]);
  });
});

test("pin fixes the values and turns the controller off; pin(null) lets go", () => {
  const rig = new Rig(menu(60));
  try {
    rig.budget.pin(0.5);
    assert.equal(rig.budget.scale, 0.5);
    assert.equal(rig.budget.drawFps, 60);
    rig.budget.pin(null, 30);
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 30);
    rig.machine = gpuBound;
    rig.run(20_000);
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 30);
    rig.budget.settle();
    rig.budget.reset();
    assert.equal(rig.budget.drawFps, 30, "reset keeps a pin");
    rig.budget.pin(null);
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 60);
  } finally {
    rig.done();
  }
});

test("reset goes back to full resolution and rate", () => {
  withRig({}, (rig) => {
    rig.play(gpuBound, 10_000);
    rig.play(cpuBound, 10_000);
    assert.deepEqual(rig.state(), { scale: 0.5, drawFps: 30 });
    rig.budget.reset();
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 60);
  });
});

test("a stall (a hidden tab, a hitch) is not a slow frame", () => {
  const rig = new Rig(menu(60));
  try {
    for (let i = 0; i < 20; i++) rig.run(1500).stall(800);
    assert.deepEqual(rig.changes, []);
  } finally {
    rig.done();
  }
});

test("frames with a fixed 1/60 s, as the benchmark's clock gives, never move the budget", () => {
  const rig = new Rig({ hz: 60, cpu: 15, gpu: () => 0 });
  try {
    rig.run(60_000);
    assert.deepEqual(rig.changes, []);
  } finally {
    rig.done();
  }
});

test("a stall as a window's first interval is not a slow frame either", () => {
  const rig = new Rig(menu(60));
  const b = rig.budget as unknown as { intervals: number; lastDrawn: number };
  try {
    rig.run(3000);
    let stalls = 0;
    let filling = true;
    for (let i = 0; i < 4000; i++) {
      // A window has just opened: the gap before its next drawn frame is a stall.
      if (b.intervals === 0 && !Number.isNaN(b.lastDrawn) && filling) {
        filling = false;
        stalls++;
        rig.stall(800);
      }
      if (b.intervals > 0) filling = true;
      rig.run(1);
    }
    assert.ok(stalls >= 20, `${stalls} windows opened`);
    assert.deepEqual(rig.changes, []);
  } finally {
    rig.done();
  }
});

test("a machine whose every frame takes longer than a stall still steps down", () => {
  withRig({}, (rig) => {
    rig.play({ hz: 60, cpu: 2, gpu: (s) => 300 * s * s }, 20_000);
    assert.equal(rig.budget.scale, 0.5);
  });
});

test("a machine that never reaches 60 is not taken for a 30 or 20 Hz screen", () => {
  // The best gaps it ever shows are 2 or 3 refreshes of a 60 Hz screen.
  // (Read as the screen's own rate they made the half rate 15 and 10.)
  for (const gap of [1000 / 30, 50]) {
    const budget = new FrameBudget(60);
    for (let i = 0, t = 0; i < 200; i++, t += gap) budget.frame(t, true, 2);
    assert.ok(Math.abs(budget.vsyncMs - 1000 / 60) < 0.01, `${gap} ms gaps read as ${budget.vsyncMs}`);
    (budget as unknown as { half: boolean }).half = true;
    assert.ok(Math.abs(budget.drawFps - 30) < 0.01, `${gap} ms gaps gave a half rate of ${budget.drawFps}`);
  }
});

test("a 50 Hz screen is still seen, at full speed or dropping every other frame", () => {
  for (const gap of [20, 40]) {
    const budget = new FrameBudget(60);
    for (let i = 0, t = 0; i < 200; i++, t += gap) budget.frame(t, true, 2);
    assert.ok(Math.abs(budget.vsyncMs - 20) < 0.01, `${gap} ms gaps read as ${budget.vsyncMs}`);
    (budget as unknown as { half: boolean }).half = true;
    assert.ok(Math.abs(budget.drawFps - 25) < 0.01);
  }
});

test("a machine stuck at 30 on a 60 Hz screen from the first frame can still take half rate", () => {
  // Never a 16.7 ms gap, so the screen's rate is not seen directly.
  const rig = new Rig({ hz: 60, cpu: 25, skipCpu: 3, gpu: () => 2 });
  try {
    rig.run(10_000);
    assert.deepEqual(rig.steps(), [[1, 30]]);
  } finally {
    rig.done();
  }
});
