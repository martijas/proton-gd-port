// The layer's touching map: a touch lasts until the end of the first step
// that does not renew it, whatever the reason it was not renewed.
// [gdp GJBaseGameLayer::playerTouchedObject :456726-456736,
//  playerWasTouchingObject :440602-440611, canBeActivatedByPlayer
//  :456752-456765, GJGameState::processStateTriggers :417693-417713]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const GRAVITY_NORMAL_PORTAL = 10;
const TELEPORT_TO_GROUP = 2902;
const TOGGLE = 1049;

function portalTicks(level: Level, steps: number): { sim: Sim; ticks: number[] } {
  const ticks: number[] = [];
  const sim = makeSim(level, undefined, {
    start: { x: 15, y: 45 },
    onEvent: (e) => {
      if (e.type === "portal") ticks.push(e.tick);
    },
  });
  for (let i = 0; i < steps; i++) sim.step(NO_INPUT);
  assert.ok(!sim.state.dead, "the player lives");
  return { sim, ticks };
}

function grouped(placed: Placed[], groups: Record<number, number[]>): Level {
  const level = emptyLevel(placed);
  const first = level.objects.length - placed.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return level;
}

test("a multi-activate portal the player stays inside fires once", () => {
  const level = grouped([{ id: GRAVITY_NORMAL_PORTAL, x: 600, y: 75, scaleX: 6, props: { 99: "1" } }], {});
  assert.equal(portalTicks(level, 600).ticks.length, 1);
});

test("a multi-activate portal switched off and on again under the player fires again", () => {
  // Off, the collision pass no longer meets it, so nothing renews the touch
  // and it runs out; back on, the player is a fresh arrival.
  const level = grouped(
    [
      { id: GRAVITY_NORMAL_PORTAL, x: 600, y: 75, scaleX: 6, props: { 99: "1" } },
      { id: TOGGLE, x: 580, y: 300, props: { 51: "4" } },
      { id: TOGGLE, x: 620, y: 300, props: { 51: "4", 56: "1" } },
    ],
    { 0: [4] },
  );
  const { ticks } = portalTicks(level, 600);
  assert.equal(ticks.length, 2, `fired at ${ticks.join(", ")}`);
  assert.ok(ticks[1] - ticks[0] > 10, "the second is after the switch back on");
});

test("a teleport does not clear what the player is touching", () => {
  // The portal sends the player to where it already is. The touch was
  // recorded this step, so the portal, still overlapped, does not fire again.
  const level = grouped(
    [
      { id: TELEPORT_TO_GROUP, x: 600, y: 45, props: { 99: "1", 51: "5" } },
      { id: 2064, x: 600, y: 45 },
    ],
    { 1: [5] },
  );
  const { ticks, sim } = portalTicks(level, 600);
  assert.equal(ticks.length, 1, `fired at ${ticks.join(", ")}`);
  assert.ok(sim.state.x > 700, "and the player runs on");
});

test("the touches are part of a snapshot", () => {
  const level = grouped([{ id: GRAVITY_NORMAL_PORTAL, x: 600, y: 75, scaleX: 6, props: { 99: "1" } }], {});
  const ticks: number[] = [];
  const sim = makeSim(level, undefined, {
    start: { x: 15, y: 45 },
    onEvent: (e) => {
      if (e.type === "portal") ticks.push(e.tick);
    },
  });
  while (ticks.length === 0) sim.step(NO_INPUT);
  for (let i = 0; i < 5; i++) sim.step(NO_INPUT);
  const inside = sim.snapshot();
  for (let i = 0; i < 400; i++) sim.step(NO_INPUT);
  sim.restore(inside);
  for (let i = 0; i < 400; i++) sim.step(NO_INPUT);
  assert.equal(ticks.length, 1, "restored inside the portal, it is still being touched");
});
