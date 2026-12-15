// claimMoveAction: a rotate or scale about a main object takes its group's
// moves of the step with it, so a later rotate or scale in the same step
// that pivots on one of that group's objects finds it already moved.
// [gdp GJBaseGameLayer::claimMoveAction, gd-ida-decomp.cpp:427624-427683;
//  processRotationActions :439937-439940, :439998-440003;
//  processTransformActions :440322-440337; processMoveActions :427806-427835]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function withGroups(
  extra: Placed[],
  groups: Record<number, number[]>,
): { level: Level; at: (i: number) => number } {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups))
    level.objects[first + Number(i)].groups = g;
  return { level, at: (i) => first + i };
}

function centre(sim: Sim, index: number): [number, number] {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

function near(got: [number, number], x: number, y: number, what: string): void {
  assert.ok(
    Math.abs(got[0] - x) < 1e-6 && Math.abs(got[1] - y) < 1e-6,
    `${what}: (${got[0]}, ${got[1]}) against (${x}, ${y})`,
  );
}

// Block A (groups 5 and 30) at (330, 600); P (group 20) at (300, 600) is the
// centre A's group turns about; block B (group 6) at (400, 700) turns about A.
const BLOCKS: Placed[] = [
  { id: 1, x: 330, y: 600 },
  { id: 1, x: 300, y: 600 },
  { id: 1, x: 400, y: 700 },
];
const GROUPS = { 0: [5, 30], 1: [20], 2: [6] };

function run(triggers: Placed[]): { a: [number, number]; b: [number, number] } {
  const groups: Record<number, number[]> = {};
  for (const [k, g] of Object.entries(GROUPS))
    groups[Number(k) + triggers.length] = g;
  const { level, at } = withGroups([...triggers, ...BLOCKS], groups);
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  return {
    a: centre(sim, at(triggers.length)),
    b: centre(sim, at(triggers.length + 2)),
  };
}

const MOVE: Placed = {
  id: 901,
  x: 0,
  y: 300,
  props: { 51: "5", 28: "100", 10: "0" },
};
const TURN_A: Placed = {
  id: 1346,
  x: 0,
  y: 300,
  props: { 51: "5", 71: "20", 68: "90", 10: "0" },
};
const TURN_B: Placed = {
  id: 1346,
  x: 0,
  y: 300,
  props: { 51: "6", 71: "30", 68: "90", 10: "0" },
};

test("a rotate about a main object lands its group's move before a later rotate reads its pivot", () => {
  // A turns a quarter clockwise about P to (300, 570) and takes the move of
  // 100 with it to (400, 570); B, 130 above that, swings to 130 right of it.
  const { a, b } = run([MOVE, TURN_A, TURN_B]);
  near(a, 400, 570, "A");
  near(b, 530, 570, "B");
});

test("the move is claimed once and lands once, whichever trigger comes first", () => {
  const { a, b } = run([TURN_A, TURN_B, MOVE]);
  near(a, 400, 570, "A");
  near(b, 530, 570, "B");
});

test("a rotate with no main object claims nothing: the move waits for its pass", () => {
  // Group 5 spins where it stands (centre 0), so A is still at (330, 600)
  // when B turns about it: (70, 100) from it becomes (100, −70).
  const spin: Placed = {
    id: 1346,
    x: 0,
    y: 300,
    props: { 51: "5", 68: "90", 10: "0" },
  };
  const { a, b } = run([MOVE, spin, TURN_B]);
  near(a, 430, 600, "A");
  near(b, 430, 530, "B");
});

test("a scale about a main object claims the move too", () => {
  // A doubles its distance from P, to (360, 600), and takes the move to
  // (460, 600); B then turns about it there: (−60, 100) becomes (100, 60).
  const grow: Placed = {
    id: 2067,
    x: 0,
    y: 300,
    props: { 51: "5", 71: "20", 150: "2", 151: "2", 10: "0" },
  };
  const { a, b } = run([MOVE, grow, TURN_B]);
  near(a, 460, 600, "A");
  near(b, 560, 660, "B");
});

test("a group a dynamic move is working on keeps its plain moves for the move pass", () => {
  // A Follow-style dynamic move (key 397) on group 5 towards a block that
  // never moves leaves A where it is, but marks the group: the rotate about
  // P no longer takes the plain move, and B turns about A before it lands.
  const target: Placed = { id: 1, x: 330, y: 900 };
  const dynamic: Placed = {
    id: 901,
    x: 0,
    y: 300,
    props: { 51: "5", 71: "40", 100: "1", 397: "1", 10: "5" },
  };
  const triggers = [MOVE, dynamic, TURN_A, TURN_B];
  const groups: Record<number, number[]> = { [triggers.length + 3]: [40] };
  for (const [k, g] of Object.entries(GROUPS))
    groups[Number(k) + triggers.length] = g;
  const { level, at } = withGroups([...triggers, ...BLOCKS, target], groups);
  const free = (() => {
    const { level: l2, at: at2 } = withGroups(
      [MOVE, TURN_A, TURN_B, ...BLOCKS],
      { 3: [5, 30], 4: [20], 5: [6] },
    );
    const s = simOn(l2);
    stepN(s, NO_INPUT, 3);
    return centre(s, at2(5));
  })();
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 3);
  const b = centre(sim, at(triggers.length + 2));
  near(free, 530, 570, "claimed without the dynamic move");
  assert.ok(
    Math.abs(b[0] - 530) > 1 || Math.abs(b[1] - 570) > 1,
    `not claimed with it: B at (${b[0]}, ${b[1]})`,
  );
});
