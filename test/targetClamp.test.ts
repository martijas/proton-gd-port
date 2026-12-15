// A trigger's target ids are kept within 0 to 9999 as the level loads.
// [gdp EffectGameObject::setTargetID, gd-ida-decomp.cpp:308721-308731; the
//  end of EffectGameObject::customObjectSetup :299852-299861]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { clampGroupId } from "../src/level/decode";
import { parseTrigger } from "../src/triggers/spec";
import { uiKeysOf } from "../src/triggers/uiLayout";
import { buildLevel, emptyLevel, simOn, type Placed } from "./levelKit";

const PICKUP = 1817;
const SPAWN = 1268;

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

function targets(key51: string, key71: string): [number, number] {
  const o = buildLevel([{ id: SPAWN, x: 0, y: 0, props: { 51: key51, 71: key71 } }]).objects[0];
  const spec = parseTrigger(o);
  return [spec.target, spec.target2];
}

test("the clamp: above 9998 is 9999, below 0 is 0", () => {
  assert.equal(clampGroupId(9998), 9998);
  assert.equal(clampGroupId(9999), 9999);
  assert.equal(clampGroupId(10000), 9999);
  assert.equal(clampGroupId(2_000_000), 9999);
  assert.equal(clampGroupId(-4), 0);
  assert.equal(clampGroupId(0), 0);
  assert.equal(clampGroupId(37), 37);
});

test("keys 51 and 71 of a trigger are clamped as they are read", () => {
  assert.deepEqual(targets("12000", "70000"), [9999, 9999]);
  assert.deepEqual(targets("-5", "-1"), [0, 0]);
  assert.deepEqual(targets("42", "9998"), [42, 9998]);
});

test("a UI trigger's two groups are clamped", () => {
  const k = uiKeysOf({ 51: "12000", 71: "-3" });
  assert.deepEqual([k.group, k.target], [9999, 0]);
});

test("a Spawn aimed past 9999 spawns group 9999", () => {
  const counter = (group: number, item: number): Grouped => ({
    id: PICKUP,
    x: 0,
    y: 900,
    props: { 62: "1", 87: "1", 80: String(item), 77: "1" },
    groups: [group],
  });
  const sim = simOn(level([{ id: SPAWN, x: 100, y: 300, props: { 51: "12000" } }, counter(9999, 1)]));
  runTo(sim, 400);
  assert.equal(sim.triggers.itemCount(1), 1);
});
