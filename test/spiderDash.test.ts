// The spider's gust: where the sprite goes for a jump, which frame it shows
// when, and what it writes for the batch. The numbers are the game's
// (render/spiderDash.ts cites them).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import { BLEND } from "../src/engine/gl/spriteBatch";
import { SPIDER_DASH_LIFE, SpiderDashes, spiderDashFrame, spiderDashPlace } from "../src/render/spiderDash";
import { projectPath } from "./helpers";

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a} vs ${b}`);

function shippedAtlas(): AtlasSet {
  const file = JSON.parse(readFileSync(projectPath("prebuilt/assets/atlas/hd.json"), "utf8")) as AtlasFile;
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

test("a jump up lays the gust halfway up, its thick end on the landing", () => {
  const p = spiderDashPlace({ x: 300, y: 105, x2: 300, y2: 285, reversed: false, lowDetail: false });
  near(p.x, 307.5, "7.5 ahead");
  near(p.y, 195, "halfway up");
  near(p.length, 180 + 30, "the jump plus 30");
  // 90° clockwise: the art's tail (its right) points down, back to the start.
  assert.equal(p.rotation, 90);
});

test("a jump down turns it the other way, and travelling left moves it left", () => {
  const p = spiderDashPlace({ x: 300, y: 285, x2: 300, y2: 105, reversed: true, lowDetail: false });
  near(p.x, 292.5, "7.5 the way it travels");
  near(p.y, 195, "halfway");
  assert.equal(p.rotation, -90);
});

test("sideways it lies along x, and the landing's 6 is left out in Low Detail Mode", () => {
  const right = spiderDashPlace({ x: 100, y: 50, x2: 220, y2: 50, reversed: false, lowDetail: false });
  near(right.length, 120 + 6 + 30, "the landing 6 further");
  near(right.x, 107.5 + (126 / 2), "halfway across");
  near(right.y, 50, "on the start's y");
  assert.equal(right.rotation, 180);
  const low = spiderDashPlace({ x: 100, y: 50, x2: 220, y2: 50, reversed: false, lowDetail: true });
  near(low.length, 150, "no 6");
  assert.equal(spiderDashPlace({ x: 220, y: 50, x2: 100, y2: 50, reversed: false, lowDetail: true }).rotation, 0);
});

test("eight frames at 0.04 s, then gone", () => {
  assert.equal(spiderDashFrame(0), 1);
  assert.equal(spiderDashFrame(0.039), 1);
  assert.equal(spiderDashFrame(0.04), 2);
  assert.equal(spiderDashFrame(0.3), 8);
  assert.equal(spiderDashFrame(SPIDER_DASH_LIFE), 0);
  assert.equal(spiderDashFrame(-0.01), 0);
});

test("the sprite is the shipped art, stretched along the jump, added in the given colour", () => {
  const atlas = shippedAtlas();
  const dashes = new SpiderDashes();
  dashes.add({ x: 300, y: 105, x2: 300, y2: 285, reversed: false, lowDetail: false }, 1, { r: 10, g: 200, b: 30 }, atlas);
  assert.equal(dashes.build(1, atlas), 1);
  const bytes = new Uint8Array(dashes.data.buffer);
  assert.deepEqual([...bytes.subarray(40, 44)], [10, 200, 30, 255]);
  assert.equal(bytes[46], BLEND.ADD_SPRITE);
  const first = atlas.frame("spiderDash_001.png");
  assert.ok(first);
  assert.equal(bytes[44], first.atlasIndex);
  // Turned 90° clockwise, the art's x axis runs down the screen: its whole
  // untrimmed width covers the jump plus 30.
  const d = dashes.data;
  near(d[0], 0, "no x across");
  assert.ok(d[1] < 0, "x axis points down");
  const fullWidth = (first.frame.sw ?? first.frame.w) / atlas.pxPerUnit;
  const halfAcross = Math.abs(d[1]) * (fullWidth / (first.frame.w / atlas.pxPerUnit));
  near(halfAcross * 2, 210, "stretched to the jump plus 30");
  // Halfway through it shows a later frame; after its life it is gone.
  assert.equal(dashes.build(1 + 0.15, atlas), 1);
  assert.equal(dashes.build(1 + SPIDER_DASH_LIFE, atlas), 0);
  assert.equal(dashes.size, 0);
});
