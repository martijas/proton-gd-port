// What a Stop trigger with Control ID (key 535) reaches: pending spawns, armed
// On Death triggers and Time Event watches, and not colour fades. And what an
// armed On Death trigger does on a death.
// [gdp GJEffectManager::controlActionsForControlID, gd-ida-decomp.cpp:
//  484228-484590 (ToggleTriggerAction :484405-484430, SpawnTriggerAction
//  :484431-484456, TimerTriggerAction :484553-484588); controlActionsForTrigger
//  :484607-485050; runDeathTrigger :487029-487068; playerDied :482265-482296;
//  updateTimers :482785-482818]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, type Placed } from "./levelKit";
import { makeSim } from "./helpers";

const PICKUP = 1817;
const STOP = 1616;
const SPAWN = 1268;
const ON_DEATH = 1812;
const TIMER = 3614;
const TIME_EVENT = 3615;
const COLOR = 899;
const SPIKE = 8;

type Grouped = Placed & { groups?: number[] };

/** A spawned Pickup in `group` that adds 1 to `item` each time the group is spawned. */
function counter(group: number, item: number): Grouped {
  return { id: PICKUP, x: 0, y: 900, props: { 62: "1", 87: "1", 80: String(item), 77: "1" }, groups: [group] };
}

function level(extra: Grouped[]) {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
  });
  return l;
}

/** Steps until player 1 is past `x` or dead. */
function runTo(sim: Sim, x: number): void {
  for (let guard = 0; guard < 6000 && sim.state.x <= x && !sim.state.dead; guard++) sim.step(NO_INPUT);
}

/** A Stop trigger at `x`: `mode` 0 stop, 1 pause, 2 resume; by control id, or by group. */
function stop(x: number, target: number, mode: number, byControl: boolean): Grouped {
  const props: Record<number, string> = { 51: String(target), 580: String(mode) };
  if (byControl) props[535] = "1";
  return { id: STOP, x, y: 300, props };
}

// --- pending spawns --------------------------------------------------------------

/** A Spawn trigger with control id 7 that spawns group 5 a second after x = 100. */
function delayedSpawn(extra: Grouped[]): Sim {
  return simOn(level([{ id: SPAWN, x: 100, y: 300, props: { 51: "5", 63: "1", 534: "7" }, groups: [8] }, counter(5, 1), ...extra]));
}

test("a delayed spawn left alone fires", () => {
  const sim = delayedSpawn([stop(200, 9, 0, true)]);
  runTo(sim, 900);
  assert.equal(sim.triggers.itemCount(1), 1);
});

test("a Stop by control id takes a pending spawn away", () => {
  const sim = delayedSpawn([stop(200, 7, 0, true)]);
  runTo(sim, 900);
  assert.equal(sim.triggers.itemCount(1), 0);
});

test("a Pause by control id holds a pending spawn's clock until it is resumed", () => {
  const sim = delayedSpawn([stop(200, 7, 1, true), stop(900, 7, 2, true)]);
  runTo(sim, 890);
  assert.equal(sim.triggers.itemCount(1), 0, "held");
  runTo(sim, 1400);
  assert.equal(sim.triggers.itemCount(1), 1, "released");
});

test("a pending member of an ordered spawn is found by the Spawn trigger that queued it", () => {
  // Group 5 holds two spawned Pickups 600 apart: the second waits on the
  // queue, and carries the Spawn trigger and its control id.
  // [gdp spawnObjectsInOrder :421774 → GJEffectManager::spawnObject :485895-485896]
  const members: Grouped[] = [
    { id: PICKUP, x: 0, y: 900, props: { 62: "1", 87: "1", 80: "1", 77: "1" }, groups: [5] },
    { id: PICKUP, x: 600, y: 900, props: { 62: "1", 87: "1", 80: "1", 77: "1" }, groups: [5] },
  ];
  const ordered: Grouped = { id: SPAWN, x: 100, y: 300, props: { 51: "5", 441: "1", 534: "7" }, groups: [8] };
  const free = simOn(level([ordered, ...members]));
  runTo(free, 1200);
  assert.equal(free.triggers.itemCount(1), 2);
  for (const byControl of [true, false]) {
    const sim = simOn(level([ordered, ...members, stop(200, byControl ? 7 : 8, 0, byControl)]));
    runTo(sim, 1200);
    assert.equal(sim.triggers.itemCount(1), 1, byControl ? "by control id" : "by group");
  }
});

// --- On Death --------------------------------------------------------------------

function deathLevel(props: Record<number, string>, extra: Grouped[]): Sim {
  const sim = simOn(
    level([
      { id: ON_DEATH, x: 30, y: 300, props: { 51: "4", 534: "7", ...props }, groups: [8] },
      counter(4, 1),
      { id: SPIKE, x: 700, y: 45 },
      ...extra,
    ]),
  );
  runTo(sim, 2000);
  assert.equal(sim.state.dead, true);
  return sim;
}

test("an armed On Death trigger with Activate Group spawns its group on a death", () => {
  const sim = deathLevel({ 56: "1" }, []);
  assert.equal(sim.triggers.itemCount(1), 1);
  assert.equal(sim.triggers.groupIsEnabled(4), true);
});

test("without Activate Group it switches its group off and spawns nothing", () => {
  const sim = deathLevel({}, []);
  assert.equal(sim.triggers.itemCount(1), 0);
  assert.equal(sim.triggers.groupIsEnabled(4), false);
});

test("a Stop takes an armed On Death trigger away, by control id and by group", () => {
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 7, 0, true)]).triggers.itemCount(1), 0, "by control id");
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 8, 0, false)]).triggers.itemCount(1), 0, "by group");
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 9, 0, true)]).triggers.itemCount(1), 1, "another control id");
});

test("a paused On Death trigger does nothing on a death, and a resumed one does", () => {
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 7, 1, true)]).triggers.itemCount(1), 0);
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 8, 1, false)]).triggers.itemCount(1), 0);
  assert.equal(deathLevel({ 56: "1" }, [stop(200, 7, 1, true), stop(400, 7, 2, true)]).triggers.itemCount(1), 1);
});

test("armed On Death triggers ride a snapshot", () => {
  const sim = simOn(
    level([{ id: ON_DEATH, x: 30, y: 300, props: { 51: "4", 56: "1", 534: "7" } }, counter(4, 1), { id: SPIKE, x: 700, y: 45 }, stop(200, 7, 0, true)]),
  );
  runTo(sim, 100);
  const snap = sim.snapshot();
  runTo(sim, 2000);
  assert.equal(sim.triggers.itemCount(1), 0, "stopped before the death");
  sim.restore(snap);
  sim.triggers.playerDied();
  assert.equal(sim.triggers.itemCount(1), 1, "still armed in the snapshot");
});

// --- Time Event ------------------------------------------------------------------

/** Timer 1 runs from x = 50; a Time Event with control id 7 spawns group 5 as it passes 1 second. */
function timed(extra: Grouped[]): Sim {
  const sim = simOn(
    level([
      { id: TIMER, x: 50, y: 300, props: { 80: "1", 470: "1" } },
      { id: TIME_EVENT, x: 60, y: 300, props: { 80: "1", 473: "1", 51: "5", 534: "7" }, groups: [8] },
      counter(5, 1),
      ...extra,
    ]),
  );
  runTo(sim, 1500);
  return sim;
}

test("a Time Event left alone fires as its timer passes the mark", () => {
  assert.equal(timed([]).triggers.itemCount(1), 1);
  assert.equal(timed([stop(150, 9, 0, true)]).triggers.itemCount(1), 1);
});

test("a Stop by control id takes a Time Event away", () => {
  assert.equal(timed([stop(150, 7, 0, true)]).triggers.itemCount(1), 0);
});

test("a Time Event paused over its mark has missed it for good, by control id and by group", () => {
  // A paused watch still takes the timer's value as the one it last saw.
  // [gdp updateTimers :482785, :482816-482818]
  assert.equal(timed([stop(150, 7, 1, true)]).triggers.itemCount(1), 0);
  assert.equal(timed([stop(150, 7, 1, true), stop(900, 7, 2, true)]).triggers.itemCount(1), 0);
  assert.equal(timed([stop(150, 8, 1, false), stop(900, 8, 2, false)]).triggers.itemCount(1), 0);
});

test("a Time Event paused and resumed before its mark fires", () => {
  assert.equal(timed([stop(150, 7, 1, true), stop(250, 7, 2, true)]).triggers.itemCount(1), 1);
  assert.equal(timed([stop(150, 8, 1, false), stop(250, 8, 2, false)]).triggers.itemCount(1), 1);
});

// --- colour fades ----------------------------------------------------------------

function fade(extra: Grouped[]): number {
  const l = level([{ id: COLOR, x: 100, y: 300, props: { 23: "10", 7: "200", 8: "0", 9: "0", 10: "2", 534: "7" }, groups: [8] }, ...extra]);
  const sim = makeSim(l, undefined, { visuals: true, start: { x: 15, y: 45 } });
  runTo(sim, 150);
  sim.triggers.updateVisuals(0.5);
  runTo(sim, 400);
  sim.triggers.updateVisuals(5);
  return sim.triggers.colors.get(10).r;
}

test("a colour fade is stopped by its trigger's group, and not by a control id", () => {
  assert.equal(fade([]), 200);
  assert.equal(fade([stop(200, 7, 0, true)]), 200, "a control id does not reach it");
  assert.notEqual(fade([stop(200, 8, 0, false)]), 200, "the group does");
});
