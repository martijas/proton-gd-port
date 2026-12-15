// A reset ends the Shake trigger's shake, which a checkpoint brings back.
// [gdp PlayLayer::resetLevel :105953 -> GJBaseGameLayer::stopCameraShake
//  :430790-430797; shakeCamera :430768-430771; loadFromCheckpoint :105525]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import type { Level } from "../src/level/types";
import type { Sim } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel, STANDING_Y, stepN } from "./levelKit";

/** With the visual triggers on, as the game runs it. */
const simOn = (level: Level): Sim => makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });

const SHAKE = 1520;

test("a checkpoint made during a shake respawns with a still camera", () => {
  const sim = simOn(emptyLevel([{ id: SHAKE, x: 60, y: 45, props: { 10: "5", 75: "3", 84: "0" } }]));
  for (let i = 0; i < 240 && sim.triggers.visual.shakeRemaining <= 0; i++) sim.step(NO_INPUT);
  const v = sim.triggers.visual;
  assert.ok(v.shakeRemaining > 0 && v.shakeStrength === 3, "the trigger shakes");
  const checkpoint = sim.snapshot();
  stepN(sim, NO_INPUT, 30);
  assert.ok(sim.triggers.visual.shakeRemaining > 0, "still shaking");
  sim.respawnFrom(checkpoint);
  assert.equal(sim.triggers.visual.shakeRemaining, 0);
  assert.equal(sim.triggers.visual.shakeStrength, 0);
  stepN(sim, NO_INPUT, 10);
  assert.equal(sim.triggers.visual.shakeRemaining, 0, "and it does not come back");
});

test("a plain restore keeps the shake, as the checkpoint's state does", () => {
  const sim = simOn(emptyLevel([{ id: SHAKE, x: 60, y: 45, props: { 10: "5", 75: "3", 84: "0" } }]));
  for (let i = 0; i < 240 && sim.triggers.visual.shakeRemaining <= 0; i++) sim.step(NO_INPUT);
  const s = sim.snapshot();
  const left = sim.triggers.visual.shakeRemaining;
  stepN(sim, NO_INPUT, 30);
  sim.restore(s);
  assert.equal(sim.triggers.visual.shakeRemaining, left);
});

test("stopShake zeroes the three shake values", () => {
  const sim = simOn(emptyLevel());
  Object.assign(sim.triggers.visual, { shakeRemaining: 2, shakeStrength: 4, shakeInterval: 0.1 });
  sim.triggers.stopShake();
  const v = sim.triggers.visual;
  assert.deepEqual([v.shakeRemaining, v.shakeStrength, v.shakeInterval], [0, 0, 0]);
});
