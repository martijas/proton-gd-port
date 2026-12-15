// The area triggers on a group with led pieces: a leader is measured as one
// object, and its move, turn or scale goes to everything it leads.
// [gdp GJBaseGameLayer::transformAreaObjects, gd-ida-decomp.cpp:436903-437048;
//  rotateAreaObjects :437242-437337; processAreaMoveGroupAction :437650-437684;
//  processAreaEffects :469172-469192; generateTargetGroups :457376-457905]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function box(sim: Sim, index: number): Box {
  const b = sim.hitboxOf(index);
  assert.ok(b && b.type === "rect");
  return {
    x: b.rect.x + b.rect.w / 2,
    y: b.rect.y + b.rect.h / 2,
    w: b.rect.w,
    h: b.rect.h,
  };
}

function near(got: number, want: number, what: string): void {
  assert.ok(Math.abs(got - want) < 1e-3, `${what}: ${got} against ${want}`);
}

/**
 * A leader (Group Parent, in groups 7 and 8) at (300, 600), linked with a
 * block of group 7 at (360, 600) and a block of no group at (300, 660); the
 * area's centre is group 8, the leader itself, and reaches 100. `link` off
 * leaves the three unlinked.
 */
function run(
  trigger: Placed,
  link = true,
): { sim: Sim; leader: Box; side: Box; above: Box } {
  const linked: Record<number, string> = link ? { 108: "1" } : {};
  const level = emptyLevel([
    trigger,
    { id: 1, x: 300, y: 600, props: { ...linked, 34: "1" } },
    { id: 1, x: 360, y: 600, props: linked },
    { id: 1, x: 300, y: 660, props: linked },
  ]);
  const n = level.objects.length;
  level.objects[n - 3].groups = [7, 8];
  level.objects[n - 2].groups = [7];
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 20);
  return {
    sim,
    leader: box(sim, n - 3),
    side: box(sim, n - 2),
    above: box(sim, n - 1),
  };
}

const SCALE: Placed = {
  id: 3008,
  x: 0,
  y: 300,
  props: { 51: "7", 71: "8", 222: "100", 233: "2", 235: "2" },
};

test("an Area Scale scales a led piece as one body about its origin", () => {
  const { leader, side, above } = run(SCALE);
  near(leader.x, 300, "the leader stays");
  near(leader.w, 60, "and doubles");
  near(side.x, 420, "the block beside it moves out to twice its distance");
  near(side.y, 600, "and not up or down");
  near(side.w, 60, "at the leader's full strength, not its own distance's");
  near(above.y, 720, "the linked block outside the group goes too");
  near(above.h, 60, "and doubles");
});

test("without the link each object of the group is scaled where it stands", () => {
  const { leader, side, above } = run(SCALE, false);
  near(leader.w, 60, "the leader, at the centre, doubles");
  near(side.x, 360, "the other block does not move");
  near(side.w, 30 * 1.4, "and takes what its own distance leaves");
  near(above.h, 30, "the block of no group is not touched");
});

test("key 281 on the trigger leaves the linked set out again", () => {
  const { side, above } = run({
    ...SCALE,
    props: { ...SCALE.props, 281: "1" },
  });
  near(side.x, 360, "not carried");
  near(above.h, 30, "not reached");
});

test("key 539 leaves the measured leader itself out", () => {
  const { leader, side } = run({
    ...SCALE,
    props: { ...SCALE.props, 539: "1" },
  });
  near(leader.w, 30, "the leader keeps its size");
  near(side.x, 420, "what it leads still goes");
});

test("an Area Rotate swings a led piece about its origin", () => {
  const { leader, side, above } = run({
    id: 3007,
    x: 0,
    y: 300,
    props: { 51: "7", 71: "8", 222: "100", 270: "90" },
  });
  near(leader.x, 300, "the leader stays, x");
  near(leader.y, 600, "the leader stays, y");
  near(
    side.x,
    300,
    "a quarter clockwise takes the block on its right below it, x",
  );
  near(side.y, 540, "y");
  near(above.x, 360, "and the block above it to its right, x");
  near(above.y, 600, "y");
});

test("an Area Move moves a led piece by what its leader gets", () => {
  const { leader, side, above } = run({
    id: 3006,
    x: 0,
    y: 300,
    props: { 51: "7", 71: "8", 222: "100", 241: "1", 237: "50", 239: "20" },
  });
  for (const [b, x, y, what] of [
    [leader, 350, 620, "leader"],
    [side, 410, 620, "side"],
    [above, 350, 680, "above"],
  ] as const) {
    near(b.x, x, `${what} x`);
    near(b.y, y, `${what} y`);
  }
});

test("a led piece's push comes back out when the area stops, and rides a snapshot", () => {
  const { sim, above } = run(SCALE);
  near(above.y, 720, "pushed");
  const snap = sim.snapshot();
  const n = (sim as unknown as { level: { objects: unknown[] } }).level.objects
    .length;
  stepN(sim, NO_INPUT, 5);
  sim.restore(snap);
  near(box(sim, n - 1).y, 720, "still pushed after the restore");
  stepN(sim, NO_INPUT, 5);
  near(box(sim, n - 1).y, 720, "and after stepping on");
});
