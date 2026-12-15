// A finished level's fireworks: ten, staggered, each a disc and a burst of
// sparks at one point of the screen; none in practice.
// [gdp PlayLayer::spawnFirework :87191-87270; showCompleteText :88660,
//  :88708-88727]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { ParticleFile } from "../src/assets/miscTypes";
import { completeEffectWaves, waveState, type WaveContext } from "../src/render/circleWaves";
import { FIREWORK_COUNT, Fireworks, fireworkDef, fireworkDelays, fireworkPlace, fireworkWave } from "../src/render/fireworks";
import { defFromPlist } from "../src/render/playerParticles";
import { INSTANCE_BYTES } from "../src/engine/gl/spriteBatch";
import { builtPath } from "./helpers";

test("ten, the i-th after (2r - 1) x 0.08 + i x 0.15 seconds, never before now", () => {
  assert.equal(FIREWORK_COUNT, 10);
  const mid = fireworkDelays(() => 0.5);
  assert.equal(mid.length, 10);
  mid.forEach((d, i) => assert.ok(Math.abs(d - i * 0.15) < 1e-12));
  const early = fireworkDelays(() => 0);
  assert.equal(early[0], 0, "a delay under 0 is no delay");
  assert.ok(Math.abs(early[1] - 0.07) < 1e-12);
  assert.ok(Math.abs(fireworkDelays(() => 1)[9] - 1.43) < 1e-12);
});

test("each is somewhere on the screen, 50 in from the left and the bottom", () => {
  assert.deepEqual(fireworkPlace(480, 320, () => 0), { x: 50, y: 50, radius: 35 });
  assert.deepEqual(fireworkPlace(480, 320, () => 1), { x: 480, y: 320, radius: 50 });
  let i = 0;
  const p = fireworkPlace(480, 320, () => [0.5, 0, 1][i++]);
  assert.deepEqual(p, { x: 265, y: 50, radius: 50 }, "across, up, size in that order");
});

test("its circle is a disc on the screen from 10 to its size in 0.5 s, fading in and back out", () => {
  const colour = { r: 1, g: 2, b: 3 };
  const w = fireworkWave({ x: 200, y: 100, radius: 40 }, colour);
  assert.deepEqual([w.x, w.y], [200, 100]);
  assert.deepEqual(w.follow, { kind: "none" });
  const s = w.spec;
  assert.deepEqual([s.from, s.to, s.duration, s.fadeIn, s.layer, s.z], [10, 40, 0.5, true, "game", 10]);
  // The line width is set to 4 but the outline switch is not: a disc.
  assert.deepEqual([s.outline, s.lineWidth], [false, 4]);
  assert.equal(s.colour, colour);
  assert.deepEqual(waveState(s, 0.25), { radius: 25, opacity: 255 });
  assert.equal(waveState(s, 0).opacity, 0);
});

test("the delays run on the level's clock and a pause holds them", () => {
  const f = new Fireworks();
  f.schedule(() => 0.5);
  assert.equal(f.waiting, 10);
  // The first step only starts the delays' clocks; the first has none to wait.
  assert.equal(f.update(1 / 60), 1);
  assert.equal(f.update(0), 0);
  assert.equal(f.update(0), 0);
  assert.equal(f.waiting, 9);
  assert.equal(f.update(0.16), 1, "the second, at 0.15 s");
  let gone = 2;
  for (let i = 0; i < 200; i++) gone += f.update(0.01);
  assert.equal(gone, 10);
  assert.equal(f.waiting, 0);
  f.schedule(() => 0.5);
  f.clear();
  assert.equal(f.waiting, 0);
});

function context(): WaveContext {
  return {
    performanceMode: false,
    playerColour: () => ({ r: 255, g: 0, b: 0 }),
    channelColour: () => ({ r: 0, g: 0, b: 0 }),
    objectColour: () => ({ r: 0, g: 0, b: 0 }),
    objectPosition: () => [0, 0],
    objectBatchZ: () => 0,
    linkedExitOffset: () => [0, 0],
    playerShown: () => true,
    spriteOpacity: () => 255,
    toScreen: (x, y) => [x, y],
  };
}

test("practice keeps spawnCircle's ring and the players' discs, and loses showCompleteText's two", () => {
  const players = [{ which: 1 as const, x: 0, y: 0 }];
  const normal = completeEffectWaves(400, 100, players, context());
  const practice = completeEffectWaves(400, 100, players, context(), false);
  assert.equal(normal.length, 6);
  assert.equal(practice.length, 4);
  assert.deepEqual(practice.map((w) => w.spec.duration), [0.5, 0.72, 0.84, 0.96]);
  assert.equal(normal.filter((w) => w.spec.duration === 0.8).length, 2);
});

const PARTICLES = builtPath("assets/particles.json");
const SKIP = existsSync(PARTICLES) ? false : "run `npm run assets` first";

test("the sparks are firework.plist in one colour at full alpha, start and end, and stand on the screen", { skip: SKIP }, () => {
  const file = JSON.parse(readFileSync(PARTICLES, "utf8")) as ParticleFile;
  const def = defFromPlist(file.effects.firework);
  assert.equal(fireworkDef(def).positionType, 2);
  assert.equal(def.maxParticles, 25);
  const f = new Fireworks();
  f.addSparks(def, { u0: 0, v0: 0, du: 1, dv: 1, sheet: 0, rotated: 0 }, 200, 100, { r: 255, g: 128, b: 0 });
  assert.equal(f.size, 1);
  // The screen as the level, shifted: the system goes where the screen point is.
  const toLevel = (sx: number, sy: number, out: number[]) => {
    out[0] = sx + 1000;
    out[1] = sy;
  };
  assert.equal(f.build(0, toLevel, 1, 0), 0, "a frozen frame lets nothing out");
  const n = f.build(1 / 60, toLevel, 1, 0);
  assert.ok(n > 0 && n <= 25, `${n} sparks`);
  const bytes = new Uint8Array(f.data.buffer);
  for (let i = 0; i < n; i++) {
    const o = i * INSTANCE_BYTES;
    // The plist ends at alpha 0; setEndColor puts it at 1, so only the
    // colour is left, whole, for as long as a spark lives.
    assert.deepEqual([bytes[o + 40], bytes[o + 41], bytes[o + 42], bytes[o + 43]], [255, 128, 0, 255]);
    assert.ok(Math.abs(f.data[i * 12 + 4] - 1200) < 40, "about the screen point, in the level");
  }
  // They burn out and the system takes itself off.
  for (let i = 0; i < 120; i++) f.build(1 / 60, toLevel, 1, 0);
  assert.equal(f.size, 0);
});
