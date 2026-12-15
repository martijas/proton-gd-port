// Delayed spawns are stepped and fired one record at a time, in queue order:
// a Stop or Pause fired by one reaches the records queued after it, even one
// due on the same step. And the Advanced Random's pick is rounded in float.
// [gdp GJEffectManager::updateSpawnTriggers, gd-ida-decomp.cpp:484071-484097;
//  SpawnTriggerAction::step :472755-472768; isFinished :472784-472787;
//  controlActionsForTrigger :485018-485048;
//  RandTriggerGameObject::getRandomGroupID :311477-311505;
//  GameToolbox::fast_rand_0_1 :43888]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { Lcg, RAND_MAX } from "../src/triggers/rng";
import { emptyLevel, stepN, simOn, STANDING_Y, type Placed } from "./levelKit";
import { makeSim } from "./helpers";

const SPAWN = 1268;
const STOP = 1616;
const PICKUP = 1817;
const ADV_RANDOM = 2068;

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
const counter = (group: number, item: number): Grouped => ({
  id: PICKUP,
  x: 0,
  y: 900,
  props: { 62: "1", 87: "1", 80: String(item), 77: "1" },
  groups: [group],
});

/** A spawned Spawn trigger in group 1 and `own`, spawning `target` after 0.05 s. */
const delayed = (own: number, target: number): Grouped => ({
  id: SPAWN,
  x: 0,
  y: 900,
  props: { 62: "1", 87: "1", 51: String(target), 63: "0.05" },
  groups: [1, own],
});

/** A spawned Stop (mode 0) or Pause (1) in `group`, aimed at the triggers of `target`. */
const stopper = (group: number, target: number, mode: number): Grouped => ({
  id: STOP,
  x: 0,
  y: 900,
  props: { 62: "1", 87: "1", 51: String(target), 580: String(mode) },
  groups: [group],
});

/**
 * Two Spawn triggers queued on one step with one delay, `first` before
 * `second`. The one in group 8 spawns group 5, which stops (or pauses) what
 * the one in group 9 queued; that one spawns group 6, which counts item 1.
 */
function victimCount(stopperFirst: boolean, mode: number): number {
  const a = delayed(8, 5);
  const b = delayed(9, 6);
  const sim = simOn(
    level([
      { id: SPAWN, x: 0, y: 300, props: { 51: "1", 63: "0" } },
      ...(stopperFirst ? [a, b] : [b, a]),
      stopper(5, 9, mode),
      counter(6, 1),
    ]),
  );
  stepN(sim, NO_INPUT, 120);
  return sim.triggers.itemCount(1);
}

test("a Stop fired by a delayed spawn takes away a later one due the same step", () => {
  assert.equal(victimCount(true, 0), 0);
});

test("a Pause fired by a delayed spawn holds a later one due the same step", () => {
  assert.equal(victimCount(true, 1), 0);
});

test("a delayed spawn that fired before the Stop has still fired", () => {
  assert.equal(victimCount(false, 0), 1);
  assert.equal(victimCount(false, 1), 1);
});

test("the Advanced Random rounds its draw times the total as a float", () => {
  // Look for a seed and a chance total where the float product rounds to one
  // more or less than the double one, and split the chances right there.
  let found: { seed: number; total: number; lo: number; float: number } | null = null;
  for (let seed = 1; seed < 5000 && !found; seed++) {
    const draw = new Lcg(seed).next();
    for (let total = 263; total <= 2000; total++) {
      const double = Math.round((draw / RAND_MAX) * total);
      const float = Math.round(Math.fround(Math.fround(draw / RAND_MAX) * Math.fround(total)));
      const lo = Math.min(double, float);
      if (double !== float && lo > 0 && lo < total) {
        found = { seed, total, lo, float };
        break;
      }
    }
  }
  assert.ok(found, "a seed where float and double disagree");
  const { seed, total, lo, float } = found;
  const sim = makeSim(
    level([
      { id: ADV_RANDOM, x: 0, y: 300, props: { 152: `10.${lo}.11.${total - lo}` } },
      counter(10, 1),
      counter(11, 2),
    ]),
    undefined,
    { seed, start: { x: 15, y: STANDING_Y, mode: "cube" } },
  );
  stepN(sim, NO_INPUT, 30);
  // The running sum reaches `lo` at the first entry: the lower rounding picks
  // group 10, the higher one group 11.
  const want = float === lo ? [1, 0] : [0, 1];
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], want);
});
