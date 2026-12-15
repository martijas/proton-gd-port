// An object that animates on a trigger forgets its play when it stops being
// active: it is rewound and waits, hidden, for the next Animate trigger.
// [gdp EnhancedGameObject::deactivateObject :165167-165182;
//  waitForAnimationTrigger :620462-620475;
//  GJBaseGameLayer::preUpdateVisibility :452902, :452927-452928]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel } from "./levelKit";

test("a started animation is forgotten once its object leaves the active range", () => {
  const level = emptyLevel([
    { id: 2047, x: 300, y: 100, props: { 123: "1" } },
    { id: 1585, x: 15, y: 100, props: { 51: "5" } },
  ]);
  const at = level.objects.length - 2;
  level.objects[at].groups.push(5);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 45, y: 45 } });
  const t = sim.triggers;
  sim.step(NO_INPUT);
  const started = t.animationStartOf(at);
  assert.equal(started, t.levelTime, "on screen: it starts with the first step");
  let left = -1;
  for (let i = 0; i < 4000 && sim.state.x < 2000; i++) {
    sim.step(NO_INPUT);
    if (left < 0 && Number.isNaN(t.animationStartOf(at))) left = sim.state.x;
    else if (left < 0) assert.equal(t.animationStartOf(at), started, "while active it keeps its start");
  }
  // 300 times the float 0.01 is a hair under 3, so the object is filed in
  // section 2; the view's left edge is 209.4 behind the player and one
  // section beyond it still counts, so it goes as the edge passes 400.
  assert.ok(left > 609 && left < 611, `forgotten as it left the range, with the player at ${left}`);
  assert.ok(Number.isNaN(t.animationStartOf(at)), "and it stays waiting: nothing starts it again");
  assert.equal(t.animationsOf(at), 1, "the trigger count is kept");
});

test("a started animation is forgotten when a group toggle switches its object off", () => {
  const level = emptyLevel([
    { id: 2047, x: 300, y: 100, props: { 123: "1" } },
    { id: 1585, x: 15, y: 100, props: { 51: "5" } },
    { id: 1049, x: 120, y: 100, props: { 51: "6", 56: "0" } },
    { id: 1049, x: 200, y: 100, props: { 51: "6", 56: "1" } },
  ]);
  const at = level.objects.length - 4;
  level.objects[at].groups.push(5, 6);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 45, y: 45 } });
  const t = sim.triggers;
  sim.step(NO_INPUT);
  assert.equal(t.animationStartOf(at), t.levelTime);
  while (sim.state.x < 150) sim.step(NO_INPUT);
  assert.equal(t.objectDisabled(at), true);
  assert.ok(Number.isNaN(t.animationStartOf(at)), "switched off: back to waiting");
  while (sim.state.x < 260) sim.step(NO_INPUT);
  assert.equal(t.objectDisabled(at), false);
  assert.ok(Number.isNaN(t.animationStartOf(at)), "switched back on, it still waits for a trigger");
});

test("an Animate trigger that reaches a switched-off object starts it when it is switched on", () => {
  const level = emptyLevel([
    { id: 2047, x: 300, y: 100, props: { 123: "1" } },
    { id: 1049, x: 15, y: 100, props: { 51: "6", 56: "0" } },
    { id: 1585, x: 120, y: 100, props: { 51: "5" } },
    { id: 1049, x: 200, y: 100, props: { 51: "6", 56: "1" } },
  ]);
  const at = level.objects.length - 4;
  level.objects[at].groups.push(5, 6);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 45, y: 45 } });
  const t = sim.triggers;
  while (sim.state.x < 150) sim.step(NO_INPUT);
  assert.equal(t.animationsOf(at), 1, "the trigger reached it");
  assert.ok(Number.isNaN(t.animationStartOf(at)), "off: its clock has not started");
  while (sim.state.x < 260 && Number.isNaN(t.animationStartOf(at))) sim.step(NO_INPUT);
  assert.equal(t.animationStartOf(at), t.levelTime, "it starts the step it is switched on");
  assert.ok(sim.state.x < 215, `at the toggle, with the player at ${sim.state.x}`);
});
