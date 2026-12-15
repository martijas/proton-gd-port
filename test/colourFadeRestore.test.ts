// A checkpoint's colour record has no finished flag: a fade a Stop trigger
// ended early runs on to its end after a respawn, while a paused one, whose
// flag is in the record, stays paused.
// [gdp ColorAction::loadFromState :473180-473207, ColorAction::create :472844;
//  GJEffectManager::controlActionsForTrigger :484919-484938;
//  ColorAction::step :472973]

import { test } from "node:test";
import assert from "node:assert/strict";
import { ColorTable, type ColorChange } from "../src/render/colors";
import { makeHeader } from "./levelKit";

const CHANNEL = 7;

function change(): ColorChange {
  return { channel: CHANNEL, r: 200, g: 100, b: 0, duration: 1, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false };
}

function rgb(table: ColorTable): [number, number, number] {
  table.process();
  const c = table.get(CHANNEL);
  return [c.r, c.g, c.b];
}

test("a stopped fade stays where it is until a checkpoint is loaded, then finishes", () => {
  const table = ColorTable.resolve(makeHeader());
  table.startFade(change());
  table.update(0.5);
  table.controlFades(() => true, 0);
  const held = rgb(table);
  table.update(0.5);
  assert.deepEqual(rgb(table), held, "stopped: it holds");
  assert.notDeepEqual(held, [200, 100, 0]);
  const snap = table.capture();
  table.restore(snap);
  assert.deepEqual(rgb(table), held, "the load itself moves nothing");
  table.update(0.5);
  assert.deepEqual(rgb(table), [200, 100, 0]);
});

test("a paused fade stays paused after a checkpoint is loaded", () => {
  const table = ColorTable.resolve(makeHeader());
  table.startFade(change());
  table.update(0.5);
  table.controlFades(() => true, 1);
  const held = rgb(table);
  table.restore(table.capture());
  table.update(0.5);
  assert.deepEqual(rgb(table), held);
  table.controlFades(() => true, 2);
  table.update(0.5);
  assert.deepEqual(rgb(table), [200, 100, 0]);
});

test("a fade that ran to its end is still ended after a load", () => {
  const table = ColorTable.resolve(makeHeader());
  table.startFade(change());
  table.update(1.5);
  table.restore(table.capture());
  table.update(0.5);
  assert.deepEqual(rgb(table), [200, 100, 0]);
  assert.equal(table.activeEffects, 0);
});
