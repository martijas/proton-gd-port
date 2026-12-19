// A classic level's end: the end portal takes the players 300 units before
// it, stops the level time, locks them and flies them in for one second
// whatever their speed; the level is complete when player 1's flight ends.
// [gdp PlayLayer::checkForEnd :87607-87640; EndPortalObject::getSpawnPos
//  :326182-326194, triggerObject :326145-326164;
//  PlayLayer::playEndAnimationToPos :89666-89774;
//  createObjectsFromSetupFinished :102160-102177;
//  getCurrentPercent :91461-91487]

import { test } from "node:test";
import assert from "node:assert/strict";
import { TICKS_PER_SECOND } from "../src/physics/constants";
import type { Speed } from "../src/level/types";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { makeSim } from "./helpers";
import { buildLevel, floor, HOLD, makeHeader, type Placed } from "./levelKit";

/** Floor to x 1200: the furthest object is at 1185, so the portal stands at 1525. */
const LAST_X = 1185;
const END_X = LAST_X + 340;
const LOCK_X = END_X - 300;
/** The portal's y, the game's 225. */
const END_Y = 135;

function level(extra: Placed[] = [], platformer = false) {
  return buildLevel([...floor(0, 1200), ...extra], makeHeader({ platformer }));
}

interface Run {
  sim: Sim;
  /** The first step that ended with the level time stopped. */
  lockTick: number;
  lockX: number;
  lockRotation: number;
  finishTick: number;
}

function run(sim: Sim, input: PlayerInput = NO_INPUT, max = 4000): Run {
  let lockTick = -1;
  let lockX = 0;
  let lockRotation = 0;
  let lastTime = sim.triggers.levelTime;
  for (let i = 0; i < max && !sim.state.finished && !sim.state.dead; i++) {
    sim.step(input);
    const time = sim.triggers.levelTime;
    if (lockTick < 0 && time === lastTime && sim.tick > 1) {
      // The time last moved in the step before: this one is the first frozen.
      lockTick = sim.tick - 1;
    }
    if (lockTick < 0) {
      lockX = sim.state.x;
      lockRotation = sim.state.rotation;
    }
    lastTime = time;
  }
  return { sim, lockTick, lockX, lockRotation, finishTick: sim.tick };
}

test("the portal takes the player 300 before it and completes the level a second later", () => {
  const r = run(makeSim(level(), undefined, { start: { x: 15, y: 45 } }));
  assert.ok(r.sim.state.finished && !r.sim.state.dead);
  // GD ends the level from where the player was when the step that reached
  // the spawn point began, so the lock falls within a step short of it.
  assert.ok(r.lockX < LOCK_X && r.lockX >= LOCK_X - 2, `locked at x ${r.lockX}`);
  assert.equal(r.finishTick - r.lockTick, TICKS_PER_SECOND, "one second of flight");
  assert.ok(Math.abs(r.sim.state.x - (END_X + 50)) < 1e-3, `ends 50 past the portal, x ${r.sim.state.x}`);
  assert.ok(Math.abs(r.sim.state.y - (END_Y - 20)) < 1e-3, `and 20 under it, y ${r.sim.state.y}`);
  assert.ok(Math.abs(r.sim.state.rotation - (r.lockRotation + 360)) < 1e-3, "after one full turn from the rotation at the lock");
  assert.ok(r.sim.events.some((e) => e.type === "finish"));
});

test("the flight lasts a second at every speed", () => {
  for (const speed of [0, 1, 2, 3, 4] as Speed[]) {
    const r = run(makeSim(level(), undefined, { start: { x: 15, y: 45, speed } }));
    assert.ok(r.sim.state.finished, `speed ${speed} finishes`);
    assert.ok(r.lockX < LOCK_X && r.lockX >= LOCK_X - 5, `speed ${speed} locked at x ${r.lockX}`);
    assert.equal(r.finishTick - r.lockTick, TICKS_PER_SECOND, `speed ${speed}`);
  }
});

test("the path rises over the portal before it drops in", () => {
  const sim = makeSim(level(), undefined, { start: { x: 15, y: 45 } });
  let top = 0;
  let lastX = 0;
  for (let i = 0; i < 4000 && !sim.state.finished; i++) {
    sim.step(NO_INPUT);
    assert.ok(sim.state.x >= lastX, "never backwards");
    lastX = sim.state.x;
    if (sim.state.y > top) top = sim.state.y;
  }
  // The bezier's second control point is 150 over the portal; the curve's
  // top is well under it and well over the portal.
  assert.ok(top > END_Y && top < END_Y + 150, `top at y ${top}`);
});

test("locked players take no input and cannot die", () => {
  // Spikes across the flight's first stretch, where a free player would land on them.
  const spikes: Placed[] = [];
  for (let x = LOCK_X + 15; x < END_X + 90; x += 30) spikes.push({ id: 8, x, y: 15 });
  // The spikes move the furthest object, so pin the level's length where it was.
  const withSpikes = level(spikes);
  withSpikes.lengthUnits = LAST_X + 360;
  const plain = run(makeSim(level(), undefined, { start: { x: 15, y: 45 } }));
  const held = run(makeSim(withSpikes, undefined, { start: { x: 15, y: 45 } }));
  assert.ok(held.sim.state.finished && !held.sim.state.dead, "flies over the spikes");
  assert.equal(held.finishTick, plain.finishTick);
  // Holding jump from the lock on changes nothing.
  const sim = makeSim(level(), undefined, { start: { x: 15, y: 45 } });
  for (let i = 0; i < 4000 && sim.tick < plain.lockTick; i++) sim.step(NO_INPUT);
  for (let i = 0; i < 4000 && !sim.state.finished; i++) sim.step(HOLD);
  assert.deepEqual([sim.tick, sim.state.x, sim.state.y], [plain.finishTick, plain.sim.state.x, plain.sim.state.y]);
});

test("the level time stops at the lock, not at the end of the flight", () => {
  const sim = makeSim(level(), undefined, { start: { x: 15, y: 45 } });
  const r = run(sim);
  const expected = r.lockTick / TICKS_PER_SECOND;
  assert.ok(Math.abs(sim.triggers.levelTime - expected) < 2 / TICKS_PER_SECOND, `time ${sim.triggers.levelTime}, lock at ${expected}`);
});

test("a short level's portal stands 300 past a screen's width", () => {
  const short = buildLevel(floor(0, 300));
  const r = run(makeSim(short, undefined, { start: { x: 15, y: 45 } }));
  const endX = (320 * 16) / 9 + 300;
  assert.ok(r.lockX < endX - 300 && r.lockX >= endX - 302, `locked at x ${r.lockX}`);
  assert.ok(Math.abs(r.sim.state.x - (endX + 50)) < 1e-3);
});

test("the percentage is of the portal's x", () => {
  const sim = makeSim(level(), undefined, { start: { x: 15, y: 45 } });
  for (let i = 0; i < 4000 && sim.state.x < 700; i++) sim.step(NO_INPUT);
  assert.ok(Math.abs(sim.progress() - sim.state.x / END_X) < 1e-6);
  for (let i = 0; i < 4000 && !sim.state.finished; i++) sim.step(NO_INPUT);
  assert.equal(sim.progress(), 1);
});

test("a snapshot taken in the flight resumes it", () => {
  const sim = makeSim(level(), undefined, { start: { x: 15, y: 45 } });
  const whole = run(makeSim(level(), undefined, { start: { x: 15, y: 45 } }));
  for (let i = 0; i < 4000 && sim.tick < whole.lockTick + 100; i++) sim.step(NO_INPUT);
  const snap = sim.snapshot();
  for (let i = 0; i < 4000 && !sim.state.finished; i++) sim.step(NO_INPUT);
  assert.equal(sim.tick, whole.finishTick);
  sim.restore(snap);
  assert.equal(sim.state.finished, false);
  for (let i = 0; i < 4000 && !sim.state.finished; i++) sim.step(NO_INPUT);
  assert.deepEqual([sim.tick, sim.state.x, sim.state.y], [whole.finishTick, whole.sim.state.x, whole.sim.state.y]);
});

test("a platformer has no end portal", () => {
  const sim = makeSim(level([], true), undefined, { start: { x: 15, y: 45 } });
  for (let i = 0; i < 3000; i++) sim.step({ jump: false, left: false, right: true });
  assert.ok(sim.state.x > END_X + 100, `walked past where it would stand, x ${sim.state.x}`);
  assert.equal(sim.state.finished, false);
});
