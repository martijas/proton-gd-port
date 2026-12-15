// A text object (914) with no string, an empty one or a single space draws
// "A"; its key 488 is extra space after every letter, in the game's
// high-quality font pixels (a quarter of a unit each); and a face baked at
// another resolution than the rest is measured by its own.
// [gdp TextGameObject::updateTextObject :184437-184438, :184465;
//  customObjectSetup :184527-184535; updateTextKerning :164173-164177;
//  CCLabelBMFont::createFontChars :816391, :816528]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { FontFile } from "../src/assets/miscTypes";
import type { ObjectsFile } from "../src/assets/objectTypes";
import type { LevelObject } from "../src/level/types";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { DrawList } from "../src/render/drawList";
import { KERNING_PX_PER_UNIT, labelSprites, levelFontName, textKerningOf, textOf, textSprites } from "../src/render/text";
import { facePxPerUnit } from "../src/ui/text";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, STANDING_Y } from "./levelKit";

const ASSETS = builtPath("assets");
const ASSETS_SKIP =
  existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) && existsSync(`${ASSETS}/fonts/fonts.json`)
    ? false
    : "run `npm run assets` first";

const object = (props: Record<string, string>): LevelObject => ({ props }) as unknown as LevelObject;
const fonts = (): FontFile => JSON.parse(readFileSync(`${ASSETS}/fonts/fonts.json`, "utf8")) as FontFile;

test("no string, an empty one and a single space all read A", () => {
  assert.equal(textOf(object({})), "A");
  assert.equal(textOf(object({ 31: "" })), "A");
  assert.equal(textOf(object({ 31: "IA==" })), "A", "a single space");
  assert.equal(textOf(object({ 31: "ICA=" })), "  ", "two spaces stay");
  assert.equal(textOf(object({ 31: "SG9sZA==" })), "Hold");
});

test("key 488 is read as atoi reads it", () => {
  assert.equal(textKerningOf(object({})), 0);
  assert.equal(textKerningOf(object({ 488: "10" })), 10);
  assert.equal(textKerningOf(object({ 488: "-3" })), -3);
  assert.equal(textKerningOf(object({ 488: "7.9" })), 7);
  assert.equal(textKerningOf(object({ 488: "x" })), 0);
});

test("each letter sits a quarter of a unit further on for each one of kerning", { skip: ASSETS_SKIP }, () => {
  const file = fonts();
  const big = file.fonts.bigFont;
  const px = facePxPerUnit(file, big);
  const plain = textSprites("AB", big, px);
  const spaced = textSprites("AB", big, px, 10);
  const step = 10 / KERNING_PX_PER_UNIT;
  assert.equal(step, 2.5);
  const gap = (g: typeof plain) => g[1].cx - g[0].cx;
  assert.ok(Math.abs(gap(spaced) - gap(plain) - step) < 1e-9, "B is 2.5 units further from A");
  // The label is wider by one step a letter and each letter sits one step
  // past the pen, so the first letter stays put and the rest move right.
  assert.ok(Math.abs(spaced[0].cx - plain[0].cx) < 1e-9);
  // Squeezed together with a negative one.
  assert.ok(gap(textSprites("AB", big, px, -8)) < gap(plain));
});

test("a face baked at half the resolution is as big, and spaced the same", { skip: ASSETS_SKIP }, () => {
  const file = fonts();
  const face = file.fonts[levelFontName(19)];
  assert.ok(face, "gjFont19 is shipped");
  assert.equal(facePxPerUnit(file, file.fonts.bigFont), 4);
  assert.equal(facePxPerUnit(file, face), 2, "its page is the hd one");
  // A capital is about as tall as bigFont's, not half of it.
  const tall = (f: typeof face) => textSprites("A", f, facePxPerUnit(file, f))[0].hh * 2;
  const ratio = tall(face) / tall(file.fonts.bigFont);
  assert.ok(ratio > 0.6 && ratio < 1.4, `ratio ${ratio}`);
  // The kerning is not doubled for it.
  const px = facePxPerUnit(file, face);
  const gap = (k: number) => {
    const g = textSprites("AB", face, px, k);
    return g[1].cx - g[0].cx;
  };
  assert.ok(Math.abs(gap(10) - gap(0) - 2.5) < 1e-9);
  const label = (k: number) => {
    const g = labelSprites("12", face, px, 0, k);
    return g[1].cx - g[0].cx;
  };
  assert.ok(Math.abs(label(10) - label(0) - 2.5) < 1e-9);
});

test("the draw list spaces a text object's letters by key 488, and draws an A for none", { skip: ASSETS_SKIP }, () => {
  const objects = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  const file = fonts();
  const levelFont = { font: file.fonts.bigFont, pxPerUnit: facePxPerUnit(file, file.fonts.bigFont), unit: 3 };
  const view = { x0: -200, y0: -200, x1: 600, y1: 600 };
  /** The x of every letter drawn for one text object at x 150. */
  const letters = (props: Record<number, string>): number[] => {
    const level = emptyLevel([{ id: 914, x: 150, y: 200, props }]);
    const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
    const render = (id: number) => objects.objects[String(id)];
    const xs = (list: DrawList): number[] => {
      const data = list.visible(view, null, 0);
      const out: number[] = [];
      for (let i = 0; i < list.visibleCount; i++) out.push(data[i * INSTANCE_FLOATS + 4]);
      return out;
    };
    const bare = xs(DrawList.build(sim.level, render, atlas, sim.triggers.colors));
    const all = xs(DrawList.build(sim.level, render, atlas, sim.triggers.colors, undefined, undefined, levelFont));
    for (const x of bare) all.splice(all.indexOf(x), 1);
    return all.sort((a, b) => a - b);
  };
  const plain = letters({ 31: "QUI=" });
  const spaced = letters({ 31: "QUI=", 488: "10" });
  assert.equal(plain.length, 2);
  assert.equal(spaced.length, 2);
  assert.ok(Math.abs(spaced[1] - spaced[0] - (plain[1] - plain[0]) - 2.5) < 1e-4);
  assert.deepEqual(letters({}), letters({ 31: "QQ==" }), "no string draws an A");
  assert.equal(letters({}).length, 1);
});
