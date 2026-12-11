// A spider jump's flash and pop: the player white, blending back to its own
// colours, and the spider springing from 0.4 back to 1. The numbers are the
// game's (render/playerFlash.ts cites them).

import { test } from "node:test";
import assert from "node:assert/strict";
import { elasticOut } from "../src/engine/math";
import {
  SPIDER_FLASH_HOLD,
  SPIDER_FLASH_SECONDS,
  SPIDER_POP_FROM,
  SPIDER_POP_PERIOD,
  SPIDER_POP_SECONDS,
  SpiderJumpLooks,
  flashProgress,
  multipliedColour,
  spiderFlashColour,
  spiderPopScale,
} from "../src/render/playerFlash";

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a} vs ${b}`);
const asFloat = (bits: number) => new DataView(new Uint32Array([bits]).buffer).getFloat32(0, true);

test("the constants are the decompile's floats", () => {
  // flashPlayer(this, 1050253722, 1028443341, …) [gdp :145879, :156479, :156963]
  assert.equal(SPIDER_FLASH_SECONDS, asFloat(1050253722));
  assert.equal(SPIDER_FLASH_HOLD, asFloat(1028443341));
  near(SPIDER_FLASH_SECONDS, 0.3, "0.3");
  near(SPIDER_FLASH_HOLD, 0.05, "0.05");
  // setScale(1053609165), CCScaleTo(0x3EE66666, 1), CCEaseElasticOut(…, 0x3EB33333) [:145881-145883]
  assert.equal(SPIDER_POP_FROM, asFloat(1053609165));
  assert.equal(SPIDER_POP_SECONDS, asFloat(0x3ee66666));
  assert.equal(SPIDER_POP_PERIOD, asFloat(0x3eb33333));
  near(SPIDER_POP_FROM, 0.4, "0.4");
  near(SPIDER_POP_SECONDS, 0.45, "0.45");
  near(SPIDER_POP_PERIOD, 0.35, "0.35");
});

test("the player holds white for 0.05 s, then comes back evenly over 0.3 s", () => {
  // PlayerObject::update: elapsed ≤ 0 leaves the flash's colour; past the length the own colours return. [:160952-160993]
  assert.equal(flashProgress(0, SPIDER_FLASH_SECONDS, SPIDER_FLASH_HOLD), 0);
  assert.equal(flashProgress(0.05, SPIDER_FLASH_SECONDS, SPIDER_FLASH_HOLD), 0);
  near(flashProgress(0.2, SPIDER_FLASH_SECONDS, SPIDER_FLASH_HOLD), 0.5, "halfway");
  assert.equal(flashProgress(0.36, SPIDER_FLASH_SECONDS, SPIDER_FLASH_HOLD), 1);
  const own = { r: 0, g: 125, b: 255 };
  assert.deepEqual(spiderFlashColour(own, 0), { r: 255, g: 255, b: 255 });
  assert.deepEqual(spiderFlashColour(own, 0.04), { r: 255, g: 255, b: 255 });
  assert.deepEqual(spiderFlashColour(own, 1), own);
});

test("multipliedColorValue moves each channel and cuts it to a whole number", () => {
  // [GameToolbox::multipliedColorValue :43177-43217]
  const white = { r: 255, g: 255, b: 255 };
  assert.deepEqual(multipliedColour(white, { r: 0, g: 100, b: 254 }, 0.5), { r: 127, g: 177, b: 254 });
  assert.deepEqual(multipliedColour(white, { r: 0, g: 0, b: 0 }, 0), white);
  assert.deepEqual(multipliedColour(white, { r: 1, g: 2, b: 3 }, 1), { r: 1, g: 2, b: 3 });
});

test("the spider pops from 0.4, overshoots, and rests at 1 after 0.45 s", () => {
  assert.equal(spiderPopScale(0), SPIDER_POP_FROM);
  assert.equal(spiderPopScale(SPIDER_POP_SECONDS), 1);
  assert.equal(spiderPopScale(2), 1);
  const mid = 0.1;
  near(spiderPopScale(mid), 0.4 + 0.6 * elasticOut(mid / 0.45, 0.35), "the elastic curve");
  // CCEaseElasticOut overshoots 1 on its way to rest.
  let most = 0;
  for (let t = 0; t < SPIDER_POP_SECONDS; t += 0.005) most = Math.max(most, spiderPopScale(t));
  assert.ok(most > 1.05, `overshoots: ${most}`);
});

test("each player keeps its own jump, a new jump restarts it, and a reset clears it", () => {
  const looks = new SpiderJumpLooks();
  const p1 = { r: 0, g: 255, b: 119 };
  const p2 = { r: 0, g: 187, b: 255 };
  assert.deepEqual(looks.look(1, p1, p2, 0), { p1, p2, spiderScale: 1 });

  looks.add(2, 1);
  assert.equal(looks.active(1, 1), false);
  assert.equal(looks.active(2, 1), true);
  const at = looks.look(2, p2, p1, 1);
  assert.deepEqual(at.p1, { r: 255, g: 255, b: 255 });
  assert.deepEqual(at.p2, { r: 255, g: 255, b: 255 });
  assert.equal(at.spiderScale, SPIDER_POP_FROM);
  // Past the pop and the flash, the player is as it was.
  assert.equal(looks.active(2, 1.5), false);
  assert.deepEqual(looks.look(2, p2, p1, 1.5), { p1: p2, p2: p1, spiderScale: 1 });

  // A second jump mid-pop starts over. [stopActionByTag(10) :145880]
  looks.add(2, 1.2);
  assert.equal(looks.look(2, p2, p1, 1.2).spiderScale, SPIDER_POP_FROM);

  looks.clear();
  assert.equal(looks.active(2, 1.2), false);
});
