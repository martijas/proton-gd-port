// A Stop trigger on running Advanced Follows: stop (0), pause (1), resume (2),
// and nothing at all for any other mode; by control id, an id of -1 matches
// nothing.
// [gdp GJBaseGameLayer::controlAdvancedFollowCommand, gd-ida-decomp.cpp
//  :422151-422186; controlTriggersWithControlID :468082]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function withGroups(extra: Placed[], groups: Record<number, number[]>): { level: Level; at: (i: number) => number } {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return { level, at: (i) => first + i };
}

function centreX(sim: Sim, index: number): number {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  return box.rect.x + box.rect.w / 2;
}

/**
 * Group 2 follows group 3 from the start; a Stop trigger at x = 400 acts on
 * it. Answers how far the follower went in 60 steps after the Stop.
 */
function movedAfterStop(stop: Record<number, string>, follow: Record<number, string> = {}): number {
  const { level, at } = withGroups(
    [
      { id: 3016, x: 0, y: 300, props: { 51: "2", 71: "3", 367: "1", 334: "5", 298: "999", ...follow } },
      { id: 1616, x: 400, y: 301, props: stop },
      { id: 1, x: 600, y: 600 },
      { id: 1, x: 30000, y: 600 },
    ],
    { 0: [1], 1: [1], 2: [2], 3: [3] },
  );
  const sim = simOn(level);
  // The player is past x = 400 a little after step 300.
  stepN(sim, NO_INPUT, 330);
  const mid = centreX(sim, at(2));
  stepN(sim, NO_INPUT, 60);
  return centreX(sim, at(2)) - mid;
}

test("mode 0 stops the follow", () => {
  const moved = movedAfterStop({ 51: "1", 580: "0" });
  assert.ok(moved < 15, `stopped: ${moved}`);
});

test("mode 1 pauses it", () => {
  const moved = movedAfterStop({ 51: "1", 580: "1" });
  assert.ok(moved < 15, `paused: ${moved}`);
});

test("a mode that is none of the three leaves it running", () => {
  const free = movedAfterStop({ 51: "9", 580: "0" });
  assert.ok(free > 15, `nothing stops it: ${free}`);
  for (const mode of ["3", "-1", "7"]) {
    assert.equal(movedAfterStop({ 51: "1", 580: mode }), free, `mode ${mode}`);
  }
});

test("by control id, an id of -1 matches nothing", () => {
  const free = movedAfterStop({ 51: "9", 580: "0" }, { 534: "-1" });
  assert.ok(free > 15, `nothing stops it: ${free}`);
  assert.equal(movedAfterStop({ 51: "-1", 535: "1", 580: "0" }, { 534: "-1" }), free);
  // Any other control id does match.
  const stopped = movedAfterStop({ 51: "7", 535: "1", 580: "0" }, { 534: "7" });
  assert.ok(stopped < 15, `control id 7 stops it: ${stopped}`);
});
