// The upright box around an object turned off the right angles, with the
// game's two quirks: its far edges start at 0, and a near edge of exactly 0
// counts as not yet set.
// [gdp OBB2D::getBoundingRect, gd-ida-decomp.cpp:49800-49837; the corners'
//  order, OBB2D::calculateWithCenter :49586-49608; read through
//  GameObject::getOuterObjectRect :170928-170934]

import { test } from "node:test";
import assert from "node:assert/strict";
import { applyGroupMove, applyGroupTransform, ObjectSet, orientedBoundingRect, S_OBB } from "../src/physics/collision";
import { loadObjectTable } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const SPIKE = 8;

function spike(x: number, y: number, rotation: number): Placed {
  return { id: SPIKE, x, y, rotation };
}

function near(got: number, want: number, what: string, eps = 1e-3): void {
  assert.ok(Math.abs(got - want) <= eps, `${what}: ${got} against ${want}`);
}

/** Half the width and height of the upright box round a w × h box turned 45°. */
function reach(set: ObjectSet, i: number): number {
  return (set.hw[i] + set.hh[i]) * Math.SQRT1_2;
}

test("an oriented box right of x = 0 gets the box round its corners", () => {
  const set = new ObjectSet(emptyLevel([spike(300, 105, 45)]), loadObjectTable());
  const i = set.n - 1;
  assert.equal(set.shape[i], S_OBB);
  const r = reach(set, i);
  near(set.x0[i], set.cx[i] - r, "left");
  near(set.x1[i], set.cx[i] + r, "right");
  near(set.y0[i], set.cy[i] - r, "bottom");
  near(set.y1[i], set.cy[i] + r, "top");
});

test("one wholly left of x = 0 has its right edge at 0", () => {
  const set = new ObjectSet(emptyLevel([spike(-200, 105, 45)]), loadObjectTable());
  const i = set.n - 1;
  assert.equal(set.shape[i], S_OBB);
  const r = reach(set, i);
  near(set.x0[i], set.cx[i] - r, "left");
  assert.equal(set.x1[i], 0, "right");
  near(set.y1[i] - set.y0[i], 2 * r, "its height is its own");
});

test("a Move that carries one left of x = 0 gives it the same box", () => {
  const base = new ObjectSet(emptyLevel([spike(300, 105, 45)]), loadObjectTable());
  const live = base.cloneForMotion();
  const i = base.n - 1;
  const r = reach(base, i);
  applyGroupMove(base, live, i, new Float64Array([1, 0, 0, 1, -500, 0]));
  near(live.x0[i], base.cx[i] - 500 - r, "left");
  assert.equal(live.x1[i], 0, "right, by a move");
  applyGroupTransform(base, live, i, new Float64Array([1, 0, 0, 1, -500, 0]), 0, 1, 1);
  near(live.x0[i], base.cx[i] - 500 - r, "left");
  assert.equal(live.x1[i], 0, "right, by a transform");
  applyGroupMove(base, live, i, new Float64Array([1, 0, 0, 1, 50, 0]));
  near(live.x1[i], base.cx[i] + 50 + r, "and its own right edge again once it is back");
});

test("a near edge of exactly 0 is taken for not yet set", () => {
  // A 30 × 30 box unturned with its first corner on the game's (0, 0): the
  // x run is 0, 30, 30, 0 and ends at 0; the y run is 0, 0, 30, 30, where
  // the 0 is dropped for the 30 that follows.
  const o = {
    cx: new Float64Array([15]),
    cy: new Float64Array([-75]),
    hw: new Float64Array([15]),
    hh: new Float64Array([15]),
    cosR: new Float64Array([1]),
    sinR: new Float64Array([0]),
    x0: new Float64Array(1),
    x1: new Float64Array(1),
    y0: new Float64Array(1),
    y1: new Float64Array(1),
  };
  orientedBoundingRect(o as unknown as ObjectSet, 0);
  assert.deepEqual([o.x0[0], o.x1[0]], [0, 30]);
  assert.deepEqual([o.y0[0], o.y1[0]], [-60, -60], "the game's y 30 to 30");
});
