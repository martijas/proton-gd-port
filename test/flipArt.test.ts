// The attempt count under a mirror portal: the level's art is turned over
// only when the flip has run all its way, and the label goes across the
// view with it while its text is turned back to read.
// [gdp PlayLayer::flipArt :86786-86796; GJBaseGameLayer::updateCamera
//  :450594-450608, :450786-450796]

import { test } from "node:test";
import assert from "node:assert/strict";
import { artMirroredAt, viewPointOf } from "../src/render/camera";

test("the art turns over when the flip is all the way there, and back when it is all the way back", () => {
  assert.equal(artMirroredAt(1, false), true);
  assert.equal(artMirroredAt(0, true), false);
  // Anywhere between, it stays as it was: the label jumps, it does not slide.
  assert.equal(artMirroredAt(0.5, false), false);
  assert.equal(artMirroredAt(0.999, false), false);
  assert.equal(artMirroredAt(0.5, true), true);
  assert.equal(artMirroredAt(0.001, true), true);
});

test("a mirrored label stands on the other side of the view's centre", () => {
  const out: [number, number] = [0, 0];
  const size: [number, number] = [480, 320];
  viewPointOf(340, 200, 400, 160, 0, size, false, out);
  assert.deepEqual(out, [0.375, 0.625]);
  viewPointOf(340, 200, 400, 160, 0, size, true, out);
  assert.deepEqual(out, [0.625, 0.625], "1 - x, the height unchanged");
});

test("the mirror is applied before the view's turn", () => {
  const out: [number, number] = [0, 0];
  const size: [number, number] = [480, 320];
  // 60 left of the centre, the view turned a quarter clockwise: unmirrored
  // it lands 60 above the centre; mirrored, 60 below.
  viewPointOf(340, 160, 400, 160, 90, size, false, out);
  assert.ok(Math.abs(out[0] - 0.5) < 1e-12 && Math.abs(out[1] - (0.5 + 60 / 320)) < 1e-12);
  viewPointOf(340, 160, 400, 160, 90, size, true, out);
  assert.ok(Math.abs(out[0] - 0.5) < 1e-12 && Math.abs(out[1] - (0.5 - 60 / 320)) < 1e-12);
});
