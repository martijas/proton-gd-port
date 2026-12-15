// PlayLayer::getEndPosition: the completion effects' rings grow from the end
// portal in a classic level, and from the End trigger's point once one set
// the end. [gdp PlayLayer::getEndPosition :88489-88507;
//  EndPortalObject::updateEndPos :326211-326284;
//  createObjectsFromSetupFinished :102160-102177]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { completeEffectOrigin } from "../src/render/circleWaves";
import { makeSim } from "./helpers";
import { buildLevel, floor, makeHeader } from "./levelKit";

/** The furthest object is at 1185, so the portal stands at 1525; its y is the game's 225. */
const END_X = 1185 + 340;
const END_Y = 135;

/** Read through a call, so a check of one moment does not narrow the next. */
const portalOf = (sim: Sim): { x: number; y: number } | null => sim.endPortal;

test("an End trigger's point comes first, then the portal, then the player", () => {
  const player = { x: 10, y: 20 };
  const portal = { x: 30, y: 40 };
  const end = { x: 50, y: 60 };
  assert.deepEqual(completeEffectOrigin(end, portal, player), end);
  assert.deepEqual(completeEffectOrigin(null, portal, player), portal);
  assert.deepEqual(completeEffectOrigin(null, null, player), player);
});

test("a classic level's end is its portal, not where the player finished", () => {
  const sim = makeSim(buildLevel(floor(0, 1200), makeHeader()), undefined, { start: { x: 15, y: 45 } });
  assert.equal(portalOf(sim), null, "nothing until the portal takes the player");
  for (let i = 0; i < 4000 && !sim.state.finished && !sim.state.dead; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.finished);
  const portal = portalOf(sim);
  assert.ok(portal);
  assert.ok(Math.abs(portal.x - END_X) < 0.01, `x ${portal.x}`);
  assert.ok(Math.abs(portal.y - END_Y) < 0.01, `y ${portal.y}`);
  // The flight ends 50 past the portal and 20 under it.
  const at = completeEffectOrigin(sim.end, portal, sim.state);
  assert.ok(Math.abs(sim.state.x - at.x - 50) < 0.01);
  assert.ok(Math.abs(sim.state.y - at.y + 20) < 0.01);
});

test("a platformer has no end portal", () => {
  const sim = makeSim(buildLevel(floor(0, 1200), makeHeader({ platformer: true })), undefined, { start: { x: 15, y: 45 } });
  for (let i = 0; i < 600; i++) sim.step({ jump: false, left: false, right: true });
  assert.equal(sim.endPortal, null);
});

test("a respawn forgets a portal the dead run reached", () => {
  const sim = makeSim(buildLevel(floor(0, 1200), makeHeader()), undefined, { start: { x: 15, y: 45 } });
  const before = sim.snapshot();
  for (let i = 0; i < 4000 && !portalOf(sim); i++) sim.step(NO_INPUT);
  assert.ok(portalOf(sim));
  sim.respawnFrom(before);
  assert.equal(portalOf(sim), null);
});
