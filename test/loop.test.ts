// GameLoop's draw-only cap: a capped frame skips its picture but never its
// ticks, and the carried deadline gives an even cap on any faster screen.

import { test } from "node:test";
import assert from "node:assert/strict";
import { GameLoop } from "../src/engine/loop";
import type { FrameBudget } from "../src/engine/frameBudget";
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
