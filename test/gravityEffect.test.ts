// The lines that sweep the screen when gravity turns: which things ask for
// them, and what the four sprites do when asked.
// [gdp PlayLayer::gravityEffectFinished :86766-86770; playGravityEffect
//  :94065-94135; GravityEffectSprite::init :107712-107756; the callers:
//  collisionCheckObjects :463492-463500, :463521-463526, :463829-463837,
//  gravBumpPlayer :463244-463245, PlayerObject::ringJump :160104-160116,
//  :160225-160241, :160290-160306]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type PlayerInput, type Sim, type SimScreenEffect } from "../src/physics/types";
import {
  GRAVITY_COLOUR_FLIPPED,
  GRAVITY_COLOUR_NORMAL,
  GRAVITY_EFFECT_MAX,
  GRAVITY_LINES,
  GravityEffect,
  gravityLines,
  gravitySweep,
} from "../src/render/gravityEffect";
import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { emptyLevel, HOLD, simOn, type Placed } from "./levelKit";

const GRAVITY_NORMAL = 10;
const GRAVITY_FLIP = 11;
const GRAVITY_TOGGLE = 2926;
const BLUE_PAD = 67;
const BLUE_ORB = 84;
const GREEN_ORB = 1022;
const DASH_GRAVITY_ORB = 1751;

/** Every gravity sweep the steps ask for, as the argument playGravityEffect gets. */
function sweeps(sim: Sim, steps: number, input: PlayerInput = NO_INPUT): SimScreenEffect[] {
  const out: SimScreenEffect[] = [];
  for (let i = 0; i < steps && !sim.state.dead; i++) {
    sim.step(input);
    for (const e of sim.screenEffects) if (e.kind === "gravity") out.push({ ...e });
  }
  return out;
}

const on = (placed: Placed[], start = {}): Sim => simOn(emptyLevel(placed), start);
const flips = (es: SimScreenEffect[]): (boolean | undefined)[] => es.map((e) => e.flipped);

test("a gravity portal asks for the sweep only when it turns the player, and not with no effects", () => {
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_FLIP, x: 30, y: 45 }]), 5)), [true]);
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_NORMAL, x: 30, y: 45 }]), 5)), [], "already the right way up");
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_FLIP, x: 30, y: 150 }], { flipped: true, y: 150 }), 5)), [], "already upside down");
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_NORMAL, x: 30, y: 150 }], { flipped: true, y: 150 }), 5)), [false]);
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_FLIP, x: 30, y: 45, props: { 116: "1" } }]), 5)), [], "no effects");
  // Hidden (key 135) takes the portal's circle away, not the sweep: the
  // game tests +900 alone here. [:463498]
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_FLIP, x: 30, y: 45, props: { 135: "1" } }]), 5)), [true], "hidden still sweeps");
});

test("the toggle portal sweeps for the gravity it turns to", () => {
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_TOGGLE, x: 30, y: 45 }]), 5)), [true]);
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_TOGGLE, x: 30, y: 150 }], { flipped: true, y: 150 }), 5)), [false]);
  assert.deepEqual(flips(sweeps(on([{ id: GRAVITY_TOGGLE, x: 30, y: 45, props: { 116: "1" } }]), 5)), []);
});

test("a blue pad sweeps as it turns the player, unless it has no effects", () => {
  const sim = on([{ id: BLUE_PAD, x: 60, y: 33 }]);
  assert.deepEqual(flips(sweeps(sim, 40)), [true]);
  assert.equal(sim.state.flipped, true);
  assert.deepEqual(flips(sweeps(on([{ id: BLUE_PAD, x: 60, y: 33, props: { 116: "1" } }]), 40)), []);
});

test("the blue and green orbs sweep for the new gravity unless they have no effects; the dash orb always", () => {
  // The player starts in the air on the orb, the button held.
  const air = { y: 150 };
  for (const id of [BLUE_ORB, GREEN_ORB]) {
    const sim = on([{ id, x: 30, y: 150 }], air);
    assert.deepEqual(flips(sweeps(sim, 10, HOLD)), [true], `orb ${id}`);
    assert.equal(sim.state.flipped, true);
    assert.deepEqual(flips(sweeps(on([{ id, x: 30, y: 150, props: { 116: "1" } }], air), 10, HOLD)), [], `orb ${id}, no effects`);
  }
  assert.deepEqual(flips(sweeps(on([{ id: DASH_GRAVITY_ORB, x: 30, y: 150 }], air), 10, HOLD)), [true]);
  assert.deepEqual(flips(sweeps(on([{ id: DASH_GRAVITY_ORB, x: 30, y: 150, props: { 116: "1" } }], air), 10, HOLD)), [true], "whatever its effects switch says");
});

test("the sweep is turned with player 1's gameplay", () => {
  assert.equal(sweeps(on([{ id: GRAVITY_FLIP, x: 30, y: 45 }]), 5)[0].turned, false);
});

// --- the layer's four sprites ------------------------------------------------------

/** A roll that walks a fixed list, for lines that can be worked out by hand. */
function rolls(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}

test("22 lines across the screen, each from five rolls", () => {
  // Every roll 0.5 on a screen 480 across: step (480 - 60) / 22.
  const lines = gravityLines(480, () => 0.5);
  assert.equal(lines.length, GRAVITY_LINES);
  const step = 420 / 22;
  assert.ok(Math.abs(lines[0].x - (30 - 240 + 0.5 * step)) < 1e-9);
  assert.ok(Math.abs(lines[21].x - (30 - 240 + 21.5 * step)) < 1e-9);
  assert.deepEqual([lines[0].y, lines[0].scaleX, lines[0].scaleY, lines[0].opacity], [0, 4, 2.5, 115]);
  // The ends of each roll, and a wider screen thins the lines.
  const low = gravityLines(960, () => 0);
  assert.deepEqual([low[0].x, low[0].y, low[0].scaleX, low[0].scaleY, low[0].opacity], [30 - 480, -10, 1, 2, 50]);
  const order = gravityLines(480, rolls([0, 1, 0, 1, 0]));
  assert.deepEqual([order[0].y, order[0].scaleX, order[0].scaleY, order[0].opacity], [10, 2, 3, 50], "x, y, width, height, opacity in that order");
});

test("upside down goes up in yellow, the right way up comes down in cyan; turned gameplay goes sideways", () => {
  assert.deepEqual(gravitySweep(true, false, 480, 320), { fromX: 240, fromY: -95, toX: 240, toY: 415, rotation: 0, colour: GRAVITY_COLOUR_FLIPPED });
  assert.deepEqual(gravitySweep(false, false, 480, 320), { fromX: 240, fromY: 415, toX: 240, toY: -95, rotation: 0, colour: GRAVITY_COLOUR_NORMAL });
  assert.deepEqual(gravitySweep(true, true, 480, 320), { fromX: 575, fromY: 160, toX: -95, toY: 160, rotation: 90, colour: GRAVITY_COLOUR_FLIPPED });
  assert.deepEqual(gravitySweep(false, true, 480, 320), { fromX: -95, fromY: 160, toX: 575, toY: 160, rotation: 90, colour: GRAVITY_COLOUR_NORMAL });
  assert.deepEqual(GRAVITY_COLOUR_FLIPPED, { r: 255, g: 255, b: 0 });
  assert.deepEqual(GRAVITY_COLOUR_NORMAL, { r: 0, g: 255, b: 255 });
});

test("at most four at once, each sprite in turn, and a place comes free 0.4 s after its sweep began", () => {
  const g = new GravityEffect(() => 0.5);
  assert.equal(GRAVITY_EFFECT_MAX, 4);
  for (let i = 0; i < 4; i++) assert.equal(g.play(true, false), true);
  assert.equal(g.active, 4);
  assert.equal(g.next, 0, "round the four");
  assert.equal(g.play(true, false), false, "a fifth is refused");
  assert.equal(g.size, 4);
  // The first step only starts the actions' clocks.
  g.update(0.1);
  g.update(0.3);
  assert.equal(g.active, 4);
  assert.equal(g.size, 4);
  g.update(0.11);
  assert.equal(g.active, 0, "gravityEffectFinished, four times");
  assert.equal(g.size, 0, "each sprite took itself off");
  assert.equal(g.play(false, false), true);
});

test("gravityEffectFinished never counts below 0", () => {
  const g = new GravityEffect();
  g.finished();
  assert.equal(g.active, 0);
  g.play(true, false);
  g.finished();
  g.finished();
  assert.equal(g.active, 0);
});

test("a pause holds the sweep and its place", () => {
  const g = new GravityEffect(() => 0.5);
  g.play(true, false);
  g.update(0.01);
  g.update(0.2);
  const before = g.pose(0, 480, 320);
  for (let i = 0; i < 100; i++) g.update(0);
  assert.deepEqual(g.pose(0, 480, 320), before);
  assert.equal(g.active, 1);
});

test("the sweep slides in a straight line and its lines are made once", () => {
  const g = new GravityEffect(() => 0.5);
  g.play(true, false);
  g.update(0.01);
  g.update(0.2);
  const pose = g.pose(0, 480, 320);
  assert.ok(pose);
  assert.ok(Math.abs(pose.y - (-95 + 510 * 0.5)) < 1e-9, "half way after 0.2 s");
  assert.equal(pose.x, 240);
  assert.equal(g.lines(0, 480), g.lines(0, 480));
  assert.equal(g.lines(0, 480), g.lines(0, 999), "not made again for another width");
  g.forget();
  assert.notEqual(g.lines(0, 480), undefined);
});

test("it bakes 22 additive sprites a sweep, in the sweep's colour at each line's opacity", () => {
  const g = new GravityEffect(() => 0.5);
  g.play(false, false);
  const quad = { u0: 0.25, v0: 0.5, du: 0.01, dv: 0.1, unit: 7, w: 1, h: 76 };
  // The screen as the level: one unit a unit, nothing turned.
  const n = g.build(quad, 480, 320, (sx, sy, out) => {
    out[0] = sx;
    out[1] = sy;
  });
  assert.equal(n, GRAVITY_LINES);
  const bytes = new Uint8Array(g.data.buffer);
  assert.deepEqual([...bytes.slice(40, 47)], [0, 255, 255, 115, 7, 0, BLEND.ADD_SPRITE]);
  // Half sizes: 1 × 4 across, 76 × 2.5 up; at the top of the screen, 95 over it.
  const d = g.data;
  assert.deepEqual([d[0], d[1], d[2], d[3]], [2, 0, 0, 95]);
  assert.equal(d[5], 415);
  assert.ok(Math.abs(d[6] - 0.255) < 1e-6, "one column of the image");
  assert.equal(d[8], 0);
  assert.equal(bytes.length >= n * INSTANCE_BYTES, true);
  assert.equal(d.length >= n * INSTANCE_FLOATS, true);
  // Turned a quarter clockwise, a line's length lies along the screen's x.
  const t = new GravityEffect(() => 0.5);
  t.play(true, true);
  t.build(quad, 480, 320, (sx, sy, out) => {
    out[0] = sx;
    out[1] = sy;
  });
  assert.ok(Math.abs(t.data[2] - 95) < 1e-4 && Math.abs(t.data[3]) < 1e-4);
});
