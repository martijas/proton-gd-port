// Link Visible (3662) does nothing when it is reached; at load its target
// groups become sets of objects that show together, and the cull shows a
// whole set when any of it is on screen.
// [gdp GJBaseGameLayer::generateVisibilityGroups, gd-ida-decomp.cpp:
//  457154-457359; preUpdateVisibility :452794-452798, :452888-452921;
//  EffectGameObject::triggerObject :315024-315027 (no 3662 branch)]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectsFile } from "../src/assets/objectTypes";
import type { Level } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { DrawList } from "../src/render/drawList";
import { buildLinkSets } from "../src/render/linkVisible";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, type Placed, simOn, STANDING_Y, stepN } from "./levelKit";

const ASSETS = builtPath("assets");
const ASSETS_SKIP = existsSync(`${ASSETS}/objects.json`) && existsSync(`${ASSETS}/atlas/hd.json`) ? false : "run `npm run assets` first";

/** A level of `extra` alone on the floor, with `groups[i]` on the i-th of them. */
function grouped(extra: Placed[], groups: number[][]): { level: Level; first: number } {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  groups.forEach((g, i) => (level.objects[first + i].groups = g));
  return { level, first };
}

const link = (group: number, x = 0): Placed => ({ id: 3662, x, y: 300, props: { 51: String(group) } });
const block = (x: number, props: Record<number, string> = {}): Placed => ({ id: 1, x, y: 200, props });

test("a level with no Link Visible object has no sets", () => {
  assert.equal(buildLinkSets(emptyLevel([block(90)])), null);
});

test("each target group is a set of its objects, each object once", () => {
  const { level, first } = grouped([block(90), block(120), block(150), link(5), link(5), link(6)], [[5], [5, 9], [6]]);
  const sets = buildLinkSets(level);
  assert.ok(sets);
  assert.deepEqual(
    sets.members.map((m) => [...m]),
    [[first, first + 1], [first + 2]],
  );
  assert.equal(sets.setOf[first + 1], 0);
  assert.equal(sets.setOf[first + 2], 1);
  assert.equal(sets.setOf[0], -1, "the floor is in none");
});

test("target groups that share an object are one set", () => {
  // 5 and 6 share the second block, 6 and 7 the fourth; 8 stands alone.
  const { level, first } = grouped(
    [block(90), block(120), block(150), block(180), block(210), block(240), link(5), link(6), link(8), link(7)],
    [[5], [5, 6], [6], [6, 7], [7], [8]],
  );
  const sets = buildLinkSets(level);
  assert.ok(sets);
  const lists = sets.members.map((m) => [...m].sort((a, b) => a - b));
  assert.deepEqual(lists, [[first + 5], [first, first + 1, first + 2, first + 3, first + 4]]);
});

test("reaching a Link Visible trigger switches nothing on", () => {
  // Group 5 is switched off at x 60; the Link Visible at x 120 names it.
  const { level, first } = grouped(
    [block(900), { id: 1049, x: 60, y: 300, props: { 51: "5" } }, link(5, 120)],
    [[5]],
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.objectDisabled(first), true, "toggled off");
  stepN(sim, NO_INPUT, 120);
  assert.ok(sim.state.x > 150);
  assert.equal(sim.triggers.objectDisabled(first), true, "and left off");
});

function drawn(extra: Placed[], groups: number[][]) {
  const file = JSON.parse(readFileSync(`${ASSETS}/objects.json`, "utf8")) as ObjectsFile;
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(JSON.parse(readFileSync(`${ASSETS}/atlas/hd.json`, "utf8")) as AtlasFile);
  const { level, first } = grouped(extra, groups);
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
  const list = DrawList.build(sim.level, (id) => file.objects[String(id)], atlas, sim.triggers.colors);
  const live = { colors: sim.triggers.colors, triggers: sim.triggers, destroyed: (o: number) => sim.objectDestroyed(o) };
  return { sim, list, live, first };
}

const VIEW = { x0: -200, y0: -200, x1: 400, y1: 400 };
// Key 64: the far block keeps its opacity past the screen's edge.
const FAR = block(2500, { 64: "1" });

test("an object off screen is shown while one of its set is on screen", { skip: ASSETS_SKIP }, () => {
  const plain = drawn([block(90), FAR], [[5], [5]]);
  plain.list.visible(VIEW, plain.live, 0);
  assert.equal(plain.list.objectFade(plain.first + 1), 0, "not without the link");
  const count = plain.list.visibleCount;

  const linked = drawn([block(90), FAR, link(5)], [[5], [5]]);
  linked.list.visible(VIEW, linked.live, 0);
  assert.ok(linked.list.objectFade(linked.first) > 0, "the near one, as ever");
  assert.ok(linked.list.objectFade(linked.first + 1) > 0, "the far one with it");
  assert.ok(linked.list.visibleCount > count, `more is drawn: ${linked.list.visibleCount} against ${count}`);

  // With the whole set off screen none of it is shown.
  const away = { x0: 5000, y0: -200, x1: 5600, y1: 400 };
  linked.list.visible(away, linked.live, 0);
  assert.equal(linked.list.objectFade(linked.first), 0);
  assert.equal(linked.list.objectFade(linked.first + 1), 0);
});

test("a linked object a group has switched off stays hidden", { skip: ASSETS_SKIP }, () => {
  // The far block is also in group 7, which the Toggle at x 30 switches off.
  const { sim, list, live, first } = drawn(
    [block(90), FAR, link(5), { id: 1049, x: 30, y: 300, props: { 51: "7" } }],
    [[5], [5, 7]],
  );
  list.visible(VIEW, live, 0);
  assert.ok(list.objectFade(first + 1) > 0, "shown before the toggle");
  stepN(sim, NO_INPUT, 40);
  assert.equal(sim.triggers.objectDisabled(first + 1), true);
  list.visible(VIEW, live, 0);
  assert.equal(list.objectFade(first + 1), 0);
  assert.ok(list.objectFade(first) > 0);
});
