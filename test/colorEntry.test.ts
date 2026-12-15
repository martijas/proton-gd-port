// One saved colour entry, read as the game reads it: key 6 only for a kS38
// entry, every key atoi'd, ids up to 1101 kept and a negative one in slot 0.
// [gdp ColorAction::setupFromString :480517-480529; setupFromMap
//  :480349-480501; GJEffectManager::setupFromString :480560-480610;
//  setColorAction :473704-473707]

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHeader } from "../src/level/decode";
import { ColorTable } from "../src/render/colors";

test("a 1.x colour key keeps its fixed id whatever key 6 says", () => {
  const h = parseHeader("kS29,1_10_2_20_3_30_6_0");
  const bg = h.colors.get(1000);
  assert.ok(bg);
  assert.deepEqual([bg.r, bg.g, bg.b], [10, 20, 30]);
});

test("key 4 is read as a number", () => {
  const h = parseHeader("kS38,1_0_2_0_3_0_4_01_6_7|1_0_2_0_3_0_4_2.0_6_8|");
  assert.equal(h.colors.get(7)?.playerColor, 1);
  assert.equal(h.colors.get(8)?.playerColor, 2);
});

test("a kS38 id up to 1101 is kept, above it dropped, a negative one is slot 0", () => {
  const h = parseHeader("kS38,1_5_2_6_3_7_6_1050|1_9_2_9_3_9_6_1102|1_1_2_2_3_3_6_-4|");
  assert.deepEqual(h.colors.get(1050) && [h.colors.get(1050)!.r, h.colors.get(1050)!.g], [5, 6]);
  assert.equal(h.colors.get(1102), undefined);
  assert.equal(h.colors.get(0)?.r, 1);
  const table = ColorTable.resolve(h);
  assert.deepEqual([table.get(1050).r, table.get(1050).g, table.get(1050).b], [5, 6, 7], "channel 1050 is a real slot");
});

test("only an empty last kS38 entry is dropped", () => {
  const h = parseHeader("kS38,1_5_2_6_3_7_6_20||1_1_2_1_3_1_6_21|");
  assert.equal(h.colors.get(20)?.r, 5);
  assert.equal(h.colors.get(21)?.r, 1);
  assert.deepEqual(h.colors.get(0) && [h.colors.get(0)!.r, h.colors.get(0)!.g, h.colors.get(0)!.b], [0, 0, 0], "the empty middle entry is id 0, all zeros");
});
