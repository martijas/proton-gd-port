// An Advanced Follow's start velocity: getFollowSpeedVal, and the reference
// object's lastPosition it turns by.
// [gdp GJBaseGameLayer::getFollowSpeedVal, gd-ida-decomp.cpp:428158-428216;
//  GameObject::getLastPosition :173378-173381]

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  type AdvFollowHost,
  followSpeedVal,
} from "../src/triggers/advancedFollow";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN } from "./levelKit";

function host(over: Partial<AdvFollowHost>): AdvFollowHost {
  return {
    grp: (id) => id,
    groupMembers: () => [],
    mainObject: () => -1,
    targetObject: () => -1,
    objectPosition: () => [0, 0],
    objectRotation: () => 0,
    objectId: () => 0,
    objectGroups: () => [],
    specOf: () => undefined,
    player1: () => [0, 0],
    player2: () => null,
    noteMoved: () => {},
    markDirty: () => {},
    setMotion: () => {},
    ...over,
  };
}

function near(a: number, b: number, what: string, eps = 1e-3): void {
  assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);
}

test("the first reference turns the start velocity by the way it last moved", () => {
  // Object 7 stands at (100, 50) and came from (90, 50): last − now points
  // left, atan2 = π, and π + π/2 on top of the trigger's 0° (straight up)
  // points the velocity right.
  const h = host({
    targetObject: (g) => (g === 3 ? 7 : -1),
    objectPosition: (i) => (i === 7 ? [100, 50] : [0, 0]),
    objectLastPosition: (i) => (i === 7 ? [90, 50] : [0, 0]),
  });
  const [vx, vy] = followSpeedVal(h, 0, 3, 0, 0, 5);
  near(vx, 5, "x");
  near(vy, 0, "y");
});

test("a first reference that has not moved leaves the angle alone, and the second is not asked", () => {
  const h = host({
    targetObject: (g) => (g === 3 ? 7 : g === 4 ? 8 : -1),
    objectPosition: (i) => (i === 7 ? [100, 50] : i === 8 ? [0, -100] : [0, 0]),
    objectLastPosition: (i) => (i === 7 ? [100, 50] : [0, 0]),
  });
  const [vx, vy] = followSpeedVal(h, 0, 3, 4, 0, 5);
  near(vx, 0, "x");
  near(vy, 5, "y");
});

test("the second reference counts only when the first group has no object", () => {
  // The follower (object 0, at the origin) less object 8 at (0, −100) points
  // up: atan2 = π/2, plus π/2, on top of straight up, points down.
  const h = host({
    targetObject: (g) => (g === 4 ? 8 : -1),
    objectPosition: (i) => (i === 8 ? [0, -100] : [0, 0]),
  });
  const [vx, vy] = followSpeedVal(h, 0, 3, 4, 0, 5);
  near(vx, 0, "x");
  near(vy, -5, "y");
});

test("nothing rounds the result to zero", () => {
  const [vx] = followSpeedVal(host({}), 0, 0, 0, 0, 5);
  assert.ok(vx > 1e-4 && vx < 2e-4, `5 × cos(f(90 × 0.017453)), got ${vx}`);
});

interface Inner {
  triggers: {
    objectLastPosition(i: number): [number, number];
    objectPosition(i: number): [number, number];
  };
}

test("a reference object's lastPosition is where it started its latest moving step from", () => {
  // Block `ref` (group 7) is moved 240 right over a second, one unit a step,
  // and an Advanced Follow somewhere names group 7 as its reference.
  const level = emptyLevel([
    { id: 901, x: 30, y: 600, props: { 51: "7", 28: "240", 10: "1" } },
    { id: 3016, x: 6000, y: 600, props: { 51: "8", 71: "9", 560: "7" } },
    { id: 1, x: 300, y: 600 },
  ]);
  const ref = level.objects.length - 1;
  level.objects[ref].groups = [7];
  const sim = simOn(level);
  const t = (sim as unknown as Inner).triggers;
  assert.deepEqual(
    t.objectLastPosition(ref),
    [300, 600],
    "its own place before anything moves it",
  );
  let moving = 0;
  stepN(sim, NO_INPUT, 200, () => {
    const now = t.objectPosition(ref);
    const last = t.objectLastPosition(ref);
    if (now[0] === 300) return;
    moving++;
    near(now[0] - last[0], 1, "one step behind while it moves", 1e-3);
  });
  assert.ok(moving > 100);
  // The move's last step is whatever its float clock left for it.
  // [gdp GroupCommandObject2::step :716517-716528]
  let at = t.objectPosition(ref)[0];
  let lastMove = 0;
  stepN(sim, NO_INPUT, 200, () => {
    const x = t.objectPosition(ref)[0];
    if (x !== at) lastMove = x - at;
    at = x;
  });
  const now = t.objectPosition(ref);
  const last = t.objectLastPosition(ref);
  near(now[0], 540, "moved all the way");
  assert.notEqual(lastMove, 0);
  near(now[0] - last[0], lastMove, "standing still, it keeps its last move");
});
