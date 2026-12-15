// A Rotate trigger in aim mode (key 100) or follow mode (key 394): which
// objects it works with, the turn it is short of, and how a dynamic one runs.
// [gdp GJBaseGameLayer::triggerRotateCommand, gd-ida-decomp.cpp:443853-443920;
//  triggerDynamicRotateCommand :443650-443838; getRotateCommandTargets
//  :425163-425197; getRotateCommandAngleDelta :428078-428137;
//  applyPositionLimits :421809-421860; processDynamicObjectActions
//  :445453-445492, :445543-445549]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

const ROTATE = 1346;
const MOVE = 901;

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

function near(a: number, b: number, what: string, eps = 1e-3): void {
  assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} against ${b}`);
}

/**
 * The target (group 2) at (400, 700), the centre (group 3) at (400, 600),
 * the aim object (group 4) at (500, 600): the target stands straight above
 * the centre and the aim object is a quarter turn clockwise from there.
 */
function scene(props: Record<number, string>, more: Placed[] = [], groups: Record<number, number[]> = {}, steps = 4) {
  const { level, at } = withGroups(
    [
      { id: ROTATE, x: 0, y: 300, props: { 51: "2", 71: "3", 401: "4", ...props } },
      { id: 1, x: 400, y: 700 },
      { id: 1, x: 400, y: 600 },
      { id: 1, x: 500, y: 600 },
      ...more,
    ],
    { 1: [2], 2: [3], 3: [4], ...groups },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, steps);
  return { sim, target: at(1), spin: () => sim.triggers.groupSpinOf(2) };
}

test("without key 100 or key 394 a Rotate is plain, whatever key 401 holds", () => {
  const { spin } = scene({ 68: "30", 10: "0" });
  near(spin(), 30, "keys 68 and 69's turn");
});

test("an aim swings the target about the centre to the aim object's bearing", () => {
  const { sim, target, spin } = scene({ 100: "1", 68: "30", 10: "0" });
  near(spin(), 90, "a quarter turn clockwise, not key 68");
  const [x, y] = centre(sim, target);
  near(x, 500, "x");
  near(y, 600, "y");
});

test("key 402 is added to the turn", () => {
  const { spin } = scene({ 100: "1", 402: "-30", 10: "0" });
  near(spin(), 60, "the turn");
});

test("an aim that is not dynamic is an ordinary rotate over the trigger's time", () => {
  const { sim, spin } = scene({ 100: "1", 10: "0.5" }, [], {}, 61);
  near(spin(), 45, "half way through", 0.5);
  stepN(sim, NO_INPUT, 80);
  near(spin(), 90, "done");
});

test("Dynamic with no duration is worked out once", () => {
  // The aim object then moves up 100; the target does not go after it.
  const { sim, spin } = scene(
    { 100: "1", 397: "1", 10: "0" },
    [{ id: MOVE, x: 60, y: 300, props: { 51: "4", 29: "100", 10: "0" } }],
  );
  stepN(sim, NO_INPUT, 120);
  near(spin(), 90, "the one turn");
});

test("a dynamic aim with no end keeps pointing", () => {
  // The aim object moves to (500, 700): the bearing from the centre is 45.
  const { sim, spin } = scene(
    { 100: "1", 397: "1", 10: "-1" },
    [{ id: MOVE, x: 60, y: 300, props: { 51: "4", 29: "100", 10: "0" } }],
  );
  near(spin(), 90, "at first");
  stepN(sim, NO_INPUT, 120);
  near(spin(), 45, "after the aim object has moved");
});

test("a dynamic aim stops when its time is up", () => {
  const { sim, spin } = scene(
    { 100: "1", 397: "1", 10: "0.05" },
    [{ id: MOVE, x: 60, y: 300, props: { 51: "4", 29: "100", 10: "0" } }],
  );
  near(spin(), 90, "while it runs");
  stepN(sim, NO_INPUT, 120);
  near(spin(), 90, "the aim object moved after it had gone");
});

test("a dynamic aim with an object missing is not made", () => {
  const { spin } = scene({ 100: "1", 397: "1", 10: "-1", 401: "9", 68: "30" });
  near(spin(), 0, "nothing turns");
});

test("an aim that is not dynamic falls back on keys 68 and 69 with an object missing", () => {
  const { spin } = scene({ 100: "1", 10: "0", 401: "9", 68: "30" });
  near(spin(), 30, "the plain turn");
});

test("follow mode gives the target the aim object's angle", () => {
  // The target is its own centre; the aim object is turned 30.
  const { level } = withGroups(
    [
      { id: ROTATE, x: 0, y: 300, props: { 51: "2", 394: "1", 401: "4", 10: "0" } },
      { id: 1, x: 400, y: 700 },
      { id: 1, x: 500, y: 600, rotation: 30 },
    ],
    { 1: [2], 2: [4] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 4);
  near(sim.triggers.groupSpinOf(2), 30, "the turn");
});

test("the limit objects hold the aim point in", () => {
  // Key 516's object at x = 600: the aim point may be no further left, so
  // it is (600, 600) still a quarter turn; key 517's at y = 700: no lower,
  // so (500, 700), an eighth.
  const limit: Placed[] = [{ id: 1, x: 600, y: 700 }];
  near(scene({ 100: "1", 10: "0", 516: "5" }, limit, { 4: [5] }).spin(), 90, "min x");
  near(scene({ 100: "1", 10: "0", 517: "5" }, limit, { 4: [5] }).spin(), 45, "min y");
  // Key 518's at x = 400 and key 519's at y = 550: no further right, no higher.
  const low: Placed[] = [{ id: 1, x: 400, y: 550 }];
  near(scene({ 100: "1", 10: "0", 518: "5" }, low, { 4: [5] }).spin(), 0, "max x: the point is held onto the centre itself");
  near(scene({ 100: "1", 10: "0", 519: "5" }, low, { 4: [5] }).spin(), 90 - Math.atan2(-50, 100) * 57.296, "max y");
});

test("key 138 aims at player 1", () => {
  const { level } = withGroups(
    [
      { id: ROTATE, x: 0, y: 300, props: { 51: "2", 100: "1", 138: "1", 397: "1", 10: "-1" } },
      { id: 1, x: 400, y: 600 },
    ],
    { 1: [2] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  // Measured from where the player stood as the step began.
  const px = sim.state.x;
  const py = sim.state.y;
  sim.step(NO_INPUT);
  let want = 90 - Math.atan2(py - 600, px - 400) * 57.296;
  if (want > 180) want -= 360;
  near(sim.triggers.groupSpinOf(2), want, "the bearing of the player", 1e-2);
});
