// A level's text is drawn in the face its settings name (kA18): bigFont for
// 0, else gjFontNN, held to 0 through 59. The attempt label is in it too.
// [gdp PlayLayer::prepareCreateObjectsFromSetup :102082-102083;
//  GameManager::loadFont :111381-111401; getFontFile :111421-111433;
//  PlayLayer::setupHasCompleted :106295-106298]

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { FontFile } from "../src/assets/miscTypes";
import { parseLevel } from "../src/level/decode";
import { levelFontName, textSprites } from "../src/render/text";
import { label, type ArtLookup } from "../src/ui/chrome";
import { builtPath } from "./helpers";

test("font 0 is bigFont, any other is gjFont and two digits, held to 0..59", () => {
  assert.equal(levelFontName(0), "bigFont");
  assert.equal(levelFontName(1), "gjFont01");
  assert.equal(levelFontName(19), "gjFont19");
  assert.equal(levelFontName(59), "gjFont59");
  assert.equal(levelFontName(60), "gjFont59");
  assert.equal(levelFontName(1000), "gjFont59");
  assert.equal(levelFontName(-3), "bigFont");
  assert.equal(levelFontName(Number.NaN), "bigFont");
});

test("the level's settings carry the font", () => {
  assert.equal(levelFontName(parseLevel("kA18,19,kA6,1;1,1,2,15,3,15;").header.font), "gjFont19");
  assert.equal(levelFontName(parseLevel("kA6,1;1,1,2,15,3,15;").header.font), "bigFont");
});

test("the shipped face lays the same text out to its own measure", () => {
  const file = JSON.parse(readFileSync(builtPath("assets/fonts/fonts.json"), "utf8")) as FontFile;
  const face = file.fonts[levelFontName(19)];
  assert.ok(face, "gjFont19 is shipped");
  const own = textSprites("Tower", face, file.pxPerUnit);
  const big = textSprites("Tower", file.fonts.bigFont, file.pxPerUnit);
  assert.equal(own.length, 5);
  assert.notDeepEqual(own.map((g) => g.hw), big.map((g) => g.hw));
});

test("a label asks for the level's face and is placed by its measure when it is loaded", () => {
  const loaded: ArtLookup = {
    quad: () => null,
    measure: () => ({ width: 100, height: 20 }),
    measureFace: (name) => (name === "gjFont19" ? { width: 60, height: 10 } : null),
  };
  const own = label(loaded, "Attempt 1", 200, 50, { face: "gjFont19" });
  assert.ok(own.kind === "text");
  assert.equal(own.face, "gjFont19");
  assert.deepEqual([own.x, own.y], [170, 45]);
  // Another face than the one loaded: the label's own font places it.
  const other = label(loaded, "Attempt 1", 200, 50, { face: "gjFont07" });
  assert.ok(other.kind === "text");
  assert.deepEqual([other.x, other.y], [150, 40]);
  // No face asked for: nothing about the label changes.
  const plain = label(loaded, "Attempt 1", 200, 50);
  assert.ok(plain.kind === "text");
  assert.equal("face" in plain, false);
  assert.deepEqual([plain.x, plain.y], [150, 40]);
});
