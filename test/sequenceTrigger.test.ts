// The Sequence trigger (3607): its list is (group, count) pairs, and a pair
// holds its group for `count` activations. Also: it, the Random (1912) and
// the Advanced Random (2068) hand the remap they were spawned with to the
// group they spawn.
// [gdp SequenceTriggerGameObject::triggerObject, gd-ida-decomp.cpp
//  :315973-316114; updateSequenceTotalCount :311521-311535;
//  customObjectSetup :314354-314415; RandTriggerGameObject::triggerObject
//  :315704-315709; EffectGameObject::triggerObject :315399-315409]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN, type Placed } from "./levelKit";

type Grouped = Placed & { groups?: number[] };

function level(extra: Grouped[]) {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
  });
  return l;
}

/** A spawn-triggered Pickup in `group` that adds 1 to `item` each time. */
const counter = (group: number, item: number, y: number): Grouped => ({
  id: 1817,
  x: 0,
  y,
  props: { 62: "1", 87: "1", 80: String(item), 77: "1" },
  groups: [group],
});

/** Spawn triggers the player passes, one every `gap` units, each spawning group 20. */
const spawns = (n: number, gap = 60, props: Record<number, string> = {}): Grouped[] =>
  Array.from({ length: n }, (_, k) => ({ id: 1268, x: 60 + k * gap, y: 300, props: { 51: "20", 63: "0", ...props } }));

function sequence(props: Record<number, string>, times: number, gap = 60): number[] {
  const sim = simOn(
    level([
      { id: 3607, x: 0, y: 900, props: { 62: "1", 87: "1", ...props }, groups: [20] },
      counter(10, 1, 930),
      counter(11, 2, 960),
      ...spawns(times, gap),
    ]),
  );
  stepN(sim, NO_INPUT, Math.ceil(((60 + times * gap) / 311) * 240) + 60);
  return [sim.triggers.itemCount(1), sim.triggers.itemCount(2)];
}

test("a pair holds its group for as many activations as its count", () => {
  assert.deepEqual(sequence({ 435: "10.3.11.1" }, 3), [3, 0]);
  assert.deepEqual(sequence({ 435: "10.3.11.1" }, 4), [3, 1]);
});

test("past the end: mode 0 stops, mode 2 stays on the last step, mode 1 starts over", () => {
  assert.deepEqual(sequence({ 435: "10.3.11.1", 436: "0" }, 5), [3, 1]);
  assert.deepEqual(sequence({ 435: "10.3.11.1", 436: "2" }, 5), [3, 2]);
  assert.deepEqual(sequence({ 435: "10.3.11.1", 436: "1" }, 5), [4, 1]);
});

test("any other mode walks off the end and spawns nothing more", () => {
  assert.deepEqual(sequence({ 435: "10.3.11.1", 436: "3" }, 7), [3, 1]);
});

test("a part that is no number counts as 0 and does not shift the pairs", () => {
  // (10, 0), (11, 2): group 10 is never reached.
  assert.deepEqual(sequence({ 435: "10.x.11.2" }, 3), [0, 2]);
});

test("a min interval drops an activation that comes too soon", () => {
  // The spawns are about 0.19 s apart; with 0.3 s every second one is dropped.
  assert.deepEqual(sequence({ 435: "10.2.11.2", 437: "0.3" }, 4), [2, 0]);
  assert.deepEqual(sequence({ 435: "10.2.11.2" }, 4), [2, 2]);
});

test("after a pause longer than the reset time the sequence starts over", () => {
  // Two activations close together, then one about 1.9 s later.
  const run = (props: Record<number, string>): number[] => {
    const sim = simOn(
      level([
        { id: 3607, x: 0, y: 900, props: { 62: "1", 87: "1", 435: "10.2.11.5", ...props }, groups: [20] },
        counter(10, 1, 930),
        counter(11, 2, 960),
        { id: 1268, x: 60, y: 300, props: { 51: "20", 63: "0" } },
        { id: 1268, x: 120, y: 300, props: { 51: "20", 63: "0" } },
        { id: 1268, x: 180, y: 300, props: { 51: "20", 63: "0" } },
        { id: 1268, x: 780, y: 300, props: { 51: "20", 63: "0" } },
      ]),
    );
    stepN(sim, NO_INPUT, 800);
    return [sim.triggers.itemCount(1), sim.triggers.itemCount(2)];
  };
  assert.deepEqual(run({}), [2, 2], "no reset: steps 1 to 4");
  assert.deepEqual(run({ 438: "1" }), [3, 1], "full reset: the fourth is step 1 again");
  // Back by one for the one whole second that passed: step 3 again.
  assert.deepEqual(run({ 438: "1", 439: "1" }), [2, 2], "step back: 3 - 1, then step 3");
  assert.deepEqual(run({ 438: "0.7", 439: "1" }), [3, 1], "step back by two: 3 - 2, then step 2");
});

test("a snapshot keeps the step and the time", () => {
  const sim = simOn(
    level([
      { id: 3607, x: 0, y: 900, props: { 62: "1", 87: "1", 435: "10.2.11.2", 437: "0.3" }, groups: [20] },
      counter(10, 1, 930),
      counter(11, 2, 960),
      ...spawns(4),
    ]),
  );
  while (sim.triggers.itemCount(1) < 1) stepN(sim, NO_INPUT, 1);
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 400);
  const first = [sim.triggers.itemCount(1), sim.triggers.itemCount(2)];
  sim.restore(snap);
  assert.equal(sim.triggers.itemCount(1), 1);
  stepN(sim, NO_INPUT, 400);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], first);
  assert.deepEqual(first, [2, 0]);
});

// A Spawn that remaps group 1 to 2 spawns `chooser`; the group the chooser
// picks (40) holds a Spawn aimed at group 1, which the remap turns to 2.
function remapped(chooser: Grouped): number[] {
  const sim = simOn(
    level([
      { ...chooser, x: 0, y: 900, groups: [20] },
      { id: 1268, x: 0, y: 990, props: { 62: "1", 87: "1", 51: "1", 63: "0" }, groups: [40] },
      counter(1, 1, 930),
      counter(2, 2, 960),
      ...spawns(1, 60, { 442: "1.2" }),
    ]),
  );
  stepN(sim, NO_INPUT, 200);
  return [sim.triggers.itemCount(1), sim.triggers.itemCount(2)];
}

test("a Sequence hands the remap it was spawned with to its group", () => {
  assert.deepEqual(remapped({ id: 3607, x: 0, y: 0, props: { 62: "1", 87: "1", 435: "40.1" } }), [0, 1]);
});

test("a Random hands the remap on", () => {
  assert.deepEqual(remapped({ id: 1912, x: 0, y: 0, props: { 62: "1", 87: "1", 51: "40", 71: "40", 10: "50" } }), [0, 1]);
});

test("an Advanced Random hands the remap on", () => {
  assert.deepEqual(remapped({ id: 2068, x: 0, y: 0, props: { 62: "1", 87: "1", 152: "40.1" } }), [0, 1]);
});

test("with key 505 each remap has its own step", () => {
  // Group 20's Sequence is spawned twice plain and twice through a remap.
  const run = (unique: string): number[] => {
    const sim = simOn(
      level([
        { id: 3607, x: 0, y: 900, props: { 62: "1", 87: "1", 435: "10.2.11.2", 505: unique }, groups: [20] },
        counter(10, 1, 930),
        counter(11, 2, 960),
        { id: 1268, x: 60, y: 300, props: { 51: "20", 63: "0" } },
        { id: 1268, x: 120, y: 300, props: { 51: "20", 63: "0" } },
        { id: 1268, x: 180, y: 300, props: { 51: "20", 63: "0", 442: "77.78" } },
        { id: 1268, x: 240, y: 300, props: { 51: "20", 63: "0", 442: "77.78" } },
      ]),
    );
    stepN(sim, NO_INPUT, 400);
    return [sim.triggers.itemCount(1), sim.triggers.itemCount(2)];
  };
  assert.deepEqual(run("0"), [2, 2]);
  assert.deepEqual(run("1"), [4, 0]);
});

// The step is kept for the Spawn trigger a chain started at, not for what
// the chain holds: two with the same pairs do not share a step, and one
// reached through two different inner Spawn triggers does.
// [gdp SpawnTriggerGameObject::updateRemapKeys :325567-325590 (its own id
//  ends a chain it starts); SequenceTriggerGameObject::triggerObject
//  :315998-316006 (the chain's last entry)]
test("with key 505 the step belongs to the Spawn trigger the chain started at", () => {
  const seq = { id: 3607, x: 0, y: 900, props: { 62: "1", 87: "1", 435: "10.1.11.9", 505: "1" }, groups: [20] };
  const same = simOn(
    level([
      seq,
      counter(10, 1, 930),
      counter(11, 2, 960),
      { id: 1268, x: 60, y: 300, props: { 51: "20", 63: "0", 442: "77.78" } },
      { id: 1268, x: 120, y: 300, props: { 51: "20", 63: "0", 442: "77.78" } },
      { id: 1268, x: 180, y: 300, props: { 51: "20", 63: "0", 442: "77.78" } },
    ]),
  );
  stepN(same, NO_INPUT, 400);
  assert.deepEqual([same.triggers.itemCount(1), same.triggers.itemCount(2)], [3, 0]);
  // One outer Spawn reaches the Sequence through two inner Spawns whose
  // pairs differ: both chains started at the outer one, so they share a step.
  const nested = simOn(
    level([
      seq,
      counter(10, 1, 930),
      counter(11, 2, 960),
      { id: 1268, x: 0, y: 990, props: { 62: "1", 87: "1", 51: "20", 63: "0", 442: "5.6" }, groups: [30] },
      { id: 1268, x: 0, y: 1020, props: { 62: "1", 87: "1", 51: "20", 63: "0", 442: "7.8" }, groups: [30] },
      { id: 1268, x: 60, y: 300, props: { 51: "30", 63: "0", 442: "77.78" } },
    ]),
  );
  stepN(nested, NO_INPUT, 400);
  assert.deepEqual([nested.triggers.itemCount(1), nested.triggers.itemCount(2)], [1, 1]);
});
