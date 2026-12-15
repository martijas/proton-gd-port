// A portal or speed portal keeps its own layer: a key 24 on one is dropped
// as the object is read. Key 25, the z order, is not locked.
// [gdp GameObject::setCustomZLayer :168995-169000; customSetup +968 = 1 at
//  :177386-180442, +972 zeroed :181240-181241; getObjectZLayer
//  :169016-169023]

import { test } from "node:test";
import assert from "node:assert/strict";
import { ParticleField } from "../src/render/particles";
import { Z_LAYER_LOCKED_IDS, effectiveZLayer, objectZLayer } from "../src/triggers/shaderState";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { ColorTable } from "../src/render/colors";
import { DrawList } from "../src/render/drawList";
import { makeHeader } from "./levelKit";

test("key 24 moves a block but not a portal or a speed portal", () => {
  assert.equal(objectZLayer({ id: 1, zLayer: 9 }, 3), 9);
  assert.equal(objectZLayer({ id: 1, zLayer: null }, 3), 3);
  assert.equal(objectZLayer({ id: 12, zLayer: 9 }, 5), 5, "the cube portal stays on T1");
  assert.equal(objectZLayer({ id: 200, zLayer: 1 }, 4), 4, "a speed portal stays on B1");
  for (const id of Z_LAYER_LOCKED_IDS) assert.equal(objectZLayer({ id, zLayer: 7 }, 5), effectiveZLayer(null, 5), `id ${id}`);
  assert.equal(Z_LAYER_LOCKED_IDS.size, 26);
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
  bc: 1004,
  dc: 1,
  ct: "B",
  zl: 5,
  zo: 2,
  ch: [],
};

function placed(id: number, zLayer: number | null): LevelObject {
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
    zLayer,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: String(id), 2: "0", 3: "0" },
    settings: null,
  };
}

/** The batch z each sprite of the one object is drawn at. */
function batchZs(id: number, zLayer: number | null): number[] {
  const header = makeHeader();
  const level: Level = { header, objects: [placed(id, zLayer)], lengthUnits: 1000 };
  const list = DrawList.build(level, () => RECORD, atlas(), ColorTable.resolve(header));
  list.visible({ x0: -1000, y0: -1000, x1: 1000, y1: 1000 }, null, 0);
  return [...list.runZ.slice(0, list.runs)];
}

test("in the draw list a portal with key 24 is drawn where it is without, and a block moves", () => {
  assert.deepEqual(batchZs(12, 1), batchZs(12, null));
  assert.notDeepEqual(batchZs(1, 1), batchZs(1, null));
});

test("a particle field's own default reads the lock too", () => {
  const level: Level = { header: makeHeader(), objects: [], lengthUnits: 1000 };
  const field = new ParticleField(level, atlas()) as unknown as { zLayerOf(o: LevelObject): number };
  assert.equal(field.zLayerOf(placed(1, 7)), 7);
  assert.equal(field.zLayerOf(placed(12, 7)), 0);
});
