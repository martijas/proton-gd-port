// A Move trigger's axis locked to the player (key 58 / 59) follows from the
// command's first step, the step after the trigger fires, and on every step
// the command lives. With nothing eased the command lasts its duration from
// that first step; with the other axis eased it runs on the eased clock,
// which sits out the first step, so the locked axis gets one step more.
// [gdp GroupCommandObject2::runMoveCommand :716127-716176; step
//  :716507-716536; GJEffectManager::prepareMoveActions :486215-486265]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn } from "./levelKit";

function centre(sim: Sim, index: number): [number, number] {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

/**
 * The player runs past a Move trigger on block A (group 5). Returns, for
 * each step, A's move and the player's.
 */
function run(move: Record<number, string>, steps = 150): { a: [number, number][]; player: number[] } {
  const level = emptyLevel([
    { id: 901, x: 90, y: 300, props: { 51: "5", ...move } },
    { id: 1, x: 600, y: 600 },
  ]);
  const n = level.objects.length;
  level.objects[n - 1].groups = [5];
  const sim = simOn(level);
  const a: [number, number][] = [];
  const player: number[] = [];
  for (let i = 0; i < steps; i++) {
    const pa = centre(sim, n - 1);
    const px = sim.state.x;
    sim.step(NO_INPUT);
    const na = centre(sim, n - 1);
    a.push([na[0] - pa[0], na[1] - pa[1]]);
    player.push(sim.state.x - px);
  }
  return { a, player };
}

/** The steps on which A moved in x, as [first, count], and that each matched the player's move times `mod`. */
function lockedSteps(r: ReturnType<typeof run>, mod = 1): [number, number] {
  let first = -1;
  let last = -1;
  for (let i = 0; i < r.a.length; i++) {
    if (r.a[i][0] === 0) continue;
    if (first < 0) first = i;
    last = i;
    assert.ok(Math.abs(r.a[i][0] - r.player[i] * mod) < 1e-6, `step ${i}: ${r.a[i][0]} against the player's ${r.player[i]}`);
  }
  assert.ok(first >= 0, "the block moved");
  for (let i = first; i <= last; i++) assert.notEqual(r.a[i][0], 0, `no gap at step ${i}`);
  return [first, last - first + 1];
}

/** The step an instant move from the same trigger lands on: its command's second. */
function instantStep(): number {
  const r = run({ 28: "10", 10: "0" });
  return r.a.findIndex((d) => d[0] !== 0);
}

test("a move locked to the player follows from its first step, for its duration", () => {
  // 0.052 s is 13 steps: the plain clock passes it on the 13th.
  const landed = instantStep();
  const r = run({ 58: "1", 10: "0.052" });
  const [first, count] = lockedSteps(r);
  // An instant move lands on its command's second step (the eased clock sits
  // the first out); the locked one moves on the first.
  assert.equal(first, landed - 1, "it moves a step before an instant move lands");
  assert.equal(count, 13);
});

test("a locked move with no time follows for one step", () => {
  const landed = instantStep();
  const [first, count] = lockedSteps(run({ 58: "1", 10: "0" }));
  assert.equal(first, landed - 1);
  assert.equal(count, 1);
});

test("with the other axis eased, the locked axis follows one step more", () => {
  const landed = instantStep();
  const r = run({ 58: "1", 29: "30", 10: "0.052", 143: "0.5" });
  const [first, count] = lockedSteps(r, 0.5);
  assert.equal(first, landed - 1, "the lock moves on the step the eased clock sits out");
  assert.equal(count, 14, "13 steps of easing after the one held");
  assert.equal(r.a[first][1], 0, "nothing is eased on the first step");
  const rise = r.a.reduce((sum, d) => sum + d[1], 0);
  assert.ok(Math.abs(rise - 30) < 1e-6, `the eased axis ends where it should: ${rise}`);
  assert.notEqual(r.a[first + 13][1], 0, "and it eases through the last step");
});

test("an eased move with a duration of -1 lands on its second step", () => {
  // [gdp GroupCommandObject2::step :716526-716528: the eased clock is past 0
  //  and past -1]
  const landed = instantStep();
  const r = run({ 28: "10", 10: "-1" });
  const moved = r.a.map((d, i) => (d[0] !== 0 ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(moved, [landed]);
  assert.ok(Math.abs(r.a[landed][0] - 10) < 1e-6);
});

test("a locked move counts float steps against the trigger's float duration", () => {
  // 24 float steps are just past a float 0.1; 24 exact ones fall just short.
  // [gdp GroupCommandObject2::step :716509-716510, :716530-716534;
  //  GJEffectManager::createMoveCommand :489557]
  const [, count] = lockedSteps(run({ 58: "1", 10: "0.1" }));
  assert.equal(count, 24);
});
