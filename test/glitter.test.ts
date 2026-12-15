// The level's glitter: one screen-filling particle system that runs while a
// player has been put in a flying mode, unless BG Effect Off hid it or Low
// Detail Mode is on.
// [gdp PlayLayer::init :107009-107025; setupHasCompleted :106251-106262;
//  updateEffectPositions :91821-91835; toggleGlitter :87773-87788;
//  toggleBGEffectVisibility :92292-92303; GJBaseGameLayer::switchToFlyMode
//  :420245; playerWillSwitchMode :462531-462533; PlayLayer::resetLevel
//  :105838, :105903, :105912]

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ParticleFile } from "../src/assets/miscTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { GameMode } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { Glitter, glitterEmits, type GlitterFrame } from "../src/render/glitter";
import { builtPath } from "../tools/paths";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const SHIP_PORTAL = 13;
const CUBE_PORTAL = 12;
const BALL_PORTAL = 47;
const UFO_PORTAL = 111;
const DUAL_PORTAL = 286;
const BG_EFFECT_ON = 1818;
const BG_EFFECT_OFF = 1819;

const startIn = (mode: GameMode) => ({ visuals: true, start: { x: 15, y: 45, mode } });
const wanted = (sim: Sim): boolean => sim.triggers.visual.glitter;

function stepTo(sim: Sim, x: number): void {
  for (let i = 0; i < 2000 && sim.state.x < x; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.x >= x && !sim.state.dead);
}

test("a level that starts in a flying mode starts with the glitter wanted", () => {
  assert.equal(wanted(makeSim(emptyLevel(), undefined, startIn("cube"))), false);
  assert.equal(wanted(makeSim(emptyLevel(), undefined, startIn("ball"))), false);
  for (const mode of ["ship", "ufo", "wave", "swing"] as const) {
    assert.equal(wanted(makeSim(emptyLevel(), undefined, startIn(mode))), true, mode);
  }
});

test("a flying portal turns it on and any other mode portal turns it off", () => {
  const portals: Placed[] = [
    { id: SHIP_PORTAL, x: 150, y: 45 },
    { id: CUBE_PORTAL, x: 300, y: 45 },
    { id: UFO_PORTAL, x: 450, y: 45 },
    { id: BALL_PORTAL, x: 600, y: 45 },
  ];
  const sim = makeSim(emptyLevel(portals), undefined, startIn("cube"));
  stepTo(sim, 100);
  assert.equal(wanted(sim), false);
  stepTo(sim, 200);
  assert.equal(sim.state.mode, "ship");
  assert.equal(wanted(sim), true);
  stepTo(sim, 350);
  assert.equal(wanted(sim), false, "the cube portal");
  stepTo(sim, 500);
  assert.equal(wanted(sim), true, "the UFO portal");
  stepTo(sim, 650);
  assert.equal(wanted(sim), false, "the ball portal");
});

test("a dual portal that starts a dual turns it off", () => {
  // [gdp GJBaseGameLayer::toggleDualMode :462663 -> playerWillSwitchMode :462531-462533]
  const sim = makeSim(emptyLevel([{ id: DUAL_PORTAL, x: 150, y: 45 }]), undefined, startIn("ufo"));
  stepTo(sim, 100);
  assert.equal(wanted(sim), true);
  stepTo(sim, 200);
  assert.ok(sim.state2, "the dual began");
  assert.equal(wanted(sim), false);
});

test("a portal to the mode the player is already in still counts", () => {
  // A cube portal met as a cube turns the glitter off, were it on.
  const sim = makeSim(emptyLevel([{ id: CUBE_PORTAL, x: 150, y: 45 }]), undefined, startIn("cube"));
  sim.triggers.visual.glitter = true;
  stepTo(sim, 200);
  assert.equal(wanted(sim), false);
});

test("a respawn turns it off unless the checkpoint's player flies", () => {
  const sim = makeSim(emptyLevel([{ id: SHIP_PORTAL, x: 150, y: 45 }, { id: CUBE_PORTAL, x: 300, y: 45 }]), undefined, startIn("cube"));
  stepTo(sim, 50);
  const asCube = sim.snapshot();
  stepTo(sim, 200);
  const asShip = sim.snapshot();
  assert.equal(wanted(sim), true);
  sim.respawnFrom(asCube);
  assert.equal(wanted(sim), false);
  stepTo(sim, 350);
  assert.equal(wanted(sim), false);
  sim.respawnFrom(asShip);
  assert.equal(wanted(sim), true, "loading a flying player turns it on again");
});

test("BG Effect Off hides the glitter and leaves it wanted", () => {
  const sim = makeSim(
    emptyLevel([
      { id: BG_EFFECT_OFF, x: 100, y: 300 },
      { id: BG_EFFECT_ON, x: 250, y: 300 },
    ]),
    undefined,
    startIn("ship"),
  );
  const v = sim.triggers.visual;
  assert.equal(glitterEmits(v.glitter, v.bgEffectHidden, false), true);
  stepTo(sim, 130);
  assert.equal(v.glitter, true);
  assert.equal(glitterEmits(v.glitter, v.bgEffectHidden, false), false);
  stepTo(sim, 280);
  assert.equal(glitterEmits(v.glitter, v.bgEffectHidden, false), true);
  // Low Detail Mode never has it.
  assert.equal(glitterEmits(true, false, true), false);
});

function loaded(): Glitter {
  const file = JSON.parse(readFileSync(builtPath("assets/particles.json"), "utf8")) as ParticleFile;
  const g = new Glitter();
  g.load(file, { u0: 0, v0: 0, du: 1, dv: 1, unit: 0 } as Parameters<Glitter["load"]>[1]);
  return g;
}

const FRAME: GlitterFrame = { dt: 1 / 60, x: 1000, y: 200, screenWide: 480, screenHigh: 320, emitting: true, colour: { r: 255, g: 0, b: 128 } };

test("the system fills the screen about the view's middle, in player 1's colour", () => {
  const g = loaded();
  assert.ok(g.ready);
  assert.equal(g.frame({ ...FRAME, emitting: false }), 0, "made stopped");
  let n = 0;
  for (let i = 0; i < 120; i++) n = g.frame(FRAME);
  assert.ok(n > 10 && n <= 30, `${n} squares of at most 30`);
  const bytes = new Uint8Array(g.data.buffer);
  let wide = 0;
  for (let i = 0; i < n; i++) {
    const x = g.data[i * INSTANCE_FLOATS + 4];
    const y = g.data[i * INSTANCE_FLOATS + 5];
    // The spread is the window over 1.8 across and half of it up, and a
    // square drifts at most 20 a second for at most 1.8 s.
    assert.ok(Math.abs(x - 1000) <= 480 / 1.8 + 0.001, `x ${x}`);
    assert.ok(Math.abs(y - 200) <= 160 + 36 + 0.001, `y ${y}`);
    wide = Math.max(wide, Math.abs(x - 1000));
    const o = i * INSTANCE_FLOATS * 4;
    // Fading from the player's colour to black: red leads, no green at all.
    assert.equal(bytes[o + 41], 0);
    assert.ok(bytes[o + 40] >= bytes[o + 42]);
  }
  assert.ok(wide > 100, "spread across the screen, not a point");
});

test("a square stays where it was born when the view moves on", () => {
  const g = loaded();
  for (let i = 0; i < 30; i++) g.frame(FRAME);
  const n = g.frame({ ...FRAME, dt: 0 });
  const xs = Array.from({ length: n }, (_, i) => g.data[i * INSTANCE_FLOATS + 4]);
  // A held frame far away: nothing new, nothing moved.
  const m = g.frame({ ...FRAME, dt: 0, x: 5000 });
  assert.equal(m, n);
  assert.deepEqual(Array.from({ length: m }, (_, i) => g.data[i * INSTANCE_FLOATS + 4]), xs);
});

test("stopping lets the squares out finish, and adds none", () => {
  const g = loaded();
  for (let i = 0; i < 120; i++) g.frame(FRAME);
  let last = g.frame({ ...FRAME, emitting: false });
  assert.ok(last > 0, "still out on the frame it stops");
  for (let i = 0; i < 120; i++) {
    const n = g.frame({ ...FRAME, emitting: false });
    assert.ok(n <= last, "never more");
    last = n;
  }
  assert.equal(last, 0, "all gone within two seconds");
  // And it runs again when asked.
  for (let i = 0; i < 60; i++) last = g.frame(FRAME);
  assert.ok(last > 0);
});
