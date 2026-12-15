// A platformer player goes along with the block it stands on, and with a
// Scale Stick block's rescale.
// [gdp PlayerObject::postCollision, gd-ida-decomp.cpp:158846-158917;
//  GameObject::getScalePosDelta :168905-168933; keys 136 (+1107) and 356
//  (+1111), objectFromVector :184147-184150, :184167-184170]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, makeHeader, type Placed, simOn, stepN } from "./levelKit";

/** The whole floor in group 5, with `extra` after it; the player stands at x 315. */
function onFloor(extra: Placed[], floorProps: Record<number, string> = {}, platformer = true): Sim {
  const level = emptyLevel(extra, makeHeader({ platformer }));
  for (const o of level.objects) {
    if (o.id !== 1 || o.y !== 15) continue;
    o.groups = [5];
    Object.assign(o.props, floorProps);
  }
  const sim = simOn(level, { x: 315 });
  return sim;
}

const MOVE: Placed = { id: 901, x: 0, y: 600, props: { 51: "5", 28: "100", 29: "0", 10: "1" } };

test("a platformer player rides the floor a Move trigger slides", () => {
  const sim = onFloor([MOVE]);
  const floorAt = (): number => {
    const box = sim.hitboxOf(10);
    assert.ok(box && box.type === "rect");
    return box.rect.x;
  };
  const from = floorAt();
  stepN(sim, NO_INPUT, 300);
  const moved = floorAt() - from;
  assert.ok(moved > 50, `the floor moved, by ${moved}`);
  assert.ok(Math.abs(sim.state.x - (315 + moved)) < 1e-3, `the player went with it: ${sim.state.x}`);
  assert.equal(sim.state.y, 45);
});

test("a floor with key 136 slides out from under the player", () => {
  const sim = onFloor([MOVE], { 136: "1" });
  stepN(sim, NO_INPUT, 300);
  assert.equal(sim.state.x, 315);
});

test("outside a platformer the floor's move takes nobody along", () => {
  const a = onFloor([MOVE], {}, false);
  const b = onFloor([], {}, false);
  stepN(a, NO_INPUT, 100);
  stepN(b, NO_INPUT, 100);
  assert.equal(a.state.x, b.state.x);
});

/**
 * The floor block under the player (centre 315) scaled to twice its width
 * about a block 60 to its left, over half a second: its centre goes right,
 * and its right edge further still.
 */
function growing(floorProps: Record<number, string>): { sim: Sim; block: number } {
  const level = emptyLevel(
    [
      { id: 2067, x: 0, y: 600, props: { 51: "5", 71: "9", 150: "2", 151: "1", 10: "0.5" } },
      { id: 1, x: 255, y: 300 },
    ],
    makeHeader({ platformer: true }),
  );
  let block = -1;
  for (const o of level.objects) {
    if (o.id !== 1) continue;
    if (o.y === 300) o.groups = [9];
    else if (o.x === 315) {
      o.groups = [5];
      Object.assign(o.props, floorProps);
      block = o.index;
    }
  }
  return { sim: simOn(level, { x: 320 }), block };
}

test("a Scale Stick block's growing takes the player along with its edge", () => {
  const plain = growing({});
  const stick = growing({ 356: "1" });
  stepN(plain.sim, NO_INPUT, 200);
  stepN(stick.sim, NO_INPUT, 200);
  // The centre went from 315 to 375, and both players with it.
  assert.ok(Math.abs(plain.sim.state.x - 380) < 1e-2, `with the centre alone: ${plain.sim.state.x}`);
  // Right of the centre, the stuck player also gets half the growth: 15.
  assert.ok(Math.abs(stick.sim.state.x - 395) < 0.2, `with the edge: ${stick.sim.state.x}`);
});
