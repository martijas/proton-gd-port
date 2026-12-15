// What an Item Counter (1615) reads at the start of an attempt, and when its
// text is written again after that.
// [gdp GJBaseGameLayer::refreshCounterLabels, gd-ida-decomp.cpp:458666-458710
//  (from PlayLayer::resetLevel :105993); updateCounters :458946-458986;
//  updateSpecialLabels :446203-446272 (resetLevelVariables :462931, and
//  update :469997-469998 in a platformer only); GJEffectManager::countForItem
//  :474905-474925; LabelGameObject::updateLabel :310978-310993,
//  queueUpdateLabel :311038-311048]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import type { PersistentCarry } from "../src/triggers/persistent";
import { makeSim } from "./helpers";
import { emptyLevel, makeHeader, type Placed, simOn, STANDING_Y, stepN } from "./levelKit";

const counter = (props: Record<number, string>): Placed => ({ id: 1615, x: 90, y: 200, props });
const pickup = (item: number, by: number, x: number): Placed => ({ id: 1817, x, y: 300, props: { 80: String(item), 77: String(by) } });
const carry = (items: [number, number][]): PersistentCarry => ({ items: new Map(items), timerIds: new Set(), timers: new Map(), timerRuns: new Map() });
const START = { x: 15, y: STANDING_Y, mode: "cube" as const };

function firstOf(level: Level, extra: Placed[]): number {
  return level.objects.length - extra.length;
}

test("a count carried into an attempt shows whole; a change after that stops at 999999999", () => {
  const extra = [counter({ 80: "4" }), pickup(4, 1, 150)];
  const level = emptyLevel(extra);
  const first = firstOf(level, extra);
  const sim = makeSim(level, undefined, { start: START, persistent: carry([[4, 2000000000]]) });
  assert.equal(sim.triggers.labelText(first), "2000000000", "as the attempt begins");
  stepN(sim, NO_INPUT, 30);
  assert.equal(sim.triggers.labelText(first), "2000000000", "nothing has changed it yet");
  stepN(sim, NO_INPUT, 100);
  assert.equal(sim.triggers.itemCount(4), 2000000001);
  assert.equal(sim.triggers.labelText(first), "999999999", "the change writes it capped");
});

test("a checkpoint loaded back writes every counter again, whole", () => {
  const extra = [counter({ 80: "5" }), pickup(5, 2000000000, 30)];
  const level = emptyLevel(extra);
  const first = firstOf(level, extra);
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  assert.equal(sim.triggers.labelText(first), "999999999");
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 10);
  sim.respawnFrom(snap);
  assert.equal(sim.triggers.labelText(first), "2000000000");
});

test("in a classic level the time, points and attempt counters keep item 0's count from the start", () => {
  // They sit in the same list as the item counters, under -1, -2 and -3, and
  // the start of the attempt writes that whole list from the items: an id
  // below zero reads item 0. Nothing writes them again outside a platformer.
  const extra = [counter({ 390: "-1" }), counter({ 390: "-2" }), counter({ 390: "-3" }), counter({ 390: "-7" }), counter({ 80: "0" }), pickup(0, 5, 60)];
  const level = emptyLevel(extra);
  const first = firstOf(level, extra);
  const sim = makeSim(level, undefined, { start: START, attempt: 9, persistent: carry([[0, 3]]) });
  const texts = () => [0, 1, 2, 3, 4].map((k) => sim.triggers.labelText(first + k));
  assert.deepEqual(texts(), ["3", "3", "3", "3", "3"]);
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(0), 8);
  assert.deepEqual(texts(), ["3", "3", "3", "3", "8"], "only item 0's own counter follows the item");
});

test("in a platformer they follow the time, the points and the attempt; any other id below zero does not", () => {
  const extra = [counter({ 390: "-2" }), counter({ 390: "-3" }), counter({ 390: "-7" })];
  const level = emptyLevel(extra, makeHeader({ platformer: true }));
  const first = firstOf(level, extra);
  const sim = makeSim(level, undefined, { start: START, attempt: 9, persistent: carry([[0, 3]]) });
  stepN(sim, NO_INPUT, 10);
  assert.deepEqual([0, 1, 2].map((k) => sim.triggers.labelText(first + k)), ["0", "9", "3"]);
});

test("a change made while a counter is paused is lost to it: Resume shows it only at the next change", () => {
  const stop = (x: number, mode: string): Placed => ({ id: 1616, x, y: 300, props: { 51: "9", 580: mode } });
  const extra = [counter({ 80: "4" }), pickup(4, 1, 0), stop(45, "1"), pickup(4, 10, 90), stop(150, "2"), pickup(4, 100, 240)];
  const level = emptyLevel(extra);
  const first = firstOf(level, extra);
  level.objects[first].groups = [9];
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(4), 11);
  assert.equal(sim.triggers.labelText(first), "1", "paused");
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.labelText(first), "1", "resumed, and nothing has written it since");
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(4), 111);
  assert.equal(sim.triggers.labelText(first), "111");
});
