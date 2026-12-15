// A speed portal behind two gates: the "used" flags any touch sets, which stop
// the collision pass looking at a single-use portal again, and the trigger's
// own record, one per firing player. A checkpoint keeps the record and, for a
// speed portal, not the flags: it is not on the game's list of objects whose
// flags a checkpoint saves. So after a respawn the player who had not fired
// it can fire it once.
// [gdp EnhancedGameObject::canAllowMultiActivate :163950-164022;
//  PlayLayer::scanActiveSaveObjects :92025-92096; saveActiveSaveObjects
//  :101564-101581; loadActiveSaveObjects :92150-92167;
//  GJBaseGameLayer::playerTouchedTrigger :456781-456825;
//  collisionCheckObjects :463439]

import { test } from "node:test";
import assert from "node:assert/strict";
import { F_MULTI, F_SHARED, F_SINGLE, ObjectSet } from "../src/physics/collision";
import { NO_INPUT, type Sim, type SimSnapshot } from "../src/physics/types";
import { loadObjectTable, makeSim } from "./helpers";
import { buildLevel, floor, makeHeader, type Placed } from "./levelKit";

const DUAL_PORTAL = 286;
const FAST = 203;

/**
 * A dual from x 150, then a long speed portal leaning over the track: player
 * 1, on the floor, meets its low end near x 420, and player 2, on the
 * ceiling, its high end some 300 units on.
 */
function run(props: Record<number, string> | undefined, how: "straight" | "restore" | "respawn", layAt = 620): number[] {
  const level = buildLevel([...floor(0, 3000), { id: DUAL_PORTAL, x: 150, y: 90 }, { id: FAST, x: 600, y: 150, scaleY: 10, rotation: 45, props }], makeHeader());
  const fired: number[] = [];
  const sim: Sim = makeSim(level, undefined, {
    start: { x: 15, y: 45 },
    onEvent: (e) => {
      if (e.type === "portal" && e.detail === "speed3") fired.push(e.player);
    },
  });
  let laid: SimSnapshot | null = null;
  for (let i = 0; i < 1500 && sim.state.x < 1100; i++) {
    sim.step(NO_INPUT);
    // At 620 player 1 has fired it and is clear of it, and player 2 has yet
    // to reach it. At 500 player 1 is still inside it.
    if (laid === null && fired.length === 1 && sim.state.x > layAt) {
      laid = sim.snapshot();
      assert.deepEqual(fired, [1], "player 1 fires it first");
      if (how === "restore") sim.restore(laid);
      if (how === "respawn") sim.respawnFrom(laid);
    }
  }
  assert.ok(laid !== null, "the checkpoint was laid");
  assert.ok(!sim.state.dead && sim.state.x >= 1100, `ran past the portal, x ${sim.state.x}`);
  return fired;
}

test("one touch spends a single-use speed portal for both players", () => {
  assert.deepEqual(run(undefined, "straight"), [1]);
  assert.deepEqual(run(undefined, "restore"), [1], "an exact restore keeps the used mark");
});

test("after a checkpoint respawn the other player can fire it once", () => {
  assert.deepEqual(run(undefined, "respawn"), [1, 2]);
});

test("unless the player who fired it touches it again first, which marks it used", () => {
  assert.deepEqual(run(undefined, "respawn", 500), [1]);
});

test("a shared record (key 284) still stops the other player after a respawn", () => {
  assert.deepEqual(run({ 284: "1" }, "respawn"), [1]);
});

test("a multi-activate speed portal fires once per player, respawn or not", () => {
  assert.deepEqual(run({ 99: "1" }, "straight"), [1, 2]);
  assert.deepEqual(run({ 99: "1" }, "respawn"), [1, 2]);
  assert.deepEqual(run({ 99: "1", 284: "1" }, "straight"), [1], "unless they share the record");
});

test("the two gates are decoded apart", () => {
  const variants: Array<Record<number, string>> = [{}, { 99: "1" }, { 444: "1" }, { 284: "1" }, { 99: "1", 284: "1" }, { 87: "1" }];
  const placed: Placed[] = variants.map((props, k) => ({ id: FAST, x: 100 + k * 60, y: 100, props }));
  for (const platformer of [false, true]) {
    const level = buildLevel(placed, makeHeader({ platformer }));
    const set = new ObjectSet(level, loadObjectTable());
    level.objects.forEach((o, i) => {
      const multiActivate = platformer ? o.props[444] !== "1" : o.props[99] === "1";
      const key87 = o.props[87] === "1";
      const tag = `${platformer ? "platformer" : "classic"} ${JSON.stringify(o.props)}`;
      assert.equal((set.flags[i] & F_MULTI) !== 0, key87, tag);
      assert.equal((set.flags[i] & F_SINGLE) !== 0, !key87 && !multiActivate, `single: ${tag}`);
      assert.equal((set.flags[i] & F_SHARED) !== 0, !key87 && o.props[284] === "1", `shared: ${tag}`);
    });
  }
});
