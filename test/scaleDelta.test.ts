// A rescale's share of a block's move: getScalePosDelta, from the scale the
// block had before the step's first change.
// [gdp GJBaseGameLayer::updateAreaObjectLastValues, gd-ida-decomp.cpp
//  :426645-426677; GameObject::getScalePosDelta :168905-168930;
//  collidedWithObjectInternal :151557-151573]

import { test } from "node:test";
import assert from "node:assert/strict";

import { emptyLevel, simOn, stepN } from "./levelKit";
import { NO_INPUT, type Sim } from "../src/physics/types";

interface Inner {
  tick: number;
  p1: { lastPlatformYVel: number; stepDt: number };
  objectScaleDelta(i: number): Float64Array;
  objectRise(i: number, swapped: boolean): number;
}

/** The floor in group 5, scaled to twice its height about a point `below` under it. */
function growingFloor(below: number): {
  sim: Sim;
  inner: Inner;
  block: number;
} {
  const level = emptyLevel([
    {
      id: 2067,
      x: 30,
      y: 600,
      props: { 51: "5", 71: "9", 150: "1", 151: "2", 10: "0.5" },
    },
    { id: 1, x: 0, y: 15 - below },
  ]);
  let block = -1;
  for (const o of level.objects) {
    if (o.id !== 1) continue;
    if (o === level.objects[level.objects.length - 1]) {
      o.groups = [9];
      continue;
    }
    o.groups = [5];
    if (block < 0 && o.x > 30) block = o.index;
  }
  const sim = simOn(level);
  return { sim, inner: sim as unknown as Inner, block };
}

test("a block growing this step reports half its growth, on the axis that changed", () => {
  const { sim, inner, block } = growingFloor(90);
  let seen = 0;
  stepN(sim, NO_INPUT, 100, () => {
    const d = inner.objectScaleDelta(block);
    if (d[1] === 0) return;
    seen++;
    assert.equal(d[0], 0, "the x scale never changed");
    // 30 more height over 120 steps: 0.125 a step on each edge.
    assert.ok(
      Math.abs(d[1] - 0.125) < 1e-3,
      `half the step's growth, got ${d[1]}`,
    );
  });
  assert.ok(
    seen > 50,
    `the delta is there while the block grows, seen ${seen}`,
  );
  stepN(sim, NO_INPUT, 100);
  assert.equal(
    inner.objectScaleDelta(block)[1],
    0,
    "none once the scale has finished",
  );
});

test("the platform's speed takes the growing edge with the centre's rise", () => {
  const { sim, inner, block } = growingFloor(90);
  let checked = 0;
  stepN(sim, NO_INPUT, 100, () => {
    const d = inner.objectScaleDelta(block)[1];
    const rise = inner.objectRise(block, false);
    if (d === 0 || rise === 0 || !sim.state.onGround) return;
    const want = Math.fround(Math.fround(rise + d) / inner.p1.stepDt);
    if (Math.abs(inner.p1.lastPlatformYVel - want) < 1e-6) checked++;
  });
  assert.ok(
    checked > 50,
    `carried at the top edge's speed, in ${checked} steps`,
  );
});

test("a block that grows where it stands has no move at all", () => {
  // Scaled about its own row: the centre does not move, so the game takes
  // the unmoved branch whatever the scale did. [:151574]
  const { sim, inner, block } = growingFloor(0);
  let grown = 0;
  stepN(sim, NO_INPUT, 100, () => {
    if (inner.objectScaleDelta(block)[1] !== 0) grown++;
    assert.equal(inner.p1.lastPlatformYVel, 0);
  });
  assert.ok(grown > 50);
  assert.ok(!sim.state.dead);
});
