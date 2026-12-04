// A cube's landing settles it onto the nearest quarter turn — forward when the
// jump's spin fell just short of it — never back across most of a quarter.
// [gdp PlayerObject::convertToClosestRotation, gd-ida-decomp.cpp:144459-144491]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Player } from "../src/physics/player";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn } from "./levelKit";

function p1(sim: Sim): Player {
  return (sim as unknown as { p1: Player }).p1;
}

test("a plain jump lands and settles forward onto 180°, with no turn back", () => {
  const sim = simOn(emptyLevel());
  for (let i = 0; i < 8; i++) sim.step(NO_INPUT);
  sim.step({ jump: true, left: false, right: false });
  let landed = -1;
  let before = 0;
  const after: number[] = [];
  for (let t = 0; t < 240; t++) {
    const p = p1(sim);
    if (landed < 0 && p.onGround2 && t > 10) landed = t;
    if (landed < 0) before = p.rotation;
    else after.push(p.rotation);
    sim.step(NO_INPUT);
  }
  assert.ok(landed > 0, "the cube lands");
  assert.ok(before > 135 && before < 180, `the spin falls just short of a half turn (${before})`);
  for (let i = 1; i < after.length; i++) assert.ok(after[i] >= after[i - 1] - 1e-6, `tick ${i} after landing turns back: ${after[i - 1]} → ${after[i]}`);
  assert.ok(Math.abs(after[after.length - 1] - 180) < 0.5, `it settles on 180 (${after[after.length - 1]})`);
});

test("the closest quarter turn is the nearer of the two either side", () => {
  const p = p1(simOn(emptyLevel()));
  const at = (rotation: number, angle = 0) => {
    p.rotation = rotation;
    return p.convertToClosestRotation(angle);
  };
  assert.equal(at(176.5), 180);
  assert.equal(at(130), 90);
  assert.equal(at(136), 180);
  assert.equal(at(-176), -180);
  assert.equal(at(44), 0);
  assert.equal(at(46), 90);
  assert.equal(at(90), 90);
  assert.equal(at(359), 360);
  assert.equal(at(20, 30), 30, "measured from the slope's angle");
  assert.equal(at(80, 30), 120);
});
