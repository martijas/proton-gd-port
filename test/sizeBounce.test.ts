// A size portal's bounce: the drawn scale eases to the new size with an
// elastic overshoot over 0.5 s, and updatePlayerScale drops it.
// [gdp PlayerObject::togglePlayerScale :150466-150484; updatePlayerScale
//  :147988-147993, called by flipGravity :151178, resetPlayerIcon :148142
//  and the mode toggles]

import { test } from "node:test";
import assert from "node:assert/strict";

import { NO_INPUT, type Sim } from "../src/physics/types";
import type { Player } from "../src/physics/player";
import { drawnSize, SIZE_TWEEN_SECONDS } from "../src/physics/sizeTween";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

const MINI_PORTAL = 101;
const NORMAL_PORTAL = 99;
const SHIP_PORTAL = 13;
const BALL_PORTAL = 47;
const GRAVITY_UP = 11;
const TICKS = SIZE_TWEEN_SECONDS * 240;

function run(extra: Placed[]): Sim {
  return simOn(emptyLevel([{ id: MINI_PORTAL, x: 400, y: 45 }, ...extra]), { x: 315 });
}

function toMini(sim: Sim): void {
  for (let i = 0; i < 400 && !sim.state.mini; i++) sim.step(NO_INPUT);
  assert.equal(sim.state.mini, true);
}

test("the helper: the size itself with no bounce, an elastic ease with one", () => {
  assert.equal(drawnSize({ mini: false, clock: 10 }), 1);
  assert.equal(drawnSize({ mini: true, clock: 10, sizeAt: -1, sizeFrom: 1 }), 0.6);
  const at = (ticks: number): number => drawnSize({ mini: true, clock: 100 + ticks, sizeAt: 100, sizeFrom: 1 });
  assert.equal(at(0), 1);
  // CCEaseElasticOut, period 0.3, a quarter of the way: 2^-2.5 sin(2π(0.25 − 0.075)/0.3) + 1.
  const quarter = Math.pow(2, -2.5) * Math.sin(((0.25 - 0.075) * Math.PI * 2) / 0.3) + 1;
  assert.ok(Math.abs(at(TICKS / 4) - (1 + (0.6 - 1) * quarter)) < 1e-12);
  assert.equal(at(TICKS), 0.6);
  assert.equal(at(TICKS * 3), 0.6);
});

test("a size portal starts the bounce from the size the player was drawn at", () => {
  const sim = run([]);
  sim.step(NO_INPUT);
  assert.equal(drawnSize(sim.state), 1);
  toMini(sim);
  // The box is the small one at once; the picture is on its way.
  assert.equal(sim.state.sizeFrom, 1);
  assert.ok((sim.state.sizeAt ?? -1) >= 0);
  let least = 1;
  let most = 0;
  for (let i = 0; i < TICKS - 1; i++) {
    sim.step(NO_INPUT);
    const s = drawnSize(sim.state);
    least = Math.min(least, s);
    most = Math.max(most, s);
  }
  assert.ok(least < 0.6 - 0.05, `it overshoots the small size: ${least}`);
  assert.ok(most > 0.6 + 0.02 && most < 1, `and swings back past it: ${most}`);
  stepN(sim, NO_INPUT, 2);
  assert.equal(drawnSize(sim.state), 0.6);
});

test("a second size portal mid bounce starts from where the picture is", () => {
  const sim = run([{ id: NORMAL_PORTAL, x: 430, y: 45 }]);
  toMini(sim);
  let before = 0;
  for (let i = 0; i < 200 && sim.state.mini; i++) {
    before = drawnSize(sim.state);
    sim.step(NO_INPUT);
  }
  assert.equal(sim.state.mini, false);
  // One step on from `before`, which was not yet at rest.
  assert.notEqual(sim.state.sizeFrom, 0.6);
  assert.notEqual(sim.state.sizeFrom, 1);
  assert.ok(Math.abs((sim.state.sizeFrom ?? 0) - before) < 0.05, `${sim.state.sizeFrom} from ${before}`);
  stepN(sim, NO_INPUT, TICKS + 1);
  assert.equal(drawnSize(sim.state), 1);
});

test("a gravity flip ends the bounce at once", () => {
  const sim = run([{ id: GRAVITY_UP, x: 430, y: 45 }]);
  toMini(sim);
  for (let i = 0; i < 200 && !sim.state.flipped; i++) sim.step(NO_INPUT);
  assert.equal(sim.state.flipped, true);
  assert.equal(sim.state.sizeAt, -1);
  assert.equal(drawnSize(sim.state), 0.6);
});

test("the way into a ship ends it; the way into a ball does not", () => {
  const ship = run([{ id: SHIP_PORTAL, x: 430, y: 45 }]);
  toMini(ship);
  for (let i = 0; i < 200 && ship.state.mode !== "ship"; i++) ship.step(NO_INPUT);
  assert.equal(ship.state.mode, "ship");
  assert.equal(ship.state.sizeAt, -1);

  const ball = run([{ id: BALL_PORTAL, x: 430, y: 45 }]);
  toMini(ball);
  for (let i = 0; i < 200 && ball.state.mode !== "ball"; i++) ball.step(NO_INPUT);
  assert.equal(ball.state.mode, "ball");
  assert.ok((ball.state.sizeAt ?? -1) >= 0);
  assert.notEqual(drawnSize(ball.state), 0.6);
});

test("a size set outside a portal does not bounce, and a respawn drops one", () => {
  const sim = run([]);
  sim.step(NO_INPUT);
  const p = sim.state as unknown as Player;
  p.setMini(true);
  assert.equal(drawnSize(sim.state), 0.6);
  p.setMini(false);
  assert.equal(drawnSize(sim.state), 1);

  const other = run([]);
  toMini(other);
  stepN(other, NO_INPUT, 10);
  const snap = other.snapshot();
  // A snapshot keeps the bounce, so a replay draws the same.
  stepN(other, NO_INPUT, 5);
  other.restore(snap);
  assert.ok((other.state.sizeAt ?? -1) >= 0);
  other.respawnFrom(snap);
  assert.equal(other.state.sizeAt, -1);
  assert.equal(drawnSize(other.state), 0.6);
});

test("a mini start is drawn small from the first frame", () => {
  const sim = simOn(emptyLevel(), { x: 315, mini: true });
  assert.equal(drawnSize(sim.state), 0.6);
  sim.step(NO_INPUT);
  assert.equal(drawnSize(sim.state), 0.6);
});
