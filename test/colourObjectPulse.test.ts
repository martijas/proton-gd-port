// A colour object (+894) has one colour, on detail-kind art: a group pulse
// takes that colour as the detail one. Key 497 = 1 says it is not one.
// [gdp GameObject::isColorObject :172527-172536; setupCustomSprites
//  :614811-614812; colorForMode :173051-173063; key 497 objectFromVector
//  :184183-184186]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable, type PulseAction } from "../src/render/colors";
import { DrawList, isColourObject, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

function atlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 256, h: 128, frames: [{ n: "a.png", x: 0, y: 0, w: 120, h: 120 }] }],
    frames: { "a.png": [0, 0] },
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

/** As 211 is in the table: detail art on the main colour, the swap flag set. */
const COLOUR_OBJECT: ObjectRecord = {
  k: "decoration",
  hb: null,
  src: "table",
  p: { hb: "none", art: "manual", z: "none" },
  f: "a.png",
  bc: 1,
  ct: "D",
  sw: 1,
};
/** An ordinary one-colour block. */
const PLAIN: ObjectRecord = { k: "decoration", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: "a.png", bc: 1, ct: "B" };
const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };

function pulse(mainOnly: boolean, detailOnly: boolean): PulseAction {
  return {
    target: 7,
    fadeIn: 0,
    hold: 10,
    fadeOut: 0,
    elapsed: 0,
    value: 1,
    mode: 2,
    colour: { r: 255, g: 0, b: 0 },
    hsv: { h: 0, s: 1, v: 1, sChecked: false, vChecked: false },
    copyChannel: 0,
    mainOnly,
    detailOnly,
    animateHsv: false,
  };
}

function objectOf(key497?: string): LevelObject {
  return {
    index: 0,
    id: 211,
    x: 0,
    y: 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups: [7],
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: key497 === undefined ? { 1: "211", 2: "0", 3: "0" } : { 1: "211", 2: "0", 3: "0", 497: key497 },
    settings: null,
  };
}

/** Whether the object is drawn in the pulse's red. */
function pulsed(record: ObjectRecord, which: "main" | "detail" | "both", key497?: string): boolean {
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const level: Level = { header, objects: [objectOf(key497)], lengthUnits: 1000 };
  const list = DrawList.build(level, () => record, atlas(), table);
  table.addPulse(pulse(which === "main", which === "detail"), true, false);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  const bytes = new Uint8Array(list.visible(VIEW, live, 0).buffer);
  assert.equal(list.visibleCount, 1);
  return bytes[40] === 255 && bytes[41] === 0 && bytes[42] === 0;
}

test("a colour object keeps its colour under a Main Only pulse and takes a Detail Only one", () => {
  assert.equal(isColourObject(objectOf(), COLOUR_OBJECT), true);
  assert.equal(pulsed(COLOUR_OBJECT, "main"), false);
  assert.equal(pulsed(COLOUR_OBJECT, "detail"), true);
  assert.equal(pulsed(COLOUR_OBJECT, "both"), true);
});

test("key 497 = 1 makes its colour the main one again", () => {
  assert.equal(isColourObject(objectOf("1"), COLOUR_OBJECT), false);
  assert.equal(pulsed(COLOUR_OBJECT, "main", "1"), true);
  assert.equal(pulsed(COLOUR_OBJECT, "detail", "1"), false);
});

test("an ordinary object's colour is the main one", () => {
  assert.equal(pulsed(PLAIN, "main"), true);
  assert.equal(pulsed(PLAIN, "detail"), false);
});

test("key 497 = 2 makes a colour object of one with a channel of its own and no detail", () => {
  assert.equal(isColourObject(objectOf("2"), PLAIN), true);
  assert.equal(pulsed(PLAIN, "main", "2"), false);
  assert.equal(pulsed(PLAIN, "detail", "2"), true);
  // Not on the Object colour, and not with a detail colour.
  assert.equal(isColourObject(objectOf("2"), { ...PLAIN, bc: 1004 }), false);
  assert.equal(isColourObject(objectOf("2"), { ...PLAIN, dc: 2, ch: [{ f: "a.png", dx: 0, dy: 0, z: 1, ct: "D" }] }), false);
});

test("a later one-colour object is a colour object without the table's flag; pixel art is not", () => {
  // As 2708 and 2100 are in the table: one sprite on colour 1, nothing else.
  const later = (id: number): LevelObject => ({ ...objectOf(), id });
  assert.equal(isColourObject(later(2708), PLAIN), true);
  assert.equal(isColourObject(later(3801), PLAIN), true);
  assert.equal(isColourObject(later(2100), PLAIN), false, "pixel art (+1104)");
  assert.equal(isColourObject(later(3542), PLAIN), true, "the pixel art customSetup leaves +1104 off for");
  assert.equal(isColourObject({ ...later(2708), props: { 1: "2708", 497: "1" } }, PLAIN), false, "key 497 = 1 still wins");
});
