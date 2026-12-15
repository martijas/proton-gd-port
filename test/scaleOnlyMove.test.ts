// The Scale trigger's Only Move (key 133), and the sign of a scale about a
// centre object.
// [gdp GJBaseGameLayer::processTransformActions, gd-ida-decomp.cpp
//  :440453-440459 (Only Move: the position, and nothing added to the scale),
//  :440463-440483 (the new scale is a length), :440496 (Only Move with no
//  centre does nothing), :440523-440527 (no centre: the factor as it is);
//  GameObject::addToCustomScaleX :167392-167402, addToCustomScaleY
//  :167418-167428]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, makeHeader, type Placed, simOn, stepN } from "./levelKit";

function withGroups(extra: Placed[], groups: Record<number, number[]>, header = makeHeader()): { level: Level; at: (i: number) => number } {
  const level = emptyLevel(extra, header);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return { level, at: (i) => first + i };
}

function rect(sim: Sim, index: number): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  const r = box.rect;
  return { x: r.x, y: r.y, w: r.w, h: r.h, cx: r.x + r.w / 2, cy: r.y + r.h / 2 };
}

interface Runtime {
  objectTransform(i: number, out: Float64Array): boolean;
  carryOnlyScale(i: number, out: Float64Array): boolean;
}

/** A Scale of group 2 by (sx, sy) about group 3's block at (300, 600); group 2's block is 30 to its right. */
function scaled(props: Record<number, string>, centred: boolean, header = makeHeader()): { sim: Sim; block: number } {
  const { level, at } = withGroups(
    [
      { id: 2067, x: 0, y: 300, props: { 51: "2", 71: centred ? "3" : "0", 10: "0", ...props } },
      { id: 1, x: 300, y: 600 },
      { id: 1, x: 330, y: 600 },
    ],
    { 1: [3], 2: [2] },
    header,
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 60);
  return { sim, block: at(2) };
}

test("Only Move with no centre object changes nothing", () => {
  const { sim, block } = scaled({ 150: "3", 151: "2", 133: "1" }, false);
  const r = rect(sim, block);
  assert.equal(r.cx, 330);
  assert.equal(r.cy, 600);
  assert.equal(r.w, 30);
  assert.equal(r.h, 30);
  const m = new Float64Array(9);
  (sim.triggers as unknown as Runtime).objectTransform(block, m);
  assert.deepEqual([...m], [1, 0, 0, 1, 0, 0, 0, 1, 1]);
});

test("without Only Move the same scale resizes the block where it stands", () => {
  const { sim, block } = scaled({ 150: "3", 151: "2" }, false);
  const r = rect(sim, block);
  assert.equal(r.cx, 330);
  assert.equal(r.w, 90);
  assert.equal(r.h, 60);
});

test("Only Move about a centre object moves the block and keeps its size", () => {
  const { sim, block } = scaled({ 150: "3", 151: "3", 133: "1" }, true);
  const r = rect(sim, block);
  assert.equal(r.cx, 390, "30 from the centre becomes 90");
  assert.equal(r.cy, 600);
  assert.equal(r.w, 30, "the hitbox is no wider");
  assert.equal(r.h, 30, "nor taller");
  const rt = sim.triggers as unknown as Runtime;
  const m = new Float64Array(9);
  rt.objectTransform(block, m);
  assert.equal(m[7], 1, "nothing was added to its x scale");
  assert.equal(m[8], 1, "nor to its y scale");
  // The draw takes the spread out of the sprite's shape.
  const k = new Float64Array(2);
  assert.equal(rt.carryOnlyScale(block, k), true);
  assert.deepEqual([...k], [3, 3]);
  assert.equal(m[0] / k[0], 1);
  assert.equal(m[3] / k[1], 1);
});

test("a plain scale about a centre object has nothing for the draw to take out", () => {
  const { sim, block } = scaled({ 150: "3", 151: "3" }, true);
  const r = rect(sim, block);
  assert.equal(r.cx, 390);
  assert.equal(r.w, 90);
  assert.equal((sim.triggers as unknown as Runtime).carryOnlyScale(block, new Float64Array(2)), false);
});

test("Only Move's spread goes back with a checkpoint's state", () => {
  const { sim, block } = scaled({ 150: "3", 151: "3", 133: "1", 10: "1" }, true);
  const rt = sim.triggers as unknown as Runtime;
  const snap = sim.snapshot();
  const k = new Float64Array(2);
  rt.carryOnlyScale(block, k);
  const before = [...k];
  stepN(sim, NO_INPUT, 60);
  rt.carryOnlyScale(block, k);
  assert.notDeepEqual([...k], before);
  sim.restore(snap);
  rt.carryOnlyScale(block, k);
  assert.deepEqual([...k], before);
});

test("a negative factor about a centre object leaves the box the right way out", () => {
  // Without kA33 a block scaled by −2 where it stands is turned inside out;
  // about a centre object its new scale is a length, and it is not.
  const header = makeHeader({ fixNegativeScale: false });
  const m = new Float64Array(9);
  const centred = scaled({ 150: "-2", 151: "1" }, true, header);
  (centred.sim.triggers as unknown as Runtime).objectTransform(centred.block, m);
  assert.equal(m[7], 2);
  const r = rect(centred.sim, centred.block);
  assert.equal(r.cx, 240, "30 right of the centre becomes 60 left of it");
  assert.equal(r.w, 60);
  const inPlace = scaled({ 150: "-2", 151: "1" }, false, header);
  (inPlace.sim.triggers as unknown as Runtime).objectTransform(inPlace.block, m);
  assert.equal(m[7], -2, "scaled where it stands, the sign stays");
});
