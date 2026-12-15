// A checkpoint keeps the clip an Animate trigger last gave a beast (918,
// 1584, 2012) and plays it again, from its first frame, at a respawn.
// [gdp PlayLayer::scanActiveSaveObjects :91995-92130 (type 2 with +1288,
//  :307378-307414); saveActiveSaveObjects :101645-101650 (+1292 when not 0);
//  loadActiveSaveObjects :92166-92176 -> AnimatedGameObject::playAnimation
//  :307645-307681; AnimatedGameObject::resetObject :307238-307249]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const BEAST = 918;
const ANIMATE = 1585;

function level(animId: number, extra: Placed[] = []) {
  const lvl = emptyLevel([{ id: BEAST, x: 600, y: 100 }, { id: ANIMATE, x: 100, y: 300, props: { 51: "5", 76: String(animId) } }, ...extra]);
  const beast = lvl.objects.findIndex((o) => o.id === BEAST);
  lvl.objects[beast].groups.push(5);
  return { lvl, beast };
}

const opts = { visuals: true, start: { x: 15, y: 45 } };

function stepTo(sim: Sim, x: number): void {
  for (let i = 0; i < 2000 && sim.state.x < x; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.x >= x && !sim.state.dead);
}

test("a respawn from a checkpoint laid after the trigger plays the clip again", () => {
  const { lvl, beast } = level(1);
  const sim = makeSim(lvl, undefined, opts);
  stepTo(sim, 130);
  const first = sim.triggers.skeletonAnimOf(beast);
  assert.ok(first);
  assert.equal(first.id, 1);
  const laid = sim.snapshot();
  stepTo(sim, 200);
  sim.respawnFrom(laid);
  const again = sim.triggers.skeletonAnimOf(beast);
  assert.ok(again, "the clip is kept");
  assert.equal(again.id, 1);
  assert.notEqual(again.gen, first.gen, "as a new command, so it starts over");
  // And again, never with a number the draw list has seen.
  sim.respawnFrom(laid);
  const third = sim.triggers.skeletonAnimOf(beast);
  assert.ok(third);
  assert.equal(third.id, 1);
  assert.ok(third.gen !== again.gen && third.gen !== first.gen);
});

test("a respawn from a checkpoint laid before the trigger has no clip to play", () => {
  const { lvl, beast } = level(1);
  const sim = makeSim(lvl, undefined, opts);
  stepTo(sim, 50);
  const laid = sim.snapshot();
  stepTo(sim, 130);
  assert.ok(sim.triggers.skeletonAnimOf(beast));
  sim.respawnFrom(laid);
  assert.equal(sim.triggers.skeletonAnimOf(beast), null);
});

test("clip id 0 is not kept by a checkpoint", () => {
  // The bat's id 0 is its bite: played, but the checkpoint saves only an id
  // that is not 0. [:101647-101650]
  const { lvl, beast } = level(0);
  const sim = makeSim(lvl, undefined, opts);
  stepTo(sim, 130);
  assert.equal(sim.triggers.skeletonAnimOf(beast)?.id, 0);
  const laid = sim.snapshot();
  sim.respawnFrom(laid);
  assert.equal(sim.triggers.skeletonAnimOf(beast), null);
});

test("an id the beast has no clip for leaves the one it holds", () => {
  const { lvl, beast } = level(1, [{ id: ANIMATE, x: 250, y: 300, props: { 51: "5", 76: "99" } }]);
  const sim = makeSim(lvl, undefined, opts);
  stepTo(sim, 130);
  const held = sim.triggers.skeletonAnimOf(beast);
  assert.ok(held);
  stepTo(sim, 280);
  assert.deepEqual(sim.triggers.skeletonAnimOf(beast), held);
});
