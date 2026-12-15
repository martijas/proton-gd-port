// A delayed spawn fires on the step its clock reaches the delay, and hands on
// how far the clock ran past it: a Spawn trigger it fires takes that off its
// own delay, and one left with nothing to wait spawns at once and passes the
// rest on in turn.
// [gdp SpawnTriggerGameObject::triggerObject, gd-ida-decomp.cpp:302548-302565;
//  GJBaseGameLayer::spawnGroupTriggered :421704-421710; spawnObject
//  :456057-456060; spawnGroup :443228-443250; spawnObjectsInOrder :421773-421778;
//  GJEffectManager::updateSpawnTriggers :484081-484093;
//  SpawnTriggerAction::step :472755-472767]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, stepN, type Placed } from "./levelKit";

const SPAWN = 1268;
const PICKUP = 1817;

type Grouped = Placed & { groups?: number[] };

function level(extra: Grouped[]) {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
  });
  return l;
}

/** A spawned Pickup in `group` that adds 1 to `item` each time the group is spawned. */
function counter(group: number, item: number, x = 0): Grouped {
  return { id: PICKUP, x, y: 900, props: { 62: "1", 87: "1", 80: String(item), 77: "1" }, groups: [group] };
}

/** A Spawn trigger in `group`, fired by being spawned, any number of times. */
function spawned(group: number, target: number, delay: string, more: Record<number, string> = {}): Grouped {
  return { id: SPAWN, x: 0, y: 900, props: { 62: "1", 87: "1", 51: String(target), 63: delay, ...more }, groups: [group] };
}

/** A Spawn trigger the player passes at the start. */
function starter(target: number, delay = "0"): Grouped {
  return { id: SPAWN, x: 0, y: 300, props: { 51: String(target), 63: delay } };
}

/** The step (counted from 1) on which `item` first counts. */
function stepCounted(sim: Sim, item: number, from = 0): number {
  for (let n = from + 1; n < from + 2000; n++) {
    stepN(sim, NO_INPUT, 1);
    if (sim.triggers.itemCount(item) > 0) return n;
  }
  throw new Error(`item ${item} never counted`);
}

test("a ring of 0.03 s spawns keeps its pace: 7.2 steps a lap, not 8", () => {
  const sim = simOn(level([starter(1), spawned(1, 1, "0.03"), counter(1, 1)]));
  stepN(sim, NO_INPUT, 721);
  const laps = sim.triggers.itemCount(1);
  // 720 steps are 3 s, 100 laps of 0.03 s, and the start's own spawn is one more.
  assert.ok(laps >= 100 && laps <= 102, `laps in 3 s: ${laps}`);
});

test("a Spawn trigger left with nothing to wait spawns at once and passes the rest on", () => {
  // 0.01 s is reached on the third step, 0.0025 s late. The second trigger's
  // 0.001 s is already spent, with 0.0015 s over, which leaves the third's
  // 0.005 s at 0.0035 s: one step. Without the hand-off it would take two.
  const sim = simOn(
    level([starter(1, "0.01"), spawned(1, 2, "0.001"), counter(1, 1), spawned(2, 3, "0.005"), counter(2, 2), counter(3, 3)]),
  );
  const first = stepCounted(sim, 1);
  assert.equal(sim.triggers.itemCount(2), 1, "the second group goes on the same step");
  assert.equal(sim.triggers.itemCount(3), 0);
  const last = stepCounted(sim, 3, first);
  assert.equal(last - first, 1);
});

test("a trigger fired by the player has its whole delay", () => {
  const sim = simOn(level([starter(1, "0.02"), counter(1, 1)]));
  const a = stepCounted(sim, 1);
  const again = simOn(level([starter(2, "0"), spawned(2, 1, "0.02"), counter(1, 1)]));
  assert.equal(stepCounted(again, 1), a, "and so has one spawned on time");
});

test("an ordered spawn takes the lateness off each member's stagger", () => {
  // Members 0, 3 and 6 units along: 6 units are 0.01926 s at 311.58 a second,
  // five steps. Spawned 0.0025 s late (a 0.01 s delay, reached on step 3)
  // that is 0.01676 s, still five steps; 0.004 s late (0.0085 s, also
  // reached on step 3) it is 0.01526 s, four.
  const run = (delay: string): number => {
    const sim = simOn(
      level([
        starter(1, delay),
        spawned(1, 2, "0", { 441: "1" }),
        counter(2, 1, 0),
        counter(2, 2, 6),
      ]),
    );
    const first = stepCounted(sim, 1);
    return stepCounted(sim, 2, first) - first;
  };
  assert.equal(run("0.01"), 5);
  assert.equal(run("0.0085"), 4);
});
