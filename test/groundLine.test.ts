// The ground line's width, and the ground layer's line and edge shadows on
// the menus.
// [gdp GJGroundLayer::updateGroundWidth :382297-382360 (2209 :754549-754562);
//  createLine :382009-382053; GJGroundLayer::init :382138-382171;
//  MenuGameLayer::init :237819-237826; LevelSelectLayer::init :339260-339267]
import { test } from "node:test";
import assert from "node:assert/strict";
import { GROUND_SHADOW_FRAME, groundLineHalfWidth, SceneryRenderer, type GroundLine } from "../src/render/scenery";
import type { ColorTable } from "../src/render/colors";
import { Camera } from "../src/render/camera";
import { BLEND, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { UiBatch, type UiQuad } from "../src/ui/draw";
import { groundEdge } from "../src/ui/groundEdge";
import { viewportFor } from "../src/ui/viewport";
import type { Widget } from "../src/ui/widgets";

const LINE_UNIT = 3;
const colours = { get: () => ({ r: 255, g: 255, b: 255, a: 1, blending: false }) } as unknown as ColorTable;

function renderer(line: Partial<GroundLine>): SceneryRenderer {
  const scenery = new SceneryRenderer({} as WebGL2RenderingContext);
  scenery.setLine({ u0: 0, v0: 0, du: 1, dv: 1, unit: LINE_UNIT, height: 1.5, width: 444, stretch: false, rotated: false, scaleY: 1, ...line });
  (scenery as unknown as { ground: object }).ground = { texture: null, unit: 9, width: 128, height: 128 };
  return scenery;
}

/** The line's instance: its half width and its centre. */
function lineOf(scenery: SceneryRenderer, count: number): { hw: number; cx: number } {
  const floats = scenery.data;
  const bytes = new Uint8Array(floats.buffer);
  for (let i = 0; i < count; i++) {
    if (bytes[i * INSTANCE_FLOATS * 4 + 44] === LINE_UNIT) return { hw: floats[i * INSTANCE_FLOATS], cx: floats[i * INSTANCE_FLOATS + 4] };
  }
  throw new Error("no line drawn");
}

function camera(zoom: number): Camera {
  const c = new Camera();
  c.setAspect(16, 9);
  c.zoom = zoom;
  return c;
}

test("the first line keeps its art's width on the screen at any zoom", () => {
  assert.equal(groundLineHalfWidth({ width: 444, stretch: false }, 1, 569), 222);
  assert.equal(groundLineHalfWidth({ width: 444, stretch: false }, 2, 284.5), 111);
  assert.equal(groundLineHalfWidth({ width: 444, stretch: false }, 0.5, 1138), 444);
});

test("the other lines reach across the screen and 10 screen units more", () => {
  assert.equal(groundLineHalfWidth({ width: 450.5, stretch: true }, 1, 569), 289.5);
  // At zoom 2 the screen is half as many level units wide, and so is the 10.
  assert.equal(groundLineHalfWidth({ width: 450.5, stretch: true }, 2, 284.5), 144.75);
});

test("the drawn line is centred on the screen, at its own width or stretched", () => {
  for (const zoom of [1, 2]) {
    const cam = camera(zoom);
    const wide = cam.unitsWideAt(1);
    const thin = renderer({});
    const a = lineOf(thin, thin.buildGround(cam, colours, 0));
    assert.ok(Math.abs(a.hw - 222 / zoom) < 1e-3, `thin at zoom ${zoom}: ${a.hw}`);
    assert.ok(Math.abs(a.cx - cam.centre(1).x) < 1e-3);
    assert.ok(a.hw < wide / 2, "narrower than the screen");
    const thick = renderer({ width: 450.5, stretch: true });
    const b = lineOf(thick, thick.buildGround(cam, colours, 0));
    assert.ok(Math.abs(b.hw - (wide + 10 / zoom) / 2) < 1e-3, `thick at zoom ${zoom}: ${b.hw}`);
    assert.ok(Math.abs(b.cx - cam.centre(1).x) < 1e-3);
  }
});

test("a shaken screen takes the line with it", () => {
  const cam = camera(1);
  const scenery = renderer({});
  scenery.placeShadows(cam, 0, 1, cam.centre(1).x + 7);
  const line = lineOf(scenery, scenery.buildGround(cam, colours, 0));
  assert.ok(Math.abs(line.cx - (cam.centre(1).x + 7)) < 1e-3);
});

type Sprite = Extract<Widget, { kind: "sprite" }>;

test("a menu's ground has the first line at its own size in the middle, and a shadow at each end", () => {
  const view = viewportFor(1280, 720);
  const [line, left, right] = groundEdge(view, 90) as Sprite[];
  assert.equal(line.kind, "sprite");
  assert.equal(line.frame, "floorLine_01_001.png");
  assert.equal(line.x, view.width / 2);
  assert.equal(line.scale, undefined);
  // Hung by the middle of its top, half a unit over the layer.
  assert.equal(line.originX, 0.5);
  assert.equal(line.originY, 1);
  assert.equal(line.y, 90.5);
  assert.equal(line.tint?.additive, true);

  for (const s of [left, right]) {
    assert.equal(s.frame, GROUND_SHADOW_FRAME);
    // 0.7 across and its own height: 89.6 by 128, its top on the ground's.
    assert.ok(Math.abs((s.scale ?? 1) - 0.7) < 1e-9);
    assert.ok(Math.abs((s.scale ?? 1) * (s.scaleY ?? 1) - 1) < 1e-9);
    assert.equal(s.y + 64, 90);
    assert.equal(s.tint?.multiply, true);
    assert.ok(Math.abs((s.alpha ?? 1) - 100 / 255) < 1e-9);
  }
  // A unit outside the screen at each end.
  assert.ok(Math.abs(left.x - 44.8 - -1) < 1e-9);
  assert.ok(Math.abs(right.x + 44.8 - (view.width + 1)) < 1e-9);
  assert.ok(!left.flipX);
  assert.equal(right.flipX, true);
});

test("a multiply tint is drawn as the multiply blend", () => {
  const quad: UiQuad = { u0: 0, v0: 0, du: 1, dv: 1, unit: 0, w: 128, h: 128 };
  const batch = new UiBatch();
  batch.begin();
  batch.sprite(quad, 0, 0, { tint: { r: 255, g: 255, b: 255, multiply: true }, alpha: 100 / 255 });
  batch.sprite(quad, 0, 0, { tint: { r: 255, g: 255, b: 255, additive: true } });
  batch.sprite(quad, 0, 0);
  const bytes = new Uint8Array(batch.buffer.buffer);
  const stride = INSTANCE_FLOATS * 4;
  assert.equal(bytes[46], BLEND.MULTIPLY);
  assert.equal(bytes[43], 100);
  assert.equal(bytes[stride + 46], BLEND.ADD_SPRITE);
  assert.equal(bytes[2 * stride + 46], BLEND.NORMAL);
});
