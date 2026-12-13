// The physics probe's port side: the cases it writes and the comparison it
// runs against the real game's recordings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { header, level, modeMatrix, smoke } from "../tools/physics/cases";
import { compareCase, inputsByTick } from "../tools/physics/compare";
import { parseLevel } from "../src/level/decode";
import { makeSim } from "./helpers";

test("the header carries the start settings the decoder reads", () => {
  const l = parseLevel(level({ mode: "wave", speed: 3, mini: true, flipped: true }));
  assert.equal(l.header.startMode, "wave");
  assert.equal(l.header.startSpeed, 3);
  assert.equal(l.header.startMini, true);
  assert.equal(l.header.startFlipped, true);
  const h = header({ mode: "ship", speed: 2, flipped: true });
  assert.match(h, /^kS38,/);
  assert.match(h, /,kA2,1,/);
  assert.match(h, /,kA4,2,/);
  assert.match(h, /,kA11,1$/);
});

test("the suites cover every mode, speed, size, gravity and pattern, with unique names", () => {
  const all = modeMatrix();
  assert.equal(all.length, 8 * 5 * 2 * 2 * 4);
  assert.equal(new Set(all.map((c) => c.name)).size, all.length);
  assert.equal(smoke().length, 24);
});

test("presses become held buttons per step, and a one-step press is a tap", () => {
  const steps = inputsByTick([{ tick: 2, down: true, button: 1, p1: true }, { tick: 4, down: false, button: 1, p1: true }], 6);
  assert.deepEqual(steps.map((s) => s.jump), [false, false, true, true, false, false]);
  const tap = inputsByTick([{ tick: 1, down: true, button: 1, p1: true }, { tick: 1, down: false, button: 1, p1: true }], 3);
  assert.equal(tap[1].tap, true);
  assert.equal(tap[1].jump, false);
});

test("a recording made by the port itself compares with no drift, and a shifted one is caught", () => {
  const c = smoke().find((x) => x.name === "cube-1x-big-up-tap")!;
  const sim = makeSim(parseLevel(c.level));
  const inputs = inputsByTick(c.inputs, 120);
  // As the mod records: row t is the player before step t moves it.
  const rows = inputs.map((inp, t) => {
    const p = { ...sim.state };
    sim.step(inp);
    return [t, 1 / 240, [p.x, p.y + 90, p.yVel, p.rotation, p.onGround ? 1 : 0, p.flipped ? 1 : 0, 0, 1, 0, p.dead ? 1 : 0, 0], null] as [number, number, [number, number, number, number, number, number, number, number, number, number, number], null];
  });
  const game = { name: c.name, ticks: 120, deathTick: -1, stepsPerUpdate: { 1: 120 }, rows };
  assert.equal(compareCase(c, game).firstDrift, null);
  rows[50][2][1] += 0.5;
  const d = compareCase(c, game);
  assert.equal(d.firstDrift, 49);
  assert.equal(d.firstDriftField, "y");
});
