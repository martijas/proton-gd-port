// Enter Rotate (3018) and Enter Scale (3019) are drawn: a turn on top of the
// object's own angle, and an x and a y factor along the object's own axes.
// [gdp PlayLayer::applyCustomEnterEffect :90757, :90861-90895, :90997-91012;
//  GameObject::setRRotation :163388-163413; setRScaleX :163470-163481;
//  setRScaleY :163496-163507]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { ColorTable } from "../src/render/colors";
import { DrawList, type LiveScene } from "../src/render/drawList";
import { ENTER } from "../src/render/enterEffects";
import { statusOf } from "../src/triggers/registry";
import type { CustomEnterEffect, TriggerRuntime } from "../src/triggers/runtime";
import { makeSim } from "./helpers";
import { emptyLevel, makeHeader, stepN } from "./levelKit";

const FRAMES = ["a.png", "b.png"];
// 40 x 20 pixels at 4 a unit: half sizes 5 and 2.5.
const atlasFile: AtlasFile = {
  version: 1,
  res: "uhd",
  pxPerUnit: 4,
  atlases: [{ name: "t", image: "t.png", w: 1024, h: 256, frames: FRAMES.map((n, k) => ({ n, x: k * 50, y: 0, w: 40, h: 20 })) }],
  frames: Object.fromEntries(FRAMES.map((n, k) => [n, [0, k]])),
};
const atlas = (): AtlasSet => new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);

const plain: ObjectRecord = { k: "decoration", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: "a.png", ct: "B", ch: [] };
const withChild: ObjectRecord = { ...plain, ch: [{ f: "b.png", dx: 10, dy: 0, z: 1 }] };

function object(over: Partial<LevelObject> = {}): LevelObject {
  return {
    index: 0,
    id: 1,
    x: 970,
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
    props: { 1: "1" },
    settings: null,
    ...over,
  };
}

// The right edge is at 1000 and every effect is 60 long, so an object at 970
// is half way in: half of each effect is left.
const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
const table = ColorTable.resolve(makeHeader());

function effect(id: number, over: Partial<CustomEnterEffect> = {}): CustomEnterEffect {
  return {
    id,
    source: 0,
    effectId: 0,
    length: 60,
    lengthPm: 0,
    offset: 0,
    offsetPm: 0,
    deadzone: 0,
    easing: 0,
    rate: 2,
    rotation: 0,
    rotationPm: 0,
    scaleX: 0,
    scaleXPm: 0,
    scaleY: 0,
    scaleYPm: 0,
    percent: 0,
    tint: null,
    ...over,
  };
}

function live(effects: CustomEnterEffect[], variance = 0): LiveScene {
  const enter = { in: new Uint8Array(101).fill(ENTER.custom), out: new Uint8Array(101).fill(ENTER.custom) };
  const triggers = { hasMotion: false, groupAlphaOf: () => 1, visual: { enter }, customEnters: () => effects, areaVariance: () => variance };
  return { colors: table, triggers: triggers as unknown as TriggerRuntime };
}

/** Every drawn sprite's six floats: the x axis, the y axis and the centre. */
function sprites(o: LevelObject, record: ObjectRecord, scene: LiveScene): number[][] {
  const level: Level = { header: makeHeader(), objects: [o], lengthUnits: 2000 };
  const list = DrawList.build(level, () => record, atlas(), table);
  const data = list.visible(VIEW, scene, 0);
  const out: number[][] = [];
  for (let i = 0; i < list.visibleCount; i++) out.push(Array.from(data.slice(i * 12, i * 12 + 6)));
  return out;
}

function near(got: number[], want: number[], what: string): void {
  assert.equal(got.length, want.length, what);
  for (let i = 0; i < want.length; i++) assert.ok(Math.abs(got[i] - want[i]) < 1e-3, `${what}: [${got.join(", ")}] is not [${want.join(", ")}]`);
}

const cw = (deg: number, x: number, y: number): [number, number] => {
  const t = (-deg * Math.PI) / 180;
  return [Math.cos(t) * x - Math.sin(t) * y, Math.sin(t) * x + Math.cos(t) * y];
};

test("with no Rotate or Scale on its channel the object is drawn as it rests", () => {
  const rest = sprites(object(), plain, live([]))[0];
  near(rest, [5, 0, 0, 2.5, 970, 0], "at rest");
  near(sprites(object(), plain, live([effect(3020)]))[0], rest, "an Enter Fade does not move it");
  near(sprites(object(), plain, live([effect(3018)]))[0], rest, "a Rotate of 0 degrees is skipped, and the turn's 1.0 start with it");
  near(sprites(object(), plain, live([effect(3019)]))[0], rest, "a Scale to 0 by 0 is skipped");
});

test("Enter Rotate turns the object clockwise by what is left of its angle, on top of a turn that starts at 1", () => {
  // Half way in: 1 + 90 * (1 - 0.5) = 46 degrees.
  const got = sprites(object(), plain, live([effect(3018, { rotation: 90 })]))[0];
  near(got, [...cw(46, 5, 0), ...cw(46, 0, 2.5), 970, 0], "one Rotate");
  // Two add up, still on the one start of 1.
  const two = sprites(object(), plain, live([effect(3018, { rotation: 90 }), effect(3018, { rotation: -30 })]))[0];
  near(two, [...cw(31, 5, 0), ...cw(31, 0, 2.5), 970, 0], "two Rotates");
  // The ± half takes the object's draw from the variance table (slot 18).
  const varied = sprites(object(), plain, live([effect(3018, { rotationPm: 40 })], 0.5))[0];
  near(varied, [...cw(11, 5, 0), ...cw(11, 0, 2.5), 970, 0], "the ± half");
});

test("fully in, nothing is left of either", () => {
  const o = object({ x: 900 });
  const got = sprites(o, plain, live([effect(3018, { rotation: 90 }), effect(3019, { scaleX: 3, scaleY: 3 })]))[0];
  near(got, [5, 0, 0, 2.5, 900, 0], "past the effect's length");
});

test("Enter Scale takes an x and a y factor, each from its own target", () => {
  // x: (3 - 1) * 0.5 + 1 = 2; y: (0.5 - 1) * 0.5 + 1 = 0.75.
  const got = sprites(object(), plain, live([effect(3019, { scaleX: 3, scaleY: 0.5 })]))[0];
  near(got, [10, 0, 0, 1.875, 970, 0], "x by 2, y by 0.75");
  // One target of 0 is not skipped: that axis is at 0.5 half way in.
  const flat = sprites(object(), plain, live([effect(3019, { scaleX: 3 })]))[0];
  near(flat, [10, 0, 0, 1.25, 970, 0], "a y target of 0");
  // Two multiply.
  const two = sprites(object(), plain, live([effect(3019, { scaleX: 3, scaleY: 1 }), effect(3019, { scaleX: 2, scaleY: 1 })]))[0];
  near(two, [15, 0, 0, 2.5, 970, 0], "2 times 1.5");
});

test("the factors act along the object's own axes, and what it carries goes with it", () => {
  // Turned a quarter clockwise, its x axis points down: the x factor
  // stretches it down the screen.
  const turned = sprites(object({ rotation: 90 }), withChild, live([effect(3019, { scaleX: 3, scaleY: 1 })]));
  near(turned[0], [0, -10, 2.5, 0, 970, 0], "the object");
  near(turned[1], [0, -10, 2.5, 0, 970, -20], "its child, twice as far along the object's x axis");
});

test("with both, the scale comes first and the turn after it", () => {
  // Turn 1 + 178 * 0.5 = 90 degrees; x by 2.
  const got = sprites(object(), withChild, live([effect(3018, { rotation: 178 }), effect(3019, { scaleX: 3, scaleY: 1 })]));
  near(got[0], [0, -10, 2.5, 0, 970, 0], "the object");
  near(got[1], [0, -10, 2.5, 0, 970, -20], "its child");
});

test("key 67 (Don't Enter) holds the object at rest", () => {
  const o = object({ props: { 1: "1", 67: "1" } });
  const got = sprites(o, plain, live([effect(3018, { rotation: 90 }), effect(3019, { scaleX: 3, scaleY: 3 })]))[0];
  near(got, [5, 0, 0, 2.5, 970, 0], "at rest");
});

test("the triggers' angle and scale keys reach their channel's list", () => {
  const level = emptyLevel([
    { id: 3018, x: 60, y: 100, props: { 344: "4", 222: "60", 270: "45", 271: "10" } },
    { id: 3019, x: 60, y: 130, props: { 344: "4", 222: "60", 233: "2", 234: "0.5", 235: "3", 236: "0.25" } },
  ]);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 45, y: 45 } });
  stepN(sim, NO_INPUT, 60);
  const list = sim.triggers.customEnters(4, true);
  const rotate = list.find((e) => e.id === 3018);
  const scale = list.find((e) => e.id === 3019);
  assert.deepEqual([rotate?.rotation, rotate?.rotationPm], [45, 10]);
  assert.deepEqual([scale?.scaleX, scale?.scaleXPm, scale?.scaleY, scale?.scaleYPm], [2, 0.5, 3, 0.25]);
  assert.deepEqual([rotate?.scaleX, rotate?.scaleY], [0, 0]);
  assert.equal(statusOf(3018).status, "done");
  assert.equal(statusOf(3019).status, "done");
});

test("on a custom enter channel an orb takes Enter Scale's factors in place of the music's scale", () => {
  // [gdp PlayLayer::updateVisibility :96000-96008, :96069-96071;
  //  applyCustomEnterEffect :91002-91012; applyEnterEffect :91113-91118]
  const orb = object({ id: 36 });
  const loud = (scene: LiveScene, enter?: number): LiveScene => {
    if (enter !== undefined) {
      const t = scene.triggers as unknown as { visual: { enter: { in: Uint8Array; out: Uint8Array } } };
      t.visual.enter.in.fill(enter);
      t.visual.enter.out.fill(enter);
    }
    return { ...scene, pulse: () => 1 };
  };
  // The old effects leave the music's scale on it.
  const old = sprites(orb, plain, loud(live([]), ENTER.none))[0];
  assert.ok(Math.abs(old[0] - 5) > 0.01, `the orb scales with the music: ${old[0]}`);
  // No Scale on the channel: set back to 1 each frame.
  near(sprites(orb, plain, loud(live([effect(3020)])))[0], [5, 0, 0, 2.5, 970, 0], "no Scale");
  // A Scale: its factors alone.
  near(sprites(orb, plain, loud(live([effect(3019, { scaleX: 3, scaleY: 0.5 })])))[0], [10, 0, 0, 1.875, 970, 0], "a Scale");
  // Don't Enter keeps it out of the custom effects, and the music's scale stays.
  const held = sprites(object({ id: 36, props: { 1: "36", 67: "1" } }), plain, loud(live([effect(3019, { scaleX: 3, scaleY: 3 })])))[0];
  near(held, old, "Don't Enter");
});
