// Colour channel slots past the named ones, and long copy chains.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { ColorChannel } from "../src/level/types";
import { CHANNEL_COUNT, ColorTable, clampChannel } from "../src/render/colors";
import { makeHeader } from "./levelKit";

function entry(id: number, over: Partial<ColorChannel> = {}): ColorChannel {
  return { id, r: 0, g: 0, b: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false, playerColor: 0, ...over };
}

function table(entries: ColorChannel[]): ColorTable {
  return ColorTable.resolve(makeHeader({ colors: new Map(entries.map((e) => [e.id, e])) }));
}

test("channel ids clamp to 0..1101 as GJEffectManager::getColorAction does", () => {
  // [gdp GJEffectManager::getColorAction :473736-473739]
  assert.equal(CHANNEL_COUNT, 1102);
  assert.equal(clampChannel(1050), 1050);
  assert.equal(clampChannel(1100), 1100);
  assert.equal(clampChannel(1101), 1101);
  assert.equal(clampChannel(5000), 1101);
  assert.equal(clampChannel(-3), 0);
});

test("channels 1016..1101 are real channels, and ids above 1100 share slot 1101", () => {
  const t = table([entry(1050, { r: 10, g: 20, b: 30 }), entry(1200, { r: 40, g: 50, b: 60 })]);
  assert.deepEqual({ r: t.get(1050).r, g: t.get(1050).g, b: t.get(1050).b }, { r: 10, g: 20, b: 30 });
  assert.deepEqual({ r: t.get(1101).r, g: t.get(1101).g, b: t.get(1101).b }, { r: 40, g: 50, b: 60 });
  assert.equal(t.get(1500), t.get(1101), "1500 reads slot 1101");
  // A channel never written is the default white.
  assert.deepEqual({ r: t.get(1060).r, a: t.get(1060).a, blending: t.get(1060).blending }, { r: 255, a: 1, blending: false });
});

test("a colour trigger past slot 1101 lands on channel 0, which only takes opacity", () => {
  // [gdp GJBaseGameLayer::updateColor :415930-415933]
  const t = table([]);
  t.startFade({ channel: 1105, r: 10, g: 10, b: 10, duration: 0, opacity: 0.25, blending: false, copyId: 0, copyHsv: null, copyOpacity: false });
  t.process();
  assert.equal(t.get(1101).r, 255, "slot 1101 untouched");
  assert.equal(t.get(0).r, 255, "channel 0's colour is fixed");
  assert.equal(t.get(0).a, 0.25);
  t.startFade({ channel: 1080, r: 10, g: 20, b: 30, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false });
  t.process();
  assert.equal(t.get(1080).g, 20);
});

test("a copy chain 20 long reaches its far end", () => {
  // [gdp GJEffectManager::traverseInheritanceChain :474649-474669: no depth limit]
  const entries = [entry(1, { r: 200, g: 100, b: 50 })];
  for (let id = 2; id <= 21; id++) entries.push(entry(id, { copyId: id - 1 }));
  const t = table(entries);
  for (let id = 2; id <= 21; id++) {
    assert.deepEqual({ r: t.get(id).r, g: t.get(id).g, b: t.get(id).b }, { r: 200, g: 100, b: 50 }, `channel ${id}`);
  }
});

test("a copy chain through the high slots works", () => {
  const t = table([entry(1090, { r: 1, g: 2, b: 3 }), entry(1095, { copyId: 1090 })]);
  assert.deepEqual({ r: t.get(1095).r, g: t.get(1095).g, b: t.get(1095).b }, { r: 1, g: 2, b: 3 });
});
