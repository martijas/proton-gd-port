// The player's particle systems when it dies, is hidden, or stops being
// there: stopParticles, resetAllParticles and removeAllParticles.
// [gdp PlayerObject::stopParticles :142216-142223 (from playerDestroyed
//  :149948); resetAllParticles :142181-142198 (from toggleVisibility
//  :148249-148255); removeAllParticles :141897-141916 (from
//  GJBaseGameLayer::removePlayer2 :420913-420922)]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { PlayerParticles } from "../src/render/playerParticles";
import type { EffectQuad } from "../src/render/effects";
import type { ParticleFile } from "../src/assets/miscTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { GameMode } from "../src/level/types";
import type { PlayerState } from "../src/physics/types";
import { builtPath } from "./helpers";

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

/** Runs `n` frames and returns the instance count after each. */
function run(p: PlayerParticles, state: PlayerState | null, n: number, hidden = false): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(p.frame(state, hidden, DT));
  return out;
}

/** The x of every instance after the last frame. */
function xs(p: PlayerParticles): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.instances; i++) out.push(p.data[i * INSTANCE_FLOATS + 4]);
  return out;
}

test("a cube that dies on the ground stops throwing dust, and what is out fades away", { skip: SKIP }, () => {
  const p = loaded();
  // Standing from the first frame on, so there is no landing puff: only dust.
  p.frame(playerAt("cube"), true, DT);
  const alive = run(p, playerAt("cube"), 30);
  assert.ok(alive[29] > 5, `dust while running: ${alive[29]}`);
  const dead = run(p, playerAt("cube", { dead: true }), 90);
  assert.ok(dead[0] > 0, "the dust already out is still there on the frame it dies");
  for (let i = 1; i < dead.length; i++) assert.ok(dead[i] <= dead[i - 1], `nothing new at frame ${i}: ${dead[i - 1]} -> ${dead[i]}`);
  assert.equal(dead[89], 0, "and it is all gone before the respawn");
});

test("a ship that had touched a floor stops its exhaust when it dies", { skip: SKIP }, () => {
  const p = loaded();
  p.frame(playerAt("ship"), true, DT);
  const alive = run(p, playerAt("ship"), 30);
  assert.ok(alive[29] > 0, "exhaust while flying");
  const dead = run(p, playerAt("ship", { dead: true }), 120);
  for (let i = 1; i < dead.length; i++) assert.ok(dead[i] <= dead[i - 1], `nothing new at frame ${i}`);
  assert.equal(dead[119], 0);
});

test("hiding the player clears its particles at once, and showing it standing makes no landing puff", { skip: SKIP }, () => {
  const p = loaded();
  p.frame(playerAt("cube"), true, DT);
  run(p, playerAt("cube"), 30);
  assert.ok(p.instances > 0);
  assert.equal(p.frame(playerAt("cube"), true, DT), 0);
  assert.equal(p.instances, 0);
  // Hidden in the air, shown again on the ground.
  run(p, playerAt("cube", { onGround: false, x: 400 }), 10, true);
  run(p, playerAt("cube", { x: 500 }), 5, true);
  const shown = run(p, playerAt("cube", { x: 500 }), 3);
  assert.ok(shown[2] > 0, "the dust starts again");
  assert.equal(p.instances - p.underCount, 0, "with no landing puff over the player");
  for (const x of xs(p)) assert.ok(x > 450, `no old particle left where it was hidden: ${x}`);
});

test("an upside-down player's dust keeps its aim through a hide", { skip: SKIP }, () => {
  const ys = (p: PlayerParticles): number => {
    let sum = 0;
    for (let i = 0; i < p.instances; i++) sum += p.data[i * INSTANCE_FLOATS + 5];
    return sum / p.instances;
  };
  const state = playerAt("cube", { flipped: true });
  const plain = loaded();
  plain.frame(state, true, DT);
  run(plain, state, 40);
  const hidden = loaded();
  hidden.frame(state, true, DT);
  run(hidden, state, 40);
  hidden.frame(state, true, DT);
  run(hidden, state, 40);
  // The dust after the hide sits where it would have without one.
  assert.ok(Math.abs(ys(plain) - ys(hidden)) < 3, `${ys(plain)} against ${ys(hidden)}`);
});

test("a player that goes takes its particles with it, and the next starts afresh", { skip: SKIP }, () => {
  const p = loaded();
  assert.equal(p.frame(null, false, DT), 0);
  p.frame(playerAt("cube"), true, DT);
  run(p, playerAt("cube"), 30);
  assert.ok(p.instances > 0);
  assert.equal(p.frame(null, false, DT), 0);
  assert.equal(p.instances, 0);
  // The second player of the next dual, in the air: nothing yet, then its landing puff.
  run(p, playerAt("cube", { onGround: false }), 5);
  assert.equal(p.instances, 0);
  run(p, playerAt("cube"), 3);
  assert.ok(p.instances - p.underCount > 0, "a fresh landing puff");
});
