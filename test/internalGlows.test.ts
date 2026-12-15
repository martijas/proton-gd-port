// The outline blocks built from one piece mirrored or turned onto the other
// sides glow on every such side: each piece's glow hangs on the object's glow
// sprite with the piece's flip or turn.
// [gdp GameObject::addInternalGlowChild :167032-167054; setupCustomSprites
//  :606863-606869 (1157), :607326-607346 (1208), :608649-608658 (1701-1703);
//  GameObject::addGlow :165809-166115]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ChildRecord, ObjectRecord, ObjectsFile } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable } from "../src/render/colors";
import { DrawList } from "../src/render/drawList";
import { internalGlows } from "../tools/assets/objects";
import { builtPath } from "../tools/paths";
import { makeHeader } from "./levelKit";

const base: ObjectRecord = { k: "solid", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, ct: "B" };
const every = (): boolean => true;

test("an outline piece takes its own glow frame, only when its object has a glow", () => {
  const piece = (): ChildRecord => ({ f: "smallOutline_04_001.png", dx: 0, dy: 0, z: -1, sx: -1, ct: "B" });
  const lit: ObjectRecord = { ...base, f: "smallOutline_04_001.png", g: "smallOutline_04_glow_001.png", ch: [piece()] };
  assert.equal(internalGlows(lit, 1157, every), 1);
  assert.equal(lit.ch?.[0].g, "smallOutline_04_glow_001.png");
  // No glow sprite (+640) to hang it on: addInternalGlowChild returns.
  const dark: ObjectRecord = { ...base, f: "smallOutline_04_001.png", ch: [piece()] };
  assert.equal(internalGlows(dark, 1157, every), 0);
  assert.equal(dark.ch?.[0].g, undefined);
  // Another id with the same child is left alone, and so is a frame the atlas lacks.
  const other: ObjectRecord = { ...base, f: "smallOutline_04_001.png", g: "smallOutline_04_glow_001.png", ch: [piece()] };
  assert.equal(internalGlows(other, 1158, every), 0);
  assert.equal(internalGlows(other, 1157, () => false), 0);
});

test("only the named pieces take one: the fill under them and the colour sprite's own children do not", () => {
  const rec: ObjectRecord = {
    ...base,
    f: "bladeTrap01_001.png",
    g: "bladeTrap01_glow_001.png",
    ch: [
      { f: "bladeTrap01_color_001.png", dx: 0, dy: 0, z: -100, ct: "D", ch: [{ f: "bladeTrap01_color_001.png", dx: 0, dy: 0, z: -1, sx: -1, ct: "D" }] },
      { f: "bladeTrap01_001.png", dx: 0, dy: 0, z: 2, sx: -1, ct: "B" },
    ],
  };
  assert.equal(internalGlows(rec, 1701, every), 1);
  assert.equal(rec.ch?.[0].g, undefined);
  assert.equal(rec.ch?.[0].ch?.[0].g, undefined);
  assert.equal(rec.ch?.[1].g, "bladeTrap01_glow_001.png");
});

test("75 gets the glow addGlow gives 74-78, and 1227 loses the one it does not give", () => {
  const b75: ObjectRecord = { ...base, f: "blockOutline_05_001.png", ch: [{ f: "blockOutline_05_001.png", dx: 0, dy: 0, z: 1, sx: -1, ct: "B" }] };
  assert.equal(internalGlows(b75, 75, every), 1);
  assert.equal(b75.g, "blockOutline_05_glow_001.png");
  const b1227: ObjectRecord = { ...base, f: "blockOutlineThickb_03_001.png", g: "blockOutlineThickb_03_glow_001.png", ch: [] };
  internalGlows(b1227, 1227, every);
  assert.equal(b1227.g, undefined);
});

const OBJECTS = builtPath("assets/objects.json");
const ATLAS = builtPath("assets/atlas/hd.json");
const SKIP = existsSync(OBJECTS) && existsSync(ATLAS) ? false : "run `npm run assets` first";

/** By id: the piece's frame and how many of the object's children are that piece. */
const PIECES: [number[], string, number][] = [
  [[75, 96, 166, 471], "blockOutline_05", 1],
  [[167], "blockOutline_06", 1],
  [[76, 263], "lightsquare_04_02", 3],
  [[78, 265, 82, 268], "lightsquare_04_02", 1],
  [[81, 267], "lightsquare_04_02", 2],
  [[1157], "smallOutline_04", 1],
  [[1203], "blockOutlineThick_02", 1],
  [[1204], "blockOutlineThick_02", 2],
  [[1208], "blockOutlineThick_07", 3],
  [[1209], "blockOutlineThick_08", 1],
  [[1210], "blockOutlineThick_03", 3],
  [[1221], "blockOutlineThickb_02", 1],
  [[1222], "blockOutlineThickb_02", 2],
  [[1226], "blockOutlineThickb_08", 1],
  [[1619], "spinBlade01", 1],
  [[1701], "bladeTrap01", 1],
  [[1702], "bladeTrap02", 1],
  [[1703], "bladeTrap03", 1],
];

test("the shipped table carries every piece's glow, and its frame is in the atlas", { skip: SKIP }, () => {
  const objects = (JSON.parse(readFileSync(OBJECTS, "utf8")) as ObjectsFile).objects;
  const frames = (JSON.parse(readFileSync(ATLAS, "utf8")) as AtlasFile).frames;
  for (const [ids, piece, count] of PIECES) {
    for (const id of ids) {
      const rec = objects[String(id)];
      assert.ok(rec.g, `${id} has a glow of its own`);
      const lit = (rec.ch ?? []).filter((c) => c.g !== undefined);
      assert.equal(lit.length, count, `${id}: pieces with a glow`);
      for (const c of lit) {
        assert.equal(c.f, `${piece}_001.png`, `${id}: the piece`);
        assert.equal(c.g, `${piece}_glow_001.png`, `${id}: its glow`);
        assert.ok(frames[c.g], `${c.g} is in the atlas`);
      }
    }
  }
  assert.equal(objects["1227"].g, undefined, "1227 has no glow sprite");
  assert.ok((objects["1227"].ch ?? []).every((c) => c.g === undefined));
});

test("drawn, the mirrored piece's glow is mirrored with it", () => {
  const FRAMES = ["smallOutline_04_001.png", "smallOutline_04_glow_001.png"];
  const atlasFile: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 1024, h: 256, frames: FRAMES.map((n, k) => ({ n, x: k * 50, y: 0, w: 40, h: 20 })) }],
    frames: Object.fromEntries(FRAMES.map((n, k) => [n, [0, k]])),
  };
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);
  const rec: ObjectRecord = {
    ...base,
    k: "decoration",
    f: "smallOutline_04_001.png",
    g: "smallOutline_04_glow_001.png",
    ch: [{ f: "smallOutline_04_001.png", dx: 0, dy: 0, z: -1, sx: -1, ct: "B" }],
  };
  const o: LevelObject = {
    index: 0,
    id: 1157,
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
    props: { 1: "1157" },
    settings: null,
  };
  const table = ColorTable.resolve(makeHeader());
  const xAxes = (record: ObjectRecord): number[] => {
    const level: Level = { header: makeHeader(), objects: [{ ...o }], lengthUnits: 1000 };
    const list = DrawList.build(level, () => record, atlas, table);
    const data = list.visible({ x0: -1000, y0: -1000, x1: 1000, y1: 1000 }, null, 0);
    const out: number[] = [];
    for (let i = 0; i < list.visibleCount; i++) out.push(data[i * 12]);
    return out.sort((a, b) => a - b);
  };
  // Before: the object, its mirrored piece and one glow. Now a mirrored glow too.
  assert.deepEqual(xAxes(rec), [-5, 5, 5]);
  internalGlows(rec, 1157, every);
  assert.deepEqual(xAxes(rec), [-5, -5, 5, 5]);
});
