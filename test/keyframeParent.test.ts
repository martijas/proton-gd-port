// A Keyframe Animation's Parent ID: each step's move along the path is turned
// the way the parent object has been turned by triggers and scaled the way
// it has been scaled. The animated group is its own rotation centre.
// [gdp GJEffectManager::processMoveCalculations, gd-ida-decomp.cpp
//  :474135-474193; queued in prepareMoveActions :486387-486389, :486597-486601;
//  the parent, createKeyframeCommand :489929 from playKeyframeAnimation
//  :451974]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

/**
 * Two keyframes carry group 9's block from (600, 600) 300 to the right in a
 * second. Group 8 is one block at (300, 900); `before` are triggers that act
 * on it before the animation starts, and `parent` makes it the Parent ID.
 * Returns how far the block has gone.
 */
function run(before: Placed[], parent: boolean): [number, number] {
  const anim: Record<number, string> = { 76: "20", 520: "1", 521: "1", 522: "1", 523: "1" };
  if (parent) anim[71] = "8";
  const extra: Placed[] = [
    { id: 3033, x: 90, y: 300, props: anim },
    { id: 3032, x: 600, y: 300, props: { 51: "9", 374: "1", 10: "1" } },
    { id: 3032, x: 900, y: 300, props: { 51: "9", 374: "2" } },
    { id: 1, x: 600, y: 600 },
    { id: 1, x: 300, y: 900 },
    ...before,
  ];
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  level.objects[first + 1].groups = [20];
  level.objects[first + 2].groups = [20];
  level.objects[first + 3].groups = [9];
  level.objects[first + 4].groups = [8];
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 400);
  const [x, y] = sim.triggers.objectPosition(first + 3);
  return [x - 600, y - 600];
}

function near(got: number, want: number, what: string, eps = 0.05): void {
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} against ${want}`);
}

const TURN: Placed = { id: 1346, x: 0, y: 300, props: { 51: "8", 68: "90" } };
const GROW: Placed = { id: 2067, x: 0, y: 300, props: { 51: "8", 150: "2", 151: "3" } };

test("with no Parent ID the path is as it was laid", () => {
  const [x, y] = run([TURN], false);
  near(x, 300, "x");
  near(y, 0, "y");
});

test("a parent no trigger has touched changes nothing", () => {
  const [x, y] = run([], true);
  near(x, 300, "x");
  near(y, 0, "y");
});

test("a parent turned a quarter clockwise turns the path with it", () => {
  const [x, y] = run([TURN], true);
  // The game's degree is 0.017453, so the quarter turn is a hair short.
  near(x, 300 * Math.cos(90 * 0.017453), "x");
  near(y, -300, "y: right has become down");
});

test("a parent scaled by triggers scales the path", () => {
  const [x, y] = run([GROW], true);
  near(x, 600, "x, twice as far");
  near(y, 0, "y");
});
