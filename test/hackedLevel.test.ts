// The guard against a level built to choke the game: too many objects in one
// section and the level is left as it loads.
// [gdp GJBaseGameLayer::shouldExitHackedLevel :417770-417815; addToSection
//  :444742-444810; PlayLayer::addObject :89890-89900; PlayLayer::
//  setupHasCompleted :106492-106496]

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

import { shouldExitHackedLevel } from "../src/physics/constants";
import { buildLevel, makeHeader, type Placed } from "./levelKit";
import { LEVELS_DIR, loadOfficialLevel } from "./helpers";

function many(n: number, p: Placed): Placed[] {
  return Array.from({ length: n }, () => ({ ...p }));
}

test("more than 8000 objects in one section leave the level, 8000 do not", () => {
  assert.equal(shouldExitHackedLevel(buildLevel(many(8000, { id: 1, x: 50, y: 15 }))), false);
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 1, x: 50, y: 15 }))), true);
});

test("objects at or left of 0 count in the first section", () => {
  const level = buildLevel([...many(4000, { id: 1, x: -500, y: 15 }), ...many(4001, { id: 1, x: 99, y: 15 })]);
  assert.equal(shouldExitHackedLevel(level), true);
});

test("the limit falls to 4000 when the empty sections outnumber the full ones by more than 0.9", () => {
  const rows = makeHeader({ ySections: true });
  // Rows 0 and 5 hold objects in column 0, so rows 1-4 are empty: 4 empty to 2 full.
  const sparse = buildLevel([...many(4001, { id: 1, x: 50, y: 15 }), { id: 1, x: 50, y: 500 - 90 + 10 }], rows);
  assert.equal(shouldExitHackedLevel(sparse), true);
  // Without rows everything is in row 0: no empty section, the limit is 8000.
  const flat = buildLevel([...many(4001, { id: 1, x: 50, y: 15 }), { id: 1, x: 50, y: 500 - 90 + 10 }]);
  assert.equal(shouldExitHackedLevel(flat), false);
  // A column that holds nothing is not counted as empty.
  const gap = buildLevel([...many(4001, { id: 1, x: 50, y: 15 }), { id: 1, x: 950, y: 15 }]);
  assert.equal(shouldExitHackedLevel(gap), false);
});

test("triggers count only when set to touch; UI triggers never; the 2063 checkpoint always", () => {
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 901, x: 50, y: 15 }))), false);
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 901, x: 50, y: 15, props: { 11: "1" } }))), true);
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 3613, x: 50, y: 15, props: { 11: "1" } }))), false);
  // Key 11 is read as a number: any non-zero value sets touch. [gdp EffectGameObject::customObjectSetup :298671-298676]
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 901, x: 50, y: 15, props: { 11: "2" } }))), true);
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 901, x: 50, y: 15, props: { 11: "0" } }))), false);
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 2063, x: 50, y: 15 }))), true);
  // A speed portal is a touch modifier by itself.
  assert.equal(shouldExitHackedLevel(buildLevel(many(8001, { id: 200, x: 50, y: 15 }))), true);
});

test("no official level is turned away", async () => {
  for (const file of readdirSync(LEVELS_DIR).filter((f) => f.endsWith(".txt"))) {
    const id = Number(file.slice(0, -4));
    if (!Number.isFinite(id)) continue;
    assert.equal(shouldExitHackedLevel(await loadOfficialLevel(id)), false, file);
  }
});
