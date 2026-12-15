// A pickup item bobs: 3 units down and back, 0.6 s each way, eased. Its
// sprites move; the small coin and an item with key 463 hold still.
// [gdp GJBaseGameLayer::init :462069-462083; PlayLayer::updateVisibility
//  :95991-95995; EffectGameObject::updateInteractiveHover :310158-310192]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, hoverY, itemHovers, type LiveScene } from "../src/render/drawList";
import { GAME_OBJECT_TYPES } from "../src/physics/gameObjectTypes";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

const near = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-5, `${what}: expected ${b}, got ${a}`);

function item(id: number, more: Partial<LevelObject> = {}, props: Record<number, string> = {}): LevelObject {
  return {
    index: 0,
    id,
    x: 100,
    y: 50,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups: [],
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: String(id), 2: "100", 3: "50", ...props },
    settings: null,
    ...more,
  };
}

test("the bob eases down 3 units in 0.6 s and back in 0.6 s, for ever", () => {
  near(hoverY(0), 0, "the start");
  near(hoverY(0.6), -3, "the foot");
  near(hoverY(0.3), -1.5, "half way down");
  // Ease in-out at rate 1.5: a quarter of the time is 0.5 * 0.5^1.5 of the way.
  near(hoverY(0.15), -3 * 0.5 * 0.5 ** 1.5, "a quarter of the way down in time");
  near(hoverY(0.45), -3 * (1 - 0.5 * 0.5 ** 1.5), "three quarters");
  near(hoverY(0.9), -1.5, "half way back");
  near(hoverY(0.75), -3 + 3 * 0.5 * 0.5 ** 1.5, "a quarter of the way back in time");
  near(hoverY(1.2 + 0.6), -3, "the second time round");
  near(hoverY(12), 0, "a whole number of rounds");
});

test("every item of the game's item type bobs but the small coin, and key 463 stops one", () => {
  for (const id of [1275, 1587, 1589, 1598, 3601, 4401, 4539]) {
    assert.equal(GAME_OBJECT_TYPES.get(id)?.t, 30, `${id} is an item`);
    assert.equal(itemHovers(item(id)), true, `${id} bobs`);
  }
  assert.equal(itemHovers(item(1614)), false, "the small coin");
  assert.equal(itemHovers(item(142)), false, "a coin");
  assert.equal(itemHovers(item(36)), false, "an orb");
  assert.equal(itemHovers(item(1275, {}, { 463: "1" })), false, "key 463");
  assert.equal(itemHovers(item(1275, {}, { 463: "0" })), true, "key 463 at 0");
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

const RECORD = { k: "collectible", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: "a.png", bc: 1, ct: "B" } as unknown as ObjectRecord;
const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };

function drawnAt(object: LevelObject, seconds: number): [number, number] {
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const level: Level = { header, objects: [object], lengthUnits: 1000 };
  const list = DrawList.build(level, () => RECORD, atlas(), table);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  const data = list.visible(VIEW, live, seconds);
  assert.equal(list.visibleCount, 1);
  return [data[4], data[5]];
}

test("a key is drawn lower as it bobs, and an orb is not", () => {
  const [x0, y0] = drawnAt(item(1275), 0);
  const [x1, y1] = drawnAt(item(1275), 0.6);
  near(x1 - x0, 0, "x");
  near(y1 - y0, -3, "3 units down at the foot");
  const [, y2] = drawnAt(item(1275), 0.3);
  near(y2 - y0, -1.5, "half way");
  const [, o0] = drawnAt(item(36), 0);
  const [, o1] = drawnAt(item(36), 0.6);
  near(o1 - o0, 0, "an orb holds still");
  const [, s0] = drawnAt(item(1275, {}, { 463: "1" }), 0);
  const [, s1] = drawnAt(item(1275, {}, { 463: "1" }), 0.6);
  near(s1 - s0, 0, "key 463 holds it still");
});

test("the bob is along the item's own up: turned, scaled and flipped with it", () => {
  // A quarter turn clockwise: the item's up points right, so down is left.
  const [a0, b0] = drawnAt(item(1275, { rotation: 90 }), 0);
  const [a1, b1] = drawnAt(item(1275, { rotation: 90 }), 0.6);
  near(a1 - a0, -3, "turned: x");
  near(b1 - b0, 0, "turned: y");
  const [, c0] = drawnAt(item(1275, { scaleX: 2, scaleY: 2 }), 0);
  const [, c1] = drawnAt(item(1275, { scaleX: 2, scaleY: 2 }), 0.6);
  near(c1 - c0, -6, "at twice the size");
  const [, d0] = drawnAt(item(1275, { flipY: true }), 0);
  const [, d1] = drawnAt(item(1275, { flipY: true }), 0.6);
  near(d1 - d0, 3, "upside down it bobs up");
});
