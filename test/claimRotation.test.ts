// claimRotationAction: the rotates of one group about one centre are summed
// and applied as one turn, where the first of them stands in the list, about
// the centre as it is then; a scale of that group about that centre takes
// them into its own pass.
// [gdp GJBaseGameLayer::claimRotationAction, gd-ida-decomp.cpp:439607-439800;
//  processRotationActions :439899-439940; processTransformActions
//  :440322-440337, :440371-440374; GJEffectManager::registerRotationCommand
//  :481210-481252]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, makeHeader, type Placed, simOn, stepN } from "./levelKit";

function centre(sim: Sim, index: number): [number, number] {
  const box = sim.hitboxOf(index);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

function near(got: [number, number], x: number, y: number, what: string): void {
  assert.ok(Math.abs(got[0] - x) < 1e-6 && Math.abs(got[1] - y) < 1e-6, `${what}: (${got[0]}, ${got[1]}) against (${x}, ${y})`);
}

// A (group 1) at (400, 600) turns about C (group 2) at (300, 600); C turns
// about D (group 3) at (300, 700); E (group 4) at (500, 500).
const BLOCKS: Placed[] = [
  { id: 1, x: 400, y: 600 },
  { id: 1, x: 300, y: 600 },
  { id: 1, x: 300, y: 700 },
  { id: 1, x: 500, y: 500 },
];
const GROUPS = [[1], [2], [3], [4]];

function run(triggers: Placed[], multiRotation = true): { a: [number, number]; c: [number, number] } {
  const level = emptyLevel([...triggers, ...BLOCKS], makeHeader({ allowMultiRotation: multiRotation }));
  const first = level.objects.length - BLOCKS.length;
  GROUPS.forEach((g, i) => (level.objects[first + i].groups = g));
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  return { a: centre(sim, first), c: centre(sim, first + 1) };
}

const turn = (group: number, about: number, degrees: number, more: Record<number, string> = {}): Placed => ({
  id: 1346,
  x: 0,
  y: 300,
  props: { 51: String(group), 71: String(about), 68: String(degrees), 10: "0", ...more },
});
const A_ABOUT_C = turn(1, 2, 90);
const C_ABOUT_D = turn(2, 3, 90);
const GROW: Placed = { id: 2067, x: 0, y: 300, props: { 51: "1", 71: "2", 150: "2", 151: "2", 10: "0" } };

test("two rotates of one group about one centre turn it once, before a rotate between them moves the centre", () => {
  // Half a turn about C where it stood, (300, 600): A goes to (200, 600).
  // Only then does C swing about D to (200, 700).
  const { a, c } = run([A_ABOUT_C, C_ABOUT_D, A_ABOUT_C]);
  near(c, 200, 700, "C");
  near(a, 200, 600, "A");
});

test("a rotate about another centre is not part of the claim", () => {
  // A turns a quarter about C at (300, 600) to (300, 500), C swings to
  // (200, 700), and the turn about E at (500, 500) then takes A, 200 to its
  // left, to 200 above it.
  const { a } = run([A_ABOUT_C, C_ABOUT_D, turn(1, 4, 90)]);
  near(a, 500, 700, "A");
});

test("a scale takes the rotates of its own group and centre into its pass", () => {
  // The scale doubles A's distance from C, to (500, 600), and the claimed
  // quarter turn about C, still at (300, 600), puts it at (300, 400); C
  // moves afterwards and the rotate does not turn again.
  const { a, c } = run([GROW, C_ABOUT_D, A_ABOUT_C]);
  near(c, 200, 700, "C");
  near(a, 300, 400, "A");
});

test("without multi-rotation only the newest rotate of a group turns, where it stands in the list", () => {
  // The first rotate is held back; C swings to (200, 700); the last turns A,
  // at (200, −100) from C, a quarter to (−100, −200) from it.
  const { a } = run([A_ABOUT_C, C_ABOUT_D, A_ABOUT_C], false);
  near(a, 100, 500, "A");
});

test("without multi-rotation a scale still claims the newest rotate of its own pair", () => {
  // The rotate about C is not the group's newest, so the rotate pass would
  // leave it out; the scale's claim does not ask. A: scaled to (500, 600),
  // turned about C to (300, 400), then a quarter about E at (500, 500):
  // (−200, −100) from it becomes (−100, 200).
  const { a } = run([GROW, A_ABOUT_C, turn(1, 4, 90)], false);
  near(a, 400, 700, "A");
});
