// Low Detail Mode: one box, which turns off particles and shader effects and
// draws the game more cheaply for a browser. Saves from when it had an
// intensity picker and Ultra LDM still load, without them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSettings, LOW_DETAIL_FPS, lowDetailOn } from "../src/save/schema";
import { migrate } from "../src/save/store";

test("Low Detail Mode is particles and shader effects both off", () => {
  const s = defaultSettings();
  assert.equal(lowDetailOn(s), false);
  assert.equal(lowDetailOn({ ...s, particles: false }), false);
  assert.equal(lowDetailOn({ ...s, particles: false, shaders: false }), true);
  assert.equal(LOW_DETAIL_FPS, 60);
});

test("a save from the intensity picker loads with Low Detail Mode as it was, and the old keys gone", () => {
  const base = migrate(null);
  const old = { ...base, settings: { ...base.settings, particles: false, shaders: false, ldmIntensity: "ultra", ultraLdm: true } };
  const loaded = migrate(JSON.parse(JSON.stringify(old)));
  assert.equal(lowDetailOn(loaded.settings), true);
  assert.equal("ldmIntensity" in loaded.settings, false);
  assert.equal("ultraLdm" in loaded.settings, false);
});
