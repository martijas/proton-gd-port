// The draw list's shortcuts change nothing that is drawn: a sprite that would
// change no pixel is not handed over; a cluster of moving objects off screen
// keeps the blend state settle would give each of them, without working it
// out again while no channel's blending has changed; and groupPose inside a
// transform batch answers as it does outside one.
// [GameObject::shouldBlendColor :166462-166495; PlayLayer::updateVisibility
//  :95946-95958 (addMainSpriteToParent, addColorSpriteToParent);
//  GJBaseGameLayer::processRotationActions :439948-440032,
//  processTransformActions :440265-440490]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord, ObjectsFile } from "../src/assets/objectTypes";
import { BLEND, INSTANCE_BYTES } from "../src/engine/gl/spriteBatch";
import type { ColorChannel, Level, LevelObject } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, makeHeader, STANDING_Y } from "./levelKit";

const atlasFile: AtlasFile = {
  version: 1,
  res: "uhd",
  pxPerUnit: 4,
  atlases: [{ name: "t", image: "t.png", w: 256, h: 128, frames: [{ n: "a.png", x: 0, y: 0, w: 120, h: 120 }] }],
  frames: { "a.png": [0, 0] },
};
const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);
const VIEW = { x0: -1000, y0: -1000, x1: 3000, y1: 1000 };

/** One sprite on channel `bc`, at the record's own opacity. */
const record = (bc: number, a?: number): ObjectRecord => ({
  k: "decoration",
  hb: null,
  src: "table",
  p: { hb: "none", art: "manual", z: "none" },
  f: "a.png",
  bc,
  ct: "B",
  a,
  ch: [],
});

const object = (index: number, id: number, x: number): LevelObject => ({
  index,
  id,
  x,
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
});

const channel = (id: number, over: Partial<ColorChannel>): ColorChannel => ({
  id,
  r: 255,
  g: 255,
  b: 255,
  opacity: 1,
  blending: false,
  copyId: 0,
  copyHsv: null,
  copyOpacity: false,
  playerColor: 0,
  ...over,
});

/** The xs drawn, lowest first (the batches that add are drawn in their own order), and each one's opacity and blend bytes. */
function drawnAt(list: DrawList, live: LiveScene | null): { xs: number[]; opacity: number[]; blend: number[] } {
  const data = list.visible(VIEW, live, 0);
  const bytes = new Uint8Array(data.buffer);
  const sprites: [number, number, number][] = [];
  for (let i = 0; i < list.visibleCount; i++) {
    sprites.push([Math.round(data[i * 12 + 4]), bytes[i * INSTANCE_BYTES + 43], bytes[i * INSTANCE_BYTES + 46]]);
  }
  sprites.sort((p, q) => p[0] - q[0]);
  return { xs: sprites.map((p) => p[0]), opacity: sprites.map((p) => p[1]), blend: sprites.map((p) => p[2]) };
}

test("a sprite whose opacity rounds to nothing is not handed over, under either blend", () => {
  // 0.001 × 255 rounds to 0, 0.002 × 255 to 1. A zero opacity byte makes the
  // shader write (0, 0, 0, 0), which changes nothing it is blended onto.
  const records = new Map<number, ObjectRecord>([
    [1, record(5, 0.001)],
    [2, record(5, 0.002)],
    [3, record(6, 0.001)],
    [4, record(6, 0.002)],
    [5, record(5)],
  ]);
  const header = makeHeader();
  header.colors.set(6, channel(6, { blending: true }));
  const level: Level = { header, objects: [1, 2, 3, 4, 5].map((id, i) => object(i, id, i * 100)), lengthUnits: 1000 };
  const table = ColorTable.resolve(header);
  const list = DrawList.build(level, (id) => records.get(id), atlas, table);
  const still = drawnAt(list, null);
  assert.deepEqual(still.xs, [100, 300, 400]);
  assert.deepEqual(still.opacity, [1, 1, 255]);
  assert.deepEqual(still.blend, [BLEND.NORMAL, BLEND.ADD_SPRITE, BLEND.NORMAL]);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  assert.deepEqual(drawnAt(list, live), still, "the same with a level in play");
  // Nothing drawn is ever at no opacity.
  list.skipBlackAdditive = true;
  assert.deepEqual(drawnAt(list, live), still, "none of them is black");
});

test("an additive sprite tinted black is left out only when the scene says nothing reads the alpha it leaves", () => {
  // Black × art adds (0, 0, 0). In a partial screen-effect band its coverage
  // still goes into the band's alpha, so the scene asks for it then.
  const records = new Map<number, ObjectRecord>([
    [1, record(5)], // black, adds
    [2, record(6)], // black, covers
    [3, record(7)], // white, adds
    [4, record(8)], // nearly black, adds
  ]);
  const header = makeHeader();
  header.colors.set(5, channel(5, { r: 0, g: 0, b: 0, blending: true }));
  header.colors.set(6, channel(6, { r: 0, g: 0, b: 0 }));
  header.colors.set(7, channel(7, { blending: true }));
  header.colors.set(8, channel(8, { r: 0, g: 1, b: 0, blending: true }));
  const level: Level = { header, objects: [1, 2, 3, 4].map((id, i) => object(i, id, i * 100)), lengthUnits: 1000 };
  const table = ColorTable.resolve(header);
  const list = DrawList.build(level, (id) => records.get(id), atlas, table);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  assert.equal(list.skipBlackAdditive, false, "off until the scene sets it");
  assert.deepEqual(drawnAt(list, live).xs, [0, 100, 200, 300]);
  assert.deepEqual(drawnAt(list, live).blend, [BLEND.ADD_SPRITE, BLEND.NORMAL, BLEND.ADD_SPRITE, BLEND.ADD_SPRITE]);
  list.skipBlackAdditive = true;
  assert.deepEqual(drawnAt(list, live).xs, [100, 200, 300], "only the black one that adds goes");
  assert.deepEqual(drawnAt(list, null).xs, [100, 200, 300], "and without a level in play");
  // A colour trigger turns its blending off: black now covers, and is drawn.
  table.startFade({ channel: 5, r: 0, g: 0, b: 0, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false });
  table.process();
  assert.deepEqual(drawnAt(list, live).xs, [0, 100, 200, 300]);
  list.skipBlackAdditive = false;
  assert.deepEqual(drawnAt(list, live).xs, [0, 100, 200, 300]);
});

const ASSETS = builtPath("assets");
const ASSETS_SKIP = existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) ? false : "run `npm run assets` first";

function shipped(): { atlas: AtlasSet; render: (id: number) => ObjectRecord | undefined } {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const real = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  return { atlas: real, render: (id) => file.objects[String(id)] };
}

test("moving objects off screen keep the batch their channel's blending puts them in, through every change of it", { skip: ASSETS_SKIP }, () => {
  // Two blocks a Move trigger can carry, on channels a Colour trigger can
  // switch the blending of: each is in a cluster of the dynamic run. One
  // list never has them on screen and the other always does, where settle
  // works their state out each gather; the two must agree after every one.
  const { atlas: real, render } = shipped();
  const far = 100000;
  const level = emptyLevel([
    { id: 1, x: 3000, y: 300 },
    { id: 1, x: 3090, y: 300 },
    { id: 1, x: 3180, y: 300 },
    { id: 901, x: far, y: 600, props: { 51: "5", 28: "10", 10: "1" } },
    { id: 901, x: far, y: 660, props: { 51: "6", 28: "10", 10: "1" } },
    { id: 899, x: far, y: 720, props: { 23: "5", 17: "1", 10: "0" } },
    { id: 899, x: far, y: 780, props: { 23: "7", 17: "1", 10: "0" } },
  ]);
  const [a, b, c] = [level.objects.length - 7, level.objects.length - 6, level.objects.length - 5];
  level.objects[a].groups = [5];
  level.objects[a].baseColor = 5;
  level.objects[b].groups = [6];
  level.objects[b].baseColor = 7;
  // In the first one's cluster, on a channel nothing switches.
  level.objects[c].groups = [5];
  level.objects[c].baseColor = 9;
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const colors = sim.triggers.colors;
  const make = (): DrawList => DrawList.build(level, render, real, colors, sim.triggers.index.movingGroups, undefined, null, undefined, sim.triggers.index.carriedObjects);
  const away = make();
  const near = make();
  const live: LiveScene = { colors, triggers: sim.triggers };
  // Above everything the level holds.
  const awayView = { x0: 0, y0: 5000, x1: 500, y1: 5320 };
  const nearView = { x0: 2800, y0: 100, x1: 3400, y1: 500 };
  const blend = (id: number, blending: boolean): void => {
    colors.startFade({ channel: id, r: 255, g: 255, b: 255, duration: 0, opacity: 1, blending, copyId: 0, copyHsv: null, copyOpacity: false });
    colors.process();
  };
  const seen: string[] = [];
  const gather = (what: string, awayLive: LiveScene | null = live): void => {
    away.visible(awayView, awayLive, 0);
    assert.equal(away.visibleCount, 0, `${what}: nothing of them is on the far list's screen`);
    if (awayLive === null) return;
    near.visible(nearView, live, 0);
    for (const o of [a, b, c]) {
      assert.deepEqual(away.mainNode(o, colors), near.mainNode(o, colors), `${what}: object ${o}`);
    }
    seen.push(`${near.mainNode(a, colors)?.z},${near.mainNode(b, colors)?.z}`);
  };
  gather("at the start");
  gather("again, nothing changed");
  blend(5, true);
  gather("channel 5 adds");
  gather("again");
  blend(7, true);
  gather("channel 7 adds too");
  blend(5, false);
  gather("channel 5 covers again");
  // A gather with no level in play settles every object at the state the
  // level starts in; the next one in play has to put them back.
  blend(5, true);
  gather("channel 5 adds once more");
  gather("no level in play", null);
  gather("in play again");
  for (let i = 0; i < 8; i++) sim.step(NO_INPUT);
  blend(7, false);
  gather("after some steps, channel 7 covers");
  // The test means something only if the batch really moves with the blending.
  assert.equal(new Set(seen).size, 4, `four different pairs of batches (${[...new Set(seen)].join(" | ")})`);
});

test("groupPose inside a transform batch is groupPose outside one, on every batch", { skip: ASSETS_SKIP }, () => {
  // A Scale and a Rotate with no centre: each object is scaled and turned
  // where it stands, by the groups it lists, in the order it lists them.
  const level = emptyLevel([
    { id: 1, x: 600, y: 300 },
    { id: 1, x: 690, y: 300 },
    { id: 1, x: 780, y: 300 },
    { id: 1, x: 870, y: 300 },
    { id: 1, x: 960, y: 300 },
    { id: 2067, x: 20, y: 600, props: { 51: "5", 150: "4", 151: "3", 10: "0.5" } },
    { id: 1346, x: 20, y: 660, props: { 51: "6", 68: "90", 10: "0.5" } },
  ]);
  const first = level.objects.length - 7;
  const lists = [[5], [6], [5, 6], [6, 5], []];
  lists.forEach((groups, k) => (level.objects[first + k].groups = groups));
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const rt = sim.triggers;
  const plain = new Float64Array(3);
  const batched = new Float64Array(3);
  const posed = new Set<string>();
  const check = (): void => {
    for (let o = 0; o < level.objects.length; o++) {
      const moved = rt.groupPose(o, plain);
      rt.beginTransformBatch();
      try {
        // Twice: the first asks, the second copies what the first kept.
        for (const pass of ["asked", "kept"]) {
          batched.fill(7);
          assert.equal(rt.groupPose(o, batched), moved, `object ${o} ${pass} at tick ${sim.tick}`);
          assert.deepEqual([...batched], [...plain], `object ${o} ${pass} at tick ${sim.tick}`);
        }
      } finally {
        rt.endTransformBatch();
      }
      if (moved && o >= first) posed.add(`${o - first}:${[...plain].map((v) => v.toFixed(3)).join(",")}`);
    }
  };
  check();
  for (let i = 0; i < 150; i++) {
    sim.step(NO_INPUT);
    if (i % 10 === 0) check();
  }
  check();
  assert.equal(rt.groupPose(first, plain), true);
  assert.ok(Math.abs(plain[1] - 4) < 1e-9 && Math.abs(plain[2] - 3) < 1e-9, `the Scale trigger ran to its end (${plain[1]}, ${plain[2]})`);
  assert.equal(rt.groupPose(first + 4, plain), false, "an object in no group has no pose");
  // What was kept on one batch is not what the next one answers with.
  assert.ok(posed.size > 20, `the pose moved from check to check (${posed.size} different answers)`);
});
