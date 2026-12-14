// itemLimits: the search drops a node whose item counter is over its limit.
// GRIEF counts presses from 87.5 % (a Touch trigger adds 1 to item 2 on each)
// and arms a hidden spike in front of the teleport at 88.1 % on the sixth.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Sim } from "../src/physics/types";
import { overItemLimit } from "./bot";

const simWith = (items: Record<number, number>, x = 0) =>
  ({ state: { x }, triggers: { itemCount: (id: number) => items[id] ?? 0 } }) as unknown as Sim;

test("itemLimits: a counter over its limit drops the node, one at the limit does not", () => {
  const cfg = { itemLimits: [{ item: 2, max: 5 }] };
  assert.equal(overItemLimit(cfg, simWith({})), false);
  assert.equal(overItemLimit(cfg, simWith({ 2: 5 })), false);
  assert.equal(overItemLimit(cfg, simWith({ 2: 6 })), true);
  assert.equal(overItemLimit(cfg, simWith({ 3: 99 })), false);
  assert.equal(overItemLimit({}, simWith({ 2: 99 })), false);
});

test("itemLimits: untilX ends the limit once player 1 is past it", () => {
  const cfg = { itemLimits: [{ item: 2, max: 5, untilX: 1000 }] };
  assert.equal(overItemLimit(cfg, simWith({ 2: 6 }, 999)), true);
  assert.equal(overItemLimit(cfg, simWith({ 2: 6 }, 1000)), false);
});
