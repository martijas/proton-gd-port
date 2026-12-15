// A length past the six names reads "XL" and is kept as sent.
// [gdp GJGameLevel::lengthKeyToString :269836-269869; GJGameLevel::create :270355, :270486]
import { test } from "node:test";
import assert from "node:assert/strict";
import { lengthName } from "../src/online/api";
import { levelFrom, pairs } from "../src/online/robtop";
import { migrate } from "../src/save/store";

test("the six lengths and the fallback", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(lengthName), ["Tiny", "Short", "Medium", "Long", "XL", "Plat."]);
  assert.equal(lengthName(6), "XL");
  assert.equal(lengthName(-1), "XL");
});

test("key 15 is not clamped", () => {
  assert.equal(levelFrom(pairs("1:7:2:Odd:15:9"), new Map(), new Map()).length, 9);
  assert.equal(levelFrom(pairs("1:7:2:Odd:15:-2"), new Map(), new Map()).length, -2);
});

test("a saved level keeps an unknown length", () => {
  const save = migrate({ version: 2, savedLevels: [{ id: 7, name: "Odd", length: 8 }] });
  assert.equal(save.savedLevels[0]?.length, 8);
});
