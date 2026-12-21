// The 2.209 frames packed onto the interface page: they come in at hd, carry
// their sheet's trim offset, and the older pieces are left as they were.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FRAMES, UiArt } from "../src/ui/art";
import type { UiArtFile } from "../src/assets/miscTypes";
import { builtPath } from "./helpers";

const ASSETS = builtPath("assets");
const SKIP = existsSync(join(ASSETS, "ui.json")) ? false : "run `npm run assets` first";

function page(): UiArtFile {
  return JSON.parse(readFileSync(join(ASSETS, "ui.json"), "utf8")) as UiArtFile;
}

test("2.209's additions are on the page at uhd, like the rest of the interface", { skip: SKIP }, () => {
  const images = page().images;
  for (const key of ["news", "sideDeath", "dtrackGraph", "deathSkull", "padLB", "secretLock4", "squareDark"] as const) {
    const art = images[FRAMES[key]];
    assert.ok(art, `${key} is not on the interface page`);
    assert.equal(art.pxPerUnit, 4, `${key} is uhd`);
  }
});

test("a trimmed 2.209 frame keeps its trim offset and older pieces have none", { skip: SKIP }, () => {
  const images = page().images;
  // GJ_GameSheet04-uhd: spriteOffset {7,-7} at 4 px per unit.
  assert.equal(images["GJ_newsBtn_001.png"].offsetX, 1.75);
  assert.equal(images["GJ_newsBtn_001.png"].offsetY, -1.75);
  // SecretSheet-uhd: the shackle sits 160 px below its box's centre.
  assert.equal(images["GJ_secretLock2_2_001.png"].offsetY, -40);
  // The logo was laid out without its offset; it stays that way.
  assert.equal(images["GJ_logo_001.png"].offsetX, undefined);
});

test("the interface quad carries a packed frame's trim offset", { skip: SKIP }, () => {
  const file = page();
  const atlas = { frame: () => null, pxPerUnit: 4 };
  const Ctor = UiArt as unknown as new (a: unknown, p: UiArtFile, f: unknown) => UiArt;
  const art = new Ctor(atlas, file, { fonts: {}, pxPerUnit: 4 });
  const news = art.quad(FRAMES.news);
  assert.ok(news);
  assert.equal(news.offsetX, 1.75);
  assert.equal(news.offsetY, -1.75);
  assert.equal(news.w, 311 / 4);
  const square = art.quad(FRAMES.panel);
  assert.ok(square);
  assert.equal(square.offsetX, undefined);
});
