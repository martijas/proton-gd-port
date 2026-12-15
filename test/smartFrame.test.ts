// A smart template block (2895, 2896, 2897) with its reference switch on
// (key 157) is drawn from its "b" frame; any other object keeps its own.
// [gdp SmartGameObject::updateSmartFrame :305687-305736;
//  SmartGameObject::customObjectSetup :305753-305762]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import { ColorTable } from "../src/render/colors";
import { DrawList, smartFrame, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { emptyLevel } from "./levelKit";

const record = (f: string): ObjectRecord =>
  ({ k: "decoration", hb: null, src: "table", p: { hb: "gameTypes", art: "bootstrap", z: "customSetup" }, gw: 1, gh: 1, f, bc: 1011, zl: 1, zo: -5 }) as unknown as ObjectRecord;

test("the reference switch picks the b frame of each smart block, and of nothing else", () => {
  for (const [id, n] of [[2895, "01"], [2896, "02"], [2897, "03"]] as const) {
    const plain = `smartBlock${n}_001.png`;
    const on = emptyLevel([{ id, x: 100, y: 100, props: { 157: "1" } }]).objects.at(-1)!;
    const off = emptyLevel([{ id, x: 100, y: 100 }]).objects.at(-1)!;
    const zero = emptyLevel([{ id, x: 100, y: 100, props: { 157: "0" } }]).objects.at(-1)!;
    assert.equal(smartFrame(on, record(plain)), `smartBlock${n}b_001.png`);
    assert.equal(smartFrame(off, record(plain)), plain);
    assert.equal(smartFrame(zero, record(plain)), plain);
  }
  const block = emptyLevel([{ id: 1, x: 100, y: 100, props: { 157: "1" } }]).objects.at(-1)!;
  assert.equal(smartFrame(block, record("square_01_001.png")), "square_01_001.png");
});

test("the draw list draws a smart block with the switch on from the b frame", () => {
  const names = ["smartBlock01_001.png", "smartBlock01b_001.png"];
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 256, h: 128, frames: names.map((n, k) => ({ n, x: k * 128, y: 0, w: 120, h: 120 })) }],
    frames: Object.fromEntries(names.map((n, k) => [n, [0, k] as [number, number]])),
  };
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
  const view = { x0: 50, y0: 50, x1: 150, y1: 150 };
  const u = (props?: Record<number, string>): number => {
    const level = emptyLevel([{ id: 2895, x: 100, y: 100, props }]);
    const table = ColorTable.resolve(level.header);
    const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
    const list = DrawList.build(level, (id) => (id === 2895 ? record(names[0]) : undefined), atlas, table);
    const data = list.visible(view, live, 0);
    assert.equal(list.visibleCount, 1);
    return data[6];
  };
  // The b frame is the right half of the 256 px page.
  assert.ok(u() < 0.5, "the plain frame without the key");
  assert.ok(u({ 157: "0" }) < 0.5, "and with it off");
  assert.ok(u({ 157: "1" }) >= 0.5, "the b frame with it on");
});
