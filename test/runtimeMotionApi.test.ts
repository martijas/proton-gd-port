// The trigger runtime's read-only motion API, which the draw list and the
// particle systems use to skip objects that cannot have moved: checked
// against objectTransform itself over saved runs with visuals on.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { createSim } from "../src/physics/index";
import type { PlayerInput } from "../src/physics/types";
import { LEVELS_DIR, loadBotLevel, loadObjectTable, MACRO_SEED, readMacro } from "./helpers";

const LEVELS = existsSync(`${LEVELS_DIR}/1.txt`) ? false : "needs the real install";

/** Replays a saved run, calling `check` every `every` steps and once at the end. */
async function replayChecking(id: number, maxTicks: number, every: number, check: (sim: ReturnType<typeof createSim>) => void): Promise<number> {
  const macro = readMacro(id);
  assert.ok(macro, `a saved run for ${id}`);
  const sim = createSim(await loadBotLevel(id), loadObjectTable(), { visuals: true, seed: macro.seed ?? MACRO_SEED });
  const events = [...macro.inputs].sort((a, b) => a.frame - b.frame);
  const hasP2 = events.some((e) => e.player2);
  const p1: PlayerInput = { jump: false, left: false, right: false };
  const p2: PlayerInput = { jump: false, left: false, right: false };
  let ei = 0;
  let checks = 0;
  while (sim.tick < maxTicks && !sim.state.dead && !sim.state.finished) {
    while (ei < events.length && events[ei].frame <= sim.tick) {
      const e = events[ei++];
      const into = e.player2 ? p2 : p1;
      if (e.button === 1) into.jump = e.down;
      else if (e.button === 2) into.left = e.down;
      else if (e.button === 3) into.right = e.down;
    }
    sim.step({ ...p1 }, sim.state2 && hasP2 ? { ...p2 } : undefined);
    if (sim.tick % every === 0) {
      check(sim);
      checks++;
    }
  }
  check(sim);
  return checks + 1;
}

function identity(m: Float64Array): boolean {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0 && m[6] === 0 && m[7] === 1 && m[8] === 1;
}

function checkMotionApi(sim: ReturnType<typeof createSim>): void {
  const rt = sim.triggers;
  const n = sim.level.objects.length;
  const a = new Float64Array(9);
  const b = new Float64Array(9);
  for (let i = 0; i < n; i++) {
    const moved = rt.objectTransform(i, a);
    if (!rt.mayHaveMoved(i)) {
      assert.ok(!moved && identity(a), `object ${i}: mayHaveMoved false, but objectTransform moved it at tick ${sim.tick}`);
      continue;
    }
    if (rt.hasOwnMotion(i) || !rt.objectTurns(i) || rt.objectLocksX(i)) continue;
    const listed = rt.groupListAffine(i, b);
    assert.equal(listed, moved, `object ${i}: groupListAffine's answer at tick ${sim.tick}`);
    for (let k = 0; k < 9; k++) assert.equal(b[k], a[k], `object ${i}: groupListAffine[${k}] at tick ${sim.tick}`);
  }
}

test("mayHaveMoved and groupListAffine agree with objectTransform over Dash's run", { skip: LEVELS }, async () => {
  const checks = await replayChecking(22, 30000, 600, checkMotionApi);
  assert.ok(checks > 5);
});

test(
  "mayHaveMoved and groupListAffine agree with objectTransform over GRIEF's opening",
  { skip: readMacro(149992717) && existsSync(new URL("./levels/149992717.txt", import.meta.url)) ? false : "no GRIEF run saved" },
  async () => {
    const checks = await replayChecking(149992717, 6000, 1200, checkMotionApi);
    assert.ok(checks > 2);
  },
);

test("motionGen grows as objects start to move, and never goes back", { skip: LEVELS }, async () => {
  let last = -1;
  await replayChecking(22, 12000, 240, (sim) => {
    const gen = sim.triggers.motionGen;
    assert.ok(gen >= last, "motionGen only grows");
    last = gen;
  });
  assert.ok(last > 0, "Dash moves something");
});
