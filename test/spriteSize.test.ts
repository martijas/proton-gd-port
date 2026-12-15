// The sizes GameObject::setupSpriteSize gives three ids the port had wrong:
// the small coloured slab 1911 is a solid 15 x 8, the black sludge 919 is
// 25 x 6 and the old trigger 55 is 20 x 20.
// [gdp GameObject::setupSpriteSize :174857-174860, :175551-175555,
//  :176861-176865; customSetup :178361-178362]

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NO_INPUT } from "../src/physics/types";
import { builtPath, loadObjectTable, makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

test("the table sizes 1911, 919 and 55 as the game does", () => {
  const table = loadObjectTable();
  const slab = table.get(1911);
  assert.equal(slab.kind, "solid");
  assert.deepEqual(slab.hitbox, { type: "box", w: 15, h: 8, ox: 0, oy: 0 });
  assert.deepEqual(table.get(196).hitbox, slab.hitbox, "the same as its twin 196");
  const sludge = table.get(919);
  assert.equal(sludge.kind, "hazard");
  assert.deepEqual(sludge.hitbox, { type: "box", w: 25, h: 6, ox: 0, oy: 0 });
  assert.deepEqual(table.get(55).hitbox, { type: "box", w: 20, h: 20, ox: 0, oy: 0 });
  for (const id of [22, 23, 28, 56, 59]) assert.deepEqual(table.get(id).hitbox, { type: "box", w: 30, h: 30, ox: 0, oy: 0 }, `trigger ${id} stays a full square`);
});

test("the shipped object file carries the same three sizes", () => {
  const objects = (JSON.parse(readFileSync(builtPath("assets/objects.json"), "utf8")) as { objects: Record<string, { k: string; hb: unknown }> }).objects;
  assert.equal(objects["1911"].k, "solid");
  assert.deepEqual(objects["1911"].hb, { type: "box", w: 15, h: 8, ox: 0, oy: 0 });
  assert.deepEqual(objects["919"].hb, { type: "box", w: 25, h: 6, ox: 0, oy: 0 });
  assert.deepEqual(objects["55"].hb, { type: "box", w: 20, h: 20, ox: 0, oy: 0 });
});

test("a cube lands on a row of 1911 slabs", () => {
  const slabs: Placed[] = [];
  for (let x = 7.5; x < 900; x += 15) slabs.push({ id: 1911, x, y: 100 });
  const sim = makeSim(emptyLevel(slabs), undefined, { start: { x: 15, y: 160 } });
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  assert.ok(!sim.state.dead, "the player lives");
  assert.ok(sim.state.onGround, "it stands on the slabs");
  assert.ok(Math.abs(sim.state.y - (100 + 4 + 15)) < 0.01, `on the slab's top, at y ${sim.state.y}`);
});
