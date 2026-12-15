// The game's own Show Hitboxes view: what it outlines, and in which colour.
// [gdp GJBaseGameLayer::updateDebugDraw :415512-415860; PlayLayer::
//  updateVisibility :96094-96095; GameObject::customSetup :181392-181479]

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  gameHitboxOutlines,
  gameHitboxesShown,
  OUTLINE_GRIP_SLOPE,
  OUTLINE_HAZARD,
  OUTLINE_PASSABLE,
  OUTLINE_PLAYER,
  OUTLINE_SOLID,
  OUTLINE_SPECIAL,
  outlineColour,
} from "../src/mods/debugDraw";
import type { LevelObject } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { defaultSettings, setGv } from "../src/save/schema";
import { emptyLevel, simOn } from "./levelKit";

const obj = (id: number, props: Record<number, string> = {}): LevelObject => ({ id, props }) as unknown as LevelObject;

test("the view needs the option and practice mode, both", () => {
  const s = defaultSettings();
  assert.equal(gameHitboxesShown(s, true), false);
  setGv(s, "0166", true);
  assert.equal(gameHitboxesShown(s, true), true);
  assert.equal(gameHitboxesShown(s, false), false);
});

test("a block is blue, a passable one cyan", () => {
  assert.deepEqual(outlineColour(obj(1), "rect", false), OUTLINE_SOLID);
  assert.deepEqual(outlineColour(obj(1), "rect", true), OUTLINE_PASSABLE);
});

test("a spike is red, and a saw is a red circle", () => {
  assert.deepEqual(outlineColour(obj(8), "rect", false), OUTLINE_HAZARD);
  assert.deepEqual(outlineColour(obj(88), "circle", false), OUTLINE_HAZARD);
});

test("a round object that is no hazard is not outlined", () => {
  assert.equal(outlineColour(obj(1), "circle", false), null);
  assert.equal(outlineColour(obj(36), "circle", false), null);
});

test("a slope is blue, magenta with Grip Slope", () => {
  assert.deepEqual(outlineColour(obj(289), "triangle", false), OUTLINE_SOLID);
  assert.deepEqual(outlineColour(obj(289, { 193: "1" }), "triangle", false), OUTLINE_GRIP_SLOPE);
});

test("the pads, orbs and portals the game marks are green; other objects are left out", () => {
  for (const id of [10, 13, 35, 36, 47, 67, 84, 99, 101, 111, 140, 141, 200, 203, 286, 287, 660, 745, 747, 1022, 1330, 1334, 1594, 1704, 1751, 1933, 2063, 2902, 2926, 3004, 3005, 3027]) {
    assert.deepEqual(outlineColour(obj(id), "rect", false), OUTLINE_SPECIAL, `object ${id}`);
  }
  // A coin, a speed portal, a collision block, a Move trigger, a decoration.
  for (const id of [1329, 201 + 1000, 1816, 901, 5]) assert.equal(outlineColour(obj(id), "rect", false), null, `object ${id}`);
});

test("in a level: the objects in view, then the player in yellow", () => {
  const sim = simOn(emptyLevel([
    { id: 1, x: 300, y: 15 },
    { id: 8, x: 400, y: 15 },
    { id: 36, x: 500, y: 100 },
    { id: 1, x: 5000, y: 15 },
  ]));
  sim.step(NO_INPUT);
  const out = gameHitboxOutlines(sim, 0, -200, 900, 400, true);
  const colours = out.map((o) => o.colour);
  assert.ok(colours.includes(OUTLINE_SOLID) && colours.includes(OUTLINE_HAZARD) && colours.includes(OUTLINE_SPECIAL));
  const last = out[out.length - 1];
  assert.equal(last.colour, OUTLINE_PLAYER);
  assert.equal(last.shape.type, "rect");
  assert.equal(out.filter((o) => o.colour === OUTLINE_PLAYER).length, 1);
  // The block far off screen is not among them.
  assert.ok(out.every((o) => o.shape.type !== "rect" || o.shape.rect.x < 1000));
});

test("Disable Player Hitbox leaves the player out", () => {
  const sim = simOn(emptyLevel([{ id: 1, x: 300, y: 15 }]));
  sim.step(NO_INPUT);
  const out = gameHitboxOutlines(sim, 0, -200, 900, 400, false);
  assert.ok(out.length > 0);
  assert.ok(out.every((o) => o.colour !== OUTLINE_PLAYER));
});

test("a ball's outline stands upright; any other mode's turns with the player", () => {
  const ball = simOn(emptyLevel([]), {}, "ball");
  for (let i = 0; i < 30; i++) ball.step(NO_INPUT);
  const b = gameHitboxOutlines(ball, 0, -200, 900, 400, true).pop();
  assert.ok(b && b.shape.type === "rect" && b.shape.rotation === 0);
  const cube = simOn(emptyLevel([]));
  for (let i = 0; i < 30; i++) cube.step(NO_INPUT);
  for (let i = 0; i < 20; i++) cube.step({ ...NO_INPUT, jump: true });
  assert.notEqual(cube.state.rotation % 90, 0, "mid jump, the cube is turning");
  const c = gameHitboxOutlines(cube, 0, -200, 900, 400, true).pop();
  assert.ok(c && c.shape.type === "rect" && c.shape.rotation === cube.state.rotation);
});
