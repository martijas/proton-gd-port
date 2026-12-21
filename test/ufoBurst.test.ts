// The burst under a UFO at each click: playBurstEffect.
// [gdp PlayerObject::playBurstEffect :145217-145241, stopBurstEffect
//  :140655-140658; updateJump :155691-155703 (LABEL_210, every click);
//  init :162377-162382; updatePlayerArt :145492-145517; updateGlowColor
//  :146197-146198]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { NO_INPUT, type PlayerState, type Sim } from "../src/physics/types";
import { EVENT_UFO_JUMP } from "../src/physics/gameEvents";
import { BURST_SECONDS, PlayerParticles } from "../src/render/playerParticles";
import type { EffectQuad } from "../src/render/effects";
import type { ParticleFile } from "../src/assets/miscTypes";
import { builtPath } from "./helpers";
import { emptyLevel, HOLD, type Placed, simOn, stepN } from "./levelKit";

function ufo(extra: Placed[] = []): Sim {
  const sim = simOn(emptyLevel(extra), { x: 315, y: 150 }, "ufo");
  stepN(sim, NO_INPUT, 10);
  return sim;
}

/** Counts the UFO Jump events the simulation raises from here on. */
function spy(sim: Sim): { count: number } {
  const seen = { count: 0 };
  const triggers = sim.triggers as unknown as { gameEvent(event: number, extra: number, player: number): void };
  const real = triggers.gameEvent.bind(triggers);
  triggers.gameEvent = (event, extra, player) => {
    if (event === EVENT_UFO_JUMP) seen.count++;
    real(event, extra, player);
  };
  return seen;
}

const jumps = (sim: Sim): number => sim.events.filter((e) => e.type === "jump" && e.detail === "ufo").length;

test("a UFO click starts the burst and raises UFO Jump", () => {
  const sim = ufo();
  const seen = spy(sim);
  assert.equal(sim.state.burstAt, -1);
  sim.step(HOLD);
  assert.equal(sim.state.burstAt, sim.state.clock);
  assert.equal(seen.count, 1);
  assert.equal(jumps(sim), 1);
  // Holding on is no second click.
  const first = sim.state.burstAt;
  stepN(sim, HOLD, 5);
  assert.equal(sim.state.burstAt, first);
  assert.equal(seen.count, 1);
});

test("a click that does not beat the UFO's own speed still bursts and still raises the event", () => {
  const sim = ufo();
  const seen = spy(sim);
  (sim.state as { yVel: number }).yVel = 20;
  sim.step(HOLD);
  assert.equal(jumps(sim), 0, "the velocity was not taken, so no jump is reported");
  assert.equal(sim.state.burstAt, sim.state.clock);
  assert.equal(seen.count, 1);
});

test("a click while a mirror portal's flip runs makes no burst", () => {
  const sim = simOn(emptyLevel([{ id: 45, x: 400, y: 105 }]), { x: 315, y: 105 }, "ufo");
  let was = false;
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) {
    // Flap to stay near the portal's height.
    const press: boolean = sim.state.y < 100 && !was;
    was = press;
    sim.step(press ? HOLD : NO_INPUT);
  }
  assert.equal(sim.state.flipping, true);
  sim.step(NO_INPUT);
  const before = sim.state.burstAt;
  sim.step(HOLD);
  assert.equal(sim.state.flipping, true);
  assert.equal(sim.state.burstAt, before);
});

test("a restart forgets the burst", () => {
  const sim = ufo();
  sim.step(HOLD);
  const snap = sim.snapshot();
  assert.ok((sim.state.burstAt ?? -1) >= 0);
  sim.respawnFrom(snap);
  assert.equal(sim.state.burstAt, -1);
});

const PARTICLES = builtPath("assets/particles.json");
const SKIP = existsSync(PARTICLES) ? false : "run `npm run assets` first";
const SQUARE: EffectQuad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, unit: 13, w: 32, h: 32 };
const DT = 1 / 240;

function ufoAt(extra: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode: "ufo", speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: false, onSlope: false,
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

test("the burst emits for 0.12 s from the click and then only fades", { skip: SKIP }, () => {
  const p = loaded();
  const emitter = p.burstEmitter;
  assert.ok(emitter, "burstEffect is loaded");
  // The UFO's idle thruster fire runs the whole time (+439), so the burst is
  // counted on its own emitter. No click yet: nothing.
  for (let t = 0; t < 20; t++) {
    p.frame(ufoAt({ clock: t }), false, DT);
    assert.equal(emitter!.count, 0);
  }
  // A click at 100: particles come while the clock is within 0.12 s of it.
  const ticks = Math.round(BURST_SECONDS * 240);
  let last = 0;
  for (let t = 100; t < 100 + ticks; t++) {
    p.frame(ufoAt({ clock: t, burstAt: 100 }), false, DT);
    last = emitter!.count;
  }
  assert.ok(last > 5, `emitting: ${last}`);
  assert.equal(p.underCount, p.instances, "all of it under the player");
  // After it, no more are born: the count only falls, to nothing.
  let prev = last;
  for (let t = 100 + ticks; t < 100 + ticks + 240; t++) {
    p.frame(ufoAt({ clock: t, burstAt: 100 }), false, DT);
    const n = emitter!.count;
    assert.ok(n <= prev, `${n} after ${prev} at ${t}`);
    prev = n;
  }
  assert.equal(prev, 0);
});

test("a second click keeps the burst going without clearing it", { skip: SKIP }, () => {
  const p = loaded();
  let n = 0;
  for (let t = 100; t < 120; t++) n = p.frame(ufoAt({ clock: t, burstAt: 100 }), false, DT);
  const before = n;
  n = p.frame(ufoAt({ clock: 120, burstAt: 120 }), false, DT);
  assert.ok(n >= before, "what was out stays out");
  for (let t = 121; t < 145; t++) n = p.frame(ufoAt({ clock: t, burstAt: 120 }), false, DT);
  const late = p.frame(ufoAt({ clock: 145, burstAt: 120 }), false, DT);
  assert.ok(late >= n, "still emitting 25 steps after the second click");
});

test("the burst is aimed at 330, turned over upside down, 240 or 60 in rotated gameplay, in colour 1", { skip: SKIP }, () => {
  const p = loaded();
  const def = p.burstEmitter!.def;
  p.tint({ r: 255, g: 0, b: 0 }, { r: 0, g: 255, b: 0 });
  assert.deepEqual(def.startColor, [1, 0, 0, 1]);
  assert.deepEqual(def.endColor, [1, 0, 0, 1]);
  p.frame(ufoAt(), false, DT);
  assert.equal(def.angle, 330);
  assert.deepEqual([def.posVarX, def.posVarY], [5, 1]);
  p.frame(ufoAt({ flipped: true }), false, DT);
  assert.equal(def.angle, -330);
  p.frame(ufoAt({ rotated: true }), false, DT);
  assert.equal(def.angle, 240);
  assert.deepEqual([def.posVarX, def.posVarY], [1, 5]);
  p.frame(ufoAt({ rotated: true, flipped: true }), false, DT);
  assert.equal(def.angle, 60);
  // A hidden player's burst is cleared and none is made.
  for (let t = 100; t < 110; t++) p.frame(ufoAt({ clock: t, burstAt: 100 }), false, DT);
  assert.equal(p.frame(ufoAt({ clock: 110, burstAt: 100 }), true, DT), 0);
});
