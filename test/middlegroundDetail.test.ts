// The middleground's second image shares its top with the first: its row is
// put up by how much shorter it is.
// [gdp GJMGLayer::init, gd-ida-decomp.cpp:383004-383025;
//  GJMGLayer::loadGroundSprites :382760-382823]

import { test } from "node:test";
import assert from "node:assert/strict";
import { BackdropDrift, SceneryRenderer, middlegroundScale } from "../src/render/scenery";
import { Camera } from "../src/render/camera";
import { ColorTable } from "../src/render/colors";
import type { LevelHeader } from "../src/level/types";

function rows(height: number, detailHeight: number): { base: number[]; detail: number[]; scale: number } {
  const scenery = new SceneryRenderer({} as WebGL2RenderingContext);
  const stub = scenery as unknown as {
    middleground: { base: null; detail: null; unit: number; baseY: number; width: number; height: number; detailHeight: number };
  };
  stub.middleground = { base: null, detail: null, unit: 15, baseY: 25, width: 256, height, detailHeight };
  const camera = new Camera();
  camera.setAspect(16, 9);
  const colors = ColorTable.resolve({ colors: [] } as unknown as LevelHeader);
  const read = (detail: boolean): number[] => {
    const count = scenery.buildMiddleground(camera, colors, detail, new BackdropDrift(), 0);
    assert.ok(count > 0);
    // Centre y and half height of the first tile.
    return [scenery.data[5], scenery.data[3]].map(Number);
  };
  return { base: read(false), detail: read(true), scale: middlegroundScale(camera.zoomAt(1)) / camera.zoomAt(1) };
}

test("two images of one height stand on one foot", () => {
  const { base, detail } = rows(86, 86);
  assert.deepEqual(detail, base);
});

test("a shorter second image is put up so the tops meet", () => {
  const even = rows(86, 86);
  const short = rows(86, 76);
  const { scale } = short;
  assert.deepEqual(short.base, even.base, "the first image stays");
  assert.ok(Math.abs(short.detail[1] - (76 * scale) / 2) < 1e-4, "its own height");
  const foot = short.detail[0] - short.detail[1];
  const evenFoot = even.detail[0] - even.detail[1];
  assert.ok(Math.abs(foot - evenFoot - 10 * scale) < 1e-4, `its foot is 10 * ${scale} up: ${foot - evenFoot}`);
  const top = short.detail[0] + short.detail[1];
  assert.ok(Math.abs(top - (short.base[0] + short.base[1])) < 1e-4, "the tops meet");
});

test("a taller second image hangs below the first's foot", () => {
  const even = rows(81, 81);
  const tall = rows(81, 81.5);
  const drop = (tall.detail[0] - tall.detail[1]) - (even.detail[0] - even.detail[1]);
  assert.ok(Math.abs(drop + 0.5 * tall.scale) < 1e-4, `${drop}`);
});
