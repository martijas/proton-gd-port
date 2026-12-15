// An object's groups pulse it in ascending group id, each group once,
// whatever order the level string names them in.
// [gdp PlayLayer::optimizeColorGroups :96556-96595; GameObject::
//  addToColorGroup :169721-169745; GameObject::groupColor :172908-172918]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable, type PulseAction } from "../src/render/colors";
import { colourGroups } from "../src/render/colourGroups";
import { DrawList, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

test("the colour groups are the object's groups, lowest first, each once", () => {
  assert.deepEqual([...colourGroups({ groups: [9, 3] })], [3, 9]);
  assert.deepEqual([...colourGroups({ groups: [9, 3, 9, 3, 1] })], [1, 3, 9]);
  assert.deepEqual([...colourGroups({ groups: [5, 0, 10000, 2] })], [2, 5], "only 1 to 9999");
  assert.deepEqual([...colourGroups({ groups: [] })], []);
  assert.deepEqual([...colourGroups({ groups: [4] })], [4]);
});

test("the object's own list is left as the level gave it, and a change to it is seen", () => {
  const groups = [9, 3];
  assert.deepEqual([...colourGroups({ groups })], [3, 9]);
  assert.deepEqual(groups, [9, 3]);
  groups.push(1);
  assert.deepEqual([...colourGroups({ groups })], [1, 3, 9]);
});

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

const RECORD: ObjectRecord = {
  k: "decoration",
  hb: null,
  src: "table",
  p: { hb: "none", art: "manual", z: "none" },
  f: "a.png",
  bc: 5,
  dc: 1,
  ct: "B",
  ch: [],
};
const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };

function pulse(target: number, r: number, g: number, b: number): PulseAction {
  return {
    target,
    fadeIn: 0,
    hold: 10,
    fadeOut: 0,
    elapsed: 0,
    value: 1,
    mode: 2,
    colour: { r, g, b },
    hsv: { h: 0, s: 1, v: 1, sChecked: false, vChecked: false },
    copyChannel: 0,
    mainOnly: false,
    detailOnly: false,
    animateHsv: false,
  };
}

/** The colour the one object is drawn in while groups 3 and 9 both pulse. */
function drawn(groups: number[]): number[] {
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const object: LevelObject = {
    index: 0,
    id: 1,
    x: 0,
    y: 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups,
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: "1", 2: "0", 3: "0" },
    settings: null,
  };
  const level: Level = { header, objects: [object], lengthUnits: 1000 };
  const list = DrawList.build(level, () => RECORD, atlas(), table);
  table.addPulse(pulse(9, 255, 0, 0), true, false);
  table.addPulse(pulse(3, 0, 0, 255), true, false);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  const bytes = new Uint8Array(list.visible(VIEW, live, 0).buffer);
  assert.equal(list.visibleCount, 1);
  return [bytes[40], bytes[41], bytes[42]];
}

test("two groups pulsing at once: the higher group's colour is the one left, in either order of key 57", () => {
  assert.deepEqual(drawn([3, 9]), [255, 0, 0]);
  assert.deepEqual(drawn([9, 3]), [255, 0, 0], "group 9 is applied after group 3");
});
