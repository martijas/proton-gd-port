// The Reset trigger (3618): of its group it gives back only checkpoints,
// pickups and breakable blocks, and re-arms no trigger.
// [gdp GJBaseGameLayer::activateResetTrigger, gd-ida-decomp.cpp:429060-429119;
//  GameObject::restoreObject :163615-163622; CheckpointGameObject::
//  restoreObject :312432-312441]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { emptyLevel, makeHeader, simOn, stepN, STANDING_Y, type Placed } from "./levelKit";

const RESET = 3618;
const KEY = 1275;
const RIGHT: PlayerInput = { jump: false, left: false, right: true };
const LEFT: PlayerInput = { jump: false, left: true, right: false };

function build(placed: Placed[], groups: Record<number, number[]>, platformer = true) {
  const l = emptyLevel(placed, makeHeader({ platformer }));
  for (const o of l.objects) if (groups[o.id]) o.groups = groups[o.id];
  return l;
}

function walk(sim: Sim, input: PlayerInput, done: (x: number) => boolean): void {
  for (let guard = 0; guard < 6000 && !done(sim.state.x); guard++) stepN(sim, input, 1);
  assert.ok(done(sim.state.x), `should get there, stopped at ${sim.state.x}`);
}

/**
 * In a platformer a trigger fires by the clock, not by the player: one at x
 * is passed x / 311.58 seconds in. The Reset here fires 3 seconds in.
 * [gdp GJBaseGameLayer::checkSpawnObjects :454460-454464]
 */
const RESET_X = 935;
const RESET_TICK = 720;
const reset = (group: number): Placed => ({ id: RESET, x: RESET_X, y: 500, props: { 51: String(group) } });

function waitForReset(sim: Sim): void {
  assert.ok(sim.tick < RESET_TICK, "the walk should be over before the reset");
  while (sim.tick < RESET_TICK + 4) stepN(sim, NO_INPUT, 1);
}

/** Over the object at x 150 and back to where the walk began. */
function thereAndBack(sim: Sim): void {
  walk(sim, RIGHT, (x) => x > 240);
  walk(sim, LEFT, (x) => x < 60);
}

/** A key at x 150 that adds 1 to item 1, in group 9. */
const key: Placed = { id: KEY, x: 150, y: STANDING_Y, props: { 381: "1", 80: "1" } };

test("a pickup the Reset trigger gives back can be picked up again", () => {
  const l = build([key, reset(9)], { [KEY]: [9] });
  const index = l.objects.findIndex((o) => o.id === KEY);
  const sim = simOn(l);
  thereAndBack(sim);
  assert.equal(sim.triggers.itemCount(1), 1);
  assert.equal(sim.objectDestroyed(index), true, "picked up, so not drawn");
  waitForReset(sim);
  assert.equal(sim.objectDestroyed(index), false, "the reset shows it again");
  assert.ok(sim.events.some((e) => e.type === "restore" && e.object === index));
  thereAndBack(sim);
  assert.equal(sim.triggers.itemCount(1), 2, "and it is picked up a second time");
});

test("without a Reset trigger the pickup stays gone", () => {
  const sim = simOn(build([key], { [KEY]: [9] }));
  thereAndBack(sim);
  while (sim.tick < RESET_TICK + 4) stepN(sim, NO_INPUT, 1);
  thereAndBack(sim);
  assert.equal(sim.triggers.itemCount(1), 1);
});

test("a Reset trigger re-arms no trigger of its group", () => {
  // Two Spawn triggers fire the same single-use Pickup trigger, with a Reset
  // on its group between them.
  const l = build(
    [
      { id: 1817, x: 0, y: 900, props: { 62: "1", 80: "2", 77: "1" } },
      { id: 1268, x: 150, y: 500, props: { 51: "5" } },
      { id: RESET, x: 250, y: 500, props: { 51: "5" } },
      { id: 1268, x: 350, y: 500, props: { 51: "5" } },
    ],
    { 1817: [5] },
  );
  const sim = simOn(l);
  stepN(sim, NO_INPUT, 150);
  assert.equal(sim.triggers.itemCount(2), 1);
  stepN(sim, NO_INPUT, 250);
  assert.equal(sim.triggers.itemCount(2), 1, "the Pickup trigger has still fired");
});

test("a coin is not given back", () => {
  const l = build([{ id: 1329, x: 150, y: STANDING_Y }, reset(9)], { 1329: [9] });
  const index = l.objects.findIndex((o) => o.id === 1329);
  const sim = simOn(l);
  thereAndBack(sim);
  assert.equal(sim.objectDestroyed(index), true);
  waitForReset(sim);
  assert.equal(sim.objectDestroyed(index), true);
  assert.ok(!sim.events.some((e) => e.type === "restore"));
});

test("a checkpoint the Reset trigger gives back can be touched again", () => {
  const l = build([{ id: 2063, x: 150, y: STANDING_Y, props: { 11: "1" } }, reset(9)], { 2063: [9] });
  const sim = simOn(l);
  const touches = (): number => sim.events.filter((e) => e.type === "checkpoint").length;
  thereAndBack(sim);
  assert.equal(touches(), 1, "used once");
  waitForReset(sim);
  thereAndBack(sim);
  assert.equal(touches(), 2, "and again after the reset");
});

test("a broken block the Reset trigger gives back stands again", () => {
  // A classic level: the cube runs into the block, which breaks instead of
  // killing it, and passes the Reset further on.
  const l = build(
    [
      { id: 143, x: 300, y: STANDING_Y },
      { id: RESET, x: 500, y: 500, props: { 51: "9" } },
    ],
    { 143: [9] },
    false,
  );
  const index = l.objects.findIndex((o) => o.id === 143);
  const sim = simOn(l);
  walk(sim, NO_INPUT, (x) => x > 400);
  assert.equal(sim.objectDestroyed(index), true, "broken on the way");
  walk(sim, NO_INPUT, (x) => x > 530);
  assert.equal(sim.objectDestroyed(index), false);
  assert.ok(sim.events.some((e) => e.type === "restore" && e.object === index));
});
