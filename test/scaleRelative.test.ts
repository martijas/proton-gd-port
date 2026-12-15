// The Scale trigger's Relative Scale (key 577) and Relative Rotation (key 452).
// [gdp GJBaseGameLayer::triggerTransformCommand, gd-ida-decomp.cpp
//  :423422-423468; TransformTriggerGameObject::customObjectSetup
//  :303268-303279; processTransformActions :440247, :440326-440329]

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

function centre(sim: Sim, index: number): [number, number] {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

function near(a: number, b: number, what: string, eps = 1e-6): void {
  assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);
}

test("Relative Scale measures the change against the centre object's own scale", () => {
  // The centre's block (groups 3 and 9) is first scaled to twice its size.
  // A Scale of group 2 by 3 about it then moves the block 30 to its right to
  // 300 + 30 × 3 = 390; with Relative Scale the factor is (3 − 1) / 2 + 1 = 2,
  // and the block ends at 360.
  const run = (props: Record<number, string>): number => {
    const { level, at } = withGroups(
      [
        { id: 2067, x: 0, y: 300, props: { 51: "9", 150: "2", 151: "2", 10: "0" } },
        { id: 2067, x: 200, y: 300, props: { 51: "2", 71: "3", 150: "3", 151: "3", 10: "0", ...props } },
        { id: 1, x: 300, y: 600 },
        { id: 1, x: 330, y: 600 },
      ],
      { 2: [3, 9], 3: [2] },
    );
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 300);
    return centre(sim, at(3))[0];
  };
  near(run({}), 390, "plain");
  near(run({ 577: "1" }), 360, "relative");
});

test("Relative Scale leaves the factors alone with no centre object, and with one that never changed size", () => {
  const run = (centreGroup: string, props: Record<number, string>): number => {
    const { level, at } = withGroups(
      [
        { id: 2067, x: 200, y: 300, props: { 51: "2", 71: centreGroup, 150: "3", 151: "3", 10: "0", ...props } },
        { id: 1, x: 300, y: 600 },
        { id: 1, x: 330, y: 600 },
      ],
      { 1: [3], 2: [2] },
    );
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 300);
    return sim.triggers.groupScaleOf(2, 0) * 1000 + centre(sim, at(2))[0];
  };
  assert.equal(run("3", { 577: "1" }), run("3", {}), "a centre at its own size");
  assert.equal(run("0", { 577: "1" }), run("0", {}), "no centre");
});

test("Div By turns the factor over before Relative Scale reads it", () => {
  // 1 / 0.5 = 2, then (2 − 1) / 2 + 1 = 1.5: the block ends at 300 + 45.
  const { level, at } = withGroups(
    [
      { id: 2067, x: 0, y: 300, props: { 51: "9", 150: "2", 151: "2", 10: "0" } },
      { id: 2067, x: 200, y: 300, props: { 51: "2", 71: "3", 150: "0.5", 151: "0.5", 153: "1", 154: "1", 577: "1", 10: "0" } },
      { id: 1, x: 300, y: 600 },
      { id: 1, x: 330, y: 600 },
    ],
    { 2: [3, 9], 3: [2] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 300);
  near(centre(sim, at(3))[0], 345, "x");
});

test("Relative Rotation turns the scale's axes with the centre object", () => {
  // The centre's block is turned a quarter, so its x axis runs along the
  // level's y: scaling x by 2 leaves a block to its right where it is and
  // carries one above it twice as far. Without the key it is the other way.
  const run = (props: Record<number, string>): [number, number] => {
    const { level, at } = withGroups(
      [
        { id: 2067, x: 200, y: 300, props: { 51: "2", 71: "3", 150: "2", 151: "1", 10: "0", ...props } },
        { id: 1, x: 300, y: 600, rotation: 90 },
        { id: 1, x: 330, y: 600 },
        { id: 1, x: 300, y: 630 },
      ],
      { 1: [3], 2: [2], 3: [2] },
    );
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 300);
    return [centre(sim, at(2))[0], centre(sim, at(3))[1]];
  };
  const plain = run({});
  near(plain[0], 360, "plain: the block to the right");
  near(plain[1], 630, "plain: the block above");
  const turned = run({ 452: "1" });
  near(turned[0], 330, "relative: the block to the right");
  near(turned[1], 660, "relative: the block above");
});

test("Relative Rotation follows the centre as it turns, step by step", () => {
  // A Rotate turns the centre a quarter over a second while a Scale of x by
  // 2 runs over the same second: the axes it scales along turn with it, so
  // the result is neither the plain scale's nor the turned one's.
  const run = (props: Record<number, string>): number => {
    const { level, at } = withGroups(
      [
        { id: 1346, x: 200, y: 300, props: { 51: "3", 68: "90", 10: "1" } },
        { id: 2067, x: 200, y: 330, props: { 51: "2", 71: "3", 150: "2", 151: "1", 10: "1", ...props } },
        { id: 1, x: 300, y: 600 },
        { id: 1, x: 330, y: 600 },
      ],
      { 2: [3], 3: [2] },
    );
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 600);
    return centre(sim, at(3))[0];
  };
  near(run({}), 360, "plain");
  const x = run({ 452: "1" });
  assert.ok(x > 331 && x < 359, `in between, ${x}`);
});

test("a Scale with Relative Rotation and no centre object scales along the level's axes", () => {
  const { level, at } = withGroups(
    [
      { id: 2067, x: 200, y: 300, props: { 51: "2", 150: "2", 151: "1", 452: "1", 10: "0" } },
      { id: 1, x: 330, y: 600, rotation: 90 },
    ],
    { 1: [2] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 300);
  assert.equal(sim.triggers.groupScaleOf(2, 0), 2);
  assert.equal(sim.triggers.groupScaleOf(2, 1), 1);
  near(centre(sim, at(1))[0], 330, "in place");
});
