// Performance Mode's automatic frame budget, driven through the real GameLoop
// with a fake clock and a made-up machine: how long a frame's own work takes
// (CPU) and how long its picture takes to draw (GPU, by resolution).

import { test } from "node:test";
import assert from "node:assert/strict";
import { GameLoop } from "../src/engine/loop";
import { FrameBudget } from "../src/engine/frameBudget";
import { fakeClock, type FakeClock } from "./loopClock";

interface Machine {
  hz: number;
  /** A drawn frame's own work, ms. */
  cpu: number;
  /** A frame that skips its picture still runs its ticks. */
  skipCpu?: number;
  /** The picture at a scale, ms of GPU after the work. */
  gpu: (scale: number) => number;
}

interface Change {
  at: number;
  scale: number;
  drawFps: number;
}

/** A light menu at `hz`, enough for the budget to see the screen's refresh. */
const menu = (hz: number): Machine => ({ hz, cpu: 2, gpu: () => 2 });

class Rig {
  readonly clock: FakeClock;
  readonly budget = new FrameBudget(60);
  readonly loop: GameLoop;
  readonly changes: Change[] = [];
  machine: Machine;
  private cost = 0;

  constructor(machine: Machine) {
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
        this.cost = draw ? cpu + m.gpu(this.budget.scale) : cpu;
      },
    );
    this.loop.budget = this.budget;
    this.loop.start();
  }

  /** Runs `ms` of frames: each next one a refresh later, or when the last is drawn. */
  run(ms: number): this {
    const end = this.clock.t + ms;
    let at = this.clock.t;
    while (at < end) {
      const was = this.state();
      this.clock.frame(at);
      const now = this.state();
      if (now.scale !== was.scale || now.drawFps !== was.drawFps) this.changes.push({ at, ...now });
      at += Math.max(1000 / this.machine.hz, this.cost);
    }
    return this;
  }

  /** The budget's values, the rate to a hundredth (the refresh estimate settles in its last digits). */
  state(): { scale: number; drawFps: number } {
    return { scale: this.budget.scale, drawFps: Math.round(this.budget.drawFps * 100) / 100 };
  }

  done(): void {
    this.loop.stop();
    this.clock.restore();
  }
}

/** A GPU that falls behind at full resolution and keeps falling short at each step down. */
const gpuBound: Machine = { hz: 60, cpu: 2, gpu: (s) => 12 + 40 * s * s };

test("a machine that keeps up stays at full resolution and 60", () => {
  const rig = new Rig({ hz: 60, cpu: 4, gpu: () => 6 });
  try {
    rig.run(60_000);
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 60);
    assert.deepEqual(rig.changes, []);
    assert.ok(Math.abs(rig.budget.vsyncMs - 1000 / 60) < 0.01);
  } finally {
    rig.done();
  }
});

test("a slow GPU steps the resolution down, then halves the rate, at least 3 s apart", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = gpuBound;
    rig.run(30_000);
    assert.deepEqual(rig.changes.map((c) => [c.scale, c.drawFps]), [[0.75, 60], [0.5, 60], [0.5, 30]]);
    for (let i = 1; i < rig.changes.length; i++) assert.ok(rig.changes[i].at - rig.changes[i - 1].at >= 3000);
  } finally {
    rig.done();
  }
});

test("a slow CPU halves the rate and leaves the resolution alone", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = { hz: 60, cpu: 25, skipCpu: 3, gpu: () => 2 };
    rig.run(20_000);
    assert.deepEqual(rig.changes.map((c) => [c.scale, c.drawFps]), [[1, 30]]);
  } finally {
    rig.done();
  }
});

test("half rate is a whole fraction of the screen's refresh", () => {
  const rig = new Rig(menu(144));
  try {
    rig.run(3000);
    rig.machine = { hz: 144, cpu: 25, skipCpu: 3, gpu: () => 2 };
    rig.run(20_000);
    assert.ok(Math.abs(rig.budget.drawFps - 28.8) < 0.01, `drawFps ${rig.budget.drawFps}`);
  } finally {
    rig.done();
  }
});

test("a step down that does not help is undone", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    // Slow whatever the resolution: not the pixels.
    rig.machine = { hz: 60, cpu: 2, gpu: () => 30 };
    rig.run(9000);
    assert.equal(rig.changes[0].scale, 0.75);
    assert.equal(rig.changes[1].scale, 1, "undone after its window");
  } finally {
    rig.done();
  }
});

test("no step up happens until settle(), however long the frames are fine", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = gpuBound;
    rig.run(5000);
    assert.equal(rig.budget.scale, 0.75);
    rig.machine = menu(60);
    rig.run(30_000);
    assert.equal(rig.budget.scale, 0.75);
    assert.equal(rig.budget.upWanted, true);
    rig.budget.settle();
    assert.equal(rig.budget.scale, 1);
    rig.run(10_000);
    assert.equal(rig.budget.scale, 1, "the probe holds while the frames keep up");
  } finally {
    rig.done();
  }
});

test("settle() takes back half rate before the resolution", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = gpuBound;
    rig.run(30_000);
    assert.ok(Math.abs(rig.budget.drawFps - 30) < 0.01);
    rig.machine = menu(60);
    rig.run(8000);
    rig.budget.settle();
    assert.equal(rig.budget.drawFps, 60);
    assert.equal(rig.budget.scale, 0.5);
  } finally {
    rig.done();
  }
});

test("a probe that misses goes back down, and the next waits twice as long", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = gpuBound;
    rig.run(5000);
    assert.equal(rig.budget.scale, 0.75);
    // Light again: an upward step is wanted after 5 s of good windows.
    rig.machine = menu(60);
    rig.run(8000);
    assert.ok(rig.budget.upWanted);
    // Heavy at the probe: it misses and is taken back.
    rig.machine = gpuBound;
    rig.budget.settle();
    assert.equal(rig.budget.scale, 1);
    rig.run(4000);
    assert.equal(rig.budget.scale, 0.75);
    // The next probe is wanted only after 10 s of good windows, not 5.
    rig.machine = menu(60);
    const from = rig.clock.t;
    let wantedAt = Number.NaN;
    for (let i = 0; i < 300 && Number.isNaN(wantedAt); i++) {
      rig.run(100);
      if (rig.budget.upWanted) wantedAt = rig.clock.t;
    }
    assert.ok(wantedAt - from >= 10_000, `wanted after ${wantedAt - from} ms`);
    assert.ok(wantedAt - from < 16_000, `wanted after ${wantedAt - from} ms`);
  } finally {
    rig.done();
  }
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
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = gpuBound;
    rig.run(30_000);
    rig.budget.reset();
    assert.equal(rig.budget.scale, 1);
    assert.equal(rig.budget.drawFps, 60);
  } finally {
    rig.done();
  }
});

test("a stall (a level loading, a hidden tab) is not a slow frame", () => {
  const rig = new Rig(menu(60));
  try {
    for (let i = 0; i < 20; i++) {
      rig.run(1500);
      rig.clock.t += 800;
      rig.run(1);
    }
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
  const b = rig.budget as unknown as { intervals: number; winStart: number };
  try {
    rig.run(3000);
    let stalled = Number.NaN;
    for (let i = 0; i < 4000; i++) {
      // A window has just opened: the gap before its next drawn frame is a stall.
      if (b.intervals === 0 && !Number.isNaN(b.winStart) && b.winStart !== stalled) {
        stalled = b.winStart;
        rig.clock.t += 800;
      }
      rig.run(1);
    }
    assert.deepEqual(rig.changes, []);
  } finally {
    rig.done();
  }
});

test("a machine whose every frame takes longer than a stall still steps down", () => {
  const rig = new Rig(menu(60));
  try {
    rig.run(3000);
    rig.machine = { hz: 60, cpu: 2, gpu: (s) => 300 * s * s };
    rig.run(120_000);
    assert.equal(rig.budget.scale, 0.5);
  } finally {
    rig.done();
  }
});
