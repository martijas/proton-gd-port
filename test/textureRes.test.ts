// Which sprite sheets the game loads (schema.pickTextureRes): the player's
// own choice, or for Auto the full-size sheets, and half-size ones once
// Performance Mode is on. Every row of the rule, the 1366x768 laptop it was
// written for, and the two things that lower it afterwards: a session that
// lost its graphics context, and a graphics card that cannot hold a sheet.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSettings, pickTextureRes, TEXTURE_LOOSE_SCALE, TEXTURE_QUALITIES, TEXTURE_SHEET_MAX, type TextureEnv, type TextureQuality } from "../src/save/schema";
import { VIEW_UNITS_HIGH, VIEW_UNITS_WIDE } from "../src/ui/viewport";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function env(pxWidth: number, pxHeight: number, over: Partial<TextureEnv> = {}): TextureEnv {
  return { pxWidth, pxHeight, maxTextureSize: 16384, stepDown: 0, ...over };
}

function pick(textureQuality: TextureQuality, performanceMode: boolean, e: TextureEnv) {
  return pickTextureRes({ textureQuality, performanceMode }, e);
}

const LAPTOP = env(1366, 768);

test("Low, Medium and High are the player's own choice, mode on or off", () => {
  for (const mode of [false, true]) {
    for (const e of [LAPTOP, env(3840, 2160), env(320, 200)]) {
      assert.equal(pick("low", mode, e), "sd");
      assert.equal(pick("medium", mode, e), "hd");
      assert.equal(pick("high", mode, e), "uhd");
    }
  }
});

test("Auto with the mode off is the full-size sheets on every screen", () => {
  for (const e of [LAPTOP, env(3840, 2160), env(1920, 1080), env(640, 360), env(320, 200), env(0, 0)]) {
    assert.equal(pick("auto", false, e), "uhd");
  }
  // A new save is exactly this case.
  assert.equal(pickTextureRes(defaultSettings(), LAPTOP), "uhd");
});

test("Auto with the mode on is half size, on the 1366x768 laptop and on larger screens", () => {
  assert.equal(pick("auto", true, LAPTOP), "hd");
  assert.equal(pick("auto", true, env(1920, 1080)), "hd");
  assert.equal(pick("auto", true, env(3840, 2160)), "hd");
  assert.equal(pickTextureRes({ ...defaultSettings(), performanceMode: true }, LAPTOP), "hd");
});

test("Auto with the mode on is quarter size where the picture has a pixel a unit or less", () => {
  // 320 units high at three quarters of the size: 426 pixels is exactly one a unit.
  assert.equal(pick("auto", true, env(800, 426)), "sd");
  assert.equal(pick("auto", true, env(800, 427)), "hd");
  assert.equal(pick("auto", true, env(568, 320)), "sd");
  // A screen narrower than 3:2 shows 480 units across, so its width decides.
  assert.equal(pick("auto", true, env(640, 1136)), "sd");
  assert.equal(pick("auto", true, env(641, 1136)), "hd");
  assert.equal(pick("auto", true, env(720, 1280)), "hd");
  // A size that could not be read is not a small screen.
  assert.equal(pick("auto", true, env(0, 0)), "hd");
  assert.equal(pick("auto", true, env(Number.NaN, Number.NaN)), "hd");
});

test("the rule's 320 and 480 are the view's own units", () => {
  assert.equal(VIEW_UNITS_HIGH, 320);
  assert.equal(VIEW_UNITS_WIDE, 480);
});

test("a step down lowers whatever was chosen, and stops at the smallest", () => {
  assert.equal(pick("auto", false, env(1366, 768, { stepDown: 1 })), "hd");
  assert.equal(pick("auto", false, env(1366, 768, { stepDown: 2 })), "sd");
  assert.equal(pick("auto", false, env(1366, 768, { stepDown: 9 })), "sd");
  assert.equal(pick("auto", true, env(1366, 768, { stepDown: 1 })), "sd");
  assert.equal(pick("high", false, env(1366, 768, { stepDown: 1 })), "hd");
  assert.equal(pick("medium", true, env(1366, 768, { stepDown: 1 })), "sd");
  assert.equal(pick("low", false, env(1366, 768, { stepDown: 1 })), "sd");
  // Nonsense is no step at all.
  assert.equal(pick("high", false, env(1366, 768, { stepDown: -3 })), "uhd");
  assert.equal(pick("high", false, env(1366, 768, { stepDown: Number.NaN })), "uhd");
  assert.equal(pick("high", false, env(1366, 768, { stepDown: 1.9 })), "hd");
});

test("no set is chosen whose largest sheet the graphics card cannot hold", () => {
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 4096 })), "uhd");
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 4095 })), "hd");
  assert.equal(pick("auto", false, env(1366, 768, { maxTextureSize: 2048 })), "hd");
  assert.equal(pick("auto", true, env(1366, 768, { maxTextureSize: 2048 })), "hd");
  assert.equal(pick("auto", true, env(1366, 768, { maxTextureSize: 2047 })), "sd");
  assert.equal(pick("medium", false, env(1366, 768, { maxTextureSize: 1024 })), "sd");
  // There is nothing under the smallest set.
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 512 })), "sd");
  // A limit that could not be read (a lost context answers 0) holds nothing back.
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 0 })), "uhd");
  // After a step down, not instead of it.
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 2048, stepDown: 1 })), "hd");
  assert.equal(pick("high", false, env(1366, 768, { maxTextureSize: 1024, stepDown: 1 })), "sd");
});

test("each set's sheets fit the size the rule holds it to", () => {
  for (const res of ["sd", "hd", "uhd"] as const) {
    const file = JSON.parse(readFileSync(join("prebuilt", "assets", "atlas", `${res}.json`), "utf8")) as { pxPerUnit: number; atlases: { name: string; w: number; h: number }[] };
    for (const sheet of file.atlases) {
      assert.ok(Math.max(sheet.w, sheet.h) <= TEXTURE_SHEET_MAX[res], `${res} ${sheet.name} is ${sheet.w}x${sheet.h}`);
    }
    // The art that exists at full size only is decoded to the set's own density.
    assert.equal(TEXTURE_LOOSE_SCALE[res], file.pxPerUnit / 4);
  }
});

test("every quality the arrows step through has a set", () => {
  for (const q of TEXTURE_QUALITIES) {
    for (const mode of [false, true]) assert.ok(["sd", "hd", "uhd"].includes(pick(q, mode, LAPTOP)));
  }
});
