// levelFlipFinished empties the streak before it lays again (resetStreak),
// and resetStreak does nothing while the level is still flipping.
// [gdp PlayerObject::levelFlipFinished :148275-148296; resetStreak
//  :145170-145185; GJBaseGameLayer::flipFinished :433152-433162]

import { test } from "node:test";
import assert from "node:assert/strict";

import { NO_INPUT, STREAK_ON, type Sim } from "../src/physics/types";
import { MIRROR_FLIP_TICKS } from "../src/physics/sim";
import type { Player } from "../src/physics/player";
import { streakStyle, TrailRenderer } from "../src/render/trail";
import { emptyLevel, simOn, stepN } from "./levelKit";

const MIRROR_ON = 45;

function hold(sim: Sim): { jump: boolean; left: boolean; right: boolean } {
  return { jump: sim.state.y < 105, left: false, right: false };
}

test("the end of a mirror flip empties a flyer's streak once, then starts it", () => {
  const sim = simOn(emptyLevel([{ id: MIRROR_ON, x: 400, y: 105 }]), { x: 315, y: 105 }, "ship");
  sim.step(hold(sim));
  assert.equal(sim.state.streakResets, 0);
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step(hold(sim));
  assert.equal(sim.state.flipping, true);
  // Mid flip, resetStreak returns at once.
  (sim.state as unknown as Player).resetStreak();
  assert.equal(sim.state.streakResets, 0);
  for (let i = 0; i < MIRROR_FLIP_TICKS - 1; i++) sim.step(hold(sim));
  assert.equal(sim.state.streakResets, 0);
  sim.step(hold(sim));
  assert.equal(sim.state.flipping, false);
  assert.equal(sim.state.streakResets, 1);
  assert.equal(sim.state.streak, STREAK_ON);
  for (let i = 0; i < 50; i++) sim.step(hold(sim));
  assert.equal(sim.state.streakResets, 1);
});

test("a portal with no effects ends no flip, so nothing is emptied", () => {
  const sim = simOn(emptyLevel([{ id: MIRROR_ON, x: 400, y: 45, props: { 116: "1" } }]), { x: 315 });
  for (let i = 0; i < 400 && !sim.state.mirrored; i++) sim.step(NO_INPUT);
  stepN(sim, NO_INPUT, MIRROR_FLIP_TICKS + 5);
  assert.equal(sim.state.streakResets, 0);
});

test("an emptied ribbon is not joined to what a long streak left behind", () => {
  // Streak 6 fades over a second, so its points outlive the 0.4 s flip.
  const style = streakStyle(6);
  assert.ok(style.fade > MIRROR_FLIP_TICKS / 240);
  const quad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, unit: 13, w: 32, h: 32 };
  const white = { r: 255, g: 255, b: 255 };
  const lay = (trail: TrailRenderer, x0: number, t0: number): void => {
    for (let i = 0; i < 5; i++) trail.track({ x: x0 + i * 10, y: 100 }, t0 + i * 0.02, true, style);
  };
  const joined = new TrailRenderer();
  lay(joined, 0, 0);
  lay(joined, 80, 0.5);
  const fresh = new TrailRenderer();
  lay(fresh, 0, 0);
  fresh.reset();
  lay(fresh, 80, 0.5);
  const a = joined.build(quad, white, 0.6, true, style.stroke, style.fade);
  const b = fresh.build(quad, white, 0.6, true, style.stroke, style.fade);
  assert.equal(a, 9, "old points, the bridge and the new ones");
  assert.equal(b, 4, "only what was laid after the flip");
});
