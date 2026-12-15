// Advanced Follow's step: equal priorities keep their order, and the velocity
// records not stamped this step are dropped on every step, whether or not an
// action is running.
// [gdp GJBaseGameLayer::processAdvancedFollowActions, gd-ida-decomp.cpp
//  :465958-466168 (the sort :465995-466027, the purge :466124-466164);
//  compAdvFollowSort :415111-415126]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AdvancedFollowSystem, type AdvFollowHost } from "../src/triggers/advancedFollow";
import type { TriggerSpec } from "../src/triggers/spec";

function spec(index: number, props: Record<number, string>): TriggerSpec {
  return {
    id: 3016,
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
    target: 2,
    target2: 0,
    activateGroup: false,
    duration: 0,
    easing: 0,
    easingRate: 0,
    groups: [],
    props,
  } as TriggerSpec;
}

/** Object 1 is the one member of group 2; player 1 stands at (500, 100). */
function world(specs: TriggerSpec[]) {
  const byIndex = new Map(specs.map((s) => [s.index, s]));
  const moved = { dx: 0, dy: 0 };
  const host: AdvFollowHost = {
    grp: (id) => id,
    groupMembers: (g) => (g === 2 ? [1] : []),
    mainObject: (g) => (g === 2 ? 1 : -1),
    targetObject: (g) => (g === 2 ? 1 : -1),
    objectPosition: () => [0, 0],
    objectRotation: () => 0,
    objectId: () => 1,
    objectGroups: () => [2],
    specOf: (i) => byIndex.get(i),
    player1: () => [500, 100],
    player2: () => null,
    noteMoved: () => {},
    markDirty: () => {},
    setMotion: (_i, dx, dy) => {
      moved.dx = dx;
      moved.dy = dy;
    },
  };
  const sys = new AdvancedFollowSystem();
  const rand = { table: new Float32Array(2000), index: new Int32Array(32) };
  const rng = { seed: 1, next01: () => 0, next: () => 0, fork: () => rng };
  let frame = 0;
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) sys.step(1, ++frame, host, rand as never, rng as never);
  };
  return { sys, host, step, moved };
}

const order = (sys: AdvancedFollowSystem): number[] => sys.capture().instances.map((i) => i.triggerIndex);

test("a velocity record lasts one step past its last action, then goes", () => {
  const a = spec(10, { 51: "2", 138: "1", 367: "1", 334: "5", 298: "999" });
  const { sys, host, step } = world([a]);
  sys.trigger(a, host);
  step(20);
  const before = sys.capture().physics.get(1);
  assert.ok(before, "the follower has a velocity");
  assert.ok(before.velX > 0, `and is on its way to the player: ${before.velX}`);
  sys.control(10, -1, 0);
  step();
  assert.equal(sys.capture().instances.length, 0, "the stopped action is gone");
  assert.equal(sys.capture().physics.size, 1, "its follower's record was stamped on that step, so it stays");
  assert.equal(sys.active, true, "and the step still has it to drop");
  step();
  assert.equal(sys.capture().physics.size, 0, "the next step drops it with nothing running");
  assert.equal(sys.active, false);
});

test("a new Advanced Follow finds no old velocity, so its start speed is set outright", () => {
  // Key 572 = 1 gives the start speed only to an object with no move yet.
  const first = spec(10, { 51: "2", 138: "1", 367: "1", 334: "5", 298: "999" });
  const second = spec(11, { 51: "2", 138: "1", 367: "1", 334: "0", 298: "999", 572: "1", 300: "3", 563: "90" });
  const run = (gap: number): number => {
    const { sys, host, step } = world([first, second]);
    sys.trigger(first, host);
    step(20);
    sys.control(10, -1, 0);
    step(gap);
    sys.trigger(second, host);
    step();
    return sys.capture().physics.get(1)?.velX ?? Number.NaN;
  };
  const fresh = (() => {
    const { sys, host, step } = world([first, second]);
    sys.trigger(second, host);
    step();
    return sys.capture().physics.get(1)?.velX ?? Number.NaN;
  })();
  assert.ok(Number.isFinite(fresh) && fresh !== 0, `a start speed: ${fresh}`);
  assert.notEqual(run(1), fresh, "one step after the stop the old velocity is still there");
  assert.equal(run(2), fresh, "two steps after the stop it starts as if nothing had run");
});

test("equal priorities keep their order when one is triggered again", () => {
  const a = spec(10, { 51: "2", 138: "1", 298: "999" });
  const b = spec(11, { 51: "2", 138: "1", 298: "999" });
  const top = spec(12, { 51: "2", 138: "1", 298: "999", 365: "5" });
  const { sys, host, step } = world([a, b, top]);
  sys.trigger(a, host);
  sys.trigger(b, host);
  step();
  assert.deepEqual(order(sys), [10, 11]);
  sys.trigger(a, host);
  step();
  assert.deepEqual(order(sys), [10, 11], "the first is not moved behind the second");
  sys.trigger(top, host);
  step();
  assert.deepEqual(order(sys), [12, 10, 11], "a higher priority goes first");
});
