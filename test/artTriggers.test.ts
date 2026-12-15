// The Change Background, Ground and Middleground triggers (3029-3031), the
// art their ids show, the ground line a swapped ground gets, and the ground
// layers' edge shadows.
// [gdp ArtTriggerGameObject::customObjectSetup, gd-ida-decomp.cpp:301322-301331;
//  triggerObject :302586-302598; GJBaseGameLayer::swapBackground
//  :418822-418847, swapGround :418154-418170, swapMiddleground :418904-418937;
//  GameManager::loadBackgroundAsync :111662-111671, loadGroundAsync
//  :112046-112055; asyncGLoaded :418864-418868; GJGroundLayer::createLine
//  :382007-382015, init :382138-382171, updateShadows :382440-382460,
//  updateShadowXPos :382513-382540; GJBaseGameLayer::updateGroundShadows
//  :418328-418662; preUpdateVisibility :452627-452661]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { backgroundArtId, groundArtId } from "../src/assets/scenery";
import {
  GroundShadows,
  TRIGGER_GROUND_LINE,
  groundLineFrame,
  groundLineIndex,
  groundLineScale,
  turnedGroundShadows,
} from "../src/render/scenery";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function visualAfter(objects: Placed[], header: { background?: number; ground?: number; kA25?: string } = {}) {
  const level = emptyLevel(objects);
  if (header.background !== undefined) level.header.background = header.background;
  if (header.ground !== undefined) level.header.ground = header.ground;
  if (header.kA25 !== undefined) level.header.raw.kA25 = header.kA25;
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 300);
  return sim.triggers.visual;
}

test("Change Background takes key 533, and 0 without it", () => {
  assert.equal(visualAfter([{ id: 3029, x: 150, y: 300, props: { 533: "48" } }], { background: 41 }).background, 48);
  assert.equal(visualAfter([{ id: 3029, x: 150, y: 300, props: {} }], { background: 41 }).background, 0, "no key");
  assert.equal(visualAfter([{ id: 3029, x: 150, y: 300, props: { 51: "7" } }], { background: 41 }).background, 0, "key 51 is not read");
});

test("Change Ground takes key 533, and 0 without it", () => {
  assert.equal(visualAfter([{ id: 3030, x: 150, y: 300, props: { 533: "9" } }], { ground: 5 }).ground, 9);
  assert.equal(visualAfter([{ id: 3030, x: 150, y: 300, props: {} }], { ground: 5 }).ground, 0, "no key");
  assert.equal(visualAfter([{ id: 3030, x: 150, y: 300, props: { 51: "7" } }], { ground: 5 }).ground, 0, "key 51 is not read");
});

test("Change Middleground without key 533 takes the middleground away", () => {
  assert.equal(visualAfter([{ id: 3031, x: 150, y: 300, props: { 533: "2" } }], { kA25: "1" }).middleground, 2);
  assert.equal(visualAfter([{ id: 3031, x: 150, y: 300, props: {} }], { kA25: "1" }).middleground, 0);
});

test("a background id shows art 1..59 and a ground id art 1..22", () => {
  assert.deepEqual([-3, 0, 1, 41, 59, 60, 999].map(backgroundArtId), [1, 1, 1, 41, 59, 59, 59]);
  assert.deepEqual([-3, 0, 1, 7, 22, 23, 30].map(groundArtId), [1, 1, 1, 7, 22, 22, 22]);
});

test("a ground a trigger loads gets the thin first line", () => {
  const index = groundLineIndex(TRIGGER_GROUND_LINE);
  assert.equal(index, 1);
  assert.equal(groundLineFrame(index), "floorLine_01_001.png");
  assert.equal(groundLineScale(index), 1);
  // A header's own index is kept in 1..3.
  assert.deepEqual([0, 1, 2, 3, 7].map(groundLineIndex), [1, 1, 2, 3, 3]);
});

test("a trigger's ground is marked as one, and a checkpoint that changes the ground clears the mark", () => {
  const level = emptyLevel([{ id: 3030, x: 150, y: 300, props: { 533: "9" } }]);
  level.header.ground = 5;
  const sim = simOn(level);
  const start = sim.triggers.capture();
  assert.equal(sim.triggers.visual.groundSwapped, false);
  stepN(sim, NO_INPUT, 300);
  assert.equal(sim.triggers.visual.groundSwapped, true);
  const after = sim.triggers.capture();
  // The same ground again: it stays the trigger's.
  sim.triggers.restore(after);
  assert.equal(sim.triggers.visual.groundSwapped, true);
  // Back to the header's ground: made with the header's line.
  sim.triggers.restore(start);
  assert.equal(sim.triggers.visual.groundSwapped, false);
  // A ground already shown stays as it was made, whatever the checkpoint held.
  sim.triggers.visual.ground = 9;
  sim.triggers.restore(after);
  assert.equal(sim.triggers.visual.groundSwapped, false);
  // Asking for the ground already shown loads nothing.
  const same = emptyLevel([{ id: 3030, x: 150, y: 300, props: { 533: "30" } }]);
  same.header.ground = 22;
  const s2 = simOn(same);
  stepN(s2, NO_INPUT, 300);
  assert.equal(s2.triggers.visual.ground, 30);
  assert.equal(s2.triggers.visual.groundSwapped, false);
});

const W = 569;
const H = 320;

test("the ground's edge shadows start a unit outside the screen", () => {
  const s = new GroundShadows();
  s.update(0, 1, W, H, 90);
  assert.deepEqual([s.floorLeft, s.floorRight, s.ceilingLeft, s.ceilingRight], [-1, W + 1, -1, W + 1]);
  // A zoom rescales the layers, which moves the right ones alone.
  s.update(0, 2, W, H, 90);
  assert.deepEqual([s.floorLeft, s.floorRight, s.ceilingLeft, s.ceilingRight], [-1, W / 2 + 1, -1, W / 2 + 1]);
});

test("a turned view puts the shadows where the ground line crosses the screen", () => {
  // Turned a quarter: the screen is a box 320 wide and 569 high about its
  // centre, so a level line crosses its two long edges, 320 apart.
  const at = turnedGroundShadows(90, 1, W, H, 160);
  assert.ok(at);
  const mid = W / 2;
  assert.ok(Math.abs(at.floor[0] - (mid - H / 2)) < 0.05, `left ${at.floor[0]}`);
  assert.ok(Math.abs(at.floor[1] - (mid + H / 2)) < 0.05, `right ${at.floor[1]}`);
  // The ceiling's are the floor's mirrored across the screen.
  assert.ok(Math.abs(at.ceiling[0] - (W - at.floor[1])) < 1e-3);
  assert.ok(Math.abs(at.ceiling[1] - (W - at.floor[0])) < 1e-3);
});

test("a narrow crossing is widened to 180 times the zoom, then put in the layer's units", () => {
  // Turned 45 degrees, a line near the box's lowest corner crosses two
  // adjacent edges close together.
  const narrow = turnedGroundShadows(45, 1, W, H, -150);
  assert.ok(narrow);
  assert.ok(narrow.floor[1] - narrow.floor[0] >= 180 - 1e-3, `span ${narrow.floor[1] - narrow.floor[0]}`);
  const zoomed = turnedGroundShadows(45, 2, W, H, -150);
  assert.ok(zoomed);
  assert.ok(zoomed.floor[1] - zoomed.floor[0] >= 180 - 1e-3, `span ${zoomed.floor[1] - zoomed.floor[0]}`);
});

test("a line that misses the turned screen leaves the shadows alone, and an unturned view puts them back", () => {
  const s = new GroundShadows();
  s.update(0, 1, W, H, 90);
  s.update(90, 1, W, H, 160);
  const placed = [s.floorLeft, s.floorRight];
  assert.ok(Math.abs(placed[0] - (W / 2 - H / 2 - 1)) < 0.05 && Math.abs(placed[1] - (W / 2 + H / 2 + 1)) < 0.05, `${placed}`);
  // Far under the screen: no edge is crossed.
  assert.equal(turnedGroundShadows(90, 1, W, H, -5000), null);
  s.update(90, 1, W, H, -5000);
  assert.deepEqual([s.floorLeft, s.floorRight], placed);
  s.update(0, 1, W, H, 90);
  assert.deepEqual([s.floorLeft, s.floorRight, s.ceilingLeft, s.ceilingRight], [-1, W + 1, -1, W + 1]);
});
