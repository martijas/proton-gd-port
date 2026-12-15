// A start position's Reset Camera (kA35) leaves the gameplay offset alone: it
// goes back to 75 only in the reset before the warm-up, so one a Gameplay
// Offset trigger (2901) set on the way to the start position is kept.
// [gdp GJBaseGameLayer::restoreDefaultGameplayOffsetY, gd-ida-decomp.cpp:
//  430064-430067 → updateGameplayOffsetY :430043-430047; only from
//  resetCamera :451344-451345; loadStartPosObject :469562-469586 writes none]

import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const start = (x: number, settings: Record<string, string> = {}): Placed => ({ id: 31, x, y: 45, settings });
const offset = (x: number): Placed => ({ id: 2901, x, y: 300, props: { 28: "120", 29: "40", 58: "1" } });

test("the gameplay offset is 75 on both axes until a trigger moves it", () => {
  const cam = makeSim(emptyLevel([start(900, { kA35: "1" })])).triggers.camera;
  assert.deepEqual([cam.gameplayOffsetX, cam.gameplayOffsetY, cam.gameplayOffsetXRaw, cam.gameplayOffsetYRaw], [75, 75, false, false]);
});

test("Reset Camera on the start position keeps a warm-up's gameplay offset", () => {
  for (const kA35 of ["0", "1"]) {
    const cam = makeSim(emptyLevel([offset(300), start(900, { kA35 })])).triggers.camera;
    assert.deepEqual(
      [cam.gameplayOffsetX, cam.gameplayOffsetY, cam.gameplayOffsetXRaw, cam.gameplayOffsetYRaw],
      [120, 40, true, false],
      `kA35 = ${kA35}`,
    );
  }
});
