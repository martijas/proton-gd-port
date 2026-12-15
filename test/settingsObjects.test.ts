// The UI (3613) and Link Visible (3662) triggers are settings objects: the
// game keeps them out of the level's sections, so one set to touch is never
// touched, and a touch trigger is not on the pass-by list either.
// [gdp GameObject::isSettingsObject, gd-ida-decomp.cpp:174427-174433;
//  PlayLayer::addObject :89890-89900, :89914-89920]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { buildTriggerIndex, isSettingsObject } from "../src/triggers/spec";
import { emptyLevel, simOn, STANDING_Y, type Placed } from "./levelKit";

const UI = 3613;
const LINK_VISIBLE = 3662;
const PICKUP = 1817;

type Grouped = Placed & { groups?: number[] };

function level(extra: Grouped[]) {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
  });
  return l;
}

function runTo(sim: Sim, x: number): void {
  for (let guard = 0; guard < 6000 && sim.state.x <= x && !sim.state.dead; guard++) sim.step(NO_INPUT);
}

const uiEvents = (sim: Sim): number => sim.triggers.events.filter((e) => e.kind === "ui").length;

test("only 3613 and 3662 are settings objects", () => {
  const mine: number[] = [];
  for (let id = 1; id <= 4000; id++) if (isSettingsObject(id)) mine.push(id);
  assert.deepEqual(mine, [UI, LINK_VISIBLE]);
});

test("a touch-triggered UI or Link Visible trigger is on neither list", () => {
  const l = level([
    { id: UI, x: 300, y: STANDING_Y, props: { 11: "1", 51: "5" } },
    { id: LINK_VISIBLE, x: 330, y: STANDING_Y, props: { 11: "1", 51: "5" } },
    { id: PICKUP, x: 360, y: STANDING_Y, props: { 11: "1", 80: "1", 77: "1" } },
    { id: UI, x: 390, y: 300, props: { 51: "5" } },
  ]);
  const index = buildTriggerIndex(l, (id) => id >= 1000);
  assert.deepEqual(index.touch.map((s) => s.id), [PICKUP]);
  const queued = index.channels.flatMap((c) => c.specs.map((s) => s.id));
  assert.deepEqual(queued, [UI], "the one that is not touch-triggered is still passed");
  assert.equal(index.byObject.size, 4, "all four can still be spawned and laid out");
});

test("running through a touch-triggered UI trigger does nothing, and its objects are still laid out", () => {
  const sim = simOn(
    level([
      { id: UI, x: 300, y: STANDING_Y, props: { 11: "1", 51: "5", 71: "6" } },
      { id: LINK_VISIBLE, x: 300, y: STANDING_Y, props: { 11: "1", 51: "5" } },
      // The UI trigger's guide.
      { id: 211, x: 330, y: 630, groups: [6] },
      // A touch-triggered Pickup at the same place, to show the touch is made.
      { id: PICKUP, x: 300, y: STANDING_Y, props: { 11: "1", 80: "1", 77: "1" } },
      { id: 211, x: 300, y: 600, groups: [5] },
    ]),
  );
  const pinned = sim.level.objects.findIndex((o) => o.y === 600);
  assert.equal(sim.triggers.isUIObject(pinned), true, "laid out at load");
  runTo(sim, 600);
  assert.equal(sim.triggers.itemCount(1), 1, "the Pickup was touched");
  assert.equal(uiEvents(sim), 0);
});

test("a UI trigger that is passed is still run", () => {
  const sim = simOn(level([{ id: UI, x: 300, y: 300, props: { 51: "5" } }]));
  runTo(sim, 600);
  assert.equal(uiEvents(sim), 1);
});
