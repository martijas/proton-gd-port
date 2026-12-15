// The platformer's standing-jump squash: animatePlatformerJump,
// exitPlatformerAnimateJump and stopPlatformerJumpAnimation.
// [gdp PlayerObject::animatePlatformerJump :145286-145388;
//  exitPlatformerAnimateJump :142268-142294; stopPlatformerJumpAnimation
//  :142312-142330; callers updateJump :155908, bumpPlayer :157068-157075,
//  ringJump :160267, updateMove :149506 and :149558-149559,
//  collidedWithObjectInternal :151982 and :152166, startDashing :148586]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { squashOnSide, squashRunning, squashScale, type JumpSquash } from "../src/physics/platformerJump";
import { NO_INPUT, type PlayerInput, type PlayerState, type Sim } from "../src/physics/types";
import { PlayerRenderer } from "../src/render/player";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { builtPath } from "./helpers";
import { emptyLevel, makeHeader, type Placed, simOn, stepN, settle } from "./levelKit";

const JUMP: PlayerInput = { jump: true, left: false, right: false };
const RIGHT: PlayerInput = { jump: false, left: false, right: true };
const JUMP_RIGHT: PlayerInput = { jump: true, left: false, right: true };
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

function squash(over: Partial<JumpSquash> = {}): JumpSquash {
  return { start: 0, k: 1, side: false, gravity: 1, fromX: 1, fromY: 1, exit: -1, exitX: 1, exitY: 1, ...over };
}

const squashOf = (sim: Sim): JumpSquash | null => sim.state.squash ?? null;

function plat(extra: Placed[] = []): Sim {
  const sim = simOn(emptyLevel(extra, makeHeader({ platformer: true })), { x: 315 });
  settle(sim);
  return sim;
}

test("the three legs: tall and thin, short and wide, then back", () => {
  const s = squash();
  assert.deepEqual(squashScale(s, 0), { sx: 1, sy: 1 });
  const a = squashScale(s, 24); // 0.1 s
  assert.ok(near(a.sx, Math.fround(0.8)) && near(a.sy, 1.35), JSON.stringify(a));
  const b = squashScale(s, 24 + 60); // + 0.25 s
  assert.ok(near(b.sx, Math.fround(1.1)) && near(b.sy, Math.fround(0.9)), JSON.stringify(b));
  assert.deepEqual(squashScale(s, 120), { sx: 1, sy: 1 });
  // Ease in and out at rate 2: half the way at half the time, an eighth at a quarter.
  const half = squashScale(s, 12);
  assert.ok(near(half.sy, 1 + 0.35 * 0.5), JSON.stringify(half));
  const quarter = squashScale(s, 6);
  assert.ok(near(quarter.sy, 1 + 0.35 * 0.125), JSON.stringify(quarter));
  assert.equal(squashRunning(s, 119), true);
  assert.equal(squashRunning(s, 120), false);
});

test("a red pad's 1.2 stretches further, on its side the axes trade, and gravity shortens it", () => {
  const red = squashScale(squash({ k: 1.2 }), 24);
  assert.ok(near(red.sy, 1.2 * 1.35) && near(red.sx, Math.fround(0.8)));
  const side = squash({ side: true });
  const a = squashScale(side, 24);
  assert.ok(near(a.sx, 1.35) && near(a.sy, Math.fround(0.8)), JSON.stringify(a));
  const b = squashScale(side, 84);
  assert.ok(near(b.sx, Math.fround(0.9)) && near(b.sy, Math.fround(1.1)), JSON.stringify(b));
  for (const [deg, on] of [[0, false], [45.9, false], [46, true], [-90, true], [134.9, true], [135, false], [226, true], [314.5, true], [315, false], [450, false]] as const) {
    assert.equal(squashOnSide(deg), on, `${deg}`);
  }
  // Twice the gravity, half the time.
  const fast = squash({ gravity: 2 });
  assert.ok(near(squashScale(fast, 12).sy, 1.35));
  assert.equal(squashRunning(fast, 60), false);
});

test("the exit eases back in 0.1 s from where the squash was", () => {
  const s = squash({ exit: 24, exitX: 0.8, exitY: 1.35 });
  assert.deepEqual(squashScale(s, 24), { sx: 0.8, sy: 1.35 });
  const mid = squashScale(s, 36);
  assert.ok(near(mid.sx, 0.9) && near(mid.sy, 1.175), JSON.stringify(mid));
  const done = squashScale(s, 48);
  assert.ok(near(done.sx, 1) && near(done.sy, 1), JSON.stringify(done));
  assert.deepEqual(squashScale(s, 49), { sx: 1, sy: 1 });
  assert.equal(squashRunning(s, 30), false, "tag 13 is gone once it exits");
});

test("a platformer cube that jumps standing still squashes; a classic one does not", () => {
  const sim = plat();
  assert.equal(squashOf(sim), null);
  stepN(sim, JUMP, 1);
  const s = squashOf(sim);
  assert.ok(s, "the jump started a squash");
  assert.equal(s.k, 1);
  assert.equal(s.side, false);
  assert.equal(s.exit, -1);
  stepN(sim, JUMP, 23);
  const at = squashScale(sim.state.squash, sim.state.clock);
  assert.ok(at.sy > 1.3 && at.sx < 0.85, JSON.stringify(at));

  const classic = simOn(emptyLevel(), { x: 315 });
  settle(classic);
  stepN(classic, JUMP, 1);
  assert.equal(classic.state.squash ?? null, null);
});

test("with a direction held there is no squash, and steering mid-jump ends one", () => {
  const moving = plat();
  stepN(moving, JUMP_RIGHT, 1);
  assert.equal(moving.state.squash, null, "a direction held: the cube spins instead");

  const sim = plat();
  stepN(sim, JUMP, 10);
  assert.equal(sim.state.squash?.exit, -1);
  const before = squashScale(sim.state.squash, sim.state.clock);
  stepN(sim, RIGHT, 3);
  const s = sim.state.squash;
  assert.ok(s && s.exit >= 0, "steering ended it");
  assert.ok(s.exitY >= before.sy && s.exitY > 1, "from the scale it had");
  stepN(sim, RIGHT, 24);
  assert.deepEqual(squashScale(sim.state.squash, sim.state.clock), { sx: 1, sy: 1 });
});

test("bumping its head ends the squash; a plain landing does not", () => {
  // A ceiling two blocks over the floor's top.
  const roof: Placed[] = [];
  for (let x = 225; x < 420; x += 30) roof.push({ id: 1, x, y: 15 + 30 * 3 });
  const sim = plat(roof);
  stepN(sim, JUMP, 1);
  assert.equal(sim.state.squash?.exit, -1);
  let exitAt = -1;
  for (let t = 0; t < 60 && exitAt < 0; t++) {
    stepN(sim, NO_INPUT, 1);
    if (sim.state.squash && sim.state.squash.exit >= 0) exitAt = sim.tick;
  }
  assert.ok(exitAt > 0, "the head contact ended it");
  assert.ok(sim.state.y > 45 + 20, "while still up at the ceiling");

  // In the open the cube comes down and lands with the sequence left alone.
  const open = plat();
  stepN(open, JUMP, 1);
  for (let guard = 0; guard < 400; guard++) {
    stepN(open, NO_INPUT, 1);
    if (open.state.onGround) break;
  }
  assert.equal(open.state.squash?.exit, -1);
});

test("a pad squashes a standing cube, the red one by 1.2", () => {
  const onPad = (id: number, y: number): Sim => {
    const sim = simOn(emptyLevel([{ id, x: 315, y }], makeHeader({ platformer: true })), { x: 315 });
    for (let guard = 0; guard < 60 && !sim.state.squash; guard++) stepN(sim, NO_INPUT, 1);
    return sim;
  };
  const yellow = onPad(35, 32);
  assert.equal(yellow.state.squash?.k, 1);
  assert.ok(yellow.state.yVel > 0, "launched");
  assert.equal(onPad(1332, 33.5).state.squash?.k, 1.2);
});

test("a checkpoint keeps the squash with the player", () => {
  const sim = plat();
  stepN(sim, JUMP, 5);
  const snap = sim.snapshot();
  const kept = sim.state.squash;
  stepN(sim, RIGHT, 5);
  assert.notEqual(sim.state.squash, kept);
  sim.restore(snap);
  assert.equal(sim.state.squash, kept);
});

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

test("the renderer draws the cube stretched by the squash", { skip: NO_ICONS }, () => {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  const r = new PlayerRenderer();
  (r as unknown as { icons: IconSet }).icons = new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
  r.setUnits(new Map(r.pagesFor("cube").map((page, i) => [page, 11 + i])));
  const state: PlayerState = {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode: "cube", speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: false, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 24, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true,
  };
  const white = { r: 255, g: 255, b: 255 };
  // Each instance's two axes, from the 2x2 the batch is given.
  const axes = (): Array<[number, number]> => {
    const n = r.build(state, white, white, 0);
    assert.ok(n > 0);
    const out: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const d = r.data.subarray(i * INSTANCE_FLOATS, (i + 1) * INSTANCE_FLOATS);
      out.push([Math.hypot(d[0], d[1]), Math.hypot(d[2], d[3])]);
    }
    return out;
  };
  const plain = axes();
  state.squash = squash();
  const stretched = axes();
  assert.equal(stretched.length, plain.length);
  for (let i = 0; i < plain.length; i++) {
    // One axis at 0.8 and the other at 1.35; which is which depends on how the frame is packed.
    const ratios = [stretched[i][0] / plain[i][0], stretched[i][1] / plain[i][1]].sort((x, y) => x - y);
    assert.ok(near(ratios[0], Math.fround(0.8), 1e-4) && near(ratios[1], 1.35, 1e-4), `layer ${i}: ${ratios}`);
  }
});
