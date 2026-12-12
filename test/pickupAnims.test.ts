// What a collectible leaves behind as the player picks it up: the object
// itself stops drawing (GameObject::destroyObject's setOpacity(0)), and a
// copy of it hops off along playPickupAnimation's arc and fades. Every
// number is the game's (render/pickupAnims.ts cites them).

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  arcPoint,
  colourFrameOf,
  layerColour,
  layerFrame,
  layerOpacity,
  PickupAnims,
  pickupArc,
  pickupArcShort,
  pickupCopy,
  type PickupObject,
} from "../src/render/pickupAnims";
import { drawLayerRuns, type ZRuns } from "../src/render/batchNodes";
import { DrawList } from "../src/render/drawList";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectsFile } from "../src/assets/objectTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { ParticleField } from "../src/render/particles";
import { defFromPlist } from "../src/render/playerParticles";
import { ColorTable } from "../src/render/colors";
import type { ParticleFile } from "../src/assets/miscTypes";
import { NO_INPUT } from "../src/physics/types";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, simOn, STANDING_Y } from "./levelKit";

const EPS = 1e-9;

function near(actual: number, expected: number, what: string, eps = EPS): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${what}: expected ${expected}, got ${actual}`);
}

const ASSETS = builtPath("assets");
const ASSETS_SKIP = existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) ? false : "run `npm run assets` first";

function pickup(over: Partial<PickupObject> = {}): PickupObject {
  return {
    id: 4506,
    kind: "item",
    x: 100,
    y: 200,
    scaleX: 2,
    scaleY: 2,
    frame: "pixelitem_106_001.png",
    colour: { r: 10, g: 20, b: 30 },
    opacity: 255,
    colourSprite: { colour: { r: 200, g: 100, b: 50 }, opacity: 128 },
    hidden: false,
    owned: false,
    colourInFront: true,
    node: { z: 180, additive: false },
    r1: 0.5,
    r2: 0.25,
    hasFrame: () => true,
    ...over,
  };
}

// --- the arc --------------------------------------------------------------------------

test("playPickupAnimation's arc: the long form for a pixel item, the short one scaled for the coins", () => {
  // [GameObject::playPickupAnimation :621962-622052, :622057-622079]
  const long = pickupArc(100, 200, 20, 30, 65, 115, 10, 0.6, 0.45, 0.15, true, 0.5, 0.25);
  const k = 1 + 0.25 * 0.1;
  near(long.x1, 110, "sideways by r1 × 20");
  near(long.y1, 160, "down by 30 + 10");
  near(long.c1x, 100, "the first control point over the start");
  near(long.c1y, 200 + 65 * k, "raised by a tenth of r2");
  near(long.c2x, 110, "the second over the end");
  near(long.c2y, 200 + 115 * k, "the second higher");
  near(long.turn, -10, "anticlockwise, r2 × 40°");
  const coin = pickupArcShort(0, 0, 1, 1, -1, 0);
  assert.deepEqual([coin.x1, coin.y1, coin.c1y, coin.c2y, coin.duration, coin.fadeDelay, coin.fadeDuration, coin.turn], [-50, -80, 90, 180, 0.75, 0.5, 0.25, 0]);
  const small = pickupArcShort(0, 0, 0.6, 0.8, 1, 0);
  near(small.x1, 30, "the small coin's spread");
  near(small.y1, -48, "and drop");
  near(small.duration, 0.6, "its arc", 1e-12);
  near(small.fadeDelay, 0.4, "its fade's wait", 1e-12);
});

test("the arc is a cubic Bézier from the object to the end, at an even pace", () => {
  // [cocos2d::CCBezierTo]
  const arc = pickupArc(0, 0, 20, 30, 65, 115, 10, 0.6, 0.45, 0.15, true, 1, 0);
  assert.deepEqual(arcPoint(arc, 0), { x: 0, y: 0 });
  const end = arcPoint(arc, 0.6);
  near(end.x, 20, "end x");
  near(end.y, -40, "end y");
  const mid = arcPoint(arc, 0.3);
  near(mid.x, (3 * 20 + 20) / 8, "halfway x");
  near(mid.y, (3 * 65 + 3 * 115 - 40) / 8, "halfway y: it has gone up");
  assert.deepEqual(arcPoint(arc, 5), end, "held at the end");
});

// --- the copies -----------------------------------------------------------------------

test("a pixel item's copy: its frame at its opacity, unscaled, its colour frame in front fading out, tilting as it goes", () => {
  // [playDestroyObjectAnim :622737-622823]
  const copy = pickupCopy(pickup());
  assert.ok(copy);
  assert.equal(copy.scaleX, 1, "the object's scale is not copied");
  assert.equal(copy.nodeZ, 180, "into its own batch");
  assert.deepEqual(
    copy.layers.map((l) => [l.frames[0], l.z]),
    [
      ["pixelitem_106_001.png", 0],
      ["pixelitem_106_color_001.png", 1],
    ],
  );
  const [main, colour] = copy.layers;
  assert.deepEqual(main.colour, { r: 10, g: 20, b: 30 });
  assert.deepEqual(colour.colour, { r: 200, g: 100, b: 50 });
  near(layerOpacity(main, 0.45), 255, "whole until 0.45 s");
  near(layerOpacity(main, 0.525), 127.5, "half way through its fade");
  near(layerOpacity(main, 0.6), 0, "gone at 0.6 s");
  near(layerOpacity(colour, 0.3), 128, "the colour frame at its own opacity");
  near(layerOpacity(colour, 0.6), 0, "and out with it");
  near(copy.arc.turn, -10, "the tilt");
  // Behind instead for the two keys that clear +909.
  assert.equal(pickupCopy(pickup({ colourInFront: false }))?.layers[0].z, -1);
  // None for a pickup hidden in play, or one not drawn at all.
  assert.equal(pickupCopy(pickup({ hidden: true })), null);
  assert.equal(pickupCopy(pickup({ opacity: 0, colourSprite: { colour: { r: 0, g: 0, b: 0 }, opacity: 0 } })), null);
  assert.ok(pickupCopy(pickup({ opacity: 0 })), "its colour sprite still shows");
  assert.equal(colourFrameOf("d_key01_001.png"), "d_key01_color_001.png");
});

test("a coin's copy: its spin, the dull look when it was owned, white or in a user coin's colour, never gated", () => {
  // [playDestroyObjectAnim :622600-622734]
  const secret = pickupCopy(pickup({ id: 142, kind: "secretCoin", hidden: true, opacity: 0, colourSprite: null }));
  assert.ok(secret);
  assert.deepEqual(secret.layers[0].frames, ["secretCoin_01_001.png", "secretCoin_01_002.png", "secretCoin_01_003.png", "secretCoin_01_004.png"]);
  assert.deepEqual(secret.layers[0].colour, { r: 255, g: 255, b: 255 });
  assert.equal(secret.layers[0].opacity, 255, "full, whatever the object's");
  assert.equal(secret.scaleY, 2, "the object's scale x, both ways");
  assert.equal(layerFrame(secret.layers[0], 0.12), "secretCoin_01_003.png", "0.05 s a frame");
  assert.equal(layerFrame(secret.layers[0], 0.21), "secretCoin_01_001.png", "round again");
  near(layerOpacity(secret.layers[0], 0.625), 127.5, "fades over 0.5–0.75 s");
  const owned = pickupCopy(pickup({ id: 1329, kind: "userCoin", owned: true }));
  assert.equal(owned?.layers[0].frames[0], "secretCoin_2_b_01_001.png");
  assert.deepEqual(owned?.layers[0].colour, { r: 10, g: 20, b: 30 }, "a user coin wears the object's colour");
});

test("the small coin's copy flashes pale yellow and tints back, its highlight fading in and out", () => {
  // [playDestroyObjectAnim :622450-622596]
  const copy = pickupCopy(pickup({ id: 1614, kind: "item", frame: "smallCoin_01_001.png", scaleX: 1.5, scaleY: 0.5, opacity: 200 }));
  assert.ok(copy);
  assert.deepEqual(
    copy.layers.map((l) => l.frames[1]),
    ["smallCoin_02_001.png", "smallCoin_02_color_001.png", "smallCoin_02_highlight_001.png"],
  );
  assert.deepEqual([copy.scaleX, copy.scaleY], [1.5, 0.5]);
  const [coin, colour, highlight] = copy.layers;
  assert.deepEqual(layerColour(coin, 0), { r: 255, g: 255, b: 200 });
  assert.deepEqual(layerColour(coin, 0.3), { r: 10, g: 20, b: 30 });
  assert.deepEqual(layerColour(colour, 0.15), { r: 228, g: 178, b: 125 });
  near(layerOpacity(highlight, 0), 0, "the highlight starts clear");
  near(layerOpacity(highlight, 0.3), 200, "and fades in to the coin's opacity");
  near(layerOpacity(highlight, 0.6), 0, "then out");
  near(layerOpacity(colour, 0.45), 100, "the colour fades from 0.3 s");
  near(layerOpacity(coin, 0.5), 100, "the coin from 0.4 s");
  near(copy.arc.duration, 0.6, "gone at 0.6 s", 1e-12);
});

test("the copies age on the sim's clock, are drawn by their batch's z, and go when their arc ends", { skip: ASSETS_SKIP }, () => {
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  const anims = new PickupAnims();
  anims.add(pickupCopy(pickup({ node: { z: 360, additive: false } }))!, 1);
  anims.add(pickupCopy(pickup({ node: { z: 180, additive: false } }))!, 1.1);
  const n = anims.build(1.2, atlas);
  assert.equal(n, 4, "two sprites each");
  assert.deepEqual([...anims.runZ.slice(0, anims.runs)], [180, 360], "by batch z");
  // Drawn straight after its batch: a batch at the same z goes first.
  const sprites: ZRuns = {
    runZ: Int16Array.from([180, 360]),
    runStart: Int32Array.from([0, 1]),
    runCount: Int32Array.from([1, 1]),
    layerRunFirst: Int32Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0]),
    layerRuns: Int32Array.from([0, 0, 0, 0, 0, 2, 0, 0, 0]),
  };
  const order: string[] = [];
  drawLayerRuns(sprites, null, 5, (buffer, count, start) => order.push(`${buffer}:${start}+${count}`), undefined, null, anims);
  assert.deepEqual(order, ["0:0+1", "3:0+2", "0:1+1", "3:2+2"]);
  assert.equal(anims.build(1.65, atlas), 2, "the first is gone at 0.6 s");
  assert.equal(anims.build(1.75, atlas), 0);
  assert.equal(anims.size, 0);
});

test("a pixel item's two random numbers are kept for its place, by the whole part of it", () => {
  // [GJBaseGameLayer::generatePickupAnimRandVal :456427-456470]
  const anims = new PickupAnims();
  let calls = 0;
  const random = (): number => [0.75, 0.5, 0.25, 0.125][calls++];
  assert.deepEqual(anims.randomsAt(15.9, 30.2, random), [0.5, 0.5]);
  assert.deepEqual(anims.randomsAt(15.1, 30.8, random), [0.5, 0.5], "the same place");
  assert.deepEqual(anims.randomsAt(16, 30, random), [-0.5, 0.125], "another");
  anims.clear();
  assert.deepEqual(anims.randomsAt(15, 30, random), [0.5, 0.5], "a reset keeps them");
  anims.forgetLevel();
  assert.equal(calls, 4);
});

// --- the object itself ----------------------------------------------------------------

test("a picked-up pickup and a broken block are destroyed until a restore gives them back", () => {
  // [GameObject::destroyObject :167783-167790]
  const sim = simOn(emptyLevel([{ id: 1275, x: 90, y: 45 }]));
  const key = sim.level.objects.length - 1;
  const before = sim.snapshot();
  assert.equal(sim.objectDestroyed(key), false);
  for (let i = 0; i < 60; i++) sim.step(NO_INPUT);
  assert.equal(sim.events.filter((e) => e.type === "collect").length, 1);
  assert.equal(sim.objectDestroyed(key), true);
  assert.equal(sim.objectDestroyed(0), false, "the floor is not");
  sim.restore(before);
  assert.equal(sim.objectDestroyed(key), false, "a restore gives it back");
});

function shipped(): { atlas: AtlasSet; file: ObjectsFile } {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  return { atlas, file };
}

test("the draw list stops drawing a pickup once it is destroyed", { skip: ASSETS_SKIP }, () => {
  const { atlas, file } = shipped();
  const sim = makeSim(emptyLevel([{ id: 1275, x: 90, y: 45 }]), undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const key = sim.level.objects.length - 1;
  const list = DrawList.build(sim.level, (id) => file.objects[String(id)], atlas, sim.triggers.colors);
  const live = { colors: sim.triggers.colors, triggers: sim.triggers, destroyed: (o: number) => sim.objectDestroyed(o) };
  const view = { x0: -200, y0: -200, x1: 400, y1: 400 };
  list.visible(view, live, 0);
  assert.ok(list.objectFade(key) > 0, "drawn before");
  assert.equal(list.mainNode(key, sim.triggers.colors)?.z, 360, "in T1's GJ_GameSheet batch");
  for (let i = 0; i < 60; i++) sim.step(NO_INPUT);
  list.visible(view, live, 0);
  assert.equal(list.objectFade(key), 0, "not after");
});

test("a Scale trigger with no centre scales each object where it stands, and the draw list shows it", { skip: ASSETS_SKIP }, () => {
  // Dash's big 3, 2, 1 grow four times over this way. [gdp
  //  processTransformActions :440265-440490; GJBaseGameLayer's
  //  updateCustomScaleX/Y]
  const { atlas, file } = shipped();
  const level = emptyLevel([
    { id: 1, x: 600, y: 300 },
    { id: 2067, x: 20, y: 600, props: { 51: "5", 150: "4", 151: "4", 10: "0" } },
  ]);
  const block = level.objects.length - 2;
  level.objects[block].groups = [5];
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const list = DrawList.build(level, (id) => file.objects[String(id)], atlas, sim.triggers.colors, sim.triggers.index.movingGroups);
  const live = { colors: sim.triggers.colors, triggers: sim.triggers };
  const view = { x0: 400, y0: 100, x1: 800, y1: 500 };
  const widest = (): { hw: number; x: number; y: number } => {
    const data = list.visible(view, live, sim.tick / 240);
    let best = { hw: 0, x: 0, y: 0 };
    for (let i = 0; i < list.visibleCount; i++) {
      const f = i * INSTANCE_FLOATS;
      const hw = Math.hypot(data[f], data[f + 1]);
      if (Math.abs(data[f + 4] - 600) < 60 && hw > best.hw) best = { hw, x: data[f + 4], y: data[f + 5] };
    }
    return best;
  };
  const before = widest();
  assert.ok(before.hw > 0, "the block is drawn");
  for (let i = 0; i < 30; i++) sim.step(NO_INPUT);
  const m = new Float64Array(3);
  assert.equal(sim.triggers.groupPose(block, m), true);
  near(m[1], 4, "its group's scale", 1e-9);
  const after = widest();
  near(after.hw, before.hw * 4, "four times as wide", 1e-3);
  near(after.x, before.x, "where it stood", 1e-3);
  near(after.y, before.y, "where it stood", 1e-3);
});

test("a pickup's effect file is spawned once, in the colours given, and goes when it is spent", { skip: ASSETS_SKIP }, () => {
  // [GJBaseGameLayer::spawnParticle :431511-431528; spawnDefaultPickupParticle
  //  :622129-622200 (its colour at its opacity, to clear)]
  const plists = JSON.parse(readFileSync(`${ASSETS}/particles.json`, "utf8")) as ParticleFile;
  const level = emptyLevel([{ id: 4506, x: 90, y: 45 }]);
  const { atlas } = shipped();
  const field = new ParticleField(level, atlas);
  const def = defFromPlist(plists.effects.glassDestroy01);
  const quad = { u0: 0, v0: 0, du: 1, dv: 1, sheet: 0, rotated: 0 };
  field.spawnEffect(level.objects[level.objects.length - 1], def, quad, 90, 45, 0, { start: [1, 0, 0, 0.5], end: [1, 0, 0, 0] });
  const colors = ColorTable.resolve(level.header);
  const view = { x0: -200, y0: -200, x1: 400, y1: 400 };
  const step = (dt: number): { data: Float32Array; count: number } => field.update(dt, view, { levelTime: 0, colors, animationsOf: () => 0 });
  const first = step(1 / 60);
  // The whole burst at once; a life of 0 ± 0.6 s takes some of it at once too.
  assert.ok(first.count > 0 && first.count <= def.maxParticles, `${first.count} out`);
  const bytes = new Uint8Array(first.data.buffer);
  assert.equal(bytes[40], 255, "red");
  assert.equal(bytes[41], 0);
  assert.equal(field.runZ[0], 0, "at z 0 in the object layer");
  for (let i = 0; i < 60; i++) step(1 / 60);
  assert.equal(step(1 / 60).count, 0, "spent after its 0.6 s");
});
