// The autoplayer in a two-player level: inside a dual each player has a
// button of its own, so the search branches over both players' inputs, and
// the macro it writes gives player 2 events of its own.
//
// The level is the plain ground with a dual portal at (150, 45): from tick 77
// player 1 runs on the ground at y 15 and player 2 on the band ceiling at
// y 255. At x 600 player 1 has to jump a spike while a row of spikes hangs
// where a jumping player 2 would be; at x 1100 it is the other way round. No
// one button can do both, so the level can only be finished by pressing the
// players apart.

import { test } from "node:test";
import assert from "node:assert/strict";
import { MoveSet, CLASSIC_BRANCHES, PLATFORMER_BRANCHES, RELEASE, moveEvents, recordMacro, replay, solve, type BotConfig } from "./bot";
import { solveParallel } from "./botParallel";
import { buildLevel, makeHeader, type Placed } from "./levelKit";
import { makeSim } from "./helpers";

const SPIKE = 8;
const DUAL_PORTAL = 286;

function spikeRow(x0: number, x1: number, y: number, rotation: number): Placed[] {
  const out: Placed[] = [];
  for (let x = x0; x <= x1; x += 30) out.push({ id: SPIKE, x, y, rotation });
  return out;
}

const PLACED: Placed[] = [
  { id: DUAL_PORTAL, x: 150, y: 45 },
  // Player 1 jumps, player 2 must not.
  { id: SPIKE, x: 600, y: 15 },
  ...spikeRow(450, 750, 195, 180),
  // Player 2 jumps, player 1 must not.
  { id: SPIKE, x: 1100, y: 255, rotation: 180 },
  ...spikeRow(950, 1250, 75, 0),
  { id: 1, x: 1500, y: 15 },
];

const twoPlayer = buildLevel(PLACED, makeHeader({ twoPlayer: true }));
const onePlayer = buildLevel(PLACED, makeHeader({ twoPlayer: false }));
const CFG: Partial<BotConfig> = { maxTicks: 20e6, maxWallMs: 120_000 };

test("players pressing together cannot finish it: the one-player twin dead-ends", () => {
  // A narrower search than the default's, to keep the suite quick; the
  // default one dead-ends here too, just later.
  const r = solve(makeSim(onePlayer), { ...CFG, maxW: 1024, maxBackoff: 480 });
  assert.equal(r.completed, false);
  assert.equal(r.stopReason, "dead end");
  assert.ok(r.inputs.every((i) => !i.player2));
});

test("the search presses the players apart and finishes the two-player level", () => {
  const r = solve(makeSim(twoPlayer), CFG);
  assert.ok(r.completed, `stopped at x ${r.bestX.toFixed(1)} (${r.stopReason})`);
  const p1 = r.inputs.filter((i) => !i.player2 && i.down).map((i) => i.frame);
  const p2 = r.inputs.filter((i) => i.player2 && i.down).map((i) => i.frame);
  assert.ok(p1.length > 0 && p2.length > 0, "both players press");
  assert.notDeepEqual(p1, p2);
  // Saved and replayed, it finishes on the tick the search did.
  const macro = recordMacro(makeSim(twoPlayer), r.inputs, 0, "two-player");
  assert.equal(macro.completedFrame, r.ticks);
  const rep = replay(makeSim(twoPlayer), macro);
  assert.equal(rep.finished, true);
  assert.equal(rep.firstDivergence, null);
});

test("the worker threads find the same inputs as one thread", async () => {
  const one = solve(makeSim(twoPlayer), CFG);
  const many = await solveParallel(makeSim(twoPlayer), CFG, { threads: 3, levelId: 0, level: twoPlayer });
  assert.equal(many.completed, one.completed);
  assert.equal(many.ticks, one.ticks);
  // (Not the sim ticks used: solve() stops in the middle of the layer that
  // finishes, where the workers have already stepped all of it.)
  assert.deepEqual(many.inputs, one.inputs);
});

test("a dual in a two-player level branches over both players' inputs", () => {
  const classic = new MoveSet(CLASSIC_BRANCHES);
  assert.equal(classic.of(false, null).length, 2);
  assert.equal(classic.of(true, null).length, 4);
  const platformer = new MoveSet(PLATFORMER_BRANCHES);
  assert.equal(platformer.of(false, null).length, 6);
  assert.equal(platformer.of(true, null).length, 36);
  // Outside a dual player 2's input rides along unchanged.
  const hold = CLASSIC_BRANCHES[1];
  assert.ok(classic.of(false, hold).every((m) => m.input2 === hold));
});

test("the first split window says where player 2 is, so the replay gives it its own input", () => {
  const classic = new MoveSet(CLASSIC_BRANCHES);
  const [releaseBoth] = classic.of(true, null);
  assert.deepEqual(moveEvents({ input: RELEASE, input2: null }, releaseBoth, 90), [
    { frame: 90, button: 1, player2: true, down: false },
  ]);
  // After that only changes are events.
  assert.equal(moveEvents(releaseBoth, releaseBoth, 94), null);
  const [, holdP2] = classic.of(true, RELEASE);
  assert.deepEqual(moveEvents(releaseBoth, holdP2, 98), [{ frame: 98, button: 1, player2: true, down: true }]);
});

test("matchModes: a split between the players' modes is timed from when it began", async () => {
  const { splitModesSince } = await import("./bot");
  const fake = (tick: number, a: string, b: string | null) =>
    ({ tick, state: { mode: a }, state2: b === null ? null : { mode: b } }) as unknown as Parameters<typeof splitModesSince>[0];
  // One player, or two in the same mode: nothing to time.
  assert.equal(splitModesSince(fake(100, "cube", null), undefined, 2), undefined);
  assert.equal(splitModesSince(fake(100, "wave", "wave"), 90, 2), undefined);
  // A split that just began dates from the start of the window stepped.
  assert.equal(splitModesSince(fake(100, "cube", "wave"), undefined, 2), 98);
  // One that carries on keeps its first tick, however long it lasts.
  assert.equal(splitModesSince(fake(5000, "cube", "wave"), 98, 2), 98);
});

test("requireModes: a node just past a checkpoint in another mode is dropped", async () => {
  const { missesRequiredMode, REQUIRE_MODE_REACH } = await import("./bot");
  const cfg = { requireModes: [{ x: 1000, mode: "ufo" }] };
  assert.equal(missesRequiredMode(cfg, { x: 999, mode: "wave" }), false);
  assert.equal(missesRequiredMode(cfg, { x: 1010, mode: "wave" }), true);
  assert.equal(missesRequiredMode(cfg, { x: 1010, mode: "ufo" }), false);
  // Well past it the player may have moved on to the next mode.
  assert.equal(missesRequiredMode(cfg, { x: 1000 + REQUIRE_MODE_REACH, mode: "wave" }), false);
  assert.equal(missesRequiredMode({}, { x: 1010, mode: "wave" }), false);
});
