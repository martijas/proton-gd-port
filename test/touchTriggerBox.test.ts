// A touch trigger is touched through its own rect, the 30 x 30 box times its
// x and y scale, as GD tests it in the collision pass like any other object.
// The Tower's static-camera exit (x 3465) is stretched 3.48 tall: a player
// walking the ledge above its middle must still meet it, or the camera stays
// held on the shaft.
// [gdp GJBaseGameLayer::collisionCheckObjects :463671-463673;
//  GameObject::getObjectRect :170812-170847]

import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyLevel, simOn } from "./levelKit";

/** A Pickup that adds 1 to item 1 when touched. */
const pickup = (extra: { scaleX?: number; scaleY?: number; rotation?: number } = {}) => ({
  id: 1817,
  x: 200,
  y: 45,
  ...extra,
  props: { 11: "1", 80: "1", 77: "1" },
});

function touchedAt(extra: Parameters<typeof pickup>[0], x: number, y: number): boolean {
  const sim = simOn(emptyLevel([pickup(extra)]));
  sim.triggers.checkTouch(x, y, 15, 1);
  return sim.triggers.itemCount(1) === 1;
}

test("an unscaled touch trigger is a 30 x 30 box", () => {
  assert.equal(touchedAt({}, 200, 45 + 29), true);
  assert.equal(touchedAt({}, 200, 45 + 31), false);
});

test("a touch trigger stretched tall is touched across its whole height", () => {
  // 30 x 104.4: half 52.2, plus the player's 15.
  assert.equal(touchedAt({ scaleY: 3.48 }, 200, 45 + 66), true);
  assert.equal(touchedAt({ scaleY: 3.48 }, 200, 45 + 68), false);
  assert.equal(touchedAt({ scaleY: 3.48 }, 200 + 29, 45), true);
  assert.equal(touchedAt({ scaleY: 3.48 }, 200 + 31, 45), false);
});

test("a stretched touch trigger on a quarter turn is wide instead", () => {
  assert.equal(touchedAt({ scaleY: 3.48, rotation: 90 }, 200 + 66, 45), true);
  assert.equal(touchedAt({ scaleY: 3.48, rotation: 90 }, 200, 45 + 31), false);
});

test("a wide touch trigger is found from far to its right", () => {
  // The scan starts the widest trigger's half-width left of the player.
  assert.equal(touchedAt({ scaleX: 6 }, 200 + 100, 45), true);
});
