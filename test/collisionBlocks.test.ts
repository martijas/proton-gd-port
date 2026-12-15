// Collision blocks (1816), the players' own hidden blocks, and the Collision
// (1815) and Instant Collision (3609) triggers that ask about them.
// [gdp GJBaseGameLayer::createPlayerCollisionBlock, gd-ida-decomp.cpp:
//  421527-421590; updatePlayerCollisionBlocks :426002-426040;
//  checkCollisionBlocks :421606-421658; updateCollisionBlocks :426057-426360;
//  GJEffectManager::objectsCollided :482446-482510; postCollisionCheck
//  :482367-482428; handleObjectCollision :482313-482351; checkCollision
//  :473972-474030; registerCollisionTrigger :485517-485588;
//  EffectGameObject::triggerObject :315060-315100 (3609), :315295-315388 (1815)]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, stepN, STANDING_Y, type Placed } from "./levelKit";

const BLOCK = 1816;
const COLLISION = 1815;
const INSTANT = 3609;
const PICKUP = 1817;
const STOP = 1616;
const TOGGLE = 1049;

/** A spawned Pickup in `group` that adds 1 to `item` each time the group is spawned. */
function counter(group: number, item: number): Placed & { groups: number[] } {
  return { id: PICKUP, x: 0, y: 900, props: { 62: "1", 87: "1", 80: String(item), 77: "1" }, groups: [group] };
}

type Grouped = Placed & { groups?: number[] };

function level(extra: Grouped[]) {
  const l = emptyLevel(extra);
  const n = l.objects.length - extra.length;
  extra.forEach((e, k) => {
    if (e.groups) l.objects[n + k].groups = e.groups;
  });
  return l;
}

/** Two blocks high above the level, 1 dynamic and 2 not, and a Collision trigger on them at the start. */
function twoBlocks(second: Partial<Grouped>, first: Partial<Grouped> = {}, ids: [number, number] = [1, 2]): Sim {
  return simOn(
    level([
      { id: BLOCK, x: 600, y: 900, props: { 80: String(ids[0]), 94: "1" }, ...first },
      { id: BLOCK, x: 600, y: 900, props: { 80: String(ids[1]) }, ...second },
      { id: COLLISION, x: 0, y: 300, props: { 80: String(ids[0]), 95: String(ids[1]), 51: "5", 56: "1" } },
      counter(5, 1),
    ]),
  );
}

function met(sim: Sim): boolean {
  stepN(sim, NO_INPUT, 20);
  return sim.triggers.itemCount(1) > 0;
}

/** Steps until item 1 is no longer `was`; answers player 1's x before that step. */
function xWhenCounted(sim: Sim, was = 0): number {
  for (let guard = 0; guard < 2000; guard++) {
    const x = sim.state.x;
    stepN(sim, NO_INPUT, 1);
    if (sim.triggers.itemCount(1) !== was) return x;
  }
  throw new Error("never counted");
}

// --- which blocks meet ---------------------------------------------------------

test("a dynamic block meets a plain one", () => {
  assert.equal(met(twoBlocks({})), true);
});

test("two blocks meet only when one of them is dynamic", () => {
  // Only a block with key 94 is in the array the scan walks.
  // [gdp PlayLayer::addObject :89973-89976; updateCollisionBlocks :426125-426140]
  assert.equal(met(twoBlocks({}, { props: { 80: "1" } })), false);
  assert.equal(met(twoBlocks({ props: { 80: "2", 94: "1" } }, { props: { 80: "1" } })), true);
});

test("a block does not meet itself, and two blocks sharing an id do", () => {
  // [gdp checkCollisionBlocks :421640 (+772)]
  const alone = simOn(
    level([
      { id: BLOCK, x: 600, y: 900, props: { 80: "1", 94: "1" } },
      { id: COLLISION, x: 0, y: 300, props: { 80: "1", 95: "1", 51: "5", 56: "1" } },
      counter(5, 1),
    ]),
  );
  assert.equal(met(alone), false);
  assert.equal(met(twoBlocks({}, {}, [1, 1])), true);
});

test("a disabled block meets nothing", () => {
  // [gdp checkCollisionBlocks :421633, updateCollisionBlocks :426140 (+550)]
  for (const which of [0, 1]) {
    const sim = simOn(
      level([
        { id: BLOCK, x: 600, y: 900, props: { 80: "1", 94: "1" }, groups: which === 0 ? [7] : [] },
        { id: BLOCK, x: 600, y: 900, props: { 80: "2" }, groups: which === 1 ? [7] : [] },
        { id: TOGGLE, x: 0, y: 300, props: { 51: "7" } },
        { id: COLLISION, x: 0, y: 300, props: { 80: "1", 95: "2", 51: "5", 56: "1" } },
        counter(5, 1),
      ]),
    );
    assert.equal(met(sim), false, `block ${which + 1} switched off`);
  }
});

test("a block id above 10001 never touches anything", () => {
  // [gdp GJEffectManager::objectsCollided :482467; checkCollision :473984-473986]
  assert.equal(met(twoBlocks({}, {}, [10002, 2])), false);
  assert.equal(met(twoBlocks({}, {}, [1, 20000])), false);
  assert.equal(met(twoBlocks({}, {}, [9999, 2])), true);
});

test("a block id left at 0 is an id like any other", () => {
  // The only bound is the upper one, and nothing reads 0 as "no block".
  // [gdp GJEffectManager::objectsCollided :482467; GameObject parsing
  //  :298765-298768]
  assert.equal(met(twoBlocks({}, {}, [0, 0])), true);
  assert.equal(met(twoBlocks({}, {}, [3, 0])), true);
  assert.equal(met(twoBlocks({ x: 700 }, {}, [3, 0])), false);
});

test("edges touching count for two upright blocks", () => {
  assert.equal(met(twoBlocks({ x: 630 })), true);
  assert.equal(met(twoBlocks({ x: 630.5 })), false);
});

test("a turned block is an oriented box, tested both ways", () => {
  // 34 to the right, an upright block is out of reach; turned 45 degrees its
  // corner comes 21.2 from its centre and reaches. [gdp :421642-421645]
  assert.equal(met(twoBlocks({ x: 634 })), false);
  assert.equal(met(twoBlocks({ x: 634, rotation: 45 })), true);
  // Up and to the right the upright boxes round the two overlap, and the
  // boxes themselves do not.
  assert.equal(met(twoBlocks({ x: 634, y: 934, rotation: 45 })), false);
  // A block on its side keeps an upright box, its sides swapped.
  assert.equal(met(twoBlocks({ x: 640, scaleX: 2, rotation: 90 })), false);
  assert.equal(met(twoBlocks({ x: 640, scaleX: 2 })), true);
});

// --- the players' blocks ---------------------------------------------------------

/** Block 2 on the floor at x = 300 and a P1 Collision trigger on it. */
function playerLevel(triggerProps: Record<number, string>, more: Grouped[] = []): Grouped[] {
  return [
    { id: BLOCK, x: 300, y: STANDING_Y, props: { 80: "2" } },
    { id: COLLISION, x: 0, y: 300, props: { 51: "5", 56: "1", ...triggerProps } },
    counter(5, 1),
    ...more,
  ];
}

test("player 1's block meets a plain block, in a level with no touch trigger", () => {
  const sim = simOn(level(playerLevel({ 138: "1", 95: "2" })));
  const x = xWhenCounted(sim);
  // The scan sees the player where the last step left it: 15 + 15 from the
  // block's centre, edges touching.
  assert.ok(x >= 270 && x < 272, `met from x = ${x}`);
  assert.equal(sim.triggers.itemCount(1), 1);
  stepN(sim, NO_INPUT, 120);
  assert.equal(sim.triggers.itemCount(1), 1, "once for the one meeting");
});

test("with P1 set the block is Block B alone", () => {
  // [gdp EffectGameObject::triggerObject :315324-315336 (+1480, key 95)]
  const sim = simOn(level(playerLevel({ 138: "1", 80: "2" })));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 0);
});

test("a mini player's block is 18 across, and a wave's is 30 like any other", () => {
  // [gdp updatePlayerCollisionBlocks :426024-426026 (+764/+768, the vehicle
  //  size); the block is object 1816's 30 x 30 whatever the mode]
  const mini = simOn(level(playerLevel({ 138: "1", 95: "2" })), { mini: true });
  const x = xWhenCounted(mini);
  assert.ok(x >= 276 && x < 278, `mini met from x = ${x}`);
  // A wave falling from (15, 200) passes 31 away from a block set 22 up and
  // 22 right of its path: out of reach of its own box of 10, within its
  // block's 30.
  const wave = simOn(
    level([
      { id: BLOCK, x: 122, y: 137, props: { 80: "2" } },
      { id: COLLISION, x: 0, y: 300, props: { 138: "1", 95: "2", 51: "5", 56: "1" } },
      counter(5, 1),
    ]),
    { y: 200 },
    "wave",
  );
  for (let i = 0; i < 100 && wave.state.y > 80; i++) wave.step(NO_INPUT);
  assert.ok(wave.state.x > 100, "the wave came down past the block");
  assert.equal(wave.triggers.itemCount(1), 1);
});

test("P2 alone asks about player 2, who is not there", () => {
  const sim = simOn(level(playerLevel({ 200: "1", 95: "2" })));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 0);
});

test("P1 and P2 together register a pair for each player", () => {
  // [gdp triggerObject :315366-315388]
  const sim = simOn(level(playerLevel({ 138: "1", 200: "1", 95: "2" })));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 1, "player 1's pair met; there is no player 2");
});

test("PP is the two players' blocks, whatever else is set", () => {
  // [gdp triggerObject :315299-315322]
  const sim = simOn(level(playerLevel({ 201: "1", 138: "1", 95: "2" })));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 0, "the block is not asked about");
});

// --- when the triggers answer ----------------------------------------------------

test("a Collision trigger answers only once it has been activated", () => {
  // The blocks touch from the first step. A trigger passed later registers
  // then, and the meeting it missed does not fire it.
  // [gdp triggerObject :315295-315388; objectsCollided :482477-482489]
  const sim = simOn(
    level([
      { id: BLOCK, x: 600, y: 900, props: { 80: "1", 94: "1" } },
      { id: BLOCK, x: 600, y: 900, props: { 80: "2" } },
      { id: COLLISION, x: 200, y: 300, props: { 80: "1", 95: "2", 51: "5", 56: "1" } },
      counter(5, 1),
    ]),
  );
  stepN(sim, NO_INPUT, 400);
  assert.ok(sim.state.x > 230);
  assert.equal(sim.triggers.itemCount(1), 0);
});

test("Trigger On Exit answers the parting, at the end of the first step whose scan misses the pair", () => {
  // [gdp postCollisionCheck :482367-482428]
  const sim = simOn(level(playerLevel({ 138: "1", 95: "2", 93: "1" })));
  const x = xWhenCounted(sim);
  // The scan of the step that counted saw the player where the step before
  // left it, past 330.
  assert.ok(x > 330 && x < 332, `parted from x = ${x}`);
  stepN(sim, NO_INPUT, 60);
  assert.equal(sim.triggers.itemCount(1), 1);
});

test("a Stop trigger takes the registration away", () => {
  // [gdp controlActionsForTrigger :484873-484899]
  const extra = playerLevel({ 138: "1", 95: "2" }, [{ id: STOP, x: 100, y: 300, props: { 51: "8" } }]);
  extra[1].groups = [8];
  const sim = simOn(level(extra));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 0);
});

test("a paused registration misses the meeting, and resumed answers the parting", () => {
  const extra = playerLevel({ 138: "1", 95: "2" }, [
    { id: STOP, x: 100, y: 300, props: { 51: "8", 580: "1" } },
    { id: STOP, x: 300, y: 300, props: { 51: "8", 580: "2" } },
    { id: COLLISION, x: 0, y: 330, props: { 138: "1", 95: "2", 93: "1", 51: "6", 56: "1" }, groups: [8] },
    counter(6, 2),
  ]);
  extra[1].groups = [8];
  const sim = simOn(level(extra));
  stepN(sim, NO_INPUT, 400);
  assert.equal(sim.triggers.itemCount(1), 0, "paused at the meeting");
  assert.equal(sim.triggers.itemCount(2), 1, "resumed by the parting");
});

test("an Instant Collision asks once, when activated", () => {
  // Group 5 for touching, group 6 for not. [gdp triggerObject :315060-315100;
  //  GJEffectManager::checkCollision :473972-474030]
  const sim = simOn(
    level([
      { id: BLOCK, x: 300, y: STANDING_Y, props: { 80: "2" } },
      { id: INSTANT, x: 150, y: 300, props: { 138: "1", 95: "2", 51: "5", 71: "6" } },
      { id: INSTANT, x: 300, y: 300, props: { 138: "1", 95: "2", 51: "5", 71: "6" } },
      counter(5, 1),
      counter(6, 2),
    ]),
  );
  stepN(sim, NO_INPUT, 60);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], [0, 0], "nothing before one is passed");
  while (sim.state.x < 200) stepN(sim, NO_INPUT, 1);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], [0, 1], "passed away from the block");
  while (sim.state.x < 360) stepN(sim, NO_INPUT, 1);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], [1, 1], "passed inside it");
  stepN(sim, NO_INPUT, 200);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], [1, 1], "and the parting fires nothing");
});

test("with P1 and P2 an Instant Collision asks player 2 only when player 1 is not touching", () => {
  // [gdp triggerObject :315084-315090]
  const sim = simOn(
    level([
      { id: BLOCK, x: 300, y: STANDING_Y, props: { 80: "2" } },
      { id: INSTANT, x: 300, y: 300, props: { 138: "1", 200: "1", 95: "2", 51: "5", 71: "6" } },
      counter(5, 1),
      counter(6, 2),
    ]),
  );
  while (sim.state.x < 360) stepN(sim, NO_INPUT, 1);
  assert.deepEqual([sim.triggers.itemCount(1), sim.triggers.itemCount(2)], [1, 0]);
});

test("a spawned Instant Collision reads its groups through the spawn's remap", () => {
  // The spawn writes the remapped groups onto the trigger before it fires,
  // and the trigger then spawns under no remap.
  // [gdp GJBaseGameLayer::spawnObject :456070-456084 -> applyRemap
  //  :455318-455356; triggerObject :315091-315098]
  const sim = simOn(
    level([
      { id: 1268, x: 150, y: 300, props: { 51: "9", 442: "6.7" } },
      { id: INSTANT, x: 0, y: 900, props: { 62: "1", 138: "1", 95: "2", 51: "5", 71: "6" }, groups: [9] },
      counter(6, 2),
      counter(7, 3),
    ]),
  );
  while (sim.state.x < 200) stepN(sim, NO_INPUT, 1);
  assert.deepEqual([sim.triggers.itemCount(2), sim.triggers.itemCount(3)], [0, 1]);
});

test("the table of touching pairs and the registrations ride a snapshot", () => {
  const sim = simOn(level(playerLevel({ 138: "1", 95: "2" })));
  while (sim.state.x < 250) stepN(sim, NO_INPUT, 1);
  const before = sim.snapshot();
  xWhenCounted(sim);
  assert.equal(sim.triggers.itemCount(1), 1);
  sim.restore(before);
  assert.equal(sim.triggers.itemCount(1), 0);
  xWhenCounted(sim);
  assert.equal(sim.triggers.itemCount(1), 1, "met again after the rewind");
});
