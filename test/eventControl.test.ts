// Stop, Pause and Resume aimed at an armed Event trigger (3604).
// [gdp GJBaseGameLayer::controlEventLink, gd-ida-decomp.cpp:441233-441279;
//  gameEventTriggered :462241-462249; callers :468083, :468409]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, stepN, type Placed } from "./levelKit";

const STOP = 1616;
const JUMP: PlayerInput = { jump: true, left: false, right: false };

/**
 * An Event trigger in group 7 with control id 4, listening for Jump Push, and
 * a Pickup trigger in group 5 that counts each one in item 1.
 */
function level(extra: Placed[]) {
  const l = emptyLevel([
    { id: 3604, x: 0, y: 300, props: { 51: "5", 430: "69", 534: "4" } },
    { id: 1817, x: 0, y: 900, props: { 62: "1", 87: "1", 80: "1", 77: "1" } },
    ...extra,
  ]);
  l.objects.find((o) => o.id === 3604)!.groups = [7];
  l.objects.find((o) => o.id === 1817)!.groups = [5];
  return l;
}

/** Presses once on the ground and returns how many Jump Pushes item 1 has counted. */
function press(sim: Sim): number {
  stepN(sim, JUMP, 2);
  for (let guard = 0; guard < 400 && !sim.state.onGround; guard++) stepN(sim, NO_INPUT, 1);
  stepN(sim, NO_INPUT, 2);
  return sim.triggers.itemCount(1);
}

function runPast(sim: Sim, x: number): void {
  for (let guard = 0; guard < 4000 && sim.state.x <= x; guard++) stepN(sim, NO_INPUT, 1);
  assert.ok(sim.state.x > x);
}

test("an armed Event trigger answers until a Stop on its group takes it away", () => {
  const sim = simOn(level([{ id: STOP, x: 400, y: 300, props: { 51: "7" } }]));
  stepN(sim, NO_INPUT, 4);
  assert.equal(press(sim), 1);
  runPast(sim, 430);
  assert.equal(press(sim), 1, "stopped: no more spawns");
});

test("Pause holds an Event trigger and Resume lets it answer again", () => {
  const sim = simOn(
    level([
      { id: STOP, x: 400, y: 300, props: { 51: "7", 580: "1" } },
      { id: STOP, x: 900, y: 300, props: { 51: "7", 580: "2" } },
    ]),
  );
  stepN(sim, NO_INPUT, 4);
  assert.equal(press(sim), 1);
  runPast(sim, 430);
  assert.equal(press(sim), 1, "paused");
  runPast(sim, 930);
  assert.equal(press(sim), 2, "resumed");
});

test("Stop by control id reaches the Event trigger with that id only", () => {
  const other = simOn(level([{ id: STOP, x: 400, y: 300, props: { 51: "3", 535: "1" } }]));
  stepN(other, NO_INPUT, 4);
  runPast(other, 430);
  assert.equal(press(other), 1, "another id leaves it armed");

  const sim = simOn(level([{ id: STOP, x: 400, y: 300, props: { 51: "4", 535: "1" } }]));
  stepN(sim, NO_INPUT, 4);
  assert.equal(press(sim), 1);
  runPast(sim, 430);
  assert.equal(press(sim), 1, "its own id stops it");
});

test("a snapshot taken before a Pause is not paused by it", () => {
  const sim = simOn(level([{ id: STOP, x: 400, y: 300, props: { 51: "7", 580: "1" } }]));
  stepN(sim, NO_INPUT, 4);
  const before = sim.snapshot();
  runPast(sim, 430);
  assert.equal(press(sim), 0);
  sim.restore(before);
  assert.equal(press(sim), 1);
});
