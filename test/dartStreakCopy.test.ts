// The copy of the wave's band that is left to fade: it keeps the width it
// was made with, and is made by a reverse, by gameplay turning, and by
// leaving dual when the other player took the portal.
// [gdp HardStreak::createDuplicate :389805-389836 (+360 at :389810);
//  PlayerObject::createFadeOutDartStreak :143430-143443; PlayerObject::update
//  :161151-161153; doReversePlayer :148330-148340; rotateGameplay
//  :152493-152503; GJBaseGameLayer::toggleDualMode :462665-462666,
//  :462697-462701]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { EffectQuad } from "../src/render/effects";
import { HardStreak, bandPulse, type StreakPlayer } from "../src/render/hardStreak";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { buildLevel, makeHeader } from "./levelKit";
import { makeSim } from "./helpers";

const FLAT: EffectQuad = { u0: 0.5, v0: 0.5, du: 0.01, dv: 0.01, unit: 13, w: 4, h: 4 };
const GREEN = { r: 0, g: 255, b: 119 };
const VIEW = { x0: -1e6, x1: 1e6 };
const T = 1 / 240;

function track(band: HardStreak, tick: number, p: Partial<StreakPlayer> & { x: number; y: number }, additive = false): void {
  band.track({ laying: true, reversed: false, rotated: false, cut: 0, ...p }, tick * T, VIEW, 1, additive, GREEN);
}

/** Each instance's half-width across the band: the length of its second column. */
function widths(band: HardStreak, n: number): number[] {
  return Array.from({ length: n }, (_, i) => 2 * Math.hypot(band.data[i * INSTANCE_FLOATS + 2], band.data[i * INSTANCE_FLOATS + 3]));
}

/** Each instance's centre. */
function centres(band: HardStreak, n: number): Array<{ x: number; y: number }> {
  return Array.from({ length: n }, (_, i) => ({ x: band.data[i * INSTANCE_FLOATS + 4], y: band.data[i * INSTANCE_FLOATS + 5] }));
}

const alphas = (band: HardStreak, n: number): number[] => {
  const bytes = new Uint8Array(band.data.buffer);
  return Array.from({ length: n }, (_, i) => bytes[i * 48 + 43]);
};

/** Twenty ticks of level travel from x = 0. */
function run(band: HardStreak, over: Partial<StreakPlayer> = {}): void {
  for (let i = 0; i <= 20; i++) track(band, i, { x: i * 2.5, y: 0, ...over });
}

test("the copy a reverse leaves keeps the width it had; the new band follows the music", () => {
  const band = new HardStreak();
  run(band);
  assert.equal(band.build(FLAT, 20 * T, 0.5), 1);
  const then = widths(band, 1)[0];
  assert.ok(Math.abs(then - 6 * bandPulse(0.5)) < 1e-4);
  // Turned round, and on for ten ticks the other way.
  for (let i = 1; i <= 10; i++) track(band, 20 + i, { x: 50 - i * 2.5, y: 0, reversed: true });
  const n = band.build(FLAT, 30 * T, 1);
  assert.equal(n, 2, "the new band, then the copy");
  const w = widths(band, n);
  assert.ok(Math.abs(w[0] - 6 * bandPulse(1)) < 1e-4, "live: this frame's pulse");
  assert.ok(Math.abs(w[1] - then) < 1e-4, "copy: the pulse it was made with");
});

test("gameplay turning leaves a fading copy and starts the band again", () => {
  const band = new HardStreak();
  run(band);
  band.build(FLAT, 20 * T, 0.5);
  for (let i = 1; i <= 12; i++) track(band, 20 + i, { x: 50, y: i * 2.5, rotated: true });
  let n = band.build(FLAT, 32 * T, 0.5);
  assert.equal(n, 2);
  const c = centres(band, n);
  assert.ok(Math.abs(c[0].x - 50) < 3 && c[0].y > 5, "the new band runs up from the turn");
  assert.ok(c[1].x < 40 && Math.abs(c[1].y) < 3, "the old one stays where it was laid");
  const a = alphas(band, n);
  assert.equal(a[0], 255);
  assert.ok(a[1] < 255 && a[1] > 200, "fading over half a second");
  // Gone half a second after the turn.
  for (let i = 13; i <= 125; i++) track(band, 20 + i, { x: 50, y: i * 2.5, rotated: true });
  n = band.build(FLAT, 145 * T, 0.5);
  assert.equal(n, 1);
});

test("a reverse and a turn in one tick leave one copy", () => {
  const band = new HardStreak();
  run(band);
  track(band, 21, { x: 50, y: 2.5, rotated: true, reversed: true });
  track(band, 22, { x: 50, y: 5, rotated: true, reversed: true });
  assert.equal(band.build(FLAT, 22 * T, 0.5), 2);
});

test("leaving dual cuts the band: a copy fades where it was, the band starts where the player is", () => {
  const band = new HardStreak();
  run(band);
  band.build(FLAT, 20 * T, 0.7);
  const then = widths(band, 1)[0];
  // Player 1 takes player 2's place, 20 up: less than a teleport.
  for (let i = 1; i <= 12; i++) track(band, 20 + i, { x: 50 + i * 2.5, y: 20, cut: 1 });
  const n = band.build(FLAT, 32 * T, 0.2);
  assert.equal(n, 2);
  const c = centres(band, n);
  assert.ok(Math.abs(c[0].y - 20) < 1e-6 && c[0].x > 50, "the new band is laid from the new place");
  assert.ok(Math.abs(c[1].y) < 1e-6 && Math.abs(c[1].x - 25) < 3, "the copy ends at the old head, not the new place");
  assert.ok(Math.abs(widths(band, n)[1] - then) < 1e-4);
  const a = alphas(band, n);
  assert.equal(a[1], Math.round((Math.trunc(255 * (1 - 11 * T / 0.5)) / 255) * 255));
});

test("leaving dual into another mode: the band fades in a fifth of a second beside the half-second copy", () => {
  const band = new HardStreak();
  run(band);
  band.build(FLAT, 20 * T, 0.5);
  track(band, 21, { x: 52.5, y: 20, laying: false, cut: 1 });
  assert.equal(band.build(FLAT, 21 * T, 0.5), 2);
  for (let i = 22; i <= 20 + 60; i++) track(band, i, { x: i * 2.5, y: 20, laying: false, cut: 1 });
  assert.equal(band.build(FLAT, 80 * T, 0.5), 1, "the band has gone, the copy has not");
  for (let i = 81; i <= 20 + 121; i++) track(band, i, { x: i * 2.5, y: 20, laying: false, cut: 1 });
  assert.equal(band.build(FLAT, 141 * T, 0.5), 0);
});

test("a count that changes with no band laid, or after a reset, cuts nothing", () => {
  const band = new HardStreak();
  track(band, 0, { x: 0, y: 0, laying: false, cut: 3 });
  for (let i = 1; i <= 10; i++) track(band, i, { x: i * 2.5, y: 0, cut: 3 });
  assert.equal(band.build(FLAT, 10 * T, 0.5), 1);
  band.reset();
  for (let i = 0; i <= 10; i++) track(band, i, { x: i * 2.5, y: 0, cut: 0 });
  assert.equal(band.build(FLAT, 10 * T, 0.5), 1);
});

// --- the sim's side -----------------------------------------------------------

const SOLO_PORTAL = 287;

function dualWave(portalY: number): Sim {
  return makeSim(buildLevel([{ id: SOLO_PORTAL, x: 400, y: portalY }, { id: 1, x: 2985, y: 15 }], makeHeader({ startDual: true, startMode: "wave" })), undefined, {
    start: { x: 15, y: 15, mode: "wave" },
  });
}

function untilSolo(sim: Sim): void {
  for (let i = 0; i < 600 && sim.state2; i++) sim.step(NO_INPUT);
  assert.equal(sim.state2, null, "the dual ended");
  assert.ok(!sim.state.dead);
}

test("player 2 taking the solo portal cuts player 1's wave band; player 1 taking it does not", () => {
  // Unheld, player 1 rides the ground and player 2 the ceiling.
  const high = dualWave(255);
  untilSolo(high);
  assert.equal(high.state.streakCut, 1, "player 2 took it");
  const low = dualWave(15);
  untilSolo(low);
  assert.equal(low.state.streakCut ?? 0, 0, "player 1 took it itself");
});
