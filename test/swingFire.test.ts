// The swing's thrusters and its sparks, and the swing's icon staying the right
// way up when gravity flips.
//
// [gdp PlayerFireBoostSprite :140534-140722, :151019-151058; PlayerObject::
//  updateSwingFire :151075-151104; toggleSwingMode :152569-152636;
//  disableSwingFire :145116-145125; updatePlayerArt :145431-145452;
//  update :161264-161280]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import {
  FIRE_BACK_BASE,
  FIRE_GONE,
  FIRE_OUT_SECONDS,
  FIRE_SIDE_BASE,
  FIRE_STEP,
  SwingFire,
  SwingFires,
  burningFlame,
  flameScale,
  type SwingFirePlayer,
} from "../src/render/swingFire";
import { PlayerRenderer, gravitySign } from "../src/render/player";
import { PlayerParticles } from "../src/render/playerParticles";
import type { ParticleEmitter } from "../src/render/particles";
import type { EffectArt, EffectQuad } from "../src/render/effects";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import type { ParticleFile, UiArtFile } from "../src/assets/miscTypes";
import { INSTANCE_BYTES, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { GameMode } from "../src/level/types";
import type { PlayerState } from "../src/physics/types";
import { builtPath } from "./helpers";

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

function swing(over: Partial<SwingFirePlayer> = {}): SwingFirePlayer {
  return { mode: "swing", flipped: false, rotated: false, dead: false, ...over };
}

// ---------------------------------------------------------------------------
// The animations

test("the loop pulses fat then thin, 0.06 s each, from where the flame was", () => {
  const s = FIRE_BACK_BASE;
  const loop = { kind: "loop" as const, start: 1, from: { sx: 1, sy: 1 } };
  assert.deepEqual(flameScale(loop, s, 1), { sx: 1, sy: 1 });
  const fat = flameScale(loop, s, 1 + FIRE_STEP);
  assert.ok(near(fat.sx, s * 1.2) && near(fat.sy, s), `fat ${JSON.stringify(fat)}`);
  const thin = flameScale(loop, s, 1 + 2 * FIRE_STEP);
  assert.ok(near(thin.sx, s * 0.6) && near(thin.sy, s * 1.5), `thin ${JSON.stringify(thin)}`);
  // Every later cycle runs between the two.
  const again = flameScale(loop, s, 1 + 3 * FIRE_STEP + 4 * 2 * FIRE_STEP);
  assert.ok(near(again.sx, s * 1.2, 1e-4) && near(again.sy, s, 1e-4), `cycle ${JSON.stringify(again)}`);
  const half = flameScale(loop, s, 1 + 1.5 * FIRE_STEP);
  assert.ok(near(half.sx, s * 0.9) && near(half.sy, s * 1.25), "linear between the two");
});

test("a flame pops in to long and thin in 0.06 s, then loops", () => {
  const s = FIRE_SIDE_BASE;
  const pop = { kind: "in" as const, start: 0, from: { sx: FIRE_GONE, sy: FIRE_GONE } };
  const mid = flameScale(pop, s, FIRE_STEP / 2);
  assert.ok(near(mid.sx, (FIRE_GONE + s * 0.6) / 2) && near(mid.sy, (FIRE_GONE + s * 1.5) / 2));
  const top = flameScale(pop, s, FIRE_STEP);
  assert.ok(near(top.sx, s * 0.6) && near(top.sy, s * 1.5));
  const fat = flameScale(pop, s, 2 * FIRE_STEP);
  assert.ok(near(fat.sx, s * 1.2) && near(fat.sy, s), "then the loop's first step");
});

test("a flame shrinks out to 0.01 over 0.4 s and stays there", () => {
  const out = { kind: "out" as const, start: 2, from: { sx: 0.5, sy: 1 } };
  const mid = flameScale(out, FIRE_SIDE_BASE, 2 + FIRE_OUT_SECONDS / 2);
  assert.ok(near(mid.sx, (0.5 + FIRE_GONE) / 2) && near(mid.sy, (1 + FIRE_GONE) / 2));
  assert.deepEqual(flameScale(out, FIRE_SIDE_BASE, 2 + FIRE_OUT_SECONDS), { sx: FIRE_GONE, sy: FIRE_GONE });
  assert.deepEqual(flameScale(out, FIRE_SIDE_BASE, 10), { sx: FIRE_GONE, sy: FIRE_GONE });
});

// ---------------------------------------------------------------------------
// Which flame burns

test("the upper flame burns while the swing falls, the lower once a click turns gravity up", () => {
  assert.equal(burningFlame(false, false), "upper");
  assert.equal(burningFlame(true, false), "lower");
  // Rotated gameplay swaps them (1971 against 1967).
  assert.equal(burningFlame(false, true), "lower");
  assert.equal(burningFlame(true, true), "upper");
});

test("becoming a swing shows all three: the back loops, one side pops in, the other stays at 0.01", () => {
  const fire = new SwingFire();
  fire.step({ ...swing(), mode: "cube" }, 0);
  assert.equal(fire.look(0), null, "a cube has no flames");
  fire.step(swing(), 1);
  assert.ok(fire.visible);
  assert.equal(fire.burning, "upper");
  assert.equal(fire.action("back").kind, "loop");
  assert.equal(fire.action("upper").kind, "in");
  assert.equal(fire.action("lower").kind, "out");
  const look = fire.look(1 + FIRE_STEP);
  assert.ok(look);
  assert.ok(near(look.upper.sy, FIRE_SIDE_BASE * 1.5), "the burning side is grown");
  assert.deepEqual(look.lower, { sx: FIRE_GONE, sy: FIRE_GONE }, "the other never grew");
});

test("a gravity flip swaps the side flames, each from the scale it has", () => {
  const fire = new SwingFire();
  fire.step(swing(), 0);
  // Fully grown and looping by now.
  const t = 0.5;
  const before = fire.look(t);
  assert.ok(before);
  fire.step(swing({ flipped: true }), t);
  assert.equal(fire.burning, "lower");
  assert.equal(fire.action("lower").kind, "in");
  assert.equal(fire.action("upper").kind, "out");
  assert.deepEqual(fire.action("upper").from, before.upper, "the upper shrinks from where it was");
  // A second click 0.1 s in: the upper turns back from its half-shrunk scale.
  const t2 = t + 0.1;
  const half = fire.look(t2);
  assert.ok(half);
  assert.ok(half.upper.sy < before.upper.sy && half.upper.sy > FIRE_GONE, "the upper is part-way out");
  fire.step(swing({ flipped: false }), t2);
  assert.equal(fire.burning, "upper");
  assert.deepEqual(fire.action("upper").from, half.upper);
  // Holding the same gravity changes nothing.
  fire.step(swing({ flipped: false }), t2 + 1 / 240);
  assert.equal(fire.action("upper").start, t2);
});

test("dying or leaving the swing hides the flames where they are; coming back starts them again", () => {
  const fire = new SwingFire();
  fire.step(swing(), 0);
  fire.step(swing({ dead: true }), 0.3);
  assert.equal(fire.look(0.3), null);
  assert.equal(fire.burning, null);
  assert.equal(fire.action("back").kind, "still");
  fire.step(swing({ mode: "ship" }), 0.5);
  assert.equal(fire.look(0.5), null);
  fire.step(swing({ flipped: true }), 1);
  assert.equal(fire.burning, "lower");
  assert.equal(fire.action("back").kind, "loop");
  assert.deepEqual(fire.action("upper").from, { sx: FIRE_GONE, sy: FIRE_GONE }, "the side flames start from 0.01");
});

test("each player has its own flames, and clearing puts both out", () => {
  const fires = new SwingFires();
  fires.of(1).step(swing(), 0);
  fires.of(2).step(swing({ flipped: true }), 0);
  assert.equal(fires.of(1).burning, "upper");
  assert.equal(fires.of(2).burning, "lower");
  fires.clear();
  assert.equal(fires.of(1).look(0), null);
  assert.equal(fires.of(2).look(0), null);
});

// ---------------------------------------------------------------------------
// Drawing

test("gravity turns the swing's art over no more, and every other flying mode still", () => {
  assert.equal(gravitySign("swing", true), 1);
  for (const mode of ["ship", "ufo", "wave", "robot", "spider", "cube", "ball"] as GameMode[]) {
    assert.equal(gravitySign(mode, true), -1, mode);
    assert.equal(gravitySign(mode, false), 1, mode);
  }
});

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

function playerAt(mode: GameMode, extra: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode, speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: false, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true, ...extra,
  };
}

const FIRE_QUAD: EffectQuad = { u0: 0.5, v0: 0.5, du: 0.01, dv: 0.02, unit: 7, w: 12, h: 16 };
const EFFECTS: EffectArt = { unit: 7, quad: (name) => (name === "fireBoost_001" ? FIRE_QUAD : null) };

function renderer(): PlayerRenderer {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  const icons = new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
  const p = new PlayerRenderer();
  (p as unknown as { icons: IconSet }).icons = icons;
  p.setUnits(new Map(p.pagesFor("swing").map((page, i) => [page, 11 + i])));
  p.setEffects(EFFECTS);
  return p;
}

test("an upside-down swing is drawn the right way up", { skip: NO_ICONS }, () => {
  const p = renderer();
  const white = { r: 255, g: 255, b: 255 };
  p.build(playerAt("swing", { flipped: true }), white, white, 0);
  assert.ok(p.data[3] > 0, "the swing's icon is not mirrored by gravity");
  p.setUnits(new Map(p.pagesFor("ship").map((page, i) => [page, 11 + i])));
  p.build(playerAt("ship", { flipped: true }), white, white, 0);
  assert.ok(p.data[3] < 0, "the ship's still is");
});

test("the thrusters are drawn first, under the icon, hung from their nozzles behind the swing", { skip: NO_ICONS }, () => {
  const p = renderer();
  const white = { r: 255, g: 255, b: 255 };
  const bare = p.build(playerAt("swing"), white, white, 0);
  const fire = new SwingFire();
  fire.step(swing(), 0);
  const look = fire.look(1);
  assert.ok(look);
  const n = p.build(playerAt("swing"), white, white, 0, undefined, look);
  assert.equal(n, bare + 3, "three flames more");
  const bytes = new Uint8Array(p.data.buffer);
  for (let i = 0; i < 3; i++) {
    assert.equal(bytes[i * INSTANCE_BYTES + 44], FIRE_QUAD.unit, `flame ${i} is off the effects page`);
    assert.ok(p.data[i * INSTANCE_FLOATS + 4] < 300 - 9, `flame ${i} is behind the swing`);
  }
  // The main flame, turned 90°, hangs straight back from (−14, 0): its centre
  // is half its stretched height further back.
  const back = look.back;
  assert.ok(near(p.data[4], 300 - 14 - (FIRE_QUAD.h / 2) * back.sy, 1e-4), `back flame at ${p.data[4]}`);
  assert.ok(near(p.data[5], 105, 1e-4));
  // The upper flame is above the swing, the lower below.
  assert.ok(p.data[2 * INSTANCE_FLOATS + 5] > 105 && p.data[INSTANCE_FLOATS + 5] < 105);
  // Upside down, the flames stay where they are: gravity does not turn them over.
  const flipped = p.build(playerAt("swing", { flipped: true }), white, white, 0, undefined, look);
  assert.equal(flipped, n);
  assert.ok(p.data[2 * INSTANCE_FLOATS + 5] > 105, "the upper flame is still on top");
  // Other modes never draw them, whatever is passed.
  p.setUnits(new Map(p.pagesFor("ship").map((page, i) => [page, 11 + i])));
  const shipBare = p.build(playerAt("ship"), white, white, 0);
  assert.equal(p.build(playerAt("ship"), white, white, 0, undefined, look), shipBare);
});

const uiPath = builtPath("assets/ui.json");
test("fireBoost_001 is packed on the interface's page, 12 by 16 units", { skip: existsSync(uiPath) ? false : "run `npm run assets` first" }, () => {
  const file = JSON.parse(readFileSync(uiPath, "utf8")) as UiArtFile;
  const art = file.images.fireBoost_001;
  assert.ok(art, "fireBoost_001 is missing from ui.json");
  assert.equal(art.w / art.pxPerUnit, 12);
  assert.equal(art.h / art.pxPerUnit, 16);
});

// ---------------------------------------------------------------------------
// The sparks

const PARTICLES = builtPath("assets/particles.json");
const NO_PARTICLES = existsSync(PARTICLES) ? false : "run `npm run assets` first";
const SQUARE: EffectQuad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, unit: 13, w: 32, h: 32 };

function sparksFor(state: PlayerState, burning: "upper" | "lower" | null, ticks = 12): { p: PlayerParticles; ys: number[]; xs: number[]; out: Uint8Array; n: number } {
  const p = new PlayerParticles();
  p.load(JSON.parse(readFileSync(PARTICLES, "utf8")) as ParticleFile, SQUARE);
  for (let i = 0; i < ticks; i++) p.update(state, 1 / 60, state.flipped, burning);
  // Only the two spark systems: the swing's idle thruster fire (+439) is
  // under the player too. [gdp toggleSwingMode :152606]
  const slots = (p as unknown as { slots: Array<{ name: string; emitter: ParticleEmitter }> }).slots;
  const out = new Float32Array(400 * INSTANCE_FLOATS);
  const bytes = new Uint8Array(out.buffer);
  const quad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, sheet: 13, rotated: 0 };
  let n = 0;
  for (const slot of slots) if (slot.name.startsWith("spark")) n = slot.emitter.bake(out, bytes, n, quad);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    xs.push(out[i * INSTANCE_FLOATS + 4]);
    ys.push(out[i * INSTANCE_FLOATS + 5]);
  }
  return { p, xs, ys, out: bytes, n };
}

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

test("only the burning side sparks, up and back from the upper flame, down and back from the lower", { skip: NO_PARTICLES }, () => {
  const state = playerAt("swing");
  const none = sparksFor(state, null);
  assert.equal(none.n, 0, "no sparks without a burning flame");
  const upper = sparksFor(state, "upper");
  assert.ok(upper.ys.length > 0, "the upper flame sparks");
  assert.ok(mean(upper.ys) > 105 + 10 && mean(upper.xs) < 300 - 9.5, `upper sparks at ${mean(upper.xs)}, ${mean(upper.ys)}`);
  const lower = sparksFor(playerAt("swing", { flipped: true }), "lower");
  assert.ok(lower.ys.length > 0, "the lower flame sparks");
  assert.ok(mean(lower.ys) < 105 - 10 && mean(lower.xs) < 300 - 9.5, `lower sparks at ${mean(lower.xs)}, ${mean(lower.ys)}`);
  // A dead swing stops them.
  const dead = sparksFor(playerAt("swing", { dead: true }), "upper");
  assert.equal(dead.n, 0);
});

test("the sparks run orange to red", { skip: NO_PARTICLES }, () => {
  const { out: bytes, n } = sparksFor(playerAt("swing"), "upper", 3);
  assert.ok(n > 0);
  for (let i = 0; i < n; i++) {
    const o = i * INSTANCE_BYTES;
    assert.ok(bytes[o + 40] > bytes[o + 41] && bytes[o + 42] < 64, `spark ${i} is ${bytes[o + 40]},${bytes[o + 41]},${bytes[o + 42]}`);
  }
});
