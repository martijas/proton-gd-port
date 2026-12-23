// GameLoop's draw-only cap: a capped frame skips its picture but never its
// ticks, and the carried deadline gives an even cap on any faster screen.

import { test } from "node:test";
import assert from "node:assert/strict";
import { GameLoop } from "../src/engine/loop";
import type { FrameBudget } from "../src/engine/frameBudget";
import type { FramePacer } from "../src/engine/gl/framePacer";
import { fakeClock } from "./loopClock";

interface Run {
  draws: number;
  frames: number;
  ticks: number;
  /** The tick count at each frame's render, drawn or not. */
  ticksAtRender: number[];
  /** Times of the drawn frames. */
  drawnAt: number[];
}

/** `seconds` of a `hz` screen (with up to ±`jitter` ms on each frame) under a `drawFps` cap. */
function run(hz: number, drawFps: number, seconds: number, jitter = 0): Run {
  const clock = fakeClock();
  try {
    const out: Run = { draws: 0, frames: 0, ticks: 0, ticksAtRender: [], drawnAt: [] };
    const loop = new GameLoop(
      () => out.ticks++,
      (_alpha, _dt, draw) => {
        out.frames++;
        out.ticksAtRender.push(out.ticks);
        if (draw) {
          out.draws++;
          out.drawnAt.push(clock.t);
        }
      },
    );
    loop.drawFps = drawFps;
    loop.start();
    const period = 1000 / hz;
    const n = Math.round(seconds * hz);
    let seed = 7;
    for (let i = 1; i <= n; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const wobble = jitter * (2 * (seed / 2147483648) - 1);
      clock.frame(1000 + i * period + wobble);
    }
    loop.stop();
    return out;
  } finally {
    clock.restore();
  }
}

test("a 60 cap draws an even 60 on every common screen", () => {
  for (const hz of [60, 75, 90, 100, 120, 144, 165]) {
    const r = run(hz, 60, 10);
    const fps = r.draws / 10;
    assert.ok(Math.abs(fps - 60) <= 1, `${hz} Hz drew ${fps} a second`);
  }
});

test("the cap never draws two frames closer than a refresh, nor leaves long gaps", () => {
  // On a 75 Hz screen the 60 is 4 frames in 5, gaps of 1 and 2 refreshes;
  // on a 144 Hz one, gaps of 2 and 3.
  for (const [hz, least, most] of [[75, 1, 2], [90, 1, 2], [144, 2, 3]]) {
    const r = run(hz, 60, 5);
    const gaps = r.drawnAt.slice(1).map((t, i) => Math.round(((t - r.drawnAt[i]) * hz) / 1000));
    assert.equal(Math.min(...gaps), least, `${hz} Hz`);
    assert.equal(Math.max(...gaps), most, `${hz} Hz`);
  }
});

test("a screen a little faster than the cap, or one with jitter, draws every frame", () => {
  for (const [hz, jitter] of [[60, 0.3], [60.5, 0], [61, 0], [59.94, 0]]) {
    const r = run(hz, 60, 30, jitter);
    assert.equal(r.draws, r.frames, `${hz} Hz ±${jitter} ms skipped ${r.frames - r.draws} frames`);
  }
});

test("a cap of 30 on 60 Hz and of 28.8 on 144 Hz draws every second and every fifth frame", () => {
  const a = run(60, 30, 4);
  assert.equal(a.draws, Math.ceil(a.frames / 2));
  const b = run(144, 144 / 5, 5);
  assert.equal(b.draws, Math.ceil(b.frames / 5));
});

test("ticks do not depend on drawing: the same count at every frame as with no cap", () => {
  for (const hz of [60, 75, 144]) {
    const free = run(hz, 0, 5);
    for (const cap of [60, 30]) {
      const capped = run(hz, cap, 5);
      assert.equal(capped.frames, free.frames, "every frame renders, drawn or not");
      assert.equal(capped.ticks, free.ticks);
      assert.deepEqual(capped.ticksAtRender, free.ticksAtRender);
    }
  }
});

test("no cap draws every frame", () => {
  const r = run(144, 0, 2);
  assert.equal(r.draws, r.frames);
});

test("a cap raised mid-run takes effect on the next frame, and a stall is not paid back in a burst", () => {
  const clock = fakeClock();
  try {
    const drawn: number[] = [];
    const loop = new GameLoop(() => {}, (_a, _d, draw) => { if (draw) drawn.push(clock.t); });
    loop.drawFps = 20;
    loop.start();
    let t = 1000;
    for (let i = 0; i < 12; i++) clock.frame((t += 1000 / 60));
    loop.drawFps = 60;
    drawn.length = 0;
    for (let i = 0; i < 6; i++) clock.frame((t += 1000 / 60));
    assert.equal(drawn.length, 6, "60 on a 60 Hz screen draws all six");
    // A 2 s stall, then frames at 144 Hz: the next draws, and after that the
    // even cap, not a catch-up of 120 frames.
    t += 2000;
    drawn.length = 0;
    for (let i = 0; i < 144; i++) clock.frame((t += 1000 / 144));
    assert.ok(Math.abs(drawn.length - 60) <= 1, `drew ${drawn.length} in the second after the stall`);
    loop.stop();
  } finally {
    clock.restore();
  }
});

test("the budget hears of every rAF frame, with whether it drew and its work time", () => {
  const clock = fakeClock();
  try {
    const seen: [number, boolean, number][] = [];
    const budget = { frame: (now: number, drawn: boolean, work: number) => seen.push([now, drawn, work]) };
    const loop = new GameLoop(() => {}, (_a, _d, draw) => { clock.t += draw ? 5 : 1; });
    loop.drawFps = 30;
    loop.budget = budget as unknown as FrameBudget;
    loop.start();
    clock.frame(1000 + 1000 / 60);
    clock.frame(1000 + 2000 / 60);
    clock.frame(1000 + 3000 / 60);
    loop.stop();
    assert.deepEqual(seen.map((s) => s[1]), [true, false, true]);
    assert.deepEqual(seen.map((s) => Math.round(s[2])), [5, 1, 5]);
  } finally {
    clock.restore();
  }
});

/** A pacer that holds the frames `hold` picks, and counts what the loop asks of it. */
function fakePacer(hold: (frame: number) => boolean) {
  const p = {
    fine: false,
    gpuMs: 12,
    begins: 0,
    fences: 0,
    resets: 0,
    begin: (): boolean => hold(p.begins++),
    drawn: (): void => void p.fences++,
    reset: (): void => void p.resets++,
  };
  return p;
}

/** 2 s at 60 Hz with the pacer holding the frames `hold` picks (null: no pacer), under a `drawFps` cap. */
function paced(hold: ((frame: number) => boolean) | null, drawFps: number, pacing = true) {
  const clock = fakeClock();
  try {
    const out = { ticks: 0, ticksAtRender: [] as number[], drew: [] as boolean[], pacer: fakePacer(hold ?? (() => false)) };
    const loop = new GameLoop(
      () => out.ticks++,
      (_a, _d, draw) => {
        out.ticksAtRender.push(out.ticks);
        out.drew.push(draw);
      },
    );
    loop.drawFps = drawFps;
    if (hold) loop.pacer = out.pacer as unknown as FramePacer;
    loop.pacing = pacing;
    loop.start();
    for (let i = 1; i <= 120; i++) clock.frame(1000 + (i * 1000) / 60);
    loop.stop();
    return out;
  } finally {
    clock.restore();
  }
}

test("a frame held for the GPU still runs every tick it owes, on the same frames", () => {
  const free = paced(null, 0);
  // Held now and then, two in a row, and most of the time.
  for (const hold of [(n: number) => n % 3 === 1, (n: number) => n % 5 >= 3, (n: number) => n % 8 !== 0]) {
    const held = paced(hold, 0);
    assert.equal(held.ticks, free.ticks);
    assert.deepEqual(held.ticksAtRender, free.ticksAtRender);
    assert.deepEqual(held.drew, free.drew.map((_d, n) => !hold(n)), "a held frame draws nothing, every other one draws");
    assert.equal(held.pacer.fences, held.drew.filter(Boolean).length, "one fence per drawn frame");
  }
});

test("a held frame does not use up the cap's deadline", () => {
  // A cap of 30 on 60 Hz draws frames 0, 2, 4…. With frame 2 held, the
  // picture it would have drawn comes on frame 3 (had the hold been tested
  // after the cap, frame 2 would have spent the deadline and frame 3 been
  // skipped too); the cap then makes the late frame up, as it does any other.
  const held = paced((n) => n === 2, 30);
  assert.deepEqual(held.drew.slice(0, 8), [true, false, false, true, true, false, true, false]);
  // The same without the hold, for the pattern it is measured against.
  const capped = paced(() => false, 30);
  assert.deepEqual(capped.drew.slice(0, 8), [true, false, true, false, true, false, true, false]);
});

test("pacing off holds nothing, makes no fence, and lets the frames in flight go", () => {
  const off = paced((n) => n % 2 === 1, 0, false);
  assert.equal(off.drew.every(Boolean), true);
  assert.equal(off.pacer.begins, 0);
  assert.equal(off.pacer.fences, 0);
  assert.ok(off.pacer.resets >= 1);
});

test("the budget and onFrame hear of a held frame, and the budget of the GPU's time", () => {
  const clock = fakeClock();
  try {
    const seen: unknown[][] = [];
    const frames: [number, boolean, number][] = [];
    const budget = { measuring: true, frame: (...a: unknown[]) => seen.push(a) };
    const pacer = fakePacer((n) => n === 1);
    const loop = new GameLoop(() => {}, (_a, _d, draw) => { clock.t += draw ? 5 : 1; });
    loop.budget = budget as unknown as FrameBudget;
    loop.pacer = pacer as unknown as FramePacer;
    loop.onFrame = (now, drawn, work) => frames.push([now, drawn, Math.round(work)]);
    loop.start();
    for (let i = 1; i <= 3; i++) clock.frame(1000 + (i * 1000) / 60);
    assert.deepEqual(seen.map((s) => [s[1], Math.round(s[2] as number), s[3], s[4]]), [[true, 5, 12, false], [false, 1, 12, true], [true, 5, 12, false]]);
    assert.deepEqual(frames.map((f) => [f[1], f[2]]), [[true, 5], [false, 1], [true, 5]]);
    assert.equal(pacer.fine, true, "the pacer times the GPU finely while the budget measures");
    // Without a pacer in use the GPU's time is unknown.
    loop.pacing = false;
    clock.frame(1000 + 4000 / 60);
    assert.ok(Number.isNaN(seen[3][3] as number));
    assert.equal(seen[3][4], false);
    loop.stop();
  } finally {
    clock.restore();
  }
});

test("a frame that draws nothing is given no time: the next picture gets all the time since the last", () => {
  // What the renderer steps once a picture (particles, trails) goes by the
  // time it is handed. Time handed to a frame with no picture was lost to
  // it, and a machine holding most of its frames showed them in slow motion.
  const clock = fakeClock();
  try {
    const got: [number, boolean][] = [];
    const pacer = fakePacer((n) => n % 3 !== 0);
    const loop = new GameLoop(() => {}, (_a, dt, draw) => got.push([dt, draw]));
    loop.pacer = pacer as unknown as FramePacer;
    loop.start();
    for (let i = 1; i <= 90; i++) clock.frame(1000 + (i * 1000) / 60);
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    assert.equal(got.filter(([, draw]) => draw).length, 30);
    for (const [dt, draw] of got) if (!draw) assert.equal(dt, 0);
    // Two frames in three held: every picture after the first is three refreshes after the last.
    for (const [dt] of got.filter(([, draw]) => draw).slice(1)) assert.ok(near(dt, 3 / 60), `${dt}`);
    // Nothing is lost: all the time up to the last picture was handed out.
    const drawnTime = got.reduce((sum, [dt]) => sum + dt, 0);
    assert.ok(near(drawnTime, 88 / 60), `${drawnTime}`);
    // Never more at once than the loop's limit for a frame, however long the hold.
    got.length = 0;
    pacer.begin = () => got.length < 30;
    for (let i = 91; i <= 121; i++) clock.frame(1000 + (i * 1000) / 60);
    assert.deepEqual(got[30], [loop.maxFrameSeconds, true]);
    // A stop (a hidden tab) drops what was being carried.
    pacer.begin = () => true;
    clock.frame(clock.t + 1000 / 60);
    loop.stop();
    loop.start();
    got.length = 0;
    pacer.begin = () => false;
    clock.frame(clock.t + 1000 / 60);
    assert.equal(got[0][1], true);
    assert.ok(got[0][0] <= 1 / 60 + 1e-9, `${got[0][0]}`);
    loop.stop();
  } finally {
    clock.restore();
  }
});

test("a capped frame's time goes to the next picture too", () => {
  const clock = fakeClock();
  try {
    const got: [number, boolean][] = [];
    const loop = new GameLoop(() => {}, (_a, dt, draw) => got.push([dt, draw]));
    loop.drawFps = 30;
    loop.start();
    for (let i = 1; i <= 60; i++) clock.frame(1000 + (i * 1000) / 60);
    loop.stop();
    assert.deepEqual(got.slice(0, 4).map(([, draw]) => draw), [true, false, true, false]);
    for (const [dt, draw] of got.slice(1)) assert.ok(Math.abs(dt - (draw ? 2 / 60 : 0)) < 1e-9, `${dt} ${draw}`);
  } finally {
    clock.restore();
  }
});

test("stopping the loop lets the frames in flight go", () => {
  const clock = fakeClock();
  try {
    const pacer = fakePacer(() => false);
    const loop = new GameLoop(() => {}, () => {});
    loop.pacer = pacer as unknown as FramePacer;
    loop.start();
    clock.frame(1017);
    assert.equal(pacer.resets, 0);
    loop.stop();
    assert.equal(pacer.resets, 1);
  } finally {
    clock.restore();
  }
});

test("an external driver and stepTicks always draw", () => {
  const clock = fakeClock();
  try {
    const draws: boolean[] = [];
    const loop = new GameLoop(() => {}, (_a, _d, draw) => draws.push(draw));
    loop.drawFps = 1;
    loop.start();
    loop.advance(1100);
    loop.stepTicks(3);
    loop.stop();
    assert.deepEqual(draws, [true, true]);
  } finally {
    clock.restore();
  }
});
