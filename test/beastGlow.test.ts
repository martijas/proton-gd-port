// A beast's glow sprites, and the clip it starts on when it comes back on
// screen.
//
// The glows: one under each limb the game gives one, in the limb's place,
// coloured with the background's colour made lighter, never additive, hidden
// by the object's no-glow flag; the glow of a limb whose frame changes
// (1584's limb 1, 2012's limb 0) takes the new frame's glow art.
// [gdp AnimatedGameObject::setupChildSprites :306876-307090;
//  updateChildSpriteColor :307106-307128; PlayLayer::updateVisibility
//  :95835-95838, :95989-95990; AnimatedGameObject::setOpacity :301992-302008;
//  displayFrameChanged :303416-303446]
//
// The clip: once an Animate trigger has played on a beast, coming back on
// screen starts the clip it was on over from its first frame, with no roll.
// [gdp AnimatedGameObject::deactivateObject :301875-301884;
//  updateObjectAnimation :307146-307191; resetObject :307243-307246]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { AnimEntity, AnimPart } from "../src/assets/anims";
import type { ObjectRecord } from "../src/assets/objectTypes";
import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { Level, LevelObject } from "../src/level/types";
import { entityColours, glowFrameName, glowFrames, type SkeletonClock, type SkeletonPlan } from "../src/render/anim";
import { CHANNEL, ColorTable, applyHsv } from "../src/render/colors";
import { BEAST_GLOW_TINT, DrawList, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

// Every frame is a 40 px square in a row of its own column, so a sprite's
// u0 says which frame it shows.
const NAMES = [
  "GJBeast04_01_001.png",
  "GJBeast04_02_001.png",
  "GJBeast04_03_001.png",
  "GJBeast04_04_001.png",
  "GJBeast04_05_001.png",
  "GJBeast04_09_001.png",
  "GJBeast04_01_glow_001.png",
  "GJBeast04_02_glow_001.png",
  "GJBeast04_04_glow_001.png",
  "GJBeast04_05_glow_001.png",
  "GJBeast01_01_001.png",
  "GJBeast01_02_001.png",
  "GJBeast01_03_001.png",
  "GJBeast01_01_glow_001.png",
  "GJBeast01_02_glow_001.png",
];
const W = 1024;

function atlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: W, h: 64, frames: NAMES.map((n, i) => ({ n, x: i * 48, y: 0, w: 40, h: 40 })) }],
    frames: Object.fromEntries(NAMES.map((n, i) => [n, [0, i]])),
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

const part = (tag: number, tex: string, x: number, z: number): AnimPart => ({ tex, tag, x, y: 0, sx: 1, sy: 1, rot: 0, z });

/**
 * The lava beast in small: four limbs, one looped clip of three frames. Limb
 * 1 shows frame 04, is missing, then shows frame 05; limb 0 ends on a frame
 * with no glow art, which nothing follows anyway.
 */
function beast04(): AnimEntity {
  const still = [part(2, "GJBeast04_02_001.png", 20, 2), part(3, "GJBeast04_01_001.png", 30, 3)];
  return {
    name: "GJBeast04",
    textures: [part(0, "0", 0, 0), part(1, "0", 0, 1), part(2, "GJBeast04_02_001.png", 0, 2), part(3, "GJBeast04_01_001.png", 0, 3)],
    frames: {
      "GJBeast04_idle01_001.png": [part(0, "GJBeast04_03_001.png", 0, 0), part(1, "GJBeast04_04_001.png", 10, 1), ...still],
      "GJBeast04_idle01_002.png": [part(0, "GJBeast04_03_001.png", 0, 0), ...still],
      "GJBeast04_idle01_003.png": [part(0, "GJBeast04_09_001.png", 0, 0), part(1, "GJBeast04_05_001.png", 14, 1), ...still],
    },
    animations: { idle01: { delay: 1, frames: 3, looped: 1, prio: 0, usesParts: 1 } },
    defaultAnimation: "idle01",
  };
}

/** The bat in small: two limbs, a looped bite and an attack an Animate trigger can name. */
function beast01(): AnimEntity {
  const pose = [part(0, "GJBeast01_02_001.png", 0, 0), part(1, "GJBeast01_01_001.png", 10, 1)];
  const frames: Record<string, AnimPart[]> = {};
  for (const clip of ["bite", "attack01", "attack01_loop"]) for (let k = 1; k <= 4; k++) frames[`GJBeast01_${clip}_00${k}.png`] = pose;
  return {
    name: "GJBeast01",
    textures: pose,
    frames,
    animations: {
      bite: { delay: 1, frames: 4, looped: 1, prio: 0, usesParts: 1 },
      attack01: { delay: 1, frames: 4, looped: 0, prio: 0, usesParts: 1 },
      attack01_loop: { delay: 1, frames: 4, looped: 1, prio: 0, usesParts: 1 },
    },
    defaultAnimation: "bite",
  };
}

const record = (ent: string, f: string): ObjectRecord => ({ k: "decoration", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f, bc: 1010, dc: 1011, ct: "B", ch: [], ent });

function object(id: number, props: Record<number, string> = {}): LevelObject {
  return {
    index: 0,
    id,
    x: 0,
    y: 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups: [],
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: String(id), 2: "0", 3: "0", ...props },
    settings: null,
  };
}

const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
const AWAY = { x0: 5000, y0: -1000, x1: 7000, y1: 1000 };

interface Drawn {
  name: string;
  x: number;
  rgb: [number, number, number];
  alpha: number;
  blend: number;
}

function scene(id: number, entity: AnimEntity, still: string, props: Record<number, string> = {}, cmd: () => { id: number; gen: number } | null = () => null) {
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const level: Level = { header, objects: [object(id, props)], lengthUnits: 1000 };
  const list = DrawList.build(level, () => record(entity.name, still), atlas(), table, undefined, new Map([[entity.name, entity]]));
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1, skeletonAnimOf: cmd } as unknown as TriggerRuntime } as LiveScene;
  const draw = (seconds: number, view = VIEW): Drawn[] => {
    const floats = list.visible(view, live, seconds);
    const bytes = new Uint8Array(floats.buffer);
    return Array.from({ length: list.visibleCount }, (_, i) => {
      const f = i * INSTANCE_FLOATS;
      const b = i * INSTANCE_BYTES;
      return {
        name: NAMES[Math.round((floats[f + 6] * W) / 48)],
        x: floats[f + 4],
        rgb: [bytes[b + 40], bytes[b + 41], bytes[b + 42]],
        alpha: bytes[b + 43],
        blend: bytes[b + 46],
      };
    });
  };
  const skeleton = (list as unknown as { objects: { skeletons: { plan: SkeletonPlan; clock: SkeletonClock }[] } }).objects.skeletons[0];
  return { table, draw, skeleton };
}

test("which limbs carry a glow, and which glow follows its limb's frame", () => {
  const four = entityColours(1584, beast04()).glows;
  assert.deepEqual(four, [
    { tag: 1, tex: "GJBeast04_04_glow_001.png", tracks: true },
    { tag: 2, tex: "GJBeast04_02_glow_001.png", tracks: false },
    { tag: 3, tex: "GJBeast04_01_glow_001.png", tracks: false },
  ]);
  assert.deepEqual(entityColours(918, beast01()).glows, [
    { tag: 0, tex: "GJBeast01_02_glow_001.png", tracks: false },
    { tag: 1, tex: "GJBeast01_01_glow_001.png", tracks: false },
  ]);
  const two = beast01();
  assert.deepEqual(entityColours(1327, two).glows, [{ tag: 1, tex: "GJBeast02_01_glow_001.png", tracks: false }]);
  assert.deepEqual(entityColours(1328, two).glows, [{ tag: 1, tex: "GJBeast03_01_glow_001.png", tracks: false }]);
  assert.deepEqual(entityColours(2012, two).glows, [{ tag: 0, tex: "GJBeast05_02_glow_001.png", tracks: true }]);
  // With a single limb those three have none.
  const one = { ...two, textures: two.textures.slice(0, 1) };
  for (const id of [1327, 1328, 2012]) assert.deepEqual(entityColours(id, one).glows, []);
  assert.deepEqual(entityColours(919, two).glows, [], "the sludge has none");
  assert.equal(glowFrameName("GJBeast04_05_001.png"), "GJBeast04_05_glow_001.png");
});

test("a glow stays where its limb last was while the limb is hidden, and keeps its art when the new frame has none", () => {
  const a = part(1, "GJBeast04_04_001.png", 10, 1);
  const b = part(1, "GJBeast04_05_001.png", 14, 1);
  const c = part(1, "GJBeast04_07_001.png", 18, 1);
  const has = (f: string): boolean => f !== "GJBeast04_07_glow_001.png";
  const tracked = glowFrames([null, a, null, b, c], { tag: 1, tex: "GJBeast04_04_glow_001.png", tracks: true }, has);
  assert.deepEqual(tracked.map((f) => [f?.tex, f?.x]), [
    ["GJBeast04_04_glow_001.png", 10],
    ["GJBeast04_04_glow_001.png", 10],
    ["GJBeast04_04_glow_001.png", 10],
    ["GJBeast04_05_glow_001.png", 14],
    ["GJBeast04_05_glow_001.png", 18],
  ]);
  const fixed = glowFrames([a, b], { tag: 1, tex: "GJBeast04_04_glow_001.png", tracks: false }, has);
  assert.deepEqual(fixed.map((f) => f?.tex), ["GJBeast04_04_glow_001.png", "GJBeast04_04_glow_001.png"]);
});

test("the glows draw under every limb, in the background's lightened colour, never additive", () => {
  const { table, draw, skeleton } = scene(1584, beast04(), "GJBeast04_01_001.png");
  table.startFade({ channel: CHANNEL.BG, r: 200, g: 40, b: 40, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false });
  // The main colour blends: the limbs add, the glows still do not.
  table.startFade({ channel: 1010, r: 0, g: 0, b: 0, duration: 0, opacity: 1, blending: true, copyId: 0, copyHsv: null, copyOpacity: false });
  table.process();
  const want = applyHsv(table.get(CHANNEL.BG), BEAST_GLOW_TINT);
  assert.notDeepEqual([want.r, want.g, want.b], [200, 40, 40]);
  draw(0);
  const seen = new Set<number>();
  for (let t = 1 / 60; t < 4; t += 1 / 60) {
    const sprites = draw(t);
    const frame = skeleton.plan.clips[0].start + (Math.floor((t - skeleton.clock.began) / 1) % 3);
    seen.add(frame);
    const glows = sprites.filter((s) => s.name.includes("_glow_"));
    assert.equal(glows.length, 3);
    assert.deepEqual(sprites.slice(0, 3), glows, "before any limb");
    for (const g of glows) {
      assert.deepEqual(g.rgb, [want.r, want.g, want.b]);
      assert.equal(g.blend, BLEND.NORMAL);
      assert.equal(g.alpha, 255);
    }
    const limbs = sprites.slice(3);
    assert.ok(limbs.every((s) => s.blend === BLEND.ADD_SPRITE));
    assert.equal(limbs.length, frame === 1 ? 3 : 4, "limb 1 is missing on the middle frame");
    // Limb 1's glow: the frame's own glow, where the limb is or last was.
    const g1 = glows[0];
    if (frame === 0) assert.deepEqual([g1.name, g1.x], ["GJBeast04_04_glow_001.png", 10]);
    if (frame === 1) assert.deepEqual([g1.name, g1.x], ["GJBeast04_04_glow_001.png", 10], "held while the limb is hidden");
    if (frame === 2) assert.deepEqual([g1.name, g1.x], ["GJBeast04_05_glow_001.png", 14]);
    assert.deepEqual([glows[1].name, glows[1].x], ["GJBeast04_02_glow_001.png", 20]);
    assert.deepEqual([glows[2].name, glows[2].x], ["GJBeast04_01_glow_001.png", 30]);
  }
  assert.equal(seen.size, 3, "every frame of the clip was looked at");
});

test("the glows follow the background as it changes, and the object's opacity", () => {
  const { table, draw } = scene(1584, beast04(), "GJBeast04_01_001.png");
  draw(0);
  table.startFade({ channel: CHANNEL.BG, r: 10, g: 90, b: 200, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false });
  // The glow's opacity is the object's own sprite's: its main colour's.
  table.setOpacity(1010, 0.5);
  table.process();
  const want = applyHsv(table.get(CHANNEL.BG), BEAST_GLOW_TINT);
  const glows = draw(1 / 60).filter((s) => s.name.includes("_glow_"));
  assert.equal(glows.length, 3);
  for (const g of glows) {
    assert.deepEqual(g.rgb, [want.r, want.g, want.b]);
    assert.ok(g.alpha > 100 && g.alpha < 150, `half shown: ${g.alpha}`);
  }
});

test("an object with its glow turned off draws no beast glow", () => {
  const { draw } = scene(1584, beast04(), "GJBeast04_01_001.png", { 96: "1" });
  const sprites = draw(0);
  assert.ok(sprites.length >= 3);
  assert.ok(sprites.every((s) => !s.name.includes("_glow_")));
});

test("the bat has a glow under each jaw", () => {
  const { draw } = scene(918, beast01(), "GJBeast01_01_001.png");
  assert.deepEqual(draw(0).map((s) => s.name), [
    "GJBeast01_02_glow_001.png",
    "GJBeast01_01_glow_001.png",
    "GJBeast01_02_001.png",
    "GJBeast01_01_001.png",
    "GJBeast01_03_001.png",
  ]);
});

// --- coming back on screen ----------------------------------------------------

test("a beast no Animate trigger has played on starts its first clip again, part-way in, each time it is back", () => {
  const { draw, skeleton } = scene(918, beast01(), "GJBeast01_01_001.png");
  draw(0);
  const rolls = skeleton.clock.rolls;
  draw(1, AWAY);
  draw(2);
  assert.equal(skeleton.clock.clip, 0);
  assert.equal(skeleton.clock.rolls, rolls + 1, "another roll");
  assert.equal(skeleton.clock.played, false);
});

test("after an Animate trigger, a beast back on screen starts the clip it was on from its first frame", () => {
  let cmd: { id: number; gen: number } | null = null;
  const { draw, skeleton } = scene(918, beast01(), "GJBeast01_01_001.png", {}, () => cmd);
  const { plan, clock } = skeleton;
  const clipName = (): string => plan.clips[clock.clip].name;
  draw(0);
  cmd = { id: 1, gen: 1 };
  draw(1);
  assert.equal(clipName(), "attack01");
  assert.equal(clock.played, true);
  // The attack runs out and its loop takes over while it is watched.
  for (let t = 1; t < 6.5; t += 1 / 60) draw(t);
  assert.equal(clipName(), "attack01_loop");
  const rolls = clock.rolls;
  // Off screen, then back.
  draw(7, AWAY);
  draw(9.25);
  assert.equal(clipName(), "attack01_loop", "the clip it was on when it left");
  assert.equal(clock.began, 9.25, "from its first frame");
  assert.equal(clock.rolls, rolls, "no roll");
  // A restart forgets the trigger: the first clip, part-way in.
  cmd = null;
  draw(0.5);
  assert.equal(clipName(), "bite");
  assert.equal(clock.played, false);
  assert.equal(clock.rolls, rolls + 1);
  draw(3, AWAY);
  draw(4);
  assert.equal(clipName(), "bite");
  assert.equal(clock.rolls, rolls + 2);
});
