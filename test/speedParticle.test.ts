// The streaks a speed change throws in from the screen's right edge.
// [gdp PlayerObject::updateTimeMod :150529-150534; GJBaseGameLayer::
//  playSpeedParticle :431548-431610; updateTimeMod :421473-421483;
//  EffectGameObject::triggerObject :315460-315481]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { ParticleFile } from "../src/assets/miscTypes";
import { NO_INPUT, type Sim, type SimScreenEffect } from "../src/physics/types";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { defFromPlist } from "../src/render/playerParticles";
import { SPEED_BURST_VAR_X, SPEED_BURST_VAR_Y, SpeedBursts, speedBurstDef, speedEffectName } from "../src/render/speedBurst";
import { builtPath } from "./helpers";
import { emptyLevel, type Placed, simOn } from "./levelKit";

const SPEED_2X = 202;
const SPEED_1X = 201;

function run(sim: Sim, steps: number): SimScreenEffect[] {
  const out: SimScreenEffect[] = [];
  for (let i = 0; i < steps; i++) {
    sim.step(NO_INPUT);
    out.push(...sim.screenEffects.filter((e) => e.kind === "speed"));
  }
  return out;
}

const portal = (id: number, x: number, props: Record<number, string> = {}): Placed => ({ id, x, y: 45, props });

test("a speed portal that changes the speed throws the streaks once, for the new speed", () => {
  const sim = simOn(emptyLevel([portal(SPEED_2X, 120)]));
  const made = run(sim, 240);
  assert.equal(sim.state.speed, 2);
  assert.equal(made.length, 1);
  assert.equal(made[0].speed, 2);
  assert.equal(made[0].player, 1);
});

test("a portal for the speed the player already has throws none", () => {
  const sim = simOn(emptyLevel([portal(SPEED_1X, 120)]));
  assert.equal(run(sim, 240).length, 0);
});

test("a portal with no effects (key 116) changes the speed and throws none", () => {
  const sim = simOn(emptyLevel([portal(SPEED_2X, 120, { 116: "1" })]));
  assert.equal(run(sim, 240).length, 0);
  assert.equal(sim.state.speed, 2);
});

test("in a dual each player whose speed changes throws its own", () => {
  const sim = simOn(emptyLevel([portal(SPEED_2X, 120)]), { dual: true });
  const made = run(sim, 240);
  assert.deepEqual(made.map((e) => e.player), [1, 2]);
});

test("the list is emptied by the next step and by a restore", () => {
  const sim = simOn(emptyLevel([portal(SPEED_2X, 120)]));
  for (let i = 0; i < 240 && sim.screenEffects.length === 0; i++) sim.step(NO_INPUT);
  assert.equal(sim.screenEffects.length, 1);
  const s = sim.snapshot();
  sim.restore(s);
  assert.equal(sim.screenEffects.length, 0, "a restore");
  sim.step(NO_INPUT);
  assert.equal(sim.screenEffects.length, 0, "the next step");
});

test("each speed has its own effect file", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((s) => speedEffectName(s as 0 | 1 | 2 | 3 | 4)),
    ["speedEffect_slow", "speedEffect_normal", "speedEffect_fast", "speedEffect_vfast", "speedEffect_vvfast"],
  );
});

const PARTICLES = builtPath("assets/particles.json");
const SKIP = existsSync(PARTICLES) ? false : "run `npm run assets` first";

test("the system is grouped, spread 10 by 160, flies left and removes itself", { skip: SKIP }, () => {
  const file = JSON.parse(readFileSync(PARTICLES, "utf8")) as ParticleFile;
  for (const name of [0, 1, 2, 3, 4].map((s) => speedEffectName(s as 0 | 1 | 2 | 3 | 4))) assert.ok(file.effects[name], name);
  const def = speedBurstDef(defFromPlist(file.effects.speedEffect_fast));
  assert.equal(def.positionType, 2);
  assert.equal(def.posVarX, SPEED_BURST_VAR_X);
  assert.equal(def.posVarY, SPEED_BURST_VAR_Y);
  const bursts = new SpeedBursts();
  bursts.add(defFromPlist(file.effects.speedEffect_fast), { u0: 0, v0: 0, du: 1, dv: 1, sheet: 0, rotated: 0 });
  assert.equal(bursts.size, 1);
  // The node at (500, 160): a tenth of a second in, particles are out and to its left.
  let n = 0;
  for (let i = 0; i < 6; i++) n = bursts.build(1 / 60, 500, 160, 1, 0);
  assert.ok(n > 0, "particles out");
  let left = 0;
  for (let i = 0; i < n; i++) {
    const x = bursts.data[i * INSTANCE_FLOATS + 4];
    const y = bursts.data[i * INSTANCE_FLOATS + 5];
    assert.ok(y >= -1 && y <= 321, `inside the spread: ${y}`);
    if (x < 500) left++;
  }
  assert.ok(left > n / 2, "flying in from the right");
  // The node moves with the screen: the particles go with it.
  const before = bursts.data[4];
  bursts.build(0, 1500, 160, 1, 0);
  assert.ok(Math.abs(bursts.data[4] - before - 1000) < 1e-3);
  // 0.5 s of emitting and up to 1.7 s of life.
  for (let i = 0; i < 60 * 3; i++) bursts.build(1 / 60, 500, 160, 1, 0);
  assert.equal(bursts.size, 0, "gone when it has run out");
});
