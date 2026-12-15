// The mirror portal's flip as the players see it: levelFlipping, and what
// waits for it to end.
// [gdp PlayerObject::levelFlipping :145142-145153; GJBaseGameLayer::isFlipping
//  :433178-433184, toggleFlipped :449100-449158, flipFinished :433152-433162;
//  PlayerObject::levelWillFlip :147801-147806, levelFlipFinished
//  :148275-148296, activateStreak :147628, placeStreakPoint :148175,
//  hitGround :150096, update :161119]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { NO_INPUT, STREAK_OFF, STREAK_ON, STREAK_SOFT_OFF, type PlayerState, type Sim } from "../src/physics/types";
import { MIRROR_FLIP_TICKS } from "../src/physics/sim";
import type { Player } from "../src/physics/player";
import { PlayerParticles } from "../src/render/playerParticles";
import type { EffectQuad } from "../src/render/effects";
import type { ParticleFile } from "../src/assets/miscTypes";
import type { GameMode } from "../src/level/types";
import { builtPath } from "./helpers";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

const MIRROR_ON = 45;
const MIRROR_OFF = 46;

function flying(mode: GameMode, extra: Placed[]): Sim {
  return simOn(emptyLevel(extra), { x: 315, y: 105 }, mode);
}

/** Steps until the view is mirrored; returns how many steps it took. */
function toMirror(sim: Sim, input = NO_INPUT): number {
  for (let i = 1; i <= 400; i++) {
    sim.step(input);
    if (sim.state.mirrored) return i;
  }
  throw new Error("never met the mirror portal");
}

test("the level is flipping for 0.4 s after a mirror portal, and not before", () => {
  assert.equal(MIRROR_FLIP_TICKS, 96);
  const sim = flying("wave", [{ id: MIRROR_ON, x: 400, y: 105 }]);
  sim.step(NO_INPUT);
  assert.equal(sim.state.flipping, false);
  // Up and down, to stay clear of the floor.
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step({ jump: sim.state.y < 105, left: false, right: false });
  assert.equal(sim.state.mirrored, true);
  assert.equal(sim.state.flipping, true);
  let on = 0;
  let hold = false;
  while (sim.state.flipping && on < 500) {
    hold = sim.state.y < 105;
    sim.step({ jump: hold, left: false, right: false });
    on++;
  }
  assert.equal(on, MIRROR_FLIP_TICKS);
});

test("the flip stops the streak hard, nothing starts it while flipping, and a flyer's comes back when it ends", () => {
  const sim = flying("wave", [{ id: MIRROR_ON, x: 400, y: 105 }]);
  const hold = (): { jump: boolean; left: boolean; right: boolean } => ({ jump: sim.state.y < 105, left: false, right: false });
  sim.step(hold());
  assert.equal(sim.state.streak, STREAK_ON);
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step(hold());
  assert.equal(sim.state.streak, STREAK_OFF);
  // activateStreak returns at once while the level flips.
  (sim.state as unknown as Player).activateStreak();
  assert.equal(sim.state.streak, STREAK_OFF);
  for (let i = 0; i < MIRROR_FLIP_TICKS - 1; i++) sim.step(hold());
  assert.equal(sim.state.flipping, true);
  assert.equal(sim.state.streak, STREAK_OFF);
  sim.step(hold());
  assert.equal(sim.state.flipping, false);
  assert.equal(sim.state.streak, STREAK_ON);
});

test("a cube's streak is left soft-stopped when the flip ends", () => {
  const sim = simOn(emptyLevel([{ id: MIRROR_ON, x: 400, y: 45 }]), { x: 315 });
  toMirror(sim);
  assert.equal(sim.state.streak, STREAK_OFF);
  stepN(sim, NO_INPUT, MIRROR_FLIP_TICKS);
  assert.equal(sim.state.flipping, false);
  assert.equal(sim.state.streak, STREAK_SOFT_OFF);
});

test("a portal that leaves the view as it is does nothing to the streak", () => {
  const sim = flying("ship", [{ id: MIRROR_OFF, x: 400, y: 105 }]);
  for (let i = 0; i < 150; i++) sim.step({ jump: sim.state.y < 105, left: false, right: false });
  assert.ok(sim.state.x > 430);
  assert.equal(sim.state.flipping, false);
  assert.equal(sim.state.streak, STREAK_ON);
});

test("a mirror portal with no effects turns the view at once: the streak stops, but no flip runs", () => {
  const sim = flying("ship", [{ id: MIRROR_ON, x: 400, y: 105, props: { 116: "1" } }]);
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step({ jump: sim.state.y < 105, left: false, right: false });
  assert.equal(sim.state.mirrored, true);
  assert.equal(sim.state.flipping, false);
  assert.equal(sim.state.streak, STREAK_OFF);
});

test("a snapshot keeps the flip's clock; a checkpoint's view is set with no flip", () => {
  const sim = flying("ship", [{ id: MIRROR_ON, x: 400, y: 105 }]);
  const hold = (): { jump: boolean; left: boolean; right: boolean } => ({ jump: sim.state.y < 105, left: false, right: false });
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step(hold());
  for (let i = 0; i < 40; i++) sim.step(hold());
  const snap = sim.snapshot();
  for (let i = 0; i < 80; i++) sim.step(hold());
  assert.equal(sim.state.flipping, false);
  sim.restore(snap);
  assert.equal(sim.state.flipping, true);
  let left = 0;
  while (sim.state.flipping && left < 200) {
    sim.step(hold());
    left++;
  }
  assert.equal(left, MIRROR_FLIP_TICKS - 40);
  sim.respawnFrom(snap);
  assert.equal(sim.state.mirrored, true);
  assert.equal(sim.state.flipping, false);
});

const PARTICLES = builtPath("assets/particles.json");
const SKIP = existsSync(PARTICLES) ? false : "run `npm run assets` first";
const SQUARE: EffectQuad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, unit: 13, w: 32, h: 32 };
const DT = 1 / 60;

function playerAt(mode: GameMode, extra: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode, speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: true, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true, ...extra,
  };
}

function loaded(): PlayerParticles {
  const p = new PlayerParticles();
  p.load(JSON.parse(readFileSync(PARTICLES, "utf8")) as ParticleFile, SQUARE);
  return p;
}

test("no dust and no landing puff while the level flips", { skip: SKIP }, () => {
  const p = loaded();
  // In the air, then down on the ground mid flip: nothing at all.
  p.frame(playerAt("cube", { onGround: false, flipping: true }), false, DT);
  let most = 0;
  for (let i = 0; i < 30; i++) most = Math.max(most, p.frame(playerAt("cube", { flipping: true }), false, DT));
  assert.equal(most, 0);
  // The flip over, the dust runs again; the landing it missed is not made up.
  let after = 0;
  for (let i = 0; i < 30; i++) after = p.frame(playerAt("cube"), false, DT);
  assert.ok(after > 5, `dust after the flip: ${after}`);

  // The same landing with no flip throws the puff at once.
  const q = loaded();
  q.frame(playerAt("cube", { onGround: false }), false, DT);
  const first = q.frame(playerAt("cube"), false, DT);
  assert.ok(first > 0, "a landing puff");
});
