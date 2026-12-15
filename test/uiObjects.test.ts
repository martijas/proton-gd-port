// A UI trigger's objects leave the level: they are in no section, so no
// player meets them, the first UI trigger to name an object keeps it, and a
// collision block among them only meets other UI blocks.
// [gdp GJBaseGameLayer::addUIObject, gd-ida-decomp.cpp:444321-444361;
//  positionUIObjects :444437-444600; updateCollisionBlocks :426144-426153]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

const SPIKE = 8;
const UI = 3613;
const BLOCK_1816 = 1816;
const COLLISION = 1815;

/** A spike on the floor at x = 150 in group 5, a guide in group 6 high up. */
function spikeLevel(extra: Placed[]) {
  const level = emptyLevel([
    { id: SPIKE, x: 150, y: 45 },
    { id: 1, x: 150, y: 900 },
    ...extra,
  ]);
  const n = level.objects.length - extra.length;
  level.objects[n - 2].groups = [5];
  level.objects[n - 1].groups = [6];
  return { level, spike: n - 2 };
}

test("a spike on the floor kills", () => {
  const { level } = spikeLevel([]);
  const sim = simOn(level);
  for (let i = 0; i < 240 && !sim.state.dead; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.dead);
});

test("a spike a UI trigger has taken does not", () => {
  const { level, spike } = spikeLevel([{ id: UI, x: 3000, y: 300, props: { 51: "5", 71: "6" } }]);
  const sim = simOn(level);
  assert.ok(sim.triggers.isUIObject(spike));
  stepN(sim, NO_INPUT, 240);
  assert.ok(sim.state.x > 200, "the player ran through where it was placed");
});

test("the first UI trigger to name an object keeps it", () => {
  const { level, spike } = spikeLevel([
    { id: UI, x: 3000, y: 300, props: { 51: "5", 71: "6", 385: "2", 386: "6" } },
    { id: 1, x: 250, y: 900 },
    { id: UI, x: 3030, y: 300, props: { 51: "5", 71: "7", 385: "2", 386: "6" } },
  ]);
  level.objects[level.objects.length - 2].groups = [7];
  const sim = simOn(level);
  const at = sim.triggers.uiOffsetOf(spike, 240, 160);
  assert.deepEqual(at, { dx: 0, dy: 45 - 900 }, "placed about the first trigger's guide");
});

/**
 * Collision blocks 1 and 2 on top of each other far above the level; a
 * Collision trigger switches group 9 off when they meet. `ui` names the
 * blocks a UI trigger takes.
 */
function blocksMeet(ui: number[]): boolean {
  const level = emptyLevel([
    { id: BLOCK_1816, x: 600, y: 900, props: { 80: "1" } },
    { id: BLOCK_1816, x: 600, y: 900, props: { 80: "2", 94: "1" } },
    { id: 1, x: 900, y: 900 },
    { id: 1, x: 150, y: 900 },
    { id: COLLISION, x: 0, y: 300, props: { 80: "1", 95: "2", 51: "9" } },
    { id: UI, x: 3000, y: 300, props: { 51: "5", 71: "6" } },
  ]);
  const n = level.objects.length;
  for (const k of ui) level.objects[n - 6 + k].groups = [5];
  level.objects[n - 4].groups = [9];
  level.objects[n - 3].groups = [6];
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  return sim.triggers.objectDisabled(n - 4);
}

test("two collision blocks of the level meet", () => {
  assert.equal(blocksMeet([]), true);
});

test("a UI collision block does not meet a block of the level", () => {
  assert.equal(blocksMeet([0]), false);
  assert.equal(blocksMeet([1]), false);
});

test("two UI collision blocks meet each other", () => {
  assert.equal(blocksMeet([0, 1]), true);
});

test("a UI trigger with no guide object takes nothing", () => {
  // Group 7 has no object, so the trigger is passed over and the spike
  // stays in the level. [gdp positionUIObjects :444462, :444472-444473]
  const { level, spike } = spikeLevel([{ id: UI, x: 3000, y: 300, props: { 51: "5", 71: "7" } }]);
  const sim = simOn(level);
  assert.equal(sim.triggers.isUIObject(spike), false);
  assert.equal(sim.triggers.uiOffsetOf(spike, 240, 160), null);
  for (let i = 0; i < 240 && !sim.state.dead; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.dead);
});

test("a group with a parent is placed by its parent, the rest going along", () => {
  // On a screen twice as wide, scaled: the parent at x = 150, left of the
  // guide at 300, is pinned to the left edge. The other member, right of the
  // guide, would be pinned to the right edge by itself; it keeps its 400
  // units from the parent instead.
  // [gdp positionUIObjects :444464-444470, :444571-444597]
  const { level, spike } = spikeLevel([
    { id: 1, x: 550, y: 45 },
    { id: UI, x: 3000, y: 300, props: { 51: "5", 71: "6", 386: "6", 387: "1" } },
  ]);
  const other = level.objects.length - 2;
  level.objects[other].groups = [5];
  level.objects[spike].props = { ...level.objects[spike].props, 274: "5" };
  level.objects[spike + 1].x = 300;
  const sim = simOn(level);
  assert.ok(sim.triggers.isUIObject(other));
  const parent = sim.triggers.uiOffsetOf(spike, 480, 160);
  assert.deepEqual(parent, { dx: (150 - 60) * 2 - 480, dy: 45 - 900 });
  assert.deepEqual(sim.triggers.uiOffsetOf(other, 480, 160), { dx: parent!.dx + 400, dy: parent!.dy });
});
