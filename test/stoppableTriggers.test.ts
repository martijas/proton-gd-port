// Which members of a group a Stop, Pause or Resume trigger reaches: only the
// stoppable triggers, and among them the MG trigger and its slide.
// [gdp GameObject::isStoppableTrigger, gd-ida-decomp.cpp:173947-174033, kept
//  at +1084 by customSetup :181251-181253; GJBaseGameLayer::
//  controlTriggersInGroup :468270-468322; the MG trigger's tween
//  :314954-314961]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { isStoppableTrigger } from "../src/triggers/spec";
import { emptyLevel, simOn, type Placed } from "./levelKit";

const STOP = 1616;
const MG = 2999;
const MOVE = 901;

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

function stop(x: number, target: number, mode: number, byControl = false): Grouped {
  const props: Record<number, string> = { 51: String(target), 580: String(mode) };
  if (byControl) props[535] = "1";
  return { id: STOP, x, y: 300, props };
}

test("the stoppable triggers are the game's list", () => {
  const game = [
    29, 30, 105, 744, 899, 900, 901, 915, 1006, 1007, 1268, 1346, 1347, 1595, 1611, 1615, 1812, 1814, 1815, 1913, 1916,
    2015, 2067, 2903, 2999, 3006, 3007, 3008, 3009, 3010, 3016, 3033, 3602, 3604, 3614, 3615,
  ];
  // The 1.x colour triggers are made into 915 and 899 as they load.
  const old = [104, 221, 717, 718, 743];
  const mine: number[] = [];
  for (let id = 1; id <= 4000; id++) if (isStoppableTrigger(id)) mine.push(id);
  assert.deepEqual(mine, [...game, ...old].sort((a, b) => a - b));
  for (const id of [3609, 1616, 1049, 1914, 2925, 3011, 3017, 1520]) assert.equal(isStoppableTrigger(id), false, String(id));
});

/** An MG trigger in group 8 at x = 100 that slides the middle ground 100 up over 5 seconds. */
function mgSlide(extra: Grouped[]): Sim {
  return simOn(level([{ id: MG, x: 100, y: 300, props: { 29: "100", 10: "5", 534: "7" }, groups: [8] }, ...extra]));
}

test("an MG slide left alone keeps going", () => {
  const sim = mgSlide([]);
  runTo(sim, 250);
  const early = sim.triggers.camera.mgOffsetY;
  assert.ok(early > 0 && early < 100);
  runTo(sim, 900);
  assert.ok(sim.triggers.camera.mgOffsetY > early);
});

test("a Stop on its group ends an MG slide where it is", () => {
  const sim = mgSlide([stop(200, 8, 0)]);
  runTo(sim, 250);
  const held = sim.triggers.camera.mgOffsetY;
  assert.ok(held > 0 && held < 100);
  assert.equal(sim.triggers.camera.mgOffsetTween, null);
  runTo(sim, 900);
  assert.equal(sim.triggers.camera.mgOffsetY, held);
});

test("a Pause holds an MG slide and a Resume lets it go on", () => {
  const sim = mgSlide([stop(200, 8, 1), stop(600, 8, 2)]);
  runTo(sim, 250);
  const held = sim.triggers.camera.mgOffsetY;
  runTo(sim, 590);
  assert.equal(sim.triggers.camera.mgOffsetY, held, "held");
  runTo(sim, 900);
  assert.ok(sim.triggers.camera.mgOffsetY > held, "released");
});

test("a Stop by control id ends an MG slide too", () => {
  const sim = mgSlide([stop(200, 7, 0, true)]);
  runTo(sim, 250);
  const held = sim.triggers.camera.mgOffsetY;
  runTo(sim, 900);
  assert.equal(sim.triggers.camera.mgOffsetY, held);
});

test("a Stop on a group still ends a Move of that group's trigger", () => {
  // The Move (group 8) carries group 5 right over 5 seconds.
  const block: Grouped = { id: 1, x: 2000, y: 600, groups: [5] };
  const move: Grouped = { id: MOVE, x: 100, y: 300, props: { 51: "5", 28: "100", 10: "5" }, groups: [8] };
  const free = simOn(level([block, move]));
  const cut = simOn(level([block, move, stop(200, 8, 0)]));
  const at = (sim: Sim): number => sim.triggers.objectPosition(sim.level.objects.findIndex((o) => o.y === 600))[0];
  runTo(free, 900);
  runTo(cut, 250);
  const held = at(cut);
  runTo(cut, 900);
  assert.equal(at(cut), held);
  assert.ok(at(free) > held);
});
