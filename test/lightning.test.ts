// The lightning a teleport and a checkpoint make, and the flash.
// [gdp GJBaseGameLayer::lightningFlash :433247-433306; teleportPlayer
//  :462430-462447; checkpointActivated :433324-433361; cocos2d::CCLightning
//  drawLightning :34095-34140, strike :34269-34280; visitWithColorFlash
//  :433457-433523]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim, type SimScreenEffect } from "../src/physics/types";
import { INSTANCE_BYTES, INSTANCE_FLOATS, BLEND } from "../src/engine/gl/spriteBatch";
import { FLASH_SECONDS, Lightning, TELEPORT_BOLT, CHECKPOINT_BOLT, boltOpacity, boltSegments, flashColour, flashShown } from "../src/render/lightning";
import { emptyLevel, simOn } from "./levelKit";

function firstOf(sim: Sim, kind: SimScreenEffect["kind"], steps = 400): SimScreenEffect | null {
  for (let i = 0; i < steps; i++) {
    sim.step(NO_INPUT);
    const e = sim.screenEffects.find((x) => x.kind === kind);
    if (e) return { ...e };
  }
  return null;
}

test("a linked teleport strikes from the portal to its exit", () => {
  const sim = simOn(emptyLevel([{ id: 747, x: 150, y: 45, props: { 54: "90" } }]));
  const bolt = firstOf(sim, "bolt");
  assert.ok(bolt, "a bolt");
  assert.equal(bolt.player, 1);
  assert.deepEqual([bolt.x, bolt.y], [150, 45]);
  // The exit stands 10 to the portal's left and key 54 up.
  assert.deepEqual([bolt.x2, bolt.y2], [140, 135]);
});

test("a teleport with no effects (key 116) strikes nothing", () => {
  const sim = simOn(emptyLevel([{ id: 747, x: 150, y: 45, props: { 54: "90", 116: "1" } }]));
  let top = 0;
  let bolts = 0;
  for (let i = 0; i < 400; i++) {
    sim.step(NO_INPUT);
    top = Math.max(top, sim.state.y);
    bolts += sim.screenEffects.filter((e) => e.kind === "bolt").length;
  }
  assert.equal(bolts, 0);
  assert.ok(top > 100, "it still teleports");
});

test("a checkpoint is struck once when it is activated, in a classic level too", () => {
  const sim = simOn(emptyLevel([{ id: 2063, x: 150, y: 45, props: { 11: "1" } }]));
  let seen = 0;
  let at: SimScreenEffect | null = null;
  for (let i = 0; i < 300; i++) {
    sim.step(NO_INPUT);
    for (const e of sim.screenEffects) {
      if (e.kind !== "checkpointBolt") continue;
      seen++;
      at = { ...e };
    }
  }
  assert.equal(seen, 1);
  assert.deepEqual([at!.x, at!.y], [150, 45]);
  assert.equal(sim.level.objects[at!.object].id, 2063);
  const quiet = simOn(emptyLevel([{ id: 2063, x: 150, y: 45, props: { 11: "1", 116: "1" } }]));
  assert.equal(firstOf(quiet, "checkpointBolt", 300), null, "none with no effects");
});

test("a bolt halves its displacement in whole numbers down to under 8", () => {
  const count = (displace: number): number => {
    const out: number[] = [];
    boltSegments(0, 0, 300, 0, displace, 7, out);
    return out.length / 4;
  };
  assert.equal(count(160), 32, "160, 80, 40, 20, 10");
  assert.equal(count(100), 16, "100, 50, 25, 12");
  assert.equal(count(7), 1);
});

test("a bolt joins its two ends, never strays past the displacements, and is the same for the same seed", () => {
  const a: number[] = [];
  boltSegments(0, 0, 300, 40, 100, 1234, a);
  const b: number[] = [];
  boltSegments(0, 0, 300, 40, 100, 1234, b);
  assert.deepEqual(a, b);
  const c: number[] = [];
  boltSegments(0, 0, 300, 40, 100, 99, c);
  assert.notDeepEqual(a, c);
  // The first segment starts at the from end; some segment starts at the to end.
  assert.deepEqual(a.slice(0, 2), [0, 0]);
  let reaches = false;
  for (let i = 0; i < a.length; i += 4) if (a[i] === 300 && a[i + 1] === 40) reaches = true;
  assert.ok(reaches);
  // Half of 100 + 50 + 25 + 12 either way at most.
  for (let i = 0; i < a.length; i += 2) {
    assert.ok(a[i] > -94 && a[i] < 394, `x ${a[i]}`);
    assert.ok(a[i + 1] > -94 && a[i + 1] < 134, `y ${a[i + 1]}`);
  }
  // The midpoint, from the first two numbers of the seed.
  let s = (Math.imul(1103515245, 1234) + 12345) >>> 0;
  const mx = Math.fround(150 + ((((s >>> 16) & 0x7fff) % 101) / 100 - 0.5) * 100);
  s = (Math.imul(1103515245, s) + 12345) >>> 0;
  const my = Math.fround(20 + ((((s >>> 16) & 0x7fff) % 101) / 100 - 0.5) * 100);
  // The first half ends there: its last segment's "from" is the far end's recursion start.
  let through = false;
  for (let i = 0; i < a.length; i += 2) if (a[i] === mx && a[i + 1] === my) through = true;
  assert.ok(through, "it passes through the displaced midpoint");
});

test("a bolt fades from 255 to nothing over its time and is then gone", () => {
  assert.equal(boltOpacity(0, 0.2), 255);
  assert.equal(boltOpacity(0.1, 0.2), 127);
  assert.equal(boltOpacity(0.2, 0.2), 0);
  const l = new Lightning();
  l.add({ x: 10, y: 20, x2: 310, y2: 20, colour: { r: 1, g: 2, b: 3 }, ...TELEPORT_BOLT, seed: 5 });
  const quad = { u0: 0, v0: 0, du: 1, dv: 1, unit: 3, w: 1, h: 1 };
  assert.equal(l.build(quad, 0.5), 16);
  const bytes = new Uint8Array(l.buffer.buffer);
  assert.deepEqual([bytes[40], bytes[41], bytes[42], bytes[43], bytes[44], bytes[46]], [1, 2, 3, 255, 3, BLEND.ADD]);
  // 4 pixels wide at half a unit a pixel: a band 1 unit either side.
  const f = l.buffer;
  assert.ok(Math.abs(Math.hypot(f[2], f[3]) - 1) < 1e-5);
  // The first segment starts at the bolt's from end.
  assert.ok(Math.abs(f[4] - f[0] - 10) < 1e-4 && Math.abs(f[5] - f[1] - 20) < 1e-4);
  l.update(0.1);
  l.build(quad, 0.5);
  assert.equal(bytes[43], 127);
  assert.equal(bytes[INSTANCE_BYTES + 43], 127);
  l.update(0.11);
  assert.equal(l.size, 0);
  assert.equal(INSTANCE_FLOATS, 12);
  assert.equal(CHECKPOINT_BOLT.duration, 0.5);
});

test("the flash shows for 0.08 s; with a blink it comes back for the second half of 0.12 s", () => {
  assert.equal(flashShown(0, false), true);
  assert.equal(flashShown(0.079, false), true);
  assert.equal(flashShown(0.081, false), false);
  assert.equal(flashShown(0.1, true), false);
  assert.equal(flashShown(0.15, true), true);
  assert.equal(flashShown(0.21, true), false);
  const l = new Lightning();
  assert.equal(l.flashing, false);
  l.flash(false);
  assert.equal(l.flashing, true);
  l.update(FLASH_SECONDS / 2);
  assert.equal(l.flashing, true);
  l.update(FLASH_SECONDS);
  assert.equal(l.flashing, false);
  l.flash(false);
  l.clear();
  assert.equal(l.flashing, false, "a reset ends it");
});

test("the flash colours are 0.2 less saturated and 0.2 brighter; a black ground stays black", () => {
  // (0, 102, 255): hue 216, saturation 1, value 1 -> saturation 0.8, value 1.
  assert.deepEqual(flashColour({ r: 0, g: 102, b: 255 }, false), { r: 50, g: 132, b: 255 });
  const black = { r: 0, g: 0, b: 0 };
  assert.equal(flashColour(black, true), black);
  const bg = flashColour(black, false);
  assert.ok(bg.r >= 50 && bg.g >= 50 && bg.b >= 50 && bg.r <= 52, `a black background brightens: ${bg.r}, ${bg.g}, ${bg.b}`);
  const kept = flashColour({ r: 10, g: 20, b: 30, a: 0.5, blending: true }, true);
  assert.equal(kept.a, 0.5);
  assert.equal(kept.blending, true);
});
