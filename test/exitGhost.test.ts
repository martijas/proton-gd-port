// The ghost a dual's leaving player makes: playExitDualEffect's SimplePlayer.
// [gdp GJBaseGameLayer::playExitDualEffect :421039-421163;
//  PlayerObject::getSecondColor :145985-145991]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { NO_INPUT } from "../src/physics/types";
import { ExitGhosts, EXIT_GHOST_SECONDS, EXIT_GHOST_SLIDE, exitGhostMode, exitGhostPose, type ExitGhostStart } from "../src/render/exitGhost";
import { PlayerRenderer } from "../src/render/player";
import { affine } from "../src/engine/math";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import { INSTANCE_BYTES, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { builtPath } from "./helpers";
import { emptyLevel, simOn } from "./levelKit";

const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;
const RED = { r: 255, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };

function start(over: Partial<ExitGhostStart> = {}): ExitGhostStart {
  return { mode: "ball", x: 200, y: 120, scale: 1, rotation: 30, mirrored: false, colour1: RED, colour2: BLUE, ...over };
}

test("the ghost fades, slides left, shrinks to a tenth and turns half a turn in 0.4 s", () => {
  const g = start();
  const first = exitGhostPose(g, 0)!;
  assert.deepEqual(first, { x: 200, y: 120, scaleX: 1, scaleY: 1, rotation: 30, alpha: 1 });
  const half = exitGhostPose(g, EXIT_GHOST_SECONDS / 2)!;
  assert.ok(near(half.x, 200 - EXIT_GHOST_SLIDE / 2));
  assert.ok(near(half.scaleX, 0.55) && near(half.scaleY, 0.55));
  assert.ok(near(half.rotation, 120));
  assert.ok(near(half.alpha, 0.5));
  const late = exitGhostPose(g, EXIT_GHOST_SECONDS - 1e-6)!;
  assert.ok(near(late.x, 200 - 124.63, 1e-2));
  assert.ok(near(late.scaleX, 0.1, 1e-4));
  assert.ok(near(late.rotation, 210, 1e-2));
  assert.equal(exitGhostPose(g, EXIT_GHOST_SECONDS), null);
});

test("in a mirrored view it is turned over, slides right and keeps its sign as it shrinks", () => {
  const g = start({ mirrored: true, scale: 0.6 });
  const first = exitGhostPose(g, 0)!;
  assert.equal(first.scaleX, -0.6);
  assert.equal(first.scaleY, 0.6);
  assert.equal(first.rotation, -30);
  const half = exitGhostPose(g, EXIT_GHOST_SECONDS / 2)!;
  assert.ok(near(half.x, 200 + EXIT_GHOST_SLIDE / 2));
  assert.ok(near(half.scaleX, -0.35) && near(half.scaleY, 0.35));
  assert.ok(near(half.rotation, 60));
});

test("a swing's ghost is the cube; every other mode's is its own icon", () => {
  assert.equal(exitGhostMode("swing"), "cube");
  assert.equal(exitGhostMode("cube"), "cube");
  for (const mode of ["ship", "ball", "ufo", "wave", "robot", "spider"] as const) assert.equal(exitGhostMode(mode), mode);
});

test("the ghosts age with the clock and go after 0.4 s", () => {
  const ghosts = new ExitGhosts();
  assert.equal(ghosts.mode, null);
  ghosts.add(start({ mode: "swing" }));
  assert.equal(ghosts.mode, "cube");
  ghosts.update(0.2);
  let seen = 0;
  ghosts.each((_s, pose) => {
    seen++;
    assert.ok(near(pose.alpha, 0.5));
  });
  assert.equal(seen, 1);
  ghosts.update(0.2);
  assert.equal(ghosts.size, 0);
});

test("the dual's other player leaves a wave that says what it was and how it was turned", () => {
  // A spike in player 1's way: it dies, and player 2 leaves the dual.
  const sim = simOn(emptyLevel([{ id: 8, x: 465, y: 45 }]), { x: 315, dual: true }, "ball");
  let made = null;
  for (let i = 0; i < 600 && !made; i++) {
    sim.step(NO_INPUT);
    made = sim.waves.find((w) => w.cause === "exitDual") ?? null;
  }
  assert.ok(made, "a dual ended");
  assert.equal(made.mode, "ball");
  assert.equal(typeof made.rotation, "number");
  assert.ok(Number.isFinite(made.rotation));
});

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

test("the renderer draws the bare icon in the player's two colours, faded", { skip: NO_ICONS }, () => {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  const r = new PlayerRenderer();
  (r as unknown as { icons: IconSet }).icons = new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
  const bytes = new Uint8Array(r.data.buffer);
  const look = (n: number): { tints: string[]; alphas: number[]; xs: number[] } => {
    const tints: string[] = [];
    const alphas: number[] = [];
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const o = i * INSTANCE_BYTES;
      tints.push(`${bytes[o + 40]},${bytes[o + 41]},${bytes[o + 42]}`);
      alphas.push(bytes[o + 43]);
      xs.push(r.data[i * INSTANCE_FLOATS + 4]);
    }
    return { tints, alphas, xs };
  };
  // A ship's ghost is the ship alone: fewer instances than the ship with its rider.
  r.setUnits(new Map(r.pagesFor("ship").map((page, i) => [page, 11 + i])));
  const matrix = affine(100, 50, 0, 1, 1);
  const bare = r.buildSimple("ship", matrix, RED, BLUE, 1);
  assert.ok(bare > 0);
  const shown = look(bare);
  assert.ok(shown.tints.includes("255,0,0"), "colour 1");
  assert.ok(shown.alphas.every((a) => a === 255));
  const ridden = r.build({
    x: 100, y: 50, yVel: 0, xSpeed: 5.193, xVel: 0, mode: "ship", speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: false, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true,
  }, RED, BLUE, 0);
  assert.ok(ridden > bare, `${ridden} with the rider, ${bare} without`);

  // Half faded, every layer is at half alpha; wholly faded, nothing is drawn.
  const half = r.buildSimple("ship", matrix, RED, BLUE, 0.5);
  assert.equal(half, bare);
  assert.ok(look(half).alphas.every((a) => a === 128));
  assert.equal(r.buildSimple("ship", matrix, RED, BLUE, 0), 0);

  // A ball, a wave and a cube each draw their own.
  for (const mode of ["ball", "wave", "cube", "ufo"] as const) {
    r.setUnits(new Map(r.pagesFor(mode).map((page, i) => [page, 11 + i])));
    assert.ok(r.buildSimple(mode, matrix, RED, BLUE, 1) > 0, mode);
  }
});
