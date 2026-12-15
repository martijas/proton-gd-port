// A size portal's lightning: from above the screen onto the portal, pink to
// mini and green back, with the flash and its blink.
// [gdp PlayerObject::togglePlayerScale, gd-ida-decomp.cpp:150483-150494;
//  GJBaseGameLayer::lightningFlash (3 arguments) :433380-433404, (9
//  arguments) :433247-433306]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type SimScreenEffect } from "../src/physics/types";
import { Lightning, SIZE_BOLT, SIZE_BOLT_MINI, SIZE_BOLT_NORMAL, flashShown } from "../src/render/lightning";
import { emptyLevel, simOn, type Placed } from "./levelKit";

const MINI = 101;
const NORMAL = 99;

function bolts(extra: Placed[], steps = 600): SimScreenEffect[] {
  const sim = simOn(emptyLevel(extra));
  const out: SimScreenEffect[] = [];
  for (let i = 0; i < steps; i++) {
    sim.step(NO_INPUT);
    for (const e of sim.screenEffects) if (e.kind === "sizeBolt") out.push({ ...e });
  }
  return out;
}

test("a size portal strikes itself once as the size changes, with the portal's circles", () => {
  const sim = simOn(emptyLevel([{ id: MINI, x: 150, y: 45 }]));
  let seen: SimScreenEffect | null = null;
  for (let i = 0; i < 300 && !seen; i++) {
    sim.step(NO_INPUT);
    seen = sim.screenEffects.find((e) => e.kind === "sizeBolt") ?? null;
  }
  assert.ok(seen);
  assert.equal(seen.mini, true);
  assert.deepEqual([seen.x2, seen.y2], [150, 45]);
  assert.equal(sim.level.objects[seen.object].id, MINI);
  assert.deepEqual(sim.waves.map((w) => w.cause).filter((c) => c === "portal" || c === "scale"), ["portal", "scale"]);
});

test("mini then back to full size: a pink one, then a green one", () => {
  const got = bolts([
    { id: MINI, x: 150, y: 45 },
    { id: NORMAL, x: 300, y: 45 },
  ]);
  assert.deepEqual(got.map((e) => e.mini), [true, false]);
  assert.deepEqual(SIZE_BOLT_MINI, { r: 255, g: 0, b: 150 });
  assert.deepEqual(SIZE_BOLT_NORMAL, { r: 0, g: 255, b: 150 });
});

test("none when the size does not change, or with no effects (key 116)", () => {
  assert.equal(bolts([{ id: NORMAL, x: 150, y: 45 }]).length, 0);
  assert.equal(bolts([{ id: MINI, x: 150, y: 45, props: { 116: "1" } }]).length, 0);
});

test("it is 5 wide, lasts 0.5 s at the default displacement, and its flash blinks", () => {
  assert.deepEqual(SIZE_BOLT, { width: 5, duration: 0.5, displace: 0, flash: true });
  const l = new Lightning();
  l.add({ x: 100, y: 400, x2: 150, y2: 45, colour: SIZE_BOLT_MINI, ...SIZE_BOLT, seed: 3 });
  l.flash(true);
  const quad = { u0: 0, v0: 0, du: 1, dv: 1, unit: 3, w: 1, h: 1 };
  // 160, 80, 40, 20, 10: 32 segments.
  assert.equal(l.build(quad, 1), 32);
  assert.equal(l.flashing, true);
  l.update(0.1);
  assert.equal(l.flashing, false, "hidden from 0.08 s");
  l.update(0.06);
  assert.equal(l.flashing, true, "back from 0.14 s");
  l.update(0.05);
  assert.equal(l.flashing, false, "gone at 0.2 s");
  assert.equal(l.size, 1, "the bolt is still fading");
  l.update(0.3);
  assert.equal(l.size, 0);
  assert.equal(flashShown(0.15, true), true);
});
