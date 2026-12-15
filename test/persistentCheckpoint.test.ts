// A checkpoint does not hold the items and timers a Persistent Item Setup
// (3641) marked: a respawn at it, and a restart from a start position's
// saved state, leave them as the attempt had them.
// [gdp GJEffectManager::loadFromState, gd-ida-decomp.cpp :491286-491409
//  (items then transferPersistentItems :491366-491369; timers :491370-491402);
//  saveToState :491189-491268; resetEffects :488221-488275]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN } from "./levelKit";

// Item 1 is marked persistent and item 2 is not; both are picked up to 5 at
// x 400. Timer 3 is marked and timer 4 is not; both start at x 400.
function level() {
  return emptyLevel([
    { id: 1, x: 3000, y: 500 },
    { id: 3641, x: 30, y: 300, props: { 80: "1", 491: "1" } },
    { id: 3641, x: 40, y: 300, props: { 80: "3", 491: "1", 494: "1" } },
    { id: 1817, x: 400, y: 300, props: { 80: "1", 77: "5" } },
    { id: 1817, x: 400, y: 300, props: { 80: "2", 77: "5" } },
    { id: 3614, x: 400, y: 300, props: { 80: "3", 467: "0", 470: "1" } },
    { id: 3614, x: 400, y: 300, props: { 80: "4", 467: "0", 470: "1" } },
  ]);
}

test("a checkpoint respawn keeps what a persistent item and timer gained since", () => {
  const sim = simOn(level());
  stepN(sim, NO_INPUT, 60);
  assert.ok(sim.state.x > 60 && sim.state.x < 380, `between the setup and the pickups: ${sim.state.x}`);
  const checkpoint = sim.snapshot();
  stepN(sim, NO_INPUT, 360);
  assert.equal(sim.triggers.itemCount(1), 5);
  assert.equal(sim.triggers.itemCount(2), 5);
  const t3 = sim.triggers.timerValue(3);
  assert.ok(t3 > 0.1 && sim.triggers.timerValue(4) > 0.1, "both timers ran");

  sim.respawnFrom(checkpoint);
  assert.equal(sim.triggers.itemCount(1), 5, "the persistent item is not rolled back");
  assert.equal(sim.triggers.itemCount(2), 0, "the other one is");
  assert.equal(sim.triggers.timerValue(3), t3, "the persistent timer keeps its time");
  assert.equal(sim.triggers.timerValue(4), 0, "the other one is gone");
  stepN(sim, NO_INPUT, 12);
  const after = sim.triggers.timerValue(3);
  assert.ok(Math.abs(after - t3 - 12 / 240) < 1e-3, `and it is still running: ${t3} -> ${after}`);
  assert.equal(sim.triggers.timerValue(4), 0);
});

test("a plain restore of a snapshot stays exact", () => {
  const sim = simOn(level());
  stepN(sim, NO_INPUT, 60);
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 360);
  sim.restore(snap);
  assert.equal(sim.triggers.itemCount(1), 0);
  assert.equal(sim.triggers.timerValue(3), 0);
});

test("a restart from a saved start keeps them too, and leaves the saved start as it was", () => {
  const sim = simOn(level());
  stepN(sim, NO_INPUT, 60);
  const start = sim.snapshot();
  stepN(sim, NO_INPUT, 360);
  const t3 = sim.triggers.timerValue(3);
  // What Game.restart does for a start position.
  const carry = sim.triggers.persistentCarry();
  sim.restore(start);
  sim.triggers.keepPersistent(carry);
  assert.equal(sim.triggers.itemCount(1), 5);
  assert.equal(sim.triggers.itemCount(2), 0);
  assert.equal(sim.triggers.timerValue(3), t3);
  sim.restore(start);
  assert.equal(sim.triggers.itemCount(1), 0, "the saved start itself is untouched");
  assert.equal(sim.triggers.timerValue(3), 0);
});

test("a persistent timer stopped since the checkpoint does not come back with it", () => {
  // Timer 3 starts before the checkpoint; a Stop on its trigger's group
  // erases it after. The mark stays, so the checkpoint's copy is not used.
  const lvl = emptyLevel([
    { id: 1, x: 3000, y: 500 },
    { id: 3641, x: 30, y: 300, props: { 80: "3", 491: "1", 494: "1" } },
    { id: 3614, x: 40, y: 300, props: { 80: "3", 467: "0", 470: "1" } },
    { id: 1616, x: 400, y: 300, props: { 51: "7" } },
  ]);
  lvl.objects.find((o) => o.id === 3614)!.groups = [7];
  const sim = simOn(lvl);
  stepN(sim, NO_INPUT, 60);
  const checkpoint = sim.snapshot();
  assert.ok(sim.triggers.timerValue(3) > 0.1);
  stepN(sim, NO_INPUT, 360);
  assert.equal(sim.triggers.timerValue(3), 0, "stopped");
  sim.respawnFrom(checkpoint);
  assert.equal(sim.triggers.timerValue(3), 0);
  stepN(sim, NO_INPUT, 12);
  assert.equal(sim.triggers.timerValue(3), 0);
});
