// The State Block (3640): it spawns one group when a player comes into it
// and another when no player is in it any more.
// [gdp EffectGameObject::customSetup, gd-ida-decomp.cpp:302406-302409;
//  GJBaseGameLayer::playerTouchedTrigger :456781-456824;
//  EffectGameObject::triggerObject :315029-315045; registerStateObject
//  :442591-442625; processStateObjects :421383-421441;
//  EffectGameObject::stateSensitiveOff :313871-313886]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, stepN, STANDING_Y, type Placed } from "./levelKit";

const STATE = 3640;

/**
 * Pickup triggers that count the spawns of group 5 in item 1 and of group 6
 * in item 2, and whatever else the test places.
 */
function level(extra: Placed[]) {
  const l = emptyLevel([
    { id: 1817, x: 0, y: 900, props: { 62: "1", 87: "1", 80: "1", 77: "1" } },
    { id: 1817, x: 0, y: 930, props: { 62: "1", 87: "1", 80: "2", 77: "1" } },
    ...extra,
  ]);
  const counters = l.objects.filter((o) => o.id === 1817);
  counters[0].groups = [5];
  counters[1].groups = [6];
  return l;
}

/** A State Block 120 wide over x 240..360, with neither key 11 nor key 87. */
const block = (props: Record<number, string> = {}): Placed => ({
  id: STATE,
  x: 300,
  y: STANDING_Y,
  scaleX: 4,
  props: { 51: "5", 71: "6", ...props },
});

function runPast(sim: Sim, x: number, each?: () => void): void {
  for (let guard = 0; guard < 4000 && sim.state.x <= x; guard++) {
    stepN(sim, NO_INPUT, 1);
    each?.();
  }
  assert.ok(sim.state.x > x);
}

const on = (sim: Sim): number => sim.triggers.itemCount(1);
const off = (sim: Sim): number => sim.triggers.itemCount(2);

test("a State Block spawns its first group once on the way in and its second on the way out", () => {
  const sim = simOn(level([block()]));
  runPast(sim, 200);
  assert.deepEqual([on(sim), off(sim)], [0, 0], "nothing before it");
  runPast(sim, 300);
  stepN(sim, NO_INPUT, 2);
  assert.deepEqual([on(sim), off(sim)], [1, 0], "on at the entry, and only once while inside");
  runPast(sim, 340, () => assert.deepEqual([on(sim), off(sim)], [1, 0]));
  runPast(sim, 420);
  stepN(sim, NO_INPUT, 2);
  assert.deepEqual([on(sim), off(sim)], [1, 1], "off once it is left");
  stepN(sim, NO_INPUT, 60);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
});

test("its box is its own, scale included: an unscaled one is left sooner", () => {
  const wide = simOn(level([block()]));
  const small = simOn(level([{ ...block(), scaleX: 1 }]));
  runPast(wide, 340);
  runPast(small, 340);
  stepN(wide, NO_INPUT, 2);
  stepN(small, NO_INPUT, 2);
  assert.equal(off(wide), 0, "still inside the wide one");
  assert.deepEqual([on(small), off(small)], [1, 1], "already out of the small one");
});

test("a second State Block further on works by itself", () => {
  const sim = simOn(level([block(), { ...block(), x: 700 }]));
  runPast(sim, 500);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
  runPast(sim, 700);
  stepN(sim, NO_INPUT, 2);
  assert.deepEqual([on(sim), off(sim)], [2, 1]);
  runPast(sim, 900);
  assert.deepEqual([on(sim), off(sim)], [2, 2]);
});

test("a snapshot inside a State Block remembers that it is on", () => {
  const sim = simOn(level([block()]));
  runPast(sim, 300);
  const inside = sim.snapshot();
  runPast(sim, 420);
  stepN(sim, NO_INPUT, 2);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
  sim.restore(inside);
  assert.deepEqual([on(sim), off(sim)], [1, 0]);
  stepN(sim, NO_INPUT, 4);
  assert.deepEqual([on(sim), off(sim)], [1, 0], "no second entry after the restore");
  runPast(sim, 420);
  stepN(sim, NO_INPUT, 2);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
});

test("a spawned State Block fires and goes off again in the same step", () => {
  const l = level([
    { id: STATE, x: 300, y: 900, props: { 51: "5", 71: "6", 62: "1" } },
    { id: 1268, x: 200, y: 600, props: { 51: "8" } },
  ]);
  l.objects.find((o) => o.id === STATE)!.groups = [8];
  const sim = simOn(l);
  runPast(sim, 180);
  assert.deepEqual([on(sim), off(sim)], [0, 0]);
  runPast(sim, 230);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
});

// Key 87 is read from the level after the setup that switches it on, so a
// block without it fires once only: a later spawn finds it activated.
// [gdp GameObject::objectFromVector :184192-184193 (customSetup, then
//  customObjectSetup); EffectGameObject::customObjectSetup :298685-298688;
//  GJBaseGameLayer::spawnObject :456047-456048]
test("a State Block spawned twice fires twice only with key 87", () => {
  const run = (multi: boolean): number[] => {
    const l = level([
      { id: STATE, x: 300, y: 900, props: multi ? { 51: "5", 71: "6", 62: "1", 87: "1" } : { 51: "5", 71: "6", 62: "1" } },
      { id: 1268, x: 200, y: 600, props: { 51: "8" } },
      { id: 1268, x: 260, y: 600, props: { 51: "8" } },
    ]);
    l.objects.find((o) => o.id === STATE)!.groups = [8];
    const sim = simOn(l);
    runPast(sim, 300);
    return [on(sim), off(sim)];
  };
  assert.deepEqual(run(true), [2, 2]);
  assert.deepEqual(run(false), [1, 1]);
});

test("a State Block without key 87 that a player has touched is not fired by a spawn", () => {
  const l = level([
    block({ 62: "1" }),
    { id: 1268, x: 500, y: 600, props: { 51: "8" } },
  ]);
  l.objects.find((o) => o.id === STATE)!.groups = [8];
  const sim = simOn(l);
  runPast(sim, 560);
  assert.deepEqual([on(sim), off(sim)], [1, 1]);
});
