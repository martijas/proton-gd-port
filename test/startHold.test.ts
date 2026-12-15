// The first attempt of a visit holds for a second before the game starts,
// two with the two-player guide.
// [gdp PlayLayer::setupHasCompleted :106318-106340, :106465-106474;
//  startGame :105444-105453]

import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_START_HOLD, firstStartHold, GUIDE_START_HOLD, showsTwoPlayerGuide } from "../src/game/game";
import { TICK_RATE } from "../src/physics/types";

test("a level's first attempt holds one second", () => {
  assert.equal(FIRST_START_HOLD, TICK_RATE);
  assert.equal(firstStartHold(false), TICK_RATE);
});

test("a two-player level that shows its guide holds two", () => {
  assert.equal(firstStartHold(showsTwoPlayerGuide(true, false, false)), 2 * TICK_RATE);
  assert.equal(GUIDE_START_HOLD, 2 * TICK_RATE);
});

test("a two-player platformer, or one entered from a start position, holds one", () => {
  assert.equal(firstStartHold(showsTwoPlayerGuide(true, true, false)), TICK_RATE);
  assert.equal(firstStartHold(showsTwoPlayerGuide(true, false, true)), TICK_RATE);
});
