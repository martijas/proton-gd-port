// The delayed-position rings are all made as the level loads: one for each
// target an Advanced Follow follows, as long as its delay asks, and for each
// target a Re-Target can switch one to.
// [gdp GJBaseGameLayer::prepareSavePositionObjects, gd-ida-decomp.cpp
//  :466589-467035; saveAdvFollowSetup :466333-466395]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AdvancedFollowSystem, type AdvFollowHost } from "../src/triggers/advancedFollow";
import type { TriggerSpec } from "../src/triggers/spec";

function spec(id: number, index: number, props: Record<number, string>, groups: number[] = []): TriggerSpec {
  return {
    id,
    index,
    x: 0,
    y: 0,
    touch: false,
    touchHw: 15,
    touchHh: 15,
    spawnTriggered: false,
    multi: false,
    sharedPlayer: false,
    ordering: 0,
    channel: 0,
    controlId: 0,
    target: 1,
    target2: 0,
    activateGroup: false,
    duration: 0,
    easing: 0,
    easingRate: 0,
    groups,
    props,
  } as TriggerSpec;
}

const host: AdvFollowHost = {
  grp: (id) => id,
  groupMembers: () => [],
  mainObject: () => -1,
  targetObject: () => -1,
  objectPosition: () => [0, 0],
  objectRotation: () => 0,
  objectId: () => 1,
  objectGroups: () => [],
  specOf: () => undefined,
  player1: () => [0, 0],
  player2: () => null,
  noteMoved: () => {},
  markDirty: () => {},
  setMotion: () => {},
};

test("a ring is ceil((delay + its random part) × 240) + 1 samples, the longest asked", () => {
  const sys = new AdvancedFollowSystem();
  sys.prepare([
    spec(3016, 0, { 51: "1", 71: "3", 292: "0.5" }),
    spec(3016, 1, { 51: "1", 71: "3", 292: "0.25", 293: "0.125" }),
    spec(3016, 2, { 51: "1", 138: "1", 292: "1.001" }),
  ]);
  assert.equal(sys.history.lengthOf(3), 121);
  assert.equal(sys.history.lengthOf(-1), 242, "241 steps and a part of one, rounded up, and one more");
  assert.equal(sys.history.has(-2), false, "nothing follows player 2");
});

test("a Re-Target's target gets the ring of each Advanced Follow it can reach", () => {
  const sys = new AdvancedFollowSystem();
  sys.prepare([
    spec(3016, 0, { 51: "1", 71: "3", 292: "0.5" }, [7]),
    spec(3016, 1, { 51: "1", 71: "3", 292: "1", 534: "9" }),
    spec(3661, 2, { 51: "7", 71: "4" }),
    spec(3661, 3, { 51: "9", 535: "1", 200: "1" }),
    spec(3661, 4, { 51: "8", 71: "5" }),
    spec(3661, 5, { 51: "9", 71: "6" }),
  ]);
  assert.equal(sys.history.lengthOf(4), 121, "by the group the Advanced Follow is in");
  assert.equal(sys.history.lengthOf(-2), 241, "by control id");
  assert.equal(sys.history.has(5), false, "one that reaches nothing adds nothing");
  assert.equal(sys.history.has(6), false, "a control id is not matched as a group");
});

test("ids joined by a Spawn remap share the ring", () => {
  const sys = new AdvancedFollowSystem();
  sys.prepare([spec(3016, 0, { 51: "1", 71: "3", 292: "0.5" })], [[3, 30]]);
  assert.equal(sys.history.lengthOf(3), 121);
  assert.equal(sys.history.lengthOf(30), 121, "what group 3 can be remapped to");
});

test("a ring made at load is not grown when its Advanced Follow fires", () => {
  const sys = new AdvancedFollowSystem();
  const follow = spec(3016, 0, { 51: "1", 138: "1", 292: "0.1" });
  sys.prepare([follow]);
  const len = sys.history.lengthOf(-1);
  assert.equal(len, 25);
  sys.trigger(follow, host);
  sys.retarget(spec(3661, 1, { 51: "1", 138: "1" }), host);
  assert.equal(sys.history.lengthOf(-1), len);
});
