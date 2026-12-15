// Persistent Item Setup (3641): Reset zeroes an item the way any trigger
// sets one, so an armed Count trigger fires; Reset zeroes a timer only if
// the timer exists; and a marked timer that exists goes into the next
// attempt as it stands, still running.
// [gdp GJBaseGameLayer::activatePersistentItemTrigger, gd-ida-decomp.cpp:
//  459244-459387; GJEffectManager::timerExists :474946-474949,
//  removePersistentFromAllItems :476053-476056, updateCountForItem
//  :487384-487525, resetEffects :488221-488272, startTimer :486779-486795]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { applyPersistentTrigger, persistentSpecOf } from "../src/triggers/persistent";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed, simOn, STANDING_Y, stepN } from "./levelKit";

/** Item 1 to 5, marked persistent, then a Count armed for 0 that switches group 9 off, then `reset`. */
function countLevel(reset: Record<number, string>) {
  const extra: Placed[] = [
    { id: 1, x: 900, y: 500 },
    { id: 1817, x: 30, y: 300, props: { 80: "1", 77: "5" } },
    { id: 3641, x: 60, y: 300, props: { 80: "1", 491: "1" } },
    { id: 1611, x: 90, y: 300, props: { 80: "1", 77: "0", 51: "9" } },
    { id: 3641, x: 130, y: 300, props: reset },
  ];
  const level = emptyLevel(extra);
  const block = level.objects.length - extra.length;
  level.objects[block].groups = [9];
  return { level, block };
}

for (const [name, reset] of [
  ["one id", { 80: "1", 491: "1", 493: "1" }],
  ["Target All", { 491: "1", 492: "1", 493: "1" }],
] as const) {
  test(`Reset (${name}) fires a Count trigger armed at 0 on a persistent item`, () => {
    const { level, block } = countLevel(reset);
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 70);
    assert.equal(sim.triggers.itemCount(1), 5);
    assert.equal(sim.triggers.objectDisabled(block), false, "armed, not yet reached");
    stepN(sim, NO_INPUT, 60);
    assert.equal(sim.triggers.itemCount(1), 0);
    assert.equal(sim.triggers.objectDisabled(block), true, "the Count fired on the reset");
    assert.equal(sim.triggers.persistentCarry().items.get(1), 0, "still persistent, at 0");
  });
}

test("Target All without Persistent drops every mark after the resets", () => {
  const items = new Map([[1, 4], [2, 6]]);
  const persistentItems = new Map([[1, 4], [2, 6]]);
  const zeroed: number[] = [];
  applyPersistentTrigger(
    persistentSpecOf({ 492: "1", 493: "1" }),
    {
      items,
      timers: new Map(),
      persistentItems,
      persistentTimers: new Set(),
      setCount(id, value) {
        zeroed.push(id);
        assert.equal(value, 0);
        assert.equal(persistentItems.has(id), true, "the marks are dropped only after every reset");
        items.delete(id);
      },
    },
    (id) => id,
  );
  assert.deepEqual(zeroed, [1, 2]);
  assert.equal(persistentItems.size, 0);
});

test("Reset on a persistent timer id with no timer makes none", () => {
  for (const props of [
    { 80: "2", 491: "1", 493: "1", 494: "1" },
    { 491: "1", 492: "1", 493: "1", 494: "1" },
  ]) {
    const timers = new Map<number, number>();
    const persistentTimers = new Set<number>([2]);
    applyPersistentTrigger(
      persistentSpecOf(props),
      { items: new Map(), timers, persistentItems: new Map(), persistentTimers, setCount: () => assert.fail("no item is set") },
      (id) => id,
    );
    assert.equal(timers.has(2), false);
    assert.equal(persistentTimers.has(2), true);
  }
});

test("Reset zeroes a persistent timer that exists", () => {
  const timers = new Map<number, number>([[2, 3.5]]);
  applyPersistentTrigger(
    persistentSpecOf({ 80: "2", 491: "1", 493: "1", 494: "1" }),
    { items: new Map(), timers, persistentItems: new Map(), persistentTimers: new Set(), setCount: () => {} },
    (id) => id,
  );
  assert.equal(timers.get(2), 0);
});

test("a Time trigger with Don't Override after such a Reset takes its start value, this attempt and the next", () => {
  const level = emptyLevel([
    { id: 3641, x: 30, y: 300, props: { 80: "2", 491: "1", 493: "1", 494: "1" } },
    // Don't Override (468), start paused (471), start value 5 (467).
    { id: 3614, x: 120, y: 300, props: { 80: "2", 467: "5", 468: "1", 471: "1" } },
  ]);
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 40);
  const carry = sim.triggers.persistentCarry();
  assert.equal(carry.timerIds.has(2), true, "the id is marked");
  assert.equal(carry.timers.has(2), false, "but there is no timer to carry");
  stepN(sim, NO_INPUT, 80);
  assert.equal(sim.triggers.timerValue(2), 5);

  const next = makeSim(level, undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" }, persistent: carry });
  stepN(next, NO_INPUT, 120);
  assert.equal(next.triggers.timerValue(2), 5, "no timer came over, so the start value is taken");
});

test("a running persistent timer still runs after a death restart", () => {
  const level = emptyLevel([
    { id: 3614, x: 60, y: 300, props: { 80: "2", 467: "0", 470: "1" } },
    { id: 3641, x: 70, y: 300, props: { 80: "2", 491: "1", 494: "1" } },
  ]);
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 120);
  const before = sim.triggers.timerValue(2);
  assert.ok(before > 0.1, `the timer ran: ${before}`);
  const carry = sim.triggers.persistentCarry();
  assert.equal(carry.timers.get(2), before);
  assert.equal(carry.timerRuns.get(2)?.running, true);

  const next = makeSim(level, undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" }, persistent: carry });
  assert.equal(next.triggers.timerValue(2), before, "it comes over with its value");
  // Before the Time trigger at x 60 is reached again.
  stepN(next, NO_INPUT, 12);
  const after = next.triggers.timerValue(2);
  assert.ok(Math.abs(after - before - 12 / 240) < 1e-3, `and goes on counting: ${before} -> ${after}`);
});
