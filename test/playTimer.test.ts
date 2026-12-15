// The platformer clock shows the level's play time in whole milliseconds, cut
// not rounded: the clock that keeps counting through a respawn at a
// checkpoint, not the simulation's step count, which goes back with it.
// [gdp GJBaseGameLayer::getPlayTimerMilli, gd-ida-decomp.cpp:430263-430266;
//  the clock :469828-469831; PlayLayer::resetLevel :105893-105896 (zeroed
//  only with no checkpoint)]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { playMillis } from "../src/ui/screens/play";
import { makeSim } from "./helpers";
import { emptyLevel, makeHeader, STANDING_Y, stepN } from "./levelKit";

test("the time is the play clock's, cut to a millisecond", () => {
  assert.equal(playMillis({ sim: null }), 0);
  assert.equal(playMillis({ sim: { triggers: { levelTime: 12.3459 } } }), 12345);
  assert.equal(playMillis({ sim: { triggers: { levelTime: 0.0009999 } } }), 0);
});

test("it follows the level time, not the step count, across a restore", () => {
  const sim = makeSim(emptyLevel([], makeHeader({ platformer: true })), undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" } });
  stepN(sim, NO_INPUT, 120);
  const checkpoint = sim.snapshot();
  stepN(sim, NO_INPUT, 240);
  const before = playMillis({ sim });
  assert.ok(before > 1400 && before < 1520, `a second and a half in (${before})`);
  // A respawn at a checkpoint puts the steps back and keeps the clock.
  const time = sim.triggers.levelTime;
  sim.restore(checkpoint);
  sim.triggers.respawned(time);
  assert.equal(sim.tick, 120);
  assert.equal(playMillis({ sim }), before);
  stepN(sim, NO_INPUT, 24);
  assert.ok(playMillis({ sim }) > before + 90, "and it goes on from there");
});
