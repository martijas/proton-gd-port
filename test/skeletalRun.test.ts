// The robot's and the spider's ground clips and how fast they play.
// [gdp PlayerObject::playDynamicSpiderRun :148875-148917;
//  updateRobotAnimationSpeed :150268-150345]

import { test } from "node:test";
import assert from "node:assert/strict";

import type { AnimEntity } from "../src/assets/anims";
import type { Speed } from "../src/level/types";
import { advanceAnimClock, clipFor, skeletalRate } from "../src/render/player";

const SPIDER = { animations: { walk: {}, run: {}, run2: {}, jump: {}, fall_loop: {}, idle: {} } } as unknown as AnimEntity;
const ROBOT = { animations: { run: {}, run2: {}, run3: {}, jump_loop: {}, fall_loop: {}, idle: {} } } as unknown as AnimEntity;
const SPEEDS: Speed[] = [0, 1, 2, 3, 4];

const grounded = (mode: "spider" | "robot", speed: Speed) => ({ onGround: true, yVel: 0, flipped: false, mode, speed });

test("the spider walks at half speed and 1x and runs above", () => {
  assert.deepEqual(SPEEDS.map((s) => clipFor(grounded("spider", s), SPIDER)), ["walk", "walk", "run", "run", "run"]);
});

test("the spider's other run needs its shop item, and only above 2x", () => {
  const items = { spiderFast: true };
  assert.deepEqual(SPEEDS.map((s) => clipFor(grounded("spider", s), SPIDER, items)), ["walk", "walk", "run", "run2", "run2"]);
});

test("the robot runs at every speed, under another name only with its shop items", () => {
  assert.deepEqual(SPEEDS.map((s) => clipFor(grounded("robot", s), ROBOT)), ["run", "run", "run", "run", "run"]);
  const items = { robotSlow: true, robotFast: true };
  assert.deepEqual(SPEEDS.map((s) => clipFor(grounded("robot", s), ROBOT, items)), ["run3", "run", "run", "run2", "run2"]);
});

test("a spider with no walk clip, or with no speed given, runs", () => {
  const bare = { animations: { run: {}, idle: {} } } as unknown as AnimEntity;
  assert.equal(clipFor(grounded("spider", 0), bare), "run");
  assert.equal(clipFor({ onGround: true, yVel: 0, flipped: false, mode: "spider" }, SPIDER), "run");
});

test("the air clips are as they were", () => {
  assert.equal(clipFor({ onGround: false, yVel: 5, flipped: false, mode: "spider", speed: 0 }, SPIDER), "jump");
  assert.equal(clipFor({ onGround: false, yVel: -5, flipped: false, mode: "spider", speed: 0 }, SPIDER), "fall_loop");
});

test("the clips play faster with the speed portals", () => {
  assert.deepEqual(SPEEDS.map((s) => skeletalRate("robot", s, false)), [0.9, 1, 1.15, 1.3, 1.5]);
  // The spider is slowed by 1.1 from 2x up.
  const spider = SPEEDS.map((s) => skeletalRate("spider", s, false));
  assert.equal(spider[0], 0.9);
  assert.equal(spider[1], 1);
  for (const [i, base] of [[2, 1.15], [3, 1.3], [4, 1.5]] as const) assert.ok(Math.abs(spider[i] - base / 1.1) < 1e-12);
});

test("a mini player's clips play faster still", () => {
  assert.ok(Math.abs(skeletalRate("robot", 1, true) - 1 / 0.85) < 1e-12);
  assert.ok(Math.abs(skeletalRate("spider", 1, true) - 1 / 0.85) < 1e-12);
  assert.ok(Math.abs(skeletalRate("spider", 4, true) - 1.5 / (0.85 * 1.1)) < 1e-12);
});

test("the animation clock gathers time at the rate of the moment", () => {
  let clock = advanceAnimClock(null, 2, 1);
  assert.equal(clock.phase, 2);
  clock = advanceAnimClock(clock, 2.1, 1.5);
  assert.ok(Math.abs(clock.phase - 2.15) < 1e-12, "a new rate does not jump the clip");
  // Drawn twice in one frame: nothing moves.
  clock = advanceAnimClock(clock, 2.1, 1.5);
  assert.ok(Math.abs(clock.phase - 2.15) < 1e-12);
});

test("the animation clock starts over when time goes back or leaps", () => {
  let clock = advanceAnimClock(null, 5, 1);
  clock = advanceAnimClock(clock, 0.5, 0.9);
  assert.ok(Math.abs(clock.phase - 0.45) < 1e-12);
  clock = advanceAnimClock(clock, 30, 1.3);
  assert.ok(Math.abs(clock.phase - 39) < 1e-12);
});
