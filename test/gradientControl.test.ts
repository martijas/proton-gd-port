// Stop, Pause and Resume on Gradient triggers: Stop and Pause take the
// trigger's layer away, Resume runs the trigger again.
// [gdp GJBaseGameLayer::controlGradientTrigger, gd-ida-decomp.cpp:
//  436514-436525; controlTriggersInGroup :468279-468289;
//  controlTriggersWithControlID :468103-468171]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed } from "./levelKit";
import { makeSim } from "./helpers";

const GRADIENT = 2903;
const STOP = 1616;

type Grouped = Placed & { groups?: number[] };

function simOf(extra: Grouped[]): Sim {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
    // The kit does not decode key 21 into the object's channel.
    if (e.props?.[21]) l.objects[n + k].baseColor = Number(e.props[21]);
  });
  return makeSim(l, undefined, { visuals: true, start: { x: 15, y: 45 } });
}

function runTo(sim: Sim, x: number): void {
  for (let guard = 0; guard < 6000 && sim.state.x <= x; guard++) sim.step(NO_INPUT);
}

const layers = (sim: Sim) => sim.triggers.visual.gradients.map((g) => [g.id, g.start]);
const stop = (x: number, target: number, mode: number, byControl = false): Grouped => ({
  id: STOP,
  x,
  y: 300,
  props: { 51: String(target), 580: String(mode), 535: byControl ? "1" : "0" },
});

for (const [name, mode] of [["Stop", 0], ["Pause", 1]] as const) {
  test(`${name} on a Gradient trigger's group takes its layer away, and Resume puts it back`, () => {
    const sim = simOf([
      { id: GRADIENT, x: 60, y: 300, props: { 21: "3", 22: "4", 209: "2" }, groups: [7] },
      { id: GRADIENT, x: 90, y: 300, props: { 21: "5", 22: "6", 209: "1" } },
      stop(200, 7, mode),
      stop(350, 7, 2),
    ]);
    runTo(sim, 150);
    assert.deepEqual(layers(sim), [[2, 3], [1, 5]]);
    runTo(sim, 250);
    assert.deepEqual(layers(sim), [[1, 5]], "only the group's layer goes");
    runTo(sim, 400);
    assert.deepEqual(layers(sim), [[1, 5], [2, 3]], "Resume runs the trigger again");
  });
}

test("Stop takes the layer of the trigger's id, whichever trigger set it", () => {
  const sim = simOf([
    { id: GRADIENT, x: 60, y: 300, props: { 21: "3", 22: "4", 209: "2" }, groups: [7] },
    { id: GRADIENT, x: 90, y: 300, props: { 21: "5", 22: "6", 209: "2" } },
    stop(200, 7, 0),
  ]);
  runTo(sim, 150);
  assert.deepEqual(layers(sim), [[2, 5]]);
  runTo(sim, 250);
  assert.deepEqual(layers(sim), []);
});

test("Resume runs a Gradient trigger of the group that has not fired yet", () => {
  const sim = simOf([{ id: GRADIENT, x: 900, y: 300, props: { 21: "3", 22: "4", 209: "2" }, groups: [7] }, stop(100, 7, 2)]);
  runTo(sim, 150);
  assert.deepEqual(layers(sim), [[2, 3]]);
});

test("by control id, only the triggers that own a layer now are reached", () => {
  const sim = simOf([
    { id: GRADIENT, x: 60, y: 300, props: { 21: "3", 22: "4", 209: "2", 534: "9" } },
    { id: GRADIENT, x: 90, y: 300, props: { 21: "5", 22: "6", 209: "1", 534: "8" } },
    // Never fired, so it owns no layer and Resume by its id does nothing.
    { id: GRADIENT, x: 5000, y: 300, props: { 21: "7", 22: "8", 209: "3", 534: "5" } },
    stop(200, 9, 0, true),
    stop(300, 5, 2, true),
    stop(400, 9, 2, true),
  ]);
  runTo(sim, 150);
  assert.deepEqual(layers(sim), [[2, 3], [1, 5]]);
  runTo(sim, 250);
  assert.deepEqual(layers(sim), [[1, 5]]);
  runTo(sim, 350);
  assert.deepEqual(layers(sim), [[1, 5]]);
  runTo(sim, 450);
  assert.deepEqual(layers(sim), [[1, 5]], "its layer is gone, so its owner is no longer found");
});
