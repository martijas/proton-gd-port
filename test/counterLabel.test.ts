// The Item Counter (1615) draws a number that follows an item, a timer or one
// of the level's own values, where the port drew the editor's button.
// [gdp GJBaseGameLayer::updateQueuedLabels, gd-ida-decomp.cpp:429556-429587;
//  LabelGameObject::updateLabelIfDirty :311202-311216, customObjectSetup
//  :310923-310970, setupCustomSprites :311178-311186; addObjectCounter
//  :446026-446060; updateCounters :458962-458984; updateTimerLabels
//  :458586-458640; updatePlatformerTime :446144-446184; updateSpecialLabels
//  :446203-446267; GameToolbox::pointsToString :46129-46180]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { Font, FontChar } from "../src/assets/miscTypes";
import type { ObjectRecord, ObjectsFile } from "../src/assets/objectTypes";
import type { Level } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { DrawList } from "../src/render/drawList";
import { LABEL_GLYPHS, labelSprites } from "../src/render/text";
import { pointsToString } from "../src/triggers/runtime";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, makeHeader, type Placed, simOn, STANDING_Y, stepN } from "./levelKit";

const COUNTER = 1615;
const counter = (props: Record<number, string>, x = 90): Placed => ({ id: COUNTER, x, y: 200, props });
const pickup = (item: number, by: number, x = 0): Placed => ({ id: 1817, x, y: 300, props: { 80: String(item), 77: String(by) } });

function withGroups(extra: Placed[], groups: Record<number, number[]>, header = makeHeader()): { level: Level; first: number } {
  const level = emptyLevel(extra, header);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return { level, first };
}

test("a counter reads its item, from 0, and no more than 999999999", () => {
  const { level, first } = withGroups([counter({ 80: "4" }), counter({ 80: "5" }), pickup(4, 12, 30), pickup(5, 2000000000, 31), pickup(4, -20, 150)], {});
  const sim = simOn(level);
  assert.equal(sim.triggers.labelText(first), "0");
  assert.equal(sim.triggers.labelText(0), null, "a block is no label");
  stepN(sim, NO_INPUT, 30);
  assert.equal(sim.triggers.labelText(first), "12");
  assert.equal(sim.triggers.itemCount(5), 2000000000);
  assert.equal(sim.triggers.labelText(first + 1), "999999999");
  stepN(sim, NO_INPUT, 100);
  assert.equal(sim.triggers.labelText(first), "-8", "below zero as it is");
});

test("a time counter reads its timer as seconds and hundredths, or whole seconds", () => {
  // Timer 1 counts up from 0; timer 2 starts at -1.5 and is not running.
  const { level, first } = withGroups(
    [
      counter({ 80: "1", 466: "1" }),
      counter({ 80: "1", 466: "1", 389: "1" }),
      counter({ 80: "2", 466: "1" }),
      counter({ 80: "2", 466: "1", 389: "1" }),
      counter({ 80: "1" }),
      { id: 3614, x: 0, y: 300, props: { 80: "1", 470: "1" } },
      { id: 3614, x: 1, y: 300, props: { 80: "2", 467: "-1.5", 470: "1", 471: "1" } },
    ],
    {},
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 300);
  const t = sim.triggers.timerValue(1);
  assert.ok(t > 1.2 && t < 1.26, `timer 1 is running (${t})`);
  const hundredths = Math.round((t - 1) * 100);
  assert.equal(sim.triggers.labelText(first), `1.${hundredths}`);
  assert.equal(sim.triggers.labelText(first + 1), "1");
  assert.equal(sim.triggers.timerValue(2), -1.5);
  assert.equal(sim.triggers.labelText(first + 2), "-1.50");
  assert.equal(sim.triggers.labelText(first + 3), "1", "whole seconds carry no sign");
  assert.equal(sim.triggers.labelText(first + 4), "0", "an item counter with the same id reads the item");
});

test("the special counters follow the time, the points and the attempt in a platformer only", () => {
  const extra = [counter({ 390: "-1" }), counter({ 390: "-1", 389: "1" }), counter({ 390: "-2" }), counter({ 390: "-3" }), { id: 3619, x: 0, y: 300, props: { 479: "1234567", 478: "3" } }];
  const classic = makeSim(emptyLevel(extra), undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" }, attempt: 7 });
  stepN(classic, NO_INPUT, 300);
  const c = classic.level.objects.length - extra.length;
  assert.deepEqual([0, 1, 2, 3].map((k) => classic.triggers.labelText(c + k)), ["0", "0", "0", "0"]);

  const plat = makeSim(emptyLevel(extra, makeHeader({ platformer: true })), undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" }, attempt: 7 });
  stepN(plat, NO_INPUT, 300);
  const ms = Math.trunc(plat.triggers.levelTime * 1000);
  assert.ok(ms > 1200 && ms < 1300, `about a second and a quarter (${ms})`);
  const hundredths = Math.trunc((ms % 1000) / 10);
  assert.equal(plat.triggers.labelText(c), `1.${hundredths}`);
  assert.equal(plat.triggers.labelText(c + 1), "1");
  assert.equal(plat.triggers.labelText(c + 2), "1,234,567");
  assert.equal(plat.triggers.labelText(c + 3), "7");
});

test("points take a comma every three digits past 999", () => {
  assert.deepEqual([0, 999, -999, 1000, -1000, 123456, 2147483647, -2147483648].map(pointsToString), [
    "0",
    "999",
    "-999",
    "1,000",
    "-1,000",
    "123,456",
    "2,147,483,647",
    "-2,147,483,648",
  ]);
});

test("Stop and Pause lock a counter on what it shows; Resume lets it go", () => {
  // Item 4 gets 1 at x 0 and 10 more at x 90. A Pause on group 9 at x 45
  // locks the first counter; the Resume at x 150 unlocks it. The second
  // counter is locked by its control id, with a Stop.
  const stop = (x: number, target: number, mode: string, byControl = false): Placed => ({
    id: 1616,
    x,
    y: 300,
    props: byControl ? { 51: String(target), 580: mode, 535: "1" } : { 51: String(target), 580: mode },
  });
  const { level, first } = withGroups(
    [counter({ 80: "4" }), counter({ 80: "4", 534: "77" }), counter({ 80: "4" }), pickup(4, 1, 0), stop(45, 9, "1"), stop(46, 77, "0", true), pickup(4, 10, 90), stop(150, 9, "2")],
    { 0: [9] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(4), 11);
  assert.deepEqual([0, 1, 2].map((k) => sim.triggers.labelText(first + k)), ["1", "1", "11"]);
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 60);
  // The change made while it was paused never reached it, and nothing has
  // written it since. [gdp LabelGameObject::queueUpdateLabel :311038-311048]
  assert.deepEqual([0, 1, 2].map((k) => sim.triggers.labelText(first + k)), ["1", "1", "11"], "resumed, it waits for the next change; the stopped one stays");
  sim.restore(snap);
  assert.deepEqual([0, 1, 2].map((k) => sim.triggers.labelText(first + k)), ["1", "1", "11"], "a snapshot keeps the locks");
});

test("a Pickup that divides by nothing still writes the counter", () => {
  // Item 4 gets 1, the counter is paused, 10 more come, it is resumed still
  // reading 1; then a Pickup dividing by 0 changes nothing and writes it.
  // [gdp GJBaseGameLayer::addPickupTrigger :459074-459086]
  const stop = (x: number, mode: string): Placed => ({ id: 1616, x, y: 300, props: { 51: "9", 580: mode } });
  const divide: Placed = { id: 1817, x: 200, y: 300, props: { 80: "4", 88: "2", 449: "0" } };
  const { level, first } = withGroups([counter({ 80: "4" }), pickup(4, 1, 0), stop(45, "1"), pickup(4, 10, 90), stop(150, "2"), divide], { 0: [9] });
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 120);
  assert.equal(sim.triggers.labelText(first), "1");
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(4), 11);
  assert.equal(sim.triggers.labelText(first), "11");
});

// --- drawing --------------------------------------------------------------------

/** A face of digits 10 px wide and 20 tall on a 4 px grid, each advancing 12. */
function digitFont(): Font {
  const chars: Record<number, FontChar> = {};
  [..."0123456789-.,"].forEach((ch, i) => {
    chars[ch.charCodeAt(0)] = { x: i * 16, y: 0, w: 10, h: 20, xo: 1, yo: 2, xa: 12 };
  });
  return { face: "test", size: 20, lineHeight: 24, base: 20, scaleW: 256, scaleH: 32, image: "", chars };
}

test("a label is one line about the object, placed by its alignment and spread by its kerning", () => {
  const font = digitFont();
  const xs = (align: number, kerning = 0) => labelSprites("123", font, 4, align, kerning).map((g) => g.cx - g.hw);
  // Each digit is 2.5 wide and advances 3, with 0.25 before it: 9 across.
  assert.deepEqual(xs(0), [-4.25, -1.25, 1.75], "centred");
  assert.deepEqual(xs(1), [0.25, 3.25, 6.25], "its left edge on the object");
  assert.deepEqual(xs(2), [-8.75, -5.75, -2.75], "its right edge on the object");
  // Key 488 = 4 px is one unit before every letter, the first too.
  assert.deepEqual(xs(1, 4), [1.25, 5.25, 9.25]);
  const g = labelSprites("7", font, 4)[0];
  assert.equal(g.cy, 0, "on the middle of its line");
  // A last letter wider than its advance widens the label by the difference.
  // [gdp CCLabelBMFont::createFontChars :816549-816553]
  const wideFont = digitFont();
  for (const char of Object.values(wideFont.chars)) char.w = 16;
  const wx = (align: number) => labelSprites("123", wideFont, 4, align).map((g) => g.cx - g.hw);
  assert.deepEqual(wx(1), [0.25, 3.25, 6.25], "the left edge stays");
  assert.deepEqual(wx(2), [-9.75, -6.75, -3.75], "the right edge is the last letter's");
  assert.deepEqual(wx(0), [-4.75, -1.75, 1.25]);
});

const ASSETS = builtPath("assets");
const ASSETS_SKIP = existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) ? false : "run `npm run assets` first";

test("the object table makes 1615 a counter with no art of its own", { skip: ASSETS_SKIP }, () => {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const record = file.objects[String(COUNTER)];
  assert.equal(record.cnt, true);
  assert.equal(record.f, undefined);
});

test("the draw list writes a counter's number, and again when it changes", { skip: ASSETS_SKIP }, () => {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  const render = (id: number): ObjectRecord | undefined => file.objects[String(id)];
  const { level, first } = withGroups([counter({ 80: "4" }), pickup(4, 1234, 60)], {});
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const levelFont = { font: digitFont(), pxPerUnit: 4, unit: 3 };
  const list = DrawList.build(sim.level, render, atlas, sim.triggers.colors, undefined, undefined, levelFont);
  const live = { colors: sim.triggers.colors, triggers: sim.triggers };
  const view = { x0: -200, y0: -200, x1: 400, y1: 400 };

  assert.equal(list.labelTexts().get(first), "0", "as it is made");
  assert.equal(list.labelGlyphs(first), 1);
  const plain = DrawList.build(sim.level, (id) => (id === COUNTER ? undefined : file.objects[String(id)]), atlas, sim.triggers.colors);
  plain.visible(view, live, 0);
  list.visible(view, live, 0);
  assert.equal(list.visibleCount - plain.visibleCount, LABEL_GLYPHS, "its letters' sprites are in the draw");

  stepN(sim, NO_INPUT, 40);
  list.visible(view, live, 0);
  assert.equal(list.labelTexts().get(first), "1234");
  assert.equal(list.labelGlyphs(first), 4);

  // Without a face there is nothing to write with, and nothing is drawn.
  const bare = DrawList.build(sim.level, render, atlas, sim.triggers.colors);
  assert.equal(bare.labelTexts().size, 0);
  assert.equal(bare.stats.skippedNoFont, 1);
});
