import assert from "node:assert/strict";
import { test } from "node:test";
import { ENTER_FADE_SECONDS, FIRST_START_HOLD, enterFadeAlpha } from "../src/game/game";
import { TICK_RATE } from "../src/physics/types";

test("the fade into a level is black for its first half, then clears", () => {
  assert.equal(enterFadeAlpha(0), 1);
  assert.equal(enterFadeAlpha(0.2), 1);
  assert.ok(Math.abs(enterFadeAlpha(0.375) - 0.5) < 1e-9);
  assert.equal(enterFadeAlpha(ENTER_FADE_SECONDS), 0);
  assert.equal(enterFadeAlpha(2), 0);
});

test("half the first attempt's hold is spent fading in", () => {
  // GD's hold starts with its 0.5 s fade, so the level stands still in full
  // view for the other half second only.
  assert.equal(FIRST_START_HOLD / TICK_RATE - ENTER_FADE_SECONDS, 0.5);
});
