// A checkpoint object (2063) shows three diamond pieces until it is lit and
// one lit sprite after, each with a detail-colour twin. A touch or a spawn
// lights it; it stays lit through deaths and restarts unless checkpoints are
// disabled (game variable "0146"), and a Reset trigger puts it out. With
// checkpoints disabled a platformer's checkpoint object lays nothing down.
// [gdp CheckpointGameObject::setupCustomSprites :301904-301965;
//  updateCheckpointSpriteVisibility :312122-312159; triggerActivated
//  :312199-312214; resetCheckpoint :312380-312384; resetObject
//  :312400-312416; restoreObject :312432-312442; PlayLayer::postUpdate
//  :105313-105316]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ChildRecord, ObjectsFile } from "../src/assets/objectTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { RENDER_OVERRIDES } from "../src/physics/objectRenderOverrides";
import { NO_INPUT, type Sim, type SimOptions } from "../src/physics/types";
import { DrawList } from "../src/render/drawList";
import { builtPath, makeSim } from "./helpers";
import { buildLevel, floor, makeHeader, simOn, type Placed } from "./levelKit";

const ASSETS = builtPath("assets");
const ASSETS_SKIP = existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) ? false : "run `npm run assets` first";
const RIGHT = { jump: false, left: false, right: true };

function platformer(extra: Placed[], opts: SimOptions = {}): { sim: Sim; at: number } {
  const level = buildLevel([...floor(0, 3000), ...extra], makeHeader({ platformer: true }));
  const n = level.objects.length;
  for (const [i, o] of level.objects.entries()) if (i >= n - extra.length && o.props[57]) o.groups = o.props[57].split(".").map(Number);
  const sim = makeSim(level, undefined, { start: { x: 15, y: 45 }, ...opts });
  return { sim, at: level.objects.findIndex((o) => o.id === 2063) };
}

function walk(sim: Sim, steps = 240): ReturnType<Sim["snapshot"]> | null {
  let laid: ReturnType<Sim["snapshot"]> | null = null;
  for (let i = 0; i < steps; i++) {
    sim.step(RIGHT);
    laid = sim.takePlatformerCheckpoint() ?? laid;
  }
  return laid;
}

test("the record: nothing of its own, the unlit pieces and the lit sprite, and their colour twins", { skip: ASSETS_SKIP }, () => {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const record = file.objects["2063"];
  assert.equal(record.dd, 1);
  const own = (record.ch ?? []).filter((c) => !c.dd);
  assert.deepEqual(own.map((c) => [c.f, c.lit, c.dx, c.dy, c.z]), [
    ["checkpoint_d_01_001.png", 0, 0, 0, -1],
    ["checkpoint_d_02_001.png", 0, 0, 0, -1],
    ["checkpoint_d_03_001.png", 0, 0, 0, -1],
    ["checkpoint_01_001.png", 1, 0, 0, -1],
  ]);
  const colour = (record.ch ?? []).find((c) => c.dd);
  assert.ok(colour && colour.ct === "D");
  assert.deepEqual((colour.ch ?? []).map((c: ChildRecord) => [c.f, c.lit, c.ct]), [
    ["checkpoint_d_01_color_001.png", 0, "D"],
    ["checkpoint_d_02_color_001.png", 0, "D"],
    ["checkpoint_d_03_color_001.png", 0, "D"],
    ["checkpoint_01_color_001.png", 1, "D"],
  ]);
  // The shipped record is what the build makes of the override.
  assert.deepEqual(record.ch, RENDER_OVERRIDES.get(2063)?.ch);
});

test("a touch lights it, in a classic level too, and it stays lit through a respawn", () => {
  const classic = simOn(buildLevel([...floor(0, 3000), { id: 2063, x: 120, y: 45, props: { 11: "1" } }]));
  const index = classic.level.objects.findIndex((o) => o.id === 2063);
  assert.equal(classic.checkpointLit(index), false);
  const before = classic.snapshot();
  for (let i = 0; i < 120; i++) classic.step(NO_INPUT);
  assert.equal(classic.checkpointLit(index), true);
  classic.respawnFrom(before);
  assert.equal(classic.checkpointLit(index), true, "the object's own flag, not the checkpoint's");
});

test("a spawned one lights up as well", () => {
  const { sim, at } = platformer([
    { id: 1268, x: 60, y: 45, props: { 11: "1", 51: "4" } },
    { id: 2063, x: 900, y: 600, props: { 57: "4", 62: "1" } },
  ]);
  assert.equal(sim.checkpointLit(at), false);
  walk(sim, 120);
  assert.equal(sim.checkpointLit(at), true);
});

test("a Reset trigger puts it out", () => {
  const { sim, at } = platformer([
    { id: 2063, x: 120, y: 60, props: { 11: "1", 57: "7" } },
    { id: 3618, x: 400, y: 45, props: { 11: "1", 51: "7" } },
  ]);
  for (let i = 0; i < 240 && !sim.checkpointLit(at); i++) sim.step(RIGHT);
  assert.equal(sim.checkpointLit(at), true);
  for (let i = 0; i < 600 && sim.state.x < 450; i++) sim.step(RIGHT);
  assert.ok(sim.state.x >= 450);
  assert.equal(sim.checkpointLit(at), false);
});

test("the next attempt keeps it lit; with checkpoints disabled it does not, and nothing is laid", () => {
  const extra: Placed[] = [{ id: 2063, x: 120, y: 60, props: { 11: "1", 51: "5" } }, { id: 901, x: 900, y: 600, props: { 57: "5", 51: "9" } }];
  const first = platformer(extra);
  const laid = walk(first.sim);
  assert.ok(laid, "a checkpoint is laid");
  assert.equal(first.sim.checkpointLit(first.at), true);

  const next = platformer(extra, { litCheckpoints: first.sim.triggers.litCheckpoints });
  assert.equal(next.sim.checkpointLit(next.at), true, "carried over the restart");

  const off = platformer(extra, { noCheckpoints: true, litCheckpoints: first.sim.triggers.litCheckpoints });
  assert.equal(off.sim.checkpointLit(off.at), false, "a reset puts it out");
  const start = off.sim.snapshot();
  assert.equal(walk(off.sim), null, "no checkpoint is laid");
  assert.equal(off.sim.checkpointLit(off.at), true, "it still lights when touched");
  assert.ok(off.sim.events.some((e) => e.type === "checkpoint"), "touched");
  off.sim.respawnFrom(start);
  assert.equal(off.sim.checkpointLit(off.at), false, "and goes out at the respawn");
});

test("the draw list shows the unlit pieces, then the lit sprite", { skip: ASSETS_SKIP }, () => {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const atlasFile = JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile;
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);
  const sim = simOn(buildLevel([...floor(0, 3000), { id: 2063, x: 120, y: 45, props: { 11: "1" } }]));
  const index = sim.level.objects.findIndex((o) => o.id === 2063);
  const render = (id: number) => file.objects[String(id)];
  const list = DrawList.build(sim.level, render, atlas, sim.triggers.colors);
  const without = DrawList.build(sim.level, (id) => (id === 2063 ? undefined : render(id)), atlas, sim.triggers.colors);
  const live = { colors: sim.triggers.colors, triggers: sim.triggers, checkpointLit: (o: number) => sim.checkpointLit(o) };
  const view = { x0: -200, y0: -200, x1: 600, y1: 600 };
  const count = () => {
    without.visible(view, live, 0);
    list.visible(view, live, 0);
    return list.visibleCount - without.visibleCount;
  };
  assert.equal(count(), 6, "three pieces and their three colour twins");
  // Every one of them sits on the object (each piece is trimmed to its own part of the frame).
  const data = list.visible(view, live, 0);
  const o = sim.level.objects[index];
  let onObject = 0;
  for (let i = 0; i < list.visibleCount; i++) {
    if (Math.abs(data[i * INSTANCE_FLOATS + 4] - o.x) < 20 && Math.abs(data[i * INSTANCE_FLOATS + 5] - o.y) < 20) onObject++;
  }
  assert.ok(onObject >= 6, `${onObject} on the object`);
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  assert.equal(sim.checkpointLit(index), true);
  assert.equal(count(), 2, "the lit sprite and its colour twin");
  // With no simulation it is unlit.
  list.visible(view, null, 0);
  const bare = list.visibleCount;
  without.visible(view, null, 0);
  assert.equal(bare - without.visibleCount, 6);
});
