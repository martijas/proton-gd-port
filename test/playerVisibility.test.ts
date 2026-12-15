// Hide/Show Player (1612/1613) and the Options trigger's keys 162/163 write
// one hidden flag per player: player 1's always, player 2's only while a dual
// is on, and a dual starting gives player 2 player 1's.
// [gdp GJBaseGameLayer::togglePlayerVisibility(bool, bool), gd-ida-decomp.cpp:
//  429684-429699; togglePlayerVisibility(bool) :429715-429719;
//  processOptionsTrigger :429832-429837; PlayerObject::toggleVisibility
//  :148214-148219; spawnFromPlayer :153371-153374; resetObject :153614]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { makeSim } from "./helpers";
import { buildLevel, makeHeader, type Placed, stepN } from "./levelKit";

const DUAL_PORTAL = 286;
const OPTIONS = 2899;
const HIDE = 1612;
const SHOW = 1613;

/** The plain ground and whatever else; a dual portal at (150, 45) starts the dual on tick 77. */
function run(extra: Placed[], dual = true): Sim {
  const level = buildLevel([{ id: 1, x: 2985, y: 15 }, ...(dual ? [{ id: DUAL_PORTAL, x: 150, y: 45 }] : []), ...extra], makeHeader());
  return makeSim(level, undefined, { start: { x: 15, y: 15, mode: "cube" } });
}
const options = (x: number, props: Record<number, string>): Placed => ({ id: OPTIONS, x, y: 300, props });
const hidden = (sim: Sim): [boolean, boolean] => [sim.triggers.visual.hidden1, sim.triggers.visual.hidden2];

test("Show Player undoes an Options hide, and Options show undoes a Hide Player", () => {
  const a = run([options(30, { 162: "1" }), { id: SHOW, x: 60, y: 300 }], false);
  stepN(a, NO_INPUT, 20);
  assert.deepEqual(hidden(a), [true, false]);
  stepN(a, NO_INPUT, 30);
  assert.deepEqual(hidden(a), [false, false]);

  const b = run([{ id: HIDE, x: 30, y: 300 }, options(60, { 162: "-1" })], false);
  stepN(b, NO_INPUT, 20);
  assert.deepEqual(hidden(b), [true, false]);
  stepN(b, NO_INPUT, 30);
  assert.deepEqual(hidden(b), [false, false]);
});

test("hiding player 2 before a dual does nothing", () => {
  const sim = run([options(30, { 163: "1" })]);
  stepN(sim, NO_INPUT, 20);
  assert.deepEqual(hidden(sim), [false, false]);
  stepN(sim, NO_INPUT, 80);
  assert.ok(sim.state2, "the dual is on");
  assert.deepEqual(hidden(sim), [false, false]);
});

test("a dual starting gives player 2 player 1's flag, and then each has its own", () => {
  const sim = run([options(30, { 162: "1" }), options(200, { 163: "-1" }), { id: HIDE, x: 260, y: 300 }, options(320, { 162: "-1" })]);
  stepN(sim, NO_INPUT, 100);
  assert.ok(sim.state2, "the dual is on");
  assert.ok(sim.state.x < 200);
  assert.deepEqual(hidden(sim), [true, true], "copied at the start");
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 60);
  assert.ok(sim.state.x > 200 && sim.state.x < 260);
  assert.deepEqual(hidden(sim), [true, false], "player 2 shown alone");
  stepN(sim, NO_INPUT, 45);
  assert.ok(sim.state.x > 260 && sim.state.x < 320);
  assert.deepEqual(hidden(sim), [true, true], "Hide Player hides both in a dual");
  stepN(sim, NO_INPUT, 50);
  assert.deepEqual(hidden(sim), [false, true], "player 1 shown alone");
  sim.restore(snap);
  assert.deepEqual(hidden(sim), [true, true], "a snapshot keeps both");
});

test("in a dual, hiding player 2 leaves player 1 shown", () => {
  const sim = run([options(170, { 163: "1" })]);
  stepN(sim, NO_INPUT, 130);
  assert.ok(sim.state2);
  assert.deepEqual(hidden(sim), [false, true]);
});
