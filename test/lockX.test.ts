// GameObject::shouldLockX: in a classic level a move leaves the x of a speed
// portal, a trigger and a few other objects alone, and changes only their y.
// Found on GRIEF, where a Move carries a 2x→1x speed portal 1500 units left
// and back; the port moved the portal, met it a step early, and every run
// through 48.6 % then left real GD's path (checked step by step against a
// recording of the game, which now matches).
// [gdp GameObject::shouldLockX, gd-ida-decomp.cpp:166512-166640; +608 set by
//  GJBaseGameLayer::addObject :201370 unless kA22; read by moveObjects :427742]
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldLockX } from "../src/triggers/runtime";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN } from "./levelKit";

function moved(id: number, platformer: boolean): [number, number] {
  const extra = [
    // Move group 9 by (300, 60) over half a second.
    { id: 901, x: 30, y: 300, props: { 51: "9", 28: "300", 29: "60", 10: "0.5" } },
    { id, x: 900, y: 600 },
  ];
  const level = emptyLevel(extra);
  const at = level.objects.length - 1;
  level.objects[at].groups = [9];
  level.header.platformer = platformer;
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 400);
  const [x, y] = sim.triggers.objectPosition(at);
  return [x - 900, y - 600];
}

test("shouldLockX names the game's list", () => {
  for (const id of [22, 34, 55, 59, 105, 200, 201, 202, 203, 744, 899, 900, 901, 915, 1006, 1007, 1049, 1268, 1334, 1346, 1347, 1616, 1812, 1814, 1815, 1912, 1917, 1934, 1935, 2015, 2062, 2067, 2068, 2900, 2901, 2925, 2999, 3006, 3021, 3023, 3024, 3029, 3031, 3602, 3609, 3612, 3613, 3640, 3660, 3662])
    assert.ok(shouldLockX(id), `${id} is locked`);
  for (const id of [1, 8, 21, 35, 54, 60, 104, 199, 204, 743, 898, 902, 916, 1005, 1008, 1333, 1345, 1348, 1615, 1813, 1816, 1911, 1933, 1936, 2016, 2063, 2066, 2069, 2902, 2926, 3005, 3022, 3025, 3028, 3032, 3601, 3610, 3611, 3614, 3641, 3659, 3663])
    assert.ok(!shouldLockX(id), `${id} is not locked`);
});

test("a Move changes only the y of a speed portal in a classic level", () => {
  const [dx, dy] = moved(201, false);
  assert.equal(dx, 0);
  assert.ok(Math.abs(dy - 60) < 1e-6, `y moved by ${dy}`);
});

test("a Move carries an ordinary block both ways", () => {
  const [dx, dy] = moved(1, false);
  assert.ok(Math.abs(dx - 300) < 1e-6 && Math.abs(dy - 60) < 1e-6, `moved by ${dx}, ${dy}`);
});

test("in a platformer the speed portal's x is free", () => {
  const [dx] = moved(201, true);
  assert.ok(Math.abs(dx - 300) < 1e-6, `x moved by ${dx}`);
});
