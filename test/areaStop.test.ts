// Stop, Pause and Resume on a running area: a stopped one goes, a paused one
// stays and has no effect until it is resumed.
// [gdp GJBaseGameLayer::controlAreaEffect, gd-ida-decomp.cpp:468191-468225,
//  from controlTriggersInGroup :468345-468399; by control id,
//  controlAreaEffectWithID :467985-468015 from controlTriggersWithControlID
//  :468081; a paused one is passed over, processAreaEffects :468945-468946]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function centre(sim: Sim, index: number): [number, number] {
  const b = sim.hitboxOf(index);
  assert.ok(b && b.type === "rect");
  return [b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2];
}

/**
 * An Area Move (in group 5, control id 4) pushes the block of groups 7 and 8
 * at (900, 600) by (50, 20). `controls` are Stop triggers further along.
 * Returns where the block is after each count of steps.
 */
function run(controls: Placed[], counts: number[]): { at: [number, number][]; sim: Sim } {
  const level = emptyLevel([
    { id: 3006, x: 0, y: 300, props: { 51: "7", 71: "8", 222: "100", 241: "1", 237: "50", 239: "20", 534: "4" } },
    { id: 1, x: 900, y: 600 },
    ...controls,
  ]);
  const first = level.objects.length - 2 - controls.length;
  level.objects[first].groups = [5];
  level.objects[first + 1].groups = [7, 8];
  const sim = simOn(level);
  const at: [number, number][] = [];
  for (const n of counts) {
    stepN(sim, NO_INPUT, n);
    at.push(centre(sim, first + 1));
  }
  return { at, sim };
}

const PUSHED: [number, number] = [950, 620];
const HOME: [number, number] = [900, 600];

function same(got: [number, number], want: [number, number], what: string): void {
  assert.ok(Math.abs(got[0] - want[0]) < 1e-3 && Math.abs(got[1] - want[1]) < 1e-3, `${what}: ${got} against ${want}`);
}

test("Pause takes an area's push away and Resume brings it back", () => {
  const { at } = run(
    [
      { id: 1616, x: 150, y: 300, props: { 51: "5", 580: "1" } },
      { id: 1616, x: 400, y: 300, props: { 51: "5", 580: "2" } },
    ],
    [20, 140, 200],
  );
  same(at[0], PUSHED, "running");
  same(at[1], HOME, "paused");
  same(at[2], PUSHED, "resumed");
});

test("Stop ends the areas the triggers of its group started", () => {
  const { at } = run(
    [
      { id: 1616, x: 150, y: 300, props: { 51: "5", 580: "0" } },
      { id: 1616, x: 400, y: 300, props: { 51: "5", 580: "2" } },
    ],
    [20, 140, 200],
  );
  same(at[0], PUSHED, "running");
  same(at[1], HOME, "stopped");
  same(at[2], HOME, "and a Resume has nothing to bring back");
});

test("a Stop aimed at the moved group, not the trigger's, leaves the area running", () => {
  const { at } = run([{ id: 1616, x: 150, y: 300, props: { 51: "7", 580: "0" } }], [20, 140]);
  same(at[1], PUSHED, "still pushed");
});

test("Pause and Stop by control id", () => {
  const paused = run([{ id: 1616, x: 150, y: 300, props: { 51: "4", 535: "1", 580: "1" } }], [20, 140]);
  same(paused.at[0], PUSHED, "running");
  same(paused.at[1], HOME, "paused by its control id");
  const other = run([{ id: 1616, x: 150, y: 300, props: { 51: "3", 535: "1", 580: "0" } }], [20, 140]);
  same(other.at[1], PUSHED, "another control id does nothing");
});

test("a paused area rides a snapshot", () => {
  const { sim, at } = run([{ id: 1616, x: 150, y: 300, props: { 51: "5", 580: "1" } }], [20]);
  same(at[0], PUSHED, "running");
  const before = sim.snapshot();
  stepN(sim, NO_INPUT, 140);
  const n = (sim as unknown as { level: { objects: unknown[] } }).level.objects.length;
  same(centre(sim, n - 2), HOME, "paused");
  sim.restore(before);
  stepN(sim, NO_INPUT, 1);
  same(centre(sim, n - 2), PUSHED, "the snapshot's area is not the paused one");
});
