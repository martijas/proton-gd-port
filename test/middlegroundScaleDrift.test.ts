// The middleground across a change of scale: its tiles' place is kept in the
// layer's own units and moved by half of what the covered width changed by,
// so the middle of the screen stays where it was. A new layer starts from
// nothing, so its first step moves it by half the whole covered width.
// [gdp GJMGLayer::scaleGround :383203-383223; updateGroundWidth
//  :383172-383175; GJBaseGameLayer::updateCameraBGArt :431129-431133,
//  :431158-431166; GJMGLayer::create :383068-383074]

import { test } from "node:test";
import assert from "node:assert/strict";
import { MiddlegroundDrift, middlegroundScale } from "../src/render/scenery";

const WINDOW = 569;
const TILE = 256;
const near = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 1e-3, `${what ?? ""} ${a} vs ${b}`);

test("a new middleground's first step puts it half its covered width across", () => {
  const d = new MiddlegroundDrift();
  const s = middlegroundScale(1);
  d.rescale(s, WINDOW);
  d.step(0, 0, 1, 0.3, 0, TILE * s);
  // 569 / 1.2 + 10 = 484.17; half is 242.08, less a 256 tile: -13.92.
  near(d.x / s, (WINDOW / 1.2 + 10) / 2 - TILE);
  near(d.cover, WINDOW / 1.2 + 10);
  assert.equal(d.scale, s);
});

test("the same scale again moves nothing", () => {
  const d = new MiddlegroundDrift();
  const s = middlegroundScale(1);
  d.rescale(s, WINDOW);
  d.step(0, 0, 1, 0.3, 0, TILE * s);
  const x = d.x;
  d.rescale(s, WINDOW);
  d.step(0, 0, 1, 0.3, 0, TILE * s);
  assert.equal(d.x, x);
});

test("a zoom keeps the middleground at the middle of the screen where it was", () => {
  const d = new MiddlegroundDrift();
  const s1 = middlegroundScale(1);
  d.rescale(s1, WINDOW);
  d.step(40, 0, 1, 0.3, 0, TILE * s1);
  // The layer's x under the screen's middle, from the first tile's left.
  const under = (s: number) => (((WINDOW / 2 - d.x) / s) % TILE + TILE) % TILE;
  const before = under(s1);
  const s2 = middlegroundScale(0.5);
  assert.notEqual(s2, s1);
  d.rescale(s2, WINDOW);
  d.step(0, 0, 0.5, 0.3, 0, TILE * s2);
  near(under(s2), before, "the point under the middle");
  near(d.cover, WINDOW / s2 + 10);
});

test("reset forgets the scale, as a middleground made afresh does", () => {
  const d = new MiddlegroundDrift();
  d.rescale(1.2, WINDOW);
  d.reset();
  assert.equal(d.x, 0);
  assert.equal(d.scale, 0);
  assert.equal(d.cover, 0);
  d.rescale(1.2, WINDOW);
  near(d.x / 1.2, (WINDOW / 1.2 + 10) / 2);
});
