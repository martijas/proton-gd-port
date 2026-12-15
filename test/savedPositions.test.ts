// The delayed positions an Advanced Follow reads (key 292): sampled at the
// end of every physics step from the first one, gated by the warp-scaled
// clock, for every target a trigger of the level can follow.
// [gdp GJBaseGameLayer::updateSavePositionObjects, gd-ida-decomp.cpp
//  :442920-442991, called from update :469966; the clock, processCommands
//  :464109; getSavedPosition :453471-453611; the rings made at set-up,
//  updateSpecialGroupData :467057]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { AdvancedFollowSystem, type AdvFollowHost } from "../src/triggers/advancedFollow";
import type { TriggerSpec } from "../src/triggers/spec";
import { emptyLevel, simOn, stepN } from "./levelKit";

function followSpec(props: Record<number, string>): TriggerSpec {
  return {
    id: 3016,
    index: 0,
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
    groups: [],
    props,
  } as TriggerSpec;
}

/** A host whose player 1 stands at (10 × the steps taken, 100) and whose camera point is (7, 9). */
function world() {
  const at = { step: 0 };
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
    player1: () => [at.step * 10, 100],
    player2: () => null,
    followPoint: () => [7, 9],
    noteMoved: () => {},
    markDirty: () => {},
    setMotion: () => {},
  };
  const sys = new AdvancedFollowSystem();
  const rand = { table: new Float32Array(2000), index: new Int32Array(32) };
  const rng = { seed: 1, next01: () => 0.5, next: () => 0, fork: () => rng };
  /** `n` steps with nothing following, the player moving on after each. */
  const run = (n: number, warp = 1): void => {
    for (let i = 0; i < n; i++) {
      sys.step(1, at.step + 1, host, rand as never, rng as never, warp);
      at.step++;
    }
  };
  /** What a follow would read during the next step. */
  const read = (target: number, delay: number, warp = 1): [number, number] => {
    sys.history.begin(host, warp);
    return sys.history.get(host, target, delay);
  };
  return { sys, host, run, read };
}

test("a target registered at load is sampled on every step, with nothing following it", () => {
  const { sys, run, read } = world();
  sys.register(followSpec({ 51: "1", 138: "1", 292: "0.1" }));
  run(30);
  // In step 31 the player stands where 30 steps left it, x = 300; 24 steps
  // before that it stood at x = 60.
  assert.deepEqual(read(-1, 0.1), [60, 100]);
});

test("before the history reaches back far enough the read is the zero point", () => {
  const { sys, run, read } = world();
  sys.register(followSpec({ 51: "1", 138: "1", 292: "0.1" }));
  run(23);
  assert.deepEqual(read(-1, 0.1), [0, 0]);
});

test("the samples wait for the warp-scaled clock to pass 1000", () => {
  // At half speed the clock moves 500 a step: the first step samples, then
  // every second one.
  const { sys, run, read } = world();
  sys.register(followSpec({ 51: "1", 138: "1", 292: "0.1" }));
  run(40, 0.5);
  assert.deepEqual(read(-1, 0.1, 0.5), [0, 0], "20 samples do not reach 24 back");
  run(20, 0.5);
  // 30 samples, taken in steps 1, 3 … 59; step 61 is a whole sample past
  // the last, so it reads 23 back: sample 7, of step 13, begun at x = 120.
  assert.deepEqual(read(-1, 0.1, 0.5), [120, 100]);
});

test("a delay under what the clock is past the last sample reads the newest sample as it is", () => {
  const { sys, run, read } = world();
  sys.register(followSpec({ 51: "1", 138: "1", 292: "0.1" }));
  run(30);
  // Half a step's delay in step 31: the sample of step 30, begun at x = 290.
  assert.deepEqual(read(-1, 0.5 / 240), [290, 100]);
});

test("the camera point is sampled for a follow of the camera", () => {
  const { sys, run, read } = world();
  sys.register(followSpec({ 51: "1", 201: "1", 292: "0.1" }));
  run(30);
  assert.deepEqual(read(-3, 0.1), [7, 9]);
});

test("the clock and the last sample ride a snapshot", () => {
  const { sys, run } = world();
  sys.register(followSpec({ 51: "1", 138: "1", 292: "0.1" }));
  run(41, 0.5);
  const snap = sys.capture();
  const other = new AdvancedFollowSystem();
  other.restore(snap);
  assert.equal(other.hash(), sys.hash());
  run(1, 0.5);
  assert.notEqual(other.hash(), sys.hash(), "half a sample apart");
});

/** The follower block's centre. */
function centre(sim: Sim, i: number): [number, number] {
  const box = sim.hitboxOf(i);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

test("in a level, a delayed follow of the player started late heads for the player, not for the zero point", () => {
  // The trigger is reached about 1.5 s in; the follower stands to the left
  // of the player by then, so it has to move right.
  const level = emptyLevel([
    { id: 3016, x: 500, y: 300, props: { 51: "1", 138: "1", 292: "0.1", 361: "1", 367: "0", 298: "999" } },
    { id: 1, x: 300, y: 600 },
  ]);
  const n = level.objects.length;
  level.objects[n - 1].groups = [1];
  const sim = simOn(level);
  let guard = 0;
  while (sim.state.x < 520 && guard++ < 2000) sim.step(NO_INPUT);
  const before = centre(sim, n - 1)[0];
  stepN(sim, NO_INPUT, 20);
  const after = centre(sim, n - 1)[0];
  assert.ok(after > before + 1, `the follower moves right, towards the player (${before} -> ${after})`);
});
