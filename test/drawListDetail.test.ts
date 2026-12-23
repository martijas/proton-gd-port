// Performance Mode's draw list (DrawDetail): with highDetail off it leaves out
// the decoration a level flags high detail (key 103), and nothing else; with
// glow off only the invisible objects (the game's own list), orbs, pads,
// portals and pickups keep their glow; with softGlow off the gradient objects
// are left out on the frames they add, unless one rests on a hazard, solid or
// slope that shows nothing of its own.
// [objectFromVector :183875-183891 (key 103 → +1087); GameObject::addGlow
//  :165828-165831]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord, ObjectsFile } from "../src/assets/objectTypes";
import type { ColorChannel, Level, LevelObject } from "../src/level/types";
import { OBJECT_KEY, objectFlag } from "../src/level/decode";
import type { ObjectKind } from "../src/physics/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, SOFT_GLOW_IDS, type DrawDetail, type LiveScene } from "../src/render/drawList";
import { BLEND, INSTANCE_BYTES } from "../src/engine/gl/spriteBatch";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { buildTriggerIndex } from "../src/triggers/spec";
import { builtPath, LEVELS_DIR, loadBotLevel } from "./helpers";
import { makeHeader } from "./levelKit";

const FRAMES = ["thing_001.png", "thing_glow_001.png"];
const atlasFile: AtlasFile = {
  version: 1,
  res: "uhd",
  pxPerUnit: 4,
  atlases: [{ name: "t", image: "t.png", w: 1024, h: 256, frames: FRAMES.map((n, k) => ({ n, x: k * 50, y: 0, w: 40, h: 40 })) }],
  frames: Object.fromEntries(FRAMES.map((n, k) => [n, [0, k]])),
};
const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);

/** One art frame and one glow, of the given kind. */
const recordOf = (k: ObjectKind): ObjectRecord => ({
  k,
  hb: null,
  src: "table",
  p: { hb: "none", art: "manual", z: "none" },
  ct: "B",
  f: "thing_001.png",
  g: "thing_glow_001.png",
});

/** Made-up ids, one per kind, so the render lookup can tell them apart. */
const RECORDS = new Map<number, ObjectRecord>([
  [9001, recordOf("decoration")],
  [9002, recordOf("hazard")],
  [9003, recordOf("solid")],
  [9004, recordOf("orb")],
  // An invisible spike: the game keeps its glow in low detail (+928).
  [205, recordOf("hazard")],
]);

const objectAt = (index: number, id: number, x: number, flagged: boolean): LevelObject => ({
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
  props: flagged ? { 1: String(id), 103: "1" } : { 1: String(id) },
  settings: null,
});

/** By x: a flagged decoration, a flagged hazard, a flagged solid, an orb and a plain decoration. */
const PLACED: [number, number, boolean][] = [
  [9001, 0, true],
  [9002, 100, true],
  [9003, 200, true],
  [9004, 300, false],
  [9001, 400, false],
];

function build(
  detail?: DrawDetail,
  omit = false,
  placed: [number, number, boolean][] = PLACED,
): { list: DrawList; byX: Map<number, number> } {
  const level: Level = {
    header: makeHeader(),
    objects: placed.map(([id, x, flagged], i) => objectAt(i, id, x, flagged)),
    lengthUnits: 1000,
  };
  const render = (id: number) => RECORDS.get(id);
  const table = ColorTable.resolve(makeHeader());
  const list = omit
    ? DrawList.build(level, render, atlas, table)
    : DrawList.build(level, render, atlas, table, undefined, undefined, undefined, undefined, undefined, undefined, detail);
  const data = list.visible({ x0: -1000, y0: -1000, x1: 1000, y1: 1000 }, null, 0);
  const byX = new Map<number, number>();
  for (let i = 0; i < list.visibleCount; i++) {
    // aXform (four floats), then aPos.
    const x = Math.round(data[i * 12 + 4]);
    byX.set(x, (byX.get(x) ?? 0) + 1);
  }
  return { list, byX };
}

const sorted = (m: Map<number, number>): [number, number][] => [...m].sort((a, b) => a[0] - b[0]);

test("by default every object draws with its art and its glow", () => {
  const { list, byX } = build();
  assert.deepEqual(sorted(byX), [[0, 2], [100, 2], [200, 2], [300, 2], [400, 2]]);
  assert.equal(list.stats.lowDetailHidden, 0);
  assert.equal(list.stats.objects, 5);
});

test("leaving the argument out is the same as full detail", () => {
  const full = build({ highDetail: true, glow: true });
  const omitted = build(undefined, true);
  assert.deepEqual(sorted(full.byX), sorted(omitted.byX));
  assert.deepEqual(full.list.stats, omitted.list.stats);
});

test("highDetail off leaves out only the flagged decoration", () => {
  const { list, byX } = build({ highDetail: false, glow: true });
  // The flagged hazard and solid still draw; so do the orb and the plain decoration.
  assert.deepEqual(sorted(byX), [[100, 2], [200, 2], [300, 2], [400, 2]]);
  assert.equal(list.stats.lowDetailHidden, 1);
  assert.equal(list.stats.objects, 4);
  assert.equal(list.stats.hidden, 0);
});

test("glow off drops the glow on blocks, hazards and decoration, and the orb keeps its own", () => {
  const { list, byX } = build({ highDetail: true, glow: false });
  assert.deepEqual(sorted(byX), [[0, 1], [100, 1], [200, 1], [300, 2], [400, 1]]);
  assert.equal(list.stats.lowDetailHidden, 0);
});

test("glow off keeps the glow of an invisible hazard, which is most of what shows of it", () => {
  const { byX } = build({ highDetail: true, glow: false }, false, [
    [205, 0, false],
    [9002, 100, false],
  ]);
  assert.deepEqual(sorted(byX), [[0, 2], [100, 1]]);
});

test("both off together", () => {
  const { byX } = build({ highDetail: false, glow: false });
  assert.deepEqual(sorted(byX), [[100, 1], [200, 1], [300, 2], [400, 1]]);
});

// --- soft glow ---------------------------------------------------------------

/** The channel the gradients below follow. */
const LIGHT = 5;
/** One sprite and no glow, on channel LIGHT. */
const lightRecord = (k: ObjectKind): ObjectRecord => ({ ...recordOf(k), g: undefined, bc: LIGHT });
const SOFT_RECORDS = new Map<number, ObjectRecord>([
  ...RECORDS,
  // A gradient object, and another decoration on the same channel.
  [503, lightRecord("decoration")],
  [9005, lightRecord("decoration")],
  // A solid with no art at all.
  [9006, { ...recordOf("solid"), f: undefined, g: undefined, hb: { type: "box", w: 30, h: 30, ox: 0, oy: 0 } }],
]);

interface SoftPlaced {
  id: number;
  x: number;
  props?: Record<number, string>;
  rotation?: number;
  scaleX?: number;
}

function softList(detail: DrawDetail | undefined, placed: SoftPlaced[], blending: boolean) {
  const header = makeHeader();
  const channel: ColorChannel = { id: LIGHT, r: 255, g: 255, b: 255, opacity: 1, blending, copyId: 0, copyHsv: null, copyOpacity: false, playerColor: 0 };
  header.colors.set(LIGHT, channel);
  const level: Level = {
    header,
    objects: placed.map((p, i) => ({
      ...objectAt(i, p.id, p.x, false),
      rotation: p.rotation ?? 0,
      scaleX: p.scaleX ?? 1,
      props: { 1: String(p.id), ...p.props },
    })),
    lengthUnits: 1000,
  };
  const table = ColorTable.resolve(header);
  const list = DrawList.build(level, (id) => SOFT_RECORDS.get(id), atlas, table, undefined, undefined, undefined, undefined, undefined, undefined, detail);
  /** How many sprites are drawn at each x, and the blend byte of the last of them. */
  const drawn = (live: LiveScene | null = null): { byX: [number, number][]; blend: Map<number, number> } => {
    const data = list.visible({ x0: -1000, y0: -1000, x1: 3000, y1: 1000 }, live, 0);
    const bytes = new Uint8Array(data.buffer);
    const byX = new Map<number, number>();
    const blend = new Map<number, number>();
    for (let i = 0; i < list.visibleCount; i++) {
      const x = Math.round(data[i * 12 + 4]);
      byX.set(x, (byX.get(x) ?? 0) + 1);
      blend.set(x, bytes[i * INSTANCE_BYTES + 46]);
    }
    return { byX: sorted(byX), blend };
  };
  return { list, table, drawn };
}

const SOFT_OFF: DrawDetail = { highDetail: true, glow: true, softGlow: false };

test("the gradient objects are the 17 whose own frame is a gradient", { skip: existsSync(builtPath("assets/objects.json")) ? false : "run `npm run assets` first" }, () => {
  const objects = (JSON.parse(readFileSync(builtPath("assets/objects.json"), "utf8")) as ObjectsFile).objects;
  const found = Object.entries(objects)
    .filter(([, r]) => r.f?.startsWith("d_gradient"))
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
  assert.deepEqual(found, [...SOFT_GLOW_IDS].sort((a, b) => a - b));
  assert.equal(found.length, 17);
  // No hitbox, no glow and no children: one sprite that nothing collides with.
  for (const id of found) {
    const r = objects[String(id)];
    assert.equal(r.k, "decoration", `${id}`);
    assert.equal(r.hb, null, `${id}`);
    assert.equal(r.g, undefined, `${id}`);
    assert.equal(r.ch?.length ?? 0, 0, `${id}`);
  }
});

test("softGlow off leaves out a gradient that adds, and nothing else that adds", () => {
  const placed: SoftPlaced[] = [{ id: 503, x: 0 }, { id: 9005, x: 100 }, { id: 9002, x: 200 }, { id: 9004, x: 300 }];
  const full = softList({ highDetail: true, glow: true }, placed, true);
  const at = full.drawn();
  assert.deepEqual(at.byX, [[0, 1], [100, 1], [200, 2], [300, 2]]);
  assert.equal(at.blend.get(0), BLEND.ADD_SPRITE, "the gradient adds");
  assert.equal(at.blend.get(100), BLEND.ADD_SPRITE, "so does the other decoration on its channel");
  assert.equal(full.list.stats.softGlowHidden, 0);

  const off = softList(SOFT_OFF, placed, true);
  assert.deepEqual(off.drawn().byX, [[100, 1], [200, 2], [300, 2]]);
  assert.equal(off.list.stats.softGlowHidden, 1);
  // It is built as ever: only the gather leaves it out.
  assert.equal(off.list.stats.objects, full.list.stats.objects);
  assert.equal(off.list.stats.sprites, full.list.stats.sprites);
  assert.equal(off.list.stats.slots, full.list.stats.slots);
});

test("softGlow off keeps a gradient that covers", () => {
  const placed: SoftPlaced[] = [{ id: 503, x: 0 }, { id: 9005, x: 100 }];
  const off = softList(SOFT_OFF, placed, false);
  const at = off.drawn();
  assert.deepEqual(at.byX, [[0, 1], [100, 1]]);
  assert.equal(at.blend.get(0), BLEND.NORMAL);
});

test("softGlow on, or left out, changes nothing", () => {
  const placed: SoftPlaced[] = [{ id: 503, x: 0 }, { id: 205, x: 0 }, { id: 503, x: 300 }, { id: 9005, x: 400 }];
  const none = softList(undefined, placed, true);
  const absent = softList({ highDetail: true, glow: true }, placed, true);
  const on = softList({ highDetail: true, glow: true, softGlow: true }, placed, true);
  assert.deepEqual(none.drawn().byX, [[0, 3], [300, 1], [400, 1]]);
  assert.deepEqual(absent.drawn().byX, none.drawn().byX);
  assert.deepEqual(on.drawn().byX, none.drawn().byX);
  assert.deepEqual(absent.list.stats, none.list.stats);
  assert.deepEqual(on.list.stats, none.list.stats);
});

test("a colour trigger switching the blending is followed frame by frame", () => {
  // The channel's blending is read live, so the gradient goes and comes back
  // with it. [GameObject::shouldBlendColor :166462-166495]
  const { table, drawn } = softList(SOFT_OFF, [{ id: 503, x: 0 }, { id: 9005, x: 100 }], true);
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  const blend = (blending: boolean): void => {
    table.startFade({ channel: LIGHT, r: 255, g: 255, b: 255, duration: 0, opacity: 1, blending, copyId: 0, copyHsv: null, copyOpacity: false });
    table.process();
  };
  assert.deepEqual(drawn(live).byX, [[100, 1]], "adding: left out");
  blend(false);
  assert.deepEqual(drawn(live).byX, [[0, 1], [100, 1]], "covering: drawn");
  blend(true);
  assert.deepEqual(drawn(live).byX, [[100, 1]], "adding again");
});

test("a gradient resting on a hazard, solid or slope that shows nothing of its own is kept", () => {
  const hide = { 135: "1" };
  const { list, drawn } = softList(
    SOFT_OFF,
    [
      // On an invisible spike (the game's own list).
      { id: 503, x: 0 },
      { id: 205, x: 0 },
      // On a hazard hidden by key 135, which draws nothing and still kills.
      { id: 503, x: 300 },
      { id: 9002, x: 300, props: hide },
      // On a solid with no art.
      { id: 503, x: 600 },
      { id: 9006, x: 600 },
      // Half a block from one: within the margin.
      { id: 503, x: 925 },
      { id: 9006, x: 900 },
      // On a hazard that shows itself, and on hidden decoration: neither keeps it.
      { id: 503, x: 1200 },
      { id: 9002, x: 1200 },
      { id: 503, x: 1500 },
      { id: 9001, x: 1500, props: hide },
      // Three blocks from the hidden hazard at 1800.
      { id: 503, x: 1890 },
      { id: 9002, x: 1800, props: hide },
      // Stretched and turned to reach it from as far.
      { id: 503, x: 2190, scaleX: 16, rotation: 45 },
      { id: 9002, x: 2100, props: hide },
    ],
    true,
  );
  assert.deepEqual(drawn().byX, [
    [0, 3],
    [300, 1],
    [600, 1],
    [925, 1],
    [1200, 2],
    [2190, 1],
  ]);
  assert.equal(list.stats.softGlowHidden, 3);
  assert.equal(list.stats.hidden, 4);
});

test("a gradient resting on an orb the level hides is kept too", () => {
  // What is pressed, passed through or picked up is guarded as what kills
  // or carries is: a level hides the game's orb to draw one of its own.
  const hide = { 135: "1" };
  const { list, drawn } = softList(
    SOFT_OFF,
    [
      { id: 503, x: 0 },
      { id: 9004, x: 0, props: hide },
      // An orb that shows itself keeps nothing.
      { id: 503, x: 300 },
      { id: 9004, x: 300 },
    ],
    true,
  );
  assert.deepEqual(drawn().byX, [
    [0, 1],
    [300, 2],
  ]);
  assert.equal(list.stats.softGlowHidden, 1);
  assert.equal(list.stats.hidden, 1);
});

const OBJECTS = builtPath("assets/objects.json");
const ATLAS = builtPath("assets/atlas/hd.json");
const GRIEF = 149992717;
const SKIP = existsSync(OBJECTS) && existsSync(ATLAS) ? false : "run `npm run assets` first";

test("on GRIEF, only flagged decoration is left out, and every flagged object of another kind still draws", { skip: SKIP }, async () => {
  const objects = (JSON.parse(readFileSync(OBJECTS, "utf8")) as ObjectsFile).objects;
  const render = (id: number) => objects[String(id)];
  const real = new (AtlasSet as unknown as new (f: unknown) => AtlasSet)(JSON.parse(readFileSync(ATLAS, "utf8")));
  const level = await loadBotLevel(GRIEF);
  const index = buildTriggerIndex(level, (id) => render(id)?.k === "trigger");
  let flaggedDecoration = 0;
  let flaggedOther = 0;
  for (const o of level.objects) {
    const r = render(o.id);
    if (!r || r.k === "trigger" || !objectFlag(o, OBJECT_KEY.highDetail)) continue;
    if (objectFlag(o, OBJECT_KEY.hide)) continue;
    if (r.k === "decoration") flaggedDecoration++;
    else flaggedOther++;
  }
  const make = (detail: DrawDetail) =>
    DrawList.build(level, render, real, ColorTable.resolve(level.header), index.movingGroups, undefined, null, { orb: false, portal: true }, index.carriedObjects, undefined, detail);
  const full = make({ highDetail: true, glow: true }).stats;
  const low = make({ highDetail: false, glow: true }).stats;
  assert.ok(flaggedDecoration > 40_000, `GRIEF flags its decoration (${flaggedDecoration})`);
  assert.ok(flaggedOther > 5_000, `and hazards, slopes and solids too (${flaggedOther})`);
  assert.equal(full.lowDetailHidden, 0);
  assert.equal(low.lowDetailHidden, flaggedDecoration);
  // Exactly the flagged decoration goes; every other object is still built.
  assert.equal(low.objects, full.objects - flaggedDecoration);
  assert.equal(low.hidden, full.hidden);
  assert.ok(low.sprites < full.sprites);
});

test("on Fingerdash, softGlow off draws the same sprites less some that add", { skip: SKIP || (existsSync(`${LEVELS_DIR}/21.txt`) ? false : "needs the official levels") }, async () => {
  const objects = (JSON.parse(readFileSync(OBJECTS, "utf8")) as ObjectsFile).objects;
  const render = (id: number) => objects[String(id)];
  const real = new (AtlasSet as unknown as new (f: unknown) => AtlasSet)(JSON.parse(readFileSync(ATLAS, "utf8")));
  const level = await loadBotLevel(21);
  const index = buildTriggerIndex(level, (id) => render(id)?.k === "trigger");
  // The rods' ball is rolled once a build: the same roll for both.
  const random = Math.random;
  const make = (detail: DrawDetail): DrawList => {
    Math.random = () => 0.3;
    try {
      return DrawList.build(level, render, real, ColorTable.resolve(level.header), index.movingGroups, undefined, null, { orb: false, portal: true }, index.carriedObjects, undefined, detail);
    } finally {
      Math.random = random;
    }
  };
  const full = make({ highDetail: true, glow: true });
  const off = make({ highDetail: true, glow: true, softGlow: false });
  const gradients = level.objects.filter((o) => SOFT_GLOW_IDS.has(o.id)).length;
  assert.ok(gradients > 1000, `Fingerdash is lit with gradients (${gradients})`);
  assert.ok(off.stats.softGlowHidden > 0 && off.stats.softGlowHidden <= gradients);
  assert.deepEqual({ ...off.stats, softGlowHidden: 0 }, full.stats);
  let left = 0;
  for (let x = 0; x < level.lengthUnits; x += 400) {
    const view = { x0: x, y0: -100, x1: x + 570, y1: 400 };
    const a = new Uint8Array(full.visible(view, null, 0).buffer).slice(0, full.visibleCount * INSTANCE_BYTES);
    const b = new Uint8Array(off.visible(view, null, 0).buffer).slice(0, off.visibleCount * INSTANCE_BYTES);
    // Every sprite of the short list is the next unmatched one of the full
    // list, byte for byte, and what was passed over adds.
    let k = 0;
    for (let i = 0; i < full.visibleCount; i++) {
      let same = k < off.visibleCount;
      for (let n = 0; same && n < INSTANCE_BYTES; n++) same = a[i * INSTANCE_BYTES + n] === b[k * INSTANCE_BYTES + n];
      if (same) k++;
      else {
        assert.equal(a[i * INSTANCE_BYTES + 46], BLEND.ADD_SPRITE, `the sprite left out at x ${x} adds`);
        left++;
      }
    }
    assert.equal(k, off.visibleCount, `every sprite at x ${x} is one of the full list's`);
  }
  assert.ok(left > 100, `left out along the level (${left})`);
});
