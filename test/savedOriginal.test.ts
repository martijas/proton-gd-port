// A saved online level keeps the level it was copied from, and how it may
// be copied, through a save and a load.
// [gdp GJGameLevel::setOriginalLevel :261238-261249; encodeWithCoder
//  :272318-272322 (k41, k42); dataLoaded :272632-272637]
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate } from "../src/save/store";

test("a saved level's original and copy setting survive a reload", () => {
  const level = { id: 500, name: "Copy", author: "someone", original: 123, copy: 2 };
  const once = migrate({ version: 2, savedLevels: [level, { id: 501, name: "Own" }] });
  assert.equal(once.savedLevels[0].original, 123);
  assert.equal(once.savedLevels[0].copy, 2);
  assert.ok(!("original" in once.savedLevels[1]), "none is left out");
  assert.ok(!("copy" in once.savedLevels[1]));
  const twice = migrate(JSON.parse(JSON.stringify(once)));
  assert.deepEqual(twice.savedLevels, once.savedLevels);
});

test("a bad original or copy setting is dropped", () => {
  const out = migrate({ version: 2, savedLevels: [{ id: 7, original: -4, copy: 9 }, { id: 8, original: "12", copy: 0 }, { id: 9, original: 30.7 }] });
  assert.ok(!("original" in out.savedLevels[0]));
  assert.ok(!("copy" in out.savedLevels[0]));
  assert.ok(!("original" in out.savedLevels[1]));
  assert.equal(out.savedLevels[1].copy, 0);
  assert.equal(out.savedLevels[2].original, 30);
});
