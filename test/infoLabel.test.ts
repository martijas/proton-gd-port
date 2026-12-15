// The info label's text and its values. [gdp PlayLayer::updateInfoLabel
// :102884-103000; toggleInfoLabel :103015-103024]
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatG, infoLabelText, PressCounter, roundf, type InfoLabelValues } from "../src/ui/infoLabel";
import { infoLabelValues } from "../src/ui/screens/play";

const base: InfoLabelValues = {
  levelId: 128,
  time: 12.345,
  attempt: 3,
  taps: 17,
  timeWarp: 1,
  gravity: 1,
  gravity2: null,
  x: 1234.5,
  y: 105.4,
  active: 0,
  gradients: 0,
  particles: 42,
  songs: 0,
  sfx: 0,
};

test("the label's lines, in the game's order", () => {
  assert.equal(
    infoLabelText(base),
    "LevelID: 128\nTime: 12.35\nAttempt: 3\nTaps: 17\nTimeWarp: 1\nGravity: 1\nX: 1235\nY: 105\nActive: 0\nGradients: 0\nParticles: 42\n" +
      "-- Audio --\nSongs: 0\nSFX: 0\n" +
      "-- Perf --\nMove: 0\nRotate: 0\nScale: 0\nFollow: 0\n" +
      "-- Area --\nMove: 0 / 0\nRotate: 0 / 0\nScale: 0 / 0\nColOp: 0 / 0\n",
  );
});

test("a dual shows player 2's gravity only when it differs", () => {
  assert.match(infoLabelText({ ...base, gravity2: 1 }), /\nGravity: 1\n/);
  assert.match(infoLabelText({ ...base, gravity: 0.5, gravity2: 1.5 }), /\nGravity: 0\.5 \/ 1\.5\n/);
});

test("numbers are written as %g, and halves round away from zero", () => {
  assert.equal(formatG(Math.fround(0.1)), "0.1");
  assert.equal(formatG(1.5), "1.5");
  assert.equal(formatG(123456), "123456");
  assert.equal(formatG(1234567), "1.23457e+06");
  assert.equal(formatG(0.00001), "1e-05");
  assert.equal(roundf(-2.5), -3);
  assert.equal(roundf(2.5), 3);
});

test("taps count every press, held buttons once", () => {
  const c = new PressCounter();
  const up = { jump: false, left: false, right: false };
  assert.equal(c.count([{ ...up, jump: true }]), 1);
  assert.equal(c.count([{ ...up, jump: true }]), 0);
  assert.equal(c.count([{ ...up, jump: true, right: true }]), 1);
  assert.equal(c.count([up]), 0);
  assert.equal(c.count([{ ...up, tap: true }]), 1);
  assert.equal(c.count([{ ...up, jump: true, buttons: [true, false, true] }]), 2);
  assert.equal(c.count([up, { ...up, jump: true }]), 1);
});

test("the values come from the run, the sim and the scene, y in the game's units", () => {
  const game = {
    run: { id: 77, attempt: 5, taps: 9 },
    sim: { tick: 480, attemptTime: 1.995, triggers: { timeWarp: 0.5 }, state: { x: 300, y: 15, gravityMod: 2 }, state2: { gravityMod: 1 } },
    scene: { claimedParticles: 12 },
  } as unknown as Parameters<typeof infoLabelValues>[0];
  const v = infoLabelValues(game);
  assert.equal(v.levelId, 77);
  assert.equal(v.attempt, 5);
  assert.equal(v.taps, 9);
  assert.equal(v.timeWarp, 0.5);
  assert.equal(v.gravity, 2);
  assert.equal(v.gravity2, 1);
  assert.equal(v.y, 105);
  assert.equal(v.particles, 12);
  assert.match(infoLabelText(v), /^LevelID: 77\nTime: 2\nAttempt: 5\nTaps: 9\nTimeWarp: 0\.5\nGravity: 2 \/ 1\nX: 300\nY: 105\n/);
});
