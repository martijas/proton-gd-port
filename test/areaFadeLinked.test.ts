// Area Fade and Area Tint on a group with led pieces: the leader is measured
// and what it gets goes to everything it leads.
// [gdp GJBaseGameLayer::processAreaFadeGroupAction, gd-ida-decomp.cpp
//  :427023-427052; processAreaTintGroupAction :427209-427233, :427327-427345;
//  processAreaEffects :469172-469192; generateTargetGroups :457376-457905]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel, stepN } from "./levelKit";

function near(got: number, want: number, what: string): void {
  assert.ok(Math.abs(got - want) < 1e-3, `${what}: ${got} against ${want}`);
}

/**
 * A leader (Group Parent, groups 7 and 8) at (300, 900) with a block of
 * group 7 50 to its right and a block of no group above; the area is centred
 * on the leader and reaches 100.
 */
function run(id: number, props: Record<number, string>, link: boolean) {
  const linked: Record<number, string> = link ? { 108: "1" } : {};
  const level = emptyLevel([
    { id, x: 0, y: 300, props: { 51: "7", 71: "8", 222: "100", ...props } },
    { id: 1, x: 300, y: 900, props: { ...linked, 34: "1" } },
    { id: 1, x: 350, y: 900, props: linked },
    { id: 1, x: 300, y: 960, props: linked },
  ]);
  const n = level.objects.length;
  level.objects[n - 3].groups = [7, 8];
  level.objects[n - 2].groups = [7];
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: 45 } });
  stepN(sim, NO_INPUT, 2);
  sim.triggers.updateVisuals(1 / 240);
  return { sim, leader: n - 3, side: n - 2, above: n - 1 };
}

test("an Area Fade gives a led piece its leader's opacity", () => {
  const { sim, leader, side, above } = run(3009, { 286: "0.2", 275: "1" }, true);
  near(sim.triggers.areaVisualOf(leader)?.opacity ?? -1, 0.2, "the leader, at the centre");
  near(sim.triggers.areaVisualOf(side)?.opacity ?? -1, 0.2, "the block beside it, not its own distance's 0.6");
  near(sim.triggers.areaVisualOf(above)?.opacity ?? -1, 0.2, "the linked block outside the group");
});

test("without the link each object fades by its own distance", () => {
  const { sim, leader, side, above } = run(3009, { 286: "0.2", 275: "1" }, false);
  near(sim.triggers.areaVisualOf(leader)?.opacity ?? -1, 0.2, "the leader");
  near(sim.triggers.areaVisualOf(side)?.opacity ?? -1, 0.6, "the block beside it");
  assert.equal(sim.triggers.areaVisualOf(above), undefined, "the block of no group is not reached");
});

test("an Area Tint gives a led piece its leader's share", () => {
  const { sim, leader, side, above } = run(3010, { 260: "1", 265: "1" }, true);
  near(sim.triggers.areaVisualOf(leader)?.tints[0]?.value ?? -1, 0, "the leader");
  near(sim.triggers.areaVisualOf(side)?.tints[0]?.value ?? -1, 0, "the block beside it");
  near(sim.triggers.areaVisualOf(above)?.tints[0]?.value ?? -1, 0, "the linked block outside the group");
});
