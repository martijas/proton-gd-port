// Copy-colour chains and rings: which channel of a ring is cut, how a cut
// channel is shifted, and that a chain has no length limit.
// [gdp GJEffectManager::calculateBaseActiveColors, gd-ida-decomp.cpp:473421-473475;
//  wouldCreateLoop :473551-473563; processInheritedColors :474742-474812;
//  traverseInheritanceChain :474648-474670; calculateInheritedColor
//  :474528-474622; colorActionChanged :473876-473885]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { ColorChannel, HsvShift } from "../src/level/types";
import { ColorTable, applyHsv, type ColorChange } from "../src/render/colors";
import { makeHeader } from "./levelKit";

const HUE: HsvShift = { h: 120, s: 1, v: 1, sChecked: false, vChecked: false };
const RED = { r: 255, g: 0, b: 0 };

function channel(id: number, over: Partial<ColorChannel> = {}): ColorChannel {
  return { id, r: 255, g: 255, b: 255, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false, playerColor: 0, ...over };
}

function table(list: ColorChannel[]): ColorTable {
  const header = makeHeader();
  header.colors = new Map(list.map((c) => [c.id, c]));
  return ColorTable.resolve(header);
}

function change(id: number, over: Partial<ColorChange> = {}): ColorChange {
  return { channel: id, r: 255, g: 255, b: 255, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false, ...over };
}

const rgb = (t: ColorTable, id: number) => {
  const c = t.get(id);
  return { r: c.r, g: c.g, b: c.b };
};

test("a channel that copies itself shifts twice on the first rebuild and once on each after", () => {
  const t = table([channel(5, { ...RED })]);
  t.startFade(change(5, { copyId: 5, copyHsv: HUE }));
  const once = applyHsv(RED, HUE);
  const twice = applyHsv(once, HUE);
  const thrice = applyHsv(twice, HUE);
  assert.notDeepEqual(once, RED);
  // The flag is still clear on the first rebuild, so it is pre-shifted too.
  t.process();
  assert.deepEqual(rgb(t, 5), twice);
  assert.deepEqual(t.cycles, [5]);
  t.process();
  assert.deepEqual(rgb(t, 5), thrice);
  t.process();
  assert.deepEqual(rgb(t, 5), applyHsv(thrice, HUE));
});

test("the channel of a ring that is cut is the one that began copying last", () => {
  const a = table([channel(6, { copyId: 5 }), channel(5, { copyId: 6 })]);
  assert.deepEqual(a.cycles, [5]);
  const b = table([channel(5, { copyId: 6 }), channel(6, { copyId: 5 })]);
  assert.deepEqual(b.cycles, [6]);
  const c = table([channel(7, { copyId: 5 }), channel(6, { copyId: 7 }), channel(5, { copyId: 6 })]);
  assert.deepEqual(c.cycles, [5]);
});

test("a channel set again while it copies keeps its place; one that stopped goes to the end", () => {
  const t = table([channel(6, { copyId: 5 }), channel(5, { copyId: 6 })]);
  t.startFade(change(6, { copyId: 5 }));
  t.process();
  assert.deepEqual(t.cycles, [5]);
  t.startFade(change(6));
  t.process();
  assert.deepEqual(t.cycles, []);
  t.startFade(change(6, { copyId: 5 }));
  t.process();
  assert.deepEqual(t.cycles, [6]);
});

test("a cut channel still takes its source's colour, shifted once", () => {
  // 5 copies 6 and is linked; 6 copies 5 and is cut. 6 is computed first,
  // from 5 as it stands, then 5 from 6.
  const t = table([channel(5, { r: 10, g: 200, b: 30, copyId: 6 }), channel(6, { r: 1, g: 2, b: 3, copyId: 5, copyHsv: HUE })]);
  assert.deepEqual(t.cycles, [6]);
  const six = applyHsv({ r: 10, g: 200, b: 30 }, HUE);
  assert.deepEqual(rgb(t, 6), six);
  assert.deepEqual(rgb(t, 5), six);
  // From now on 6 is not pre-shifted, so each rebuild turns the pair once.
  t.process();
  assert.deepEqual(rgb(t, 6), applyHsv(six, HUE));
  assert.deepEqual(rgb(t, 5), applyHsv(six, HUE));
});

test("a copy chain of any length follows its far end in one rebuild", () => {
  const list: ColorChannel[] = [];
  for (let id = 40; id >= 2; id--) list.push(channel(id, { copyId: id - 1 }));
  list.push(channel(1, { r: 12, g: 34, b: 56 }));
  const t = table(list);
  assert.deepEqual(t.cycles, []);
  for (let id = 1; id <= 40; id++) assert.deepEqual(rgb(t, id), { r: 12, g: 34, b: 56 }, `channel ${id}`);
  t.startFade(change(1, { r: 200, g: 100, b: 50 }));
  t.process();
  assert.deepEqual(rgb(t, 40), { r: 200, g: 100, b: 50 });
});

test("a snapshot keeps the order and the cut", () => {
  const t = table([channel(6, { ...RED, copyId: 5 }), channel(5, { ...RED, copyId: 6, copyHsv: HUE })]);
  assert.deepEqual(t.cycles, [5]);
  const snap = t.capture();
  const before = rgb(t, 5);
  t.startFade(change(5));
  t.startFade(change(6));
  t.startFade(change(5, { copyId: 6 }));
  t.startFade(change(6, { copyId: 5 }));
  t.process();
  assert.deepEqual(t.cycles, [6]);
  t.restore(snap);
  assert.deepEqual(t.cycles, [5]);
  // One turn from where it stood: it takes its source's colour, shifted once.
  assert.deepEqual(rgb(t, 5), applyHsv(before, HUE));
});

test("loading a snapshot clears the cut, so a channel that copies itself shifts twice once more", () => {
  // [gdp GJEffectManager::loadFromState :491318-491325, :491409-491410]
  const t = table([channel(5, { ...RED })]);
  t.startFade(change(5, { copyId: 5, copyHsv: HUE }));
  t.process();
  t.process();
  const snap = t.capture();
  const before = rgb(t, 5);
  t.process();
  assert.deepEqual(rgb(t, 5), applyHsv(before, HUE));
  t.restore(snap);
  assert.deepEqual(rgb(t, 5), applyHsv(applyHsv(before, HUE), HUE));
  t.process();
  assert.deepEqual(rgb(t, 5), applyHsv(applyHsv(applyHsv(before, HUE), HUE), HUE));
});
