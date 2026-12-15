// playingEndEffect: the level's end leaves a spider in its falling loop.
// [gdp PlayerObject::playingEndEffect :147225-147241; called at
//  PlayLayer::playEndAnimationToPos :89727 and
//  playPlatformerEndAnimationToPos :92974]

import { test } from "node:test";
import assert from "node:assert/strict";

import { NO_INPUT } from "../src/physics/types";
import type { AnimEntity } from "../src/assets/anims";
import { clipFor } from "../src/render/player";
import { makeSim } from "./helpers";
import { buildLevel, emptyLevel, floor, makeHeader, simOn } from "./levelKit";

const SPIDER = { animations: { run: {}, jump: {}, fall_loop: {}, idle: {} } } as unknown as AnimEntity;
const ROBOT = { animations: { run: {}, jump_loop: {}, fall_loop: {}, idle: {} } } as unknown as AnimEntity;

test("a spider at the level's end falls, whichever way it is going", () => {
  const rising = { onGround: false, yVel: 5, flipped: false, mode: "spider" as const };
  assert.equal(clipFor(rising, SPIDER), "jump");
  assert.equal(clipFor({ ...rising, endEffect: true }, SPIDER), "fall_loop");
  // Upside down and still: the same.
  assert.equal(clipFor({ onGround: false, yVel: 0, flipped: true, mode: "spider", endEffect: true }, SPIDER), "fall_loop");
  // Even one the end found on the ground.
  assert.equal(clipFor({ onGround: true, yVel: 0, flipped: false, mode: "spider", endEffect: true }, SPIDER), "fall_loop");
});

test("the robot is not asked", () => {
  const rising = { onGround: false, yVel: 5, flipped: false, mode: "robot" as const, endEffect: true };
  assert.equal(clipFor(rising, ROBOT), "jump_loop");
  assert.equal(clipFor({ ...rising, onGround: true }, ROBOT), "run");
});

test("an End trigger marks the player as it takes it", () => {
  const sim = simOn(emptyLevel([{ id: 3600, x: 300, y: 200 }]), {}, "spider");
  sim.step(NO_INPUT);
  assert.equal(sim.state.endEffect, false);
  for (let i = 0; i < 2000 && !sim.state.endEffect; i++) sim.step(NO_INPUT);
  assert.equal(sim.state.endEffect, true);
  assert.equal(sim.state.finished, false, "the flight is still on");
});

test("a classic level's end portal marks the player as it locks it", () => {
  const sim = makeSim(buildLevel(floor(0, 1200), makeHeader()), undefined, { start: { x: 15, y: 45 } });
  let marked = -1;
  for (let i = 0; i < 4000 && !sim.state.finished; i++) {
    sim.step(NO_INPUT);
    if (marked < 0 && sim.state.endEffect) marked = sim.tick;
  }
  assert.ok(marked > 0, "marked before the level is complete");
  assert.ok(marked < sim.tick);
  assert.equal(sim.state.finished, true);
});
