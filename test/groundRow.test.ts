// The ground is one row of tiles, solid whatever its channel's opacity.
// [gdp GJGroundLayer::init :382193; loadGroundSprites :381785-381859;
//  updateGround01Color :381902-381922; updateGround02Color :381941-381965]
import { test } from "node:test";
import assert from "node:assert/strict";
import { GROUND_BAND, SceneryRenderer } from "../src/render/scenery";
import { CHANNEL, type ColorTable } from "../src/render/colors";
import { Camera } from "../src/render/camera";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";

interface Drawn {
  cx: number;
  cy: number;
  hh: number;
  unit: number;
  rgba: number[];
}

function colours(alpha: number): ColorTable {
  const table: Record<number, { r: number; g: number; b: number }> = {
    [CHANNEL.GROUND]: { r: 10, g: 20, b: 30 },
    [CHANNEL.GROUND_2]: { r: 40, g: 50, b: 60 },
    [CHANNEL.LINE]: { r: 70, g: 80, b: 90 },
  };
  return { get: (id: number) => ({ ...(table[id] ?? { r: 255, g: 255, b: 255 }), a: alpha, blending: false }) } as unknown as ColorTable;
}

function renderer(baseHeight: number, detailHeight = 0): SceneryRenderer {
  const scenery = new SceneryRenderer({} as WebGL2RenderingContext);
  scenery.setLine({ u0: 0, v0: 0, du: 1, dv: 1, unit: 3, height: 2, width: 444, stretch: false, rotated: false, scaleY: 1 });
  const stub = scenery as unknown as { ground: object; groundDetail: object | null };
  stub.ground = { texture: null, unit: 9, width: 128, height: baseHeight };
  stub.groundDetail = detailHeight ? { texture: null, unit: 10, width: 128, height: detailHeight } : null;
  return scenery;
}

function drawn(scenery: SceneryRenderer, count: number): Drawn[] {
  const floats = scenery.data;
  const bytes = new Uint8Array(floats.buffer);
  return Array.from({ length: count }, (_, i) => {
    const f = i * INSTANCE_FLOATS;
    const o = i * INSTANCE_FLOATS * 4;
    return { cx: floats[f + 4], cy: floats[f + 5], hh: floats[f + 3], unit: bytes[o + 44], rgba: Array.from(bytes.subarray(o + 40, o + 44)) };
  });
}

function camera(): Camera {
  const c = new Camera();
  c.setAspect(16, 9);
  return c;
}

test("the ground is one row, its foot 128 units under the line whatever the image's height", () => {
  // Ground 8's first image is 442 px, 110.5 units: its top is 17.5 under the line.
  const scenery = renderer(110.5, 64);
  const cam = camera();
  const all = drawn(scenery, scenery.buildGround(cam, colours(1), 0));
  const base = all.filter((d) => d.unit === 9);
  const detail = all.filter((d) => d.unit === 10);
  assert.ok(base.length > 1 && detail.length > 1);
  assert.equal(new Set(base.map((d) => d.cx)).size, base.length, "one tile a column: no second row");
  for (const d of base) {
    assert.equal(d.cy - d.hh, -GROUND_BAND, "the foot");
    assert.equal(d.cy + d.hh, -(GROUND_BAND - 110.5), "the top, under the line");
  }
  for (const d of detail) assert.equal(d.cy + d.hh, 0, "the second image's top is on the line");

  // A full-height image is where it always was, and a line far above the
  // view's foot still gets the one row.
  const tall = renderer(128);
  const high = drawn(tall, tall.buildGround(cam, colours(1), 2000)).filter((d) => d.unit === 9);
  assert.equal(new Set(high.map((d) => d.cy)).size, 1);
  assert.equal(high[0].cy + high[0].hh, 2000);
  assert.equal(high[0].cy - high[0].hh, 2000 - GROUND_BAND);
});

test("the ceiling is the same row turned over", () => {
  const scenery = renderer(110.5, 64);
  const all = drawn(scenery, scenery.buildCeiling(camera(), colours(1), 100));
  const base = all.filter((d) => d.unit === 9);
  const detail = all.filter((d) => d.unit === 10);
  assert.ok(base.length > 1 && detail.length > 1);
  assert.equal(new Set(base.map((d) => d.cx)).size, base.length);
  for (const d of base) {
    assert.ok(d.hh < 0, "mirrored");
    assert.equal(d.cy + d.hh, 100 + (GROUND_BAND - 110.5), "its near edge, over the line");
    assert.equal(d.cy - d.hh, 100 + GROUND_BAND);
  }
  for (const d of detail) assert.equal(d.cy + d.hh, 100);
});

test("the ground's two images take their channels' colour and not their opacity; the line keeps its own", () => {
  for (const build of ["floor", "ceiling"] as const) {
    const scenery = renderer(128, 64);
    const table = colours(0.25);
    const count = build === "floor" ? scenery.buildGround(camera(), table, 0) : scenery.buildCeiling(camera(), table, 100);
    const all = drawn(scenery, count);
    for (const d of all.filter((d) => d.unit === 9)) assert.deepEqual(d.rgba, [10, 20, 30, 255], build);
    for (const d of all.filter((d) => d.unit === 10)) assert.deepEqual(d.rgba, [40, 50, 60, 255], build);
    const line = all.find((d) => d.unit === 3);
    assert.ok(line);
    assert.deepEqual(line.rgba.slice(0, 3), [70, 80, 90]);
    assert.ok(line.rgba[3] < 255, "the line is still see-through");
  }
});
