// The guide icons on orbs and portals stand upright whatever their object's
// rotation, and the blue orb's arrow turns over with player 1's gravity.
// [gdp GJBaseGameLayer::updateGuideArt :433081-433135; addGuideArt
//  :432887-433064]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, GUIDE_GRAVITY, GUIDE_NONE, GUIDE_UPRIGHT, guideKind, type LiveScene } from "../src/render/drawList";
import { ENTER } from "../src/render/enterEffects";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

const FRAMES = ["ring_02_001.png", "ring_02_extra_001.png", "portal_03_front_001.png", "portal_03_extra_001.png", "portal_03_extra_2_001.png", "portal_03_back_001.png"];
// 40 x 20 pixels at 4 a unit: half sizes 5 and 2.5, so a turn shows.
const atlasFile: AtlasFile = {
  version: 1,
  res: "uhd",
  pxPerUnit: 4,
  atlases: [{ name: "t", image: "t.png", w: 1024, h: 256, frames: FRAMES.map((n, k) => ({ n, x: k * 50, y: 0, w: 40, h: 20 })) }],
  frames: Object.fromEntries(FRAMES.map((n, k) => [n, [0, k]])),
};
const atlas = (): AtlasSet => new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);

const base: ObjectRecord = { k: "decoration", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: "a.png", ct: "B", ch: [] };
const orb: ObjectRecord = { ...base, k: "orb", f: "ring_02_001.png", ch: [{ f: "ring_02_extra_001.png", dx: 0, dy: 0, z: 0 }], zl: 3, zo: 12 };
const portal: ObjectRecord = {
  ...base,
  k: "portal",
  f: "portal_03_front_001.png",
  ch: [
    { f: "portal_03_extra_001.png", dx: 11, dy: 0, z: 0 },
    { f: "portal_03_extra_2_001.png", dx: 9, dy: 0, z: 0 },
  ],
  zl: 5,
  zo: 10,
};

function object(id: number, over: Partial<LevelObject> = {}): LevelObject {
  return {
    index: 0,
    id,
    x: 0,
    y: 0,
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
    props: { 1: String(id) },
    settings: null,
    ...over,
  };
}

const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
const table = ColorTable.resolve(makeHeader());

function live(extra: Record<string, unknown> = {}, flipped = false): LiveScene {
  const enter = { in: new Uint8Array(101).fill(ENTER.fade), out: new Uint8Array(101).fill(ENTER.fade) };
  return {
    colors: table,
    triggers: { hasMotion: false, groupAlphaOf: () => 1, visual: { enter }, ...extra } as unknown as TriggerRuntime,
    playerFlipped: () => flipped,
  };
}

/** Every drawn sprite's six floats: the x axis, the y axis and the centre. */
function sprites(o: LevelObject, record: ObjectRecord, scene: LiveScene): number[][] {
  const level: Level = { header: makeHeader(), objects: [o], lengthUnits: 1000 };
  const list = DrawList.build(level, () => record, atlas(), table, undefined, undefined, undefined, { orb: true, portal: true });
  const data = list.visible(VIEW, scene, 0);
  const out: number[][] = [];
  for (let i = 0; i < list.visibleCount; i++) out.push(Array.from(data.slice(i * 12, i * 12 + 6)));
  return out;
}

const near = (got: number[], want: number[], what: string, eps = 1e-3): void =>
  want.forEach((v, k) => assert.ok(Math.abs(got[k] - v) < eps, `${what} [${k}]: ${got[k]} vs ${v}`));

/** The sprite whose centre is nearest (x, y). */
function at(list: number[][], x: number, y: number): number[] {
  return [...list].sort((a, b) => Math.hypot(a[4] - x, a[5] - y) - Math.hypot(b[4] - x, b[5] - y))[0];
}

test("only an orb's icon and a portal's second icon are kept upright", () => {
  assert.equal(guideKind("orb", 1333, "ring_02_extra_001.png"), GUIDE_UPRIGHT);
  assert.equal(guideKind("orb", 84, "gravring_01_extra_001.png"), GUIDE_GRAVITY);
  assert.equal(guideKind("orb", 84, "gravring_01_001.png"), GUIDE_NONE);
  assert.equal(guideKind("portal", 12, "portal_03_extra_2_001.png"), GUIDE_UPRIGHT);
  assert.equal(guideKind("portal", 12, "portal_03_extra_001.png"), GUIDE_NONE, "the bubble turns with the portal");
  assert.equal(guideKind("decoration", 1, "x_extra_2_001.png"), GUIDE_NONE);
});

test("a turned orb's guide icon is drawn upright", () => {
  const plain = sprites(object(1333, { x: 40, y: 40 }), orb, live());
  assert.equal(plain.length, 2);
  for (const s of plain) near(s, [5, 0, 0, 2.5, 40, 40], "unturned");
  const turned = sprites(object(1333, { x: 40, y: 40, rotation: 90 }), orb, live());
  assert.equal(turned.length, 2);
  // The orb itself is a quarter turn clockwise; its icon is not.
  near(turned[0], [0, -5, 2.5, 0, 40, 40], "the orb");
  near(turned[1], [5, 0, 0, 2.5, 40, 40], "its icon");
});

test("a turned portal's second icon is upright where the turn puts it; the bubble turns", () => {
  const turned = sprites(object(12, { x: 100, y: 50, rotation: 90 }), portal, live());
  // (11, 0) and (9, 0) a quarter turn clockwise: straight down.
  const bubble = at(turned, 100, 39);
  const icon = at(turned, 100, 41);
  near(bubble, [0, -5, 2.5, 0, 100, 39], "the bubble");
  near(icon, [5, 0, 0, 2.5, 100, 41], "the icon");
});

test("the blue orb's arrow points the other way while player 1 is upside down", () => {
  const up = sprites(object(84, { x: 40, y: 40, rotation: 30 }), orb, live({}, false));
  near(up[1], [5, 0, 0, 2.5, 40, 40], "upright");
  const down = sprites(object(84, { x: 40, y: 40, rotation: 30 }), orb, live({}, true));
  near(down[1], [-5, 0, 0, -2.5, 40, 40], "a half turn");
  assert.notDeepEqual(down[0].slice(0, 4), down[1].slice(0, 4));
  // Any other orb's does not.
  const other = sprites(object(1333, { x: 40, y: 40, rotation: 30 }), orb, live({}, true));
  near(other[1], [5, 0, 0, 2.5, 40, 40], "another orb");
});

test("an icon stays upright as a Rotate trigger turns its object", () => {
  // The object carried a quarter turn clockwise about the origin.
  const carried = {
    hasMotion: true,
    objectTransform: (_o: number, m: Float64Array): boolean => {
      m.set([0, -1, 1, 0, 0, 0, 90, 1, 1]);
      return true;
    },
  };
  const turned = sprites(object(1333, { x: 40, y: 0 }), orb, live(carried));
  assert.equal(turned.length, 2);
  near(turned[0], [0, -5, 2.5, 0, 0, -40], "the orb goes round and turns");
  near(turned[1], [5, 0, 0, 2.5, 0, -40], "its icon goes round and stays upright");
});
