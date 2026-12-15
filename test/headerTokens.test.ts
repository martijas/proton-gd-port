// The level header is "key,value,key,value,...". The game splits it on ",",
// drops one empty token at the very end, and if the count is then odd it
// throws the whole header away: the level starts with default settings.
// [gdp LevelSettingsObject::objectFromString :196438-196445;
//  GameToolbox::stringSetupToDict :43387, :43408-43416; objectFromDict
//  :196143-196144]

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHeader } from "../src/level/decode";

test("an odd number of header tokens gives default settings", () => {
  const defaults = parseHeader("");
  assert.notEqual(parseHeader("kA4,1").startSpeed, defaults.startSpeed, "kA4 = 1 is not the default speed");
  assert.deepEqual(parseHeader("kA4,1,kA2"), defaults, "a dangling key drops the pairs before it too");
  assert.deepEqual(parseHeader("kA4,1,kA2,"), defaults, "the trailing empty token is dropped first");
  assert.deepEqual(parseHeader("kA4,1,kS38,"), defaults, "three tokens, not four");
});

test("one trailing comma changes nothing, and only one is dropped", () => {
  assert.deepEqual(parseHeader("kA4,1,"), parseHeader("kA4,1"));
  assert.deepEqual(parseHeader("kA4,1,kA2,1,"), parseHeader("kA4,1,kA2,1"));
  // Two trailing commas leave one empty token: three in all.
  assert.deepEqual(parseHeader("kA4,1,,"), parseHeader(""));
  // An empty token in the middle stays, as a key or a value.
  const middle = parseHeader("kA4,1,,,kA2,1");
  assert.deepEqual(middle.raw, { kA4: "1", "": "", kA2: "1" });
  assert.equal(middle.startMode, parseHeader("kA4,1,kA2,1").startMode);
});

test("a later copy of a key wins", () => {
  assert.deepEqual(parseHeader("kA4,1,kA4,2"), parseHeader("kA4,2"));
});
