// A trigger's second target (key 71) is kept within 0 to 9999 wherever it is
// read. [gdp EffectGameObject::setTargetID2, gd-ida-decomp.cpp:308772-308782;
//  the end of EffectGameObject::customObjectSetup :299855-299861]

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTrigger } from "../src/triggers/spec";
import { followedTargetOf } from "../src/triggers/advancedFollow";
import { readKeyframe } from "../src/triggers/keyframes";
import { buildLevel } from "./levelKit";

const object = (id: number, key71: string) => buildLevel([{ id, x: 0, y: 0, props: { 51: "1", 71: key71 } }]).objects[0];

test("an Advanced Follow's followed group is clamped", () => {
  assert.equal(followedTargetOf(parseTrigger(object(3016, "70000"))), 9999);
  assert.equal(followedTargetOf(parseTrigger(object(3016, "-7"))), 0);
  assert.equal(followedTargetOf(parseTrigger(object(3016, "42"))), 42);
});

// These read key 71 again in their own setup, after the shared one has
// bounded it. [gdp KeyframeGameObject::customObjectSetup :300704-300707;
//  EnterEffectObject::customObjectSetup :299976-299978, :300105-300108;
//  ItemTriggerGameObject :301061-301064; CameraTriggerGameObject
//  :301629-301633; TransformTriggerGameObject :303227-303237]
test("a keyframe's spawn group is kept as written", () => {
  assert.equal(readKeyframe(object(3032, "70000")).spawnGroup, 70000);
  assert.equal(readKeyframe(object(3032, "-7")).spawnGroup, -7);
  assert.equal(readKeyframe(object(3032, "42")).spawnGroup, 42);
});

test("an area trigger, Item Compare, Static Camera and Scale keep key 71 as written", () => {
  for (const id of [3006, 3015, 3017, 3021, 3023, 3024, 3620, 1914, 2067]) {
    assert.equal(parseTrigger(object(id, "70000")).target2, 70000, `${id}`);
    assert.equal(parseTrigger(object(id, "-7")).target2, -7, `${id}`);
  }
  for (const id of [3016, 3022, 1268, 3640]) {
    assert.equal(parseTrigger(object(id, "70000")).target2, 9999, `${id}`);
    assert.equal(parseTrigger(object(id, "-7")).target2, 0, `${id}`);
  }
});
