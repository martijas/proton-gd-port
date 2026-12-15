// A touch trigger that can fire again (key 87) fires on the step a player
// comes into it, not on every step of the contact, and is ready again once
// a whole step has gone by with the player out of it.
// [gdp GJBaseGameLayer::playerTouchedTrigger, gd-ida-decomp.cpp:456793-456822;
//  GJGameState::processStateTriggers :417693-417716]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN } from "./levelKit";

/** A Pickup that adds 1 to item 1 when touched. */
const pickup = (x: number, props: Record<number, string> = {}) => ({
  id: 1817,
  x,
  y: 45,
  props: { 11: "1", 80: "1", 77: "1", ...props },
});

test("a touch trigger with multi-trigger fires once for one pass through it", () => {
  const sim = simOn(emptyLevel([pickup(200, { 87: "1" })]));
  stepN(sim, NO_INPUT, 240);
  assert.equal(sim.triggers.itemCount(1), 1);
});

test("without multi-trigger it still fires once", () => {
  const sim = simOn(emptyLevel([pickup(200)]));
  stepN(sim, NO_INPUT, 240);
  assert.equal(sim.triggers.itemCount(1), 1);
});

test("two multi-trigger touch triggers apart each fire as the player comes into them", () => {
  const sim = simOn(emptyLevel([pickup(200, { 87: "1" }), pickup(400, { 87: "1" })]));
  stepN(sim, NO_INPUT, 480);
  assert.equal(sim.triggers.itemCount(1), 2);
});

test("a contact fires again after a whole step out of it, and not before", () => {
  const sim = simOn(emptyLevel([pickup(200, { 87: "1" })]));
  const trig = sim.triggers;
  const touch = (tick: number): void => {
    trig.tick = tick;
    trig.checkTouch(200, 45, 15, 1);
  };
  touch(10);
  assert.equal(trig.itemCount(1), 1, "the entry");
  touch(10);
  assert.equal(trig.itemCount(1), 1, "again in the same step");
  touch(11);
  assert.equal(trig.itemCount(1), 1, "the next step of the contact");
  // Step 12 is missed: the stamp of step 11 is still held through it.
  touch(12 + 1);
  assert.equal(trig.itemCount(1), 2, "back in after a step out");
  // Player 2 has its own contact; with key 284 both would be one.
  trig.tick = 14;
  trig.checkTouch(200, 45, 15, 2);
  assert.equal(trig.itemCount(1), 3, "player 2 comes in by itself");
});

test("with key 284 the two players' touches are one contact", () => {
  const sim = simOn(emptyLevel([pickup(200, { 87: "1", 284: "1" })]));
  const trig = sim.triggers;
  trig.tick = 10;
  trig.checkTouch(200, 45, 15, 1);
  trig.tick = 11;
  trig.checkTouch(200, 45, 15, 2);
  assert.equal(trig.itemCount(1), 1);
});

test("the contact is part of a snapshot", () => {
  const sim = simOn(emptyLevel([pickup(200, { 87: "1" })]));
  const trig = sim.triggers;
  const before = trig.capture();
  trig.tick = 10;
  trig.checkTouch(200, 45, 15, 1);
  assert.equal(trig.itemCount(1), 1);
  trig.restore(before);
  trig.tick = 11;
  trig.checkTouch(200, 45, 15, 1);
  assert.equal(trig.itemCount(1), 1, "rewound to before the contact, the touch is an entry again");
});
