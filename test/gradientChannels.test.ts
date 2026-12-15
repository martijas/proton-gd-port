// A Gradient trigger's two colours are the channels the trigger object
// itself wears: key 21 and key 22, or with none its defaults, the Object
// colour (1004) and colour 1.
// [gdp GJBaseGameLayer::triggerGradientCommand :436367-436368;
//  GameObject::getMainColorMode :171170-171178; GJSpriteColor::getColorMode
//  :165461-165471; commonSetup :166710-166712; createSpriteColor
//  :166661-166665; objectFromVector :184334-184378]

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseObject } from "../src/level/decode";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel } from "./levelKit";
import { makeSim } from "./helpers";

/** The start and end channels of the one gradient a trigger with these keys sets. */
function channelsOf(keys: Record<number, string>): [number, number] {
  const level = emptyLevel();
  const raw = Object.entries({ 1: "2903", 2: "60", 3: "300", 209: "1", ...keys })
    .map(([k, v]) => `${k},${v}`)
    .join(",");
  const object = parseObject(raw, level.objects.length);
  assert.ok(object);
  level.objects.push(object);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: 45 } });
  while (sim.state.x < 150) sim.step(NO_INPUT);
  const list = sim.triggers.visual.gradients;
  assert.equal(list.length, 1);
  return [list[0].start, list[0].end];
}

test("with no key 21 or 22 a gradient runs from the Object colour to colour 1", () => {
  assert.deepEqual(channelsOf({}), [1004, 1]);
  assert.deepEqual(channelsOf({ 21: "0", 22: "0" }), [1004, 1], "0 is no channel of its own");
});

test("keys 21 and 22 name the channels, and anything over 1100 is 1101", () => {
  assert.deepEqual(channelsOf({ 21: "5", 22: "1200" }), [5, 1101]);
  assert.deepEqual(channelsOf({ 22: "7" }), [1004, 7]);
});

test("a key 19 goes on the end colour and keys 21 and 22 are not read", () => {
  // Key 19 = 1 is P1 (1005).
  assert.deepEqual(channelsOf({ 19: "1", 21: "5", 22: "6" }), [1004, 1005]);
});
