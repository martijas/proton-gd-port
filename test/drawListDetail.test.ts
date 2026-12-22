// Performance Mode's draw list (DrawDetail): with highDetail off it leaves out
// the decoration a level flags high detail (key 103), and nothing else; with
// glow off only the invisible objects (the game's own list), orbs, pads,
// portals and pickups keep their glow.
// [objectFromVector :183875-183891 (key 103 → +1087); GameObject::addGlow
//  :165828-165831]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord, ObjectsFile } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { OBJECT_KEY, objectFlag } from "../src/level/decode";
import type { ObjectKind } from "../src/physics/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, type DrawDetail } from "../src/render/drawList";
import { buildTriggerIndex } from "../src/triggers/spec";
import { builtPath, loadBotLevel } from "./helpers";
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
