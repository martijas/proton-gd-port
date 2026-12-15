// Linked objects (key 108) and the leaders an Advanced Follow steers a group
// by.
// [gdp GJBaseGameLayer::sortStickyGroups, gd-ida-decomp.cpp:425484-425551;
//  getStickyGroup :425566-425569; generateTargetGroups :457376-457905;
//  processAdvancedFollowAction :453780-453846, :454378-454397; rotateObjects
//  :427487-427600]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Level } from "../src/level/types";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { buildTriggerIndex } from "../src/triggers/spec";
import { AdvancedFollowSystem, getSpecialKey, type AdvFollowHost } from "../src/triggers/advancedFollow";
import type { TriggerSpec } from "../src/triggers/spec";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function withGroups(extra: Placed[], groups: Record<number, number[]>): { level: Level; at: (i: number) => number } {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return { level, at: (i) => first + i };
}

const index = (level: Level) => buildTriggerIndex(level, (id) => id === 3016 || id === 1268);

function centre(sim: Sim, i: number): [number, number] {
  const box = sim.hitboxOf(i);
  assert.ok(box && box.type === "rect");
  return [box.rect.x + box.rect.w / 2, box.rect.y + box.rect.h / 2];
}

const LINK = (n: number, more: Record<number, string> = {}) => ({ 108: String(n), ...more });

test("linked sets are numbered from 1 in the order they first appear", () => {
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: LINK(40) },
      { id: 1, x: 330, y: 600, props: LINK(7) },
      { id: 1, x: 360, y: 600, props: LINK(40) },
      { id: 1, x: 390, y: 600 },
      { id: 1, x: 420, y: 600, props: LINK(7) },
    ],
    {},
  );
  const ix = index(level);
  assert.deepEqual([...ix.stickyGroups.keys()], [1, 2]);
  assert.deepEqual(ix.stickyGroups.get(1), [at(0), at(2)]);
  assert.deepEqual(ix.stickyGroups.get(2), [at(1), at(4)]);
  assert.equal(ix.stickyOf.get(at(2)), 1);
  assert.equal(ix.stickyOf.get(at(3)), undefined);
});

test("a linked set with a parent in the followed group is led by it; the rest of the group goes on its own", () => {
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: LINK(7, { 34: "1" }) }, // leader
      { id: 1, x: 330, y: 600, props: LINK(7) }, // led
      { id: 1, x: 360, y: 600 }, // plain
      { id: 1, x: 390, y: 600, props: LINK(7) }, // linked, outside the group
      { id: 1, x: 420, y: 600, props: LINK(9) }, // a set nobody leads
    ],
    { 0: [2], 1: [2], 2: [2], 4: [2] },
  );
  const ix = index(level);
  const t = ix.targetGroup(2, false, false);
  assert.ok(t);
  assert.deepEqual(t.leaders, [at(0)]);
  assert.deepEqual(t.plain, [at(2), at(4)], "key 0, and a key with no leader");
  assert.deepEqual(t.carried.get(at(0)), [at(0), at(1), at(3)], "the whole linked set, in the group or not");
  assert.equal(t.origin.get(at(0)), at(0));
  assert.equal(ix.targetGroup(2, false, true), null, "key 281 leaves the linked sets out");
  assert.ok(ix.targetGroup(2, true, false), "key 280 is about parents of groups");
});

test("with no parent among them a group has no leaders", () => {
  const { level } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: LINK(7) },
      { id: 1, x: 330, y: 600, props: LINK(7) },
    ],
    { 0: [2], 1: [2] },
  );
  assert.equal(index(level).targetGroup(2, false, false), null);
});

test("an Area Parent leads over a Group Parent, and the Group Parent is the origin", () => {
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: LINK(7, { 34: "1" }) },
      { id: 1, x: 330, y: 600, props: LINK(7, { 279: "1" }) },
      { id: 1, x: 360, y: 600, props: LINK(7, { 279: "1" }) },
    ],
    { 0: [2], 1: [2], 2: [2] },
  );
  const t = index(level).targetGroup(2, false, false);
  assert.ok(t);
  assert.deepEqual(t.leaders, [at(1)], "the first Area Parent");
  assert.deepEqual(t.plain, []);
  assert.equal(t.origin.get(at(1)), at(0));
});

test("the parent of a group leads that whole group, and its members lose their own keys", () => {
  // Object 0 is in the followed group 2 and is group 5's parent (key 274).
  // Group 5: the parent itself, a block also in group 2, and one outside it.
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: { 274: "5" } },
      { id: 1, x: 330, y: 600, props: LINK(7, { 34: "1" }) }, // in 2 and 5: not the leader of its set any more
      { id: 1, x: 360, y: 600 }, // in 5 only
      { id: 1, x: 390, y: 600 }, // in 2 only
    ],
    { 0: [2, 5], 1: [2, 5], 2: [5], 3: [2] },
  );
  const ix = index(level);
  const t = ix.targetGroup(2, false, false);
  assert.ok(t);
  // The parent itself leads: a member with Group Parent does not take the
  // lead from it (only an Area Parent would), but it does become the origin.
  assert.deepEqual(t.leaders, [at(0)]);
  assert.deepEqual(t.carried.get(at(0)), [at(0), at(1), at(2)], "all of group 5");
  assert.equal(t.origin.get(at(0)), at(1));
  assert.deepEqual(t.plain, [at(3)]);
  // Key 280 leaves the parents out: the block leads its own linked set again.
  const flat = ix.targetGroup(2, true, false);
  assert.ok(flat);
  assert.deepEqual(flat.leaders, [at(1)]);
  assert.deepEqual(flat.carried.get(at(1)), [at(1)]);
  assert.deepEqual(flat.plain, [at(0), at(3)]);
});

test("a parent with no flagged member leads its group itself", () => {
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: { 274: "5" } },
      { id: 1, x: 330, y: 600 },
    ],
    { 0: [2, 5], 1: [5] },
  );
  const t = index(level).targetGroup(2, false, false);
  assert.ok(t);
  assert.deepEqual(t.leaders, [at(0)]);
  assert.deepEqual(t.carried.get(at(0)), [at(0), at(1)]);
});

test("a followed group with its own parent looks only at that parent and that group", () => {
  // Group 2's parent is object 0; object 1, also in group 2, is the parent
  // of group 5, which is then not looked at.
  const { level, at } = withGroups(
    [
      { id: 1, x: 300, y: 600, props: { 274: "2" } },
      { id: 1, x: 330, y: 600, props: { 274: "5" } },
      { id: 1, x: 360, y: 600 },
    ],
    { 0: [2], 1: [2, 5], 2: [5] },
  );
  const t = index(level).targetGroup(2, false, false);
  assert.ok(t);
  assert.deepEqual(t.leaders, [at(0)]);
  assert.deepEqual(t.carried.get(at(0)), [at(0), at(1)], "group 2 itself");
  assert.deepEqual(t.plain, []);
});

test("what a leader can carry counts as moving, whatever groups it is in", () => {
  const { level, at } = withGroups(
    [
      { id: 3016, x: 0, y: 300, props: { 51: "2", 71: "3" } },
      { id: 1, x: 300, y: 600, props: LINK(7, { 34: "1" }) },
      { id: 1, x: 330, y: 600, props: LINK(7) },
      { id: 1, x: 700, y: 600 },
      { id: 1268, x: 0, y: 330, props: { 51: "9", 442: "2.4" } },
      { id: 1, x: 300, y: 900, props: LINK(8, { 279: "1" }) },
      { id: 1, x: 330, y: 900, props: LINK(8) },
    ],
    { 1: [2], 3: [3], 5: [4] },
  );
  const ix = index(level);
  assert.deepEqual([...ix.carriedObjects].sort((a, b) => a - b), [at(2), at(6)], "the linked blocks outside groups 2 and 4");
  assert.ok(ix.movingObjects.includes(at(2)));
  assert.ok(ix.movingObjects.includes(at(6)), "a Spawn's remap of the followed group counts too");
});

test("an Advanced Follow moves a led linked set as one piece", () => {
  // Mode 0 closes a tenth of the gap each step. On their own the two blocks
  // both end on the target; linked, the second keeps its 30 to the right of
  // the leader, and a linked block in no group at all comes along.
  const run = (linked: boolean): { a: number; b: number; c: number } => {
    const link = (more: Record<number, string> = {}) => (linked ? LINK(7, more) : more);
    const { level, at } = withGroups(
      [
        { id: 3016, x: 0, y: 300, props: { 51: "2", 71: "3", 361: "10", 367: "0", 298: "999" } },
        { id: 1, x: 600, y: 600, props: link({ 34: "1" }) },
        { id: 1, x: 630, y: 600, props: link() },
        { id: 1, x: 900, y: 600 },
        { id: 1, x: 660, y: 600, props: link() },
      ],
      { 1: [2], 2: [2], 3: [3] },
    );
    const sim = simOn(level);
    stepN(sim, NO_INPUT, 400);
    return { a: centre(sim, at(1))[0], b: centre(sim, at(2))[0], c: centre(sim, at(4))[0] };
  };
  const loose = run(false);
  assert.ok(Math.abs(loose.a - 900) < 1 && Math.abs(loose.b - 900) < 1, `each closes on the target: ${loose.a}, ${loose.b}`);
  assert.equal(loose.c, 660, "a block in no group stays");
  const led = run(true);
  assert.ok(Math.abs(led.a - 900) < 1, `the leader closes on the target: ${led.a}`);
  assert.ok(Math.abs(led.b - led.a - 30) < 1e-6, `the led block keeps its place: ${led.b - led.a}`);
  assert.ok(Math.abs(led.c - led.a - 60) < 1e-6, `and so does the one in no group: ${led.c - led.a}`);
});

test("key 281 on the trigger steers the linked blocks one by one again", () => {
  const { level, at } = withGroups(
    [
      { id: 3016, x: 0, y: 300, props: { 51: "2", 71: "3", 361: "10", 367: "0", 298: "999", 281: "1" } },
      { id: 1, x: 600, y: 600, props: LINK(7, { 34: "1" }) },
      { id: 1, x: 630, y: 600, props: LINK(7) },
      { id: 1, x: 900, y: 600 },
    ],
    { 1: [2], 2: [2], 3: [3] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 400);
  assert.ok(Math.abs(centre(sim, at(1))[0] - 900) < 1);
  assert.ok(Math.abs(centre(sim, at(2))[0] - 900) < 1);
});

test("a led piece rides a snapshot", () => {
  const { level, at } = withGroups(
    [
      { id: 3016, x: 0, y: 300, props: { 51: "2", 71: "3", 361: "10", 367: "0", 298: "999" } },
      { id: 1, x: 600, y: 600, props: LINK(7, { 34: "1" }) },
      { id: 1, x: 900, y: 600 },
      { id: 1, x: 660, y: 600, props: LINK(7) },
    ],
    { 1: [2], 2: [3] },
  );
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  const snap = sim.snapshot();
  const at30 = centre(sim, at(3))[0];
  assert.ok(at30 > 661, "carried along");
  stepN(sim, NO_INPUT, 100);
  assert.ok(centre(sim, at(3))[0] > at30 + 1);
  sim.restore(snap);
  assert.equal(centre(sim, at(3))[0], at30, "and put back with the rest");
});

test("a leader's turn swings what it carries about it, and the step counts twice while it turns", () => {
  // The system on its own, with a leader at (0, 0) carrying a block 30 to
  // its right. Mode 0 with a target 100 straight up closes a tenth of the
  // gap a step. Rotate Dir (key 339) turns the leader a quarter of the way
  // to facing up each step.
  // [gdp processAdvancedFollowAction :454378-454397; rotateObjects :427589-427592]
  const pos = new Map<number, [number, number]>([
    [1, [0, 0]],
    [2, [30, 0]],
    [9, [0, 100]],
  ]);
  const spins = new Map<number, number>();
  const spec = {
    id: 3016,
    index: 0,
    x: 0,
    y: 0,
    touch: false,
    touchHw: 15,
    touchHh: 15,
    spawnTriggered: false,
    multi: false,
    sharedPlayer: false,
    ordering: 0,
    channel: 0,
    controlId: 0,
    target: 5,
    target2: 6,
    activateGroup: false,
    duration: 0,
    easing: 0,
    easingRate: 0,
    groups: [] as number[],
    props: { 51: "5", 71: "6", 361: "10", 367: "0", 298: "999", 339: "1" } as Record<number, string>,
  } satisfies TriggerSpec;
  const host: AdvFollowHost = {
    grp: (id) => id,
    groupMembers: (g) => (g === 5 ? [1, 2] : g === 6 ? [9] : []),
    mainObject: (g) => (g === 6 ? 9 : -1),
    targetObject: (g) => (g === 6 ? 9 : -1),
    objectPosition: (i) => pos.get(i) ?? [0, 0],
    objectRotation: (i) => spins.get(i) ?? 0,
    objectId: () => 1,
    objectGroups: () => [],
    specOf: () => spec,
    player1: () => [0, 0],
    player2: () => null,
    enterCopySlot: (key) => (key === getSpecialKey(5, false, false) ? key : 0),
    copyGroupMembers: (_slot, pass) => (pass === 1 ? [1] : []),
    carriedBy: () => [1, 2],
    noteMoved: () => {},
    markDirty: () => {},
    setMotion: (i, dx, dy, drot) => {
      const p = pos.get(i)!;
      pos.set(i, [p[0] + dx, p[1] + dy]);
      spins.set(i, (spins.get(i) ?? 0) + drot);
    },
  };
  const sys = new AdvancedFollowSystem();
  sys.trigger(spec, host);
  const rand = { table: new Float32Array(2000), index: new Int32Array(32) } as never;
  const rng = { seed: 1, next01: () => 0.5, next: () => 0, fork: () => rng } as never;
  sys.step(1, 1, host, rand, rng);
  const [lx, ly] = pos.get(1)!;
  const [bx, by] = pos.get(2)!;
  const turn = spins.get(1)!;
  assert.ok(turn !== 0, "the leader turns");
  assert.equal(spins.get(2), turn, "and what it carries turns with it");
  assert.ok(Math.abs(Math.hypot(bx - lx, by - ly) - 30) < 1e-9, "at the same distance");
  const rad = (-turn * Math.PI) / 180;
  assert.ok(Math.abs(bx - lx - 30 * Math.cos(rad)) < 1e-9 && Math.abs(by - ly - 30 * Math.sin(rad)) < 1e-9, "swung about the leader");
  // Without the turn the same step moves the leader half as far.
  const flat: TriggerSpec = { ...spec, props: { ...spec.props, 339: "0" } };
  pos.set(1, [0, 0]);
  pos.set(2, [30, 0]);
  spins.clear();
  const host2: AdvFollowHost = { ...host, specOf: () => flat };
  const sys2 = new AdvancedFollowSystem();
  sys2.trigger(flat, host2);
  sys2.step(1, 1, host2, rand, rng);
  const plain = pos.get(1)![1];
  assert.ok(plain > 0, "the plain step moves it");
  assert.ok(Math.abs(ly - 2 * plain) < 1e-6, `turning, the step counts twice: ${ly} against ${plain}`);
});
