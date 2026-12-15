// rotateObjects, as an Advanced Follow's leader swings what it carries: on
// the positions without the area triggers' push, and turning only what may
// turn.
// [gdp GJBaseGameLayer::rotateObjects, gd-ida-decomp.cpp:427487-427607;
//  rotateObject :427421-427438; processAdvancedFollowAction :454378-454397]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import {
  AdvancedFollowSystem,
  getSpecialKey,
  type AdvFollowHost,
} from "../src/triggers/advancedFollow";
import type { TriggerSpec } from "../src/triggers/spec";
import { emptyLevel, makeHeader, simOn, stepN } from "./levelKit";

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
  props: {
    51: "5",
    71: "6",
    361: "10",
    367: "0",
    298: "999",
    339: "1",
  } as Record<number, string>,
} satisfies TriggerSpec;

/** A leader (1) at the origin carrying a block (2) 30 to its right, each pushed by an area as given. */
function swing(push: Map<number, [number, number]>): {
  pos: Map<number, [number, number]>;
  turn: number;
} {
  // `pos` is where the objects are without the push; objectPosition adds it.
  const pos = new Map<number, [number, number]>([
    [1, [0, 0]],
    [2, [30, 0]],
    [9, [0, 100]],
  ]);
  const spins = new Map<number, number>();
  const host: AdvFollowHost = {
    grp: (id) => id,
    groupMembers: (g) => (g === 5 ? [1, 2] : g === 6 ? [9] : []),
    mainObject: (g) => (g === 6 ? 9 : -1),
    targetObject: (g) => (g === 6 ? 9 : -1),
    objectPosition: (i) => {
      const p = pos.get(i) ?? [0, 0];
      const a = push.get(i) ?? [0, 0];
      return [p[0] + a[0], p[1] + a[1]];
    },
    objectAreaOffset: (i) => push.get(i) ?? [0, 0],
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
  const rand = {
    table: new Float32Array(2000),
    index: new Int32Array(32),
  } as never;
  const rng = {
    seed: 1,
    next01: () => 0.5,
    next: () => 0,
    fork: () => rng,
  } as never;
  sys.step(1, 1, host, rand, rng);
  return { pos, turn: spins.get(1) ?? 0 };
}

test("the swing is measured without the area triggers' push on the carried object", () => {
  const plain = swing(new Map());
  // The block is pushed 12 right and 7 up by an area: it still swings on the
  // 30 it really is from its leader, and the push rides on top unchanged.
  const pushed = swing(new Map([[2, [12, 7]]]));
  assert.ok(plain.turn !== 0);
  assert.equal(pushed.turn, plain.turn);
  for (const i of [1, 2]) {
    assert.ok(
      Math.abs(pushed.pos.get(i)![0] - plain.pos.get(i)![0]) < 1e-9,
      `object ${i} x`,
    );
    assert.ok(
      Math.abs(pushed.pos.get(i)![1] - plain.pos.get(i)![1]) < 1e-9,
      `object ${i} y`,
    );
  }
});

test("the swing's centre is the leader without its own push", () => {
  const plain = swing(new Map());
  const pushed = swing(new Map([[1, [0, 40]]]));
  // The leader is drawn 40 higher, so it steers from there (a shorter way to
  // go), but the block still ends 30 from where the leader really is.
  const [lx, ly] = pushed.pos.get(1)!;
  const [bx, by] = pushed.pos.get(2)!;
  assert.ok(
    Math.abs(Math.hypot(bx - lx, by - ly) - 30) < 1e-9,
    "at its own distance from the leader",
  );
  assert.ok(
    pushed.pos.get(1)![1] < plain.pos.get(1)![1],
    "steered from the pushed place",
  );
});

test("an object that keeps its angle is carried round its leader without turning", () => {
  // In the level: an Advanced Follow on group 5 with Rotate Dir, whose
  // leader (Group Parent, linked with a solid block) chases a target above.
  // A solid keeps its angle in a level without Allow Static Rotate; the
  // leader, a decoration, turns.
  const level = emptyLevel(
    [
      {
        id: 3016,
        x: 30,
        y: 600,
        props: { 51: "5", 71: "6", 361: "10", 367: "0", 298: "999", 339: "1" },
      },
      { id: 211, x: 300, y: 300, props: { 108: "1", 34: "1" } },
      { id: 1, x: 330, y: 300, props: { 108: "1" } },
      { id: 211, x: 300, y: 900 },
    ],
    makeHeader({ allowStaticRotate: false }),
  );
  const n = level.objects.length;
  level.objects[n - 3].groups = [5];
  level.objects[n - 2].groups = [5];
  level.objects[n - 1].groups = [6];
  const sim = simOn(level);
  stepN(sim, NO_INPUT, 30);
  const m = new Float64Array(9);
  const t = (
    sim as unknown as {
      triggers: { objectTransform(i: number, out: Float64Array): boolean };
    }
  ).triggers;
  assert.ok(t.objectTransform(n - 3, m), "the leader has moved");
  const leaderTurn = m[6];
  assert.ok(t.objectTransform(n - 2, m), "and so has the block");
  assert.ok(leaderTurn !== 0, `the leader turns, by ${leaderTurn}`);
  assert.equal(m[6], 0, "the solid block does not");
});
