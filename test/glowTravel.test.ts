// Where a trigger can carry an object (src/render/glowTravel.ts): the box
// Performance Mode's soft glow asks about before it leaves a gradient out.
// A plain Move is bounded by its offsets and a plain Rotate by the distance
// to its centre; whatever cannot be told from the level is unbounded, and on
// the official levels no moved hazard or gradient ever leaves its box.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { ObjectsFile } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { createSim } from "../src/physics/index";
import type { PlayerInput } from "../src/physics/types";
import { SOFT_GLOW_IDS } from "../src/render/drawList";
import { travelBoxes } from "../src/render/glowTravel";
import { buildTriggerIndex } from "../src/triggers/spec";
import { builtPath, LEVELS_DIR, loadBotLevel, loadObjectTable, MACRO_SEED, readMacro } from "./helpers";
import { makeHeader } from "./levelKit";

interface Placed {
  id: number;
  x: number;
  y?: number;
  groups?: number[];
  props?: Record<number, string>;
}

const TRIGGERS = new Set([901, 1346, 1347, 1268]);
/** A trigger working on group `target` (key 51). */
const trigger = (id: number, target: number, props: Record<number, string> = {}): Placed => ({ id, x: -900, props: { 51: String(target), ...props } });
const thing = (x: number, y: number, ...groups: number[]): Placed => ({ id: 1, x, y, groups });

function levelOf(placed: Placed[], lengthUnits = 1000): Level {
  const objects: LevelObject[] = placed.map((p, index) => ({
    index,
    id: p.id,
    x: p.x,
    y: p.y ?? 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups: p.groups ?? [],
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: String(p.id), ...p.props },
    settings: null,
  }));
  return { header: makeHeader(), objects, lengthUnits };
}

/** The travel of the last object placed: [x0, x1, y0, y1, turned]. */
function travelOf(placed: Placed[], carried?: ReadonlySet<number>): number[] {
  const level = levelOf(placed);
  const index = buildTriggerIndex(level, (id) => TRIGGERS.has(id));
  const out = new Float64Array(5);
  travelBoxes(level, index.movingGroups, carried ?? index.carriedObjects)(level.objects[level.objects.length - 1], out);
  return [...out];
}

const ANYWHERE = [-Infinity, Infinity, -Infinity, Infinity];

test("an object no trigger moves stays where it rests", () => {
  assert.deepEqual(travelOf([thing(40, 70)]), [40, 40, 70, 70, 0]);
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "0" }), thing(40, 70, 2)]), [40, 40, 70, 70, 0]);
  // With no trigger index at all, everything does.
  const level = levelOf([trigger(901, 1, { 28: "30", 29: "0" }), thing(40, 70, 1)]);
  const out = new Float64Array(5);
  travelBoxes(level, undefined, undefined)(level.objects[1], out);
  assert.deepEqual([...out], [40, 40, 70, 70, 0]);
});

test("Moves add up, each on the side it points to", () => {
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "-60" }), thing(100, 200, 1)]), [100, 130, 140, 200, 0]);
  // Two Moves of one group, and a second group's on top: any of them may have run.
  assert.deepEqual(
    travelOf([trigger(901, 1, { 28: "30", 29: "0" }), trigger(901, 1, { 28: "-90", 29: "15" }), trigger(901, 2, { 28: "0", 29: "45" }), thing(100, 200, 1, 2)]),
    [10, 130, 200, 260, 0],
  );
});

test("an Elastic or Back Move passes both its ends", () => {
  // One offset back and two forward. [easing.ts: the curve stays within -1..2]
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "0", 30: "6" }), thing(0, 0, 1)]), [-30, 60, 0, 0, 0]);
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "0", 29: "-30", 30: "17" }), thing(0, 0, 1)]), [0, 0, -60, 30, 0]);
  // Bounce does not.
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "0", 30: "9" }), thing(0, 0, 1)]), [0, 30, 0, 0, 0]);
});

test("a touched or spawned Move may run once for each player, and with Multi Trigger without end", () => {
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "10", 62: "1" }), thing(0, 0, 1)]), [0, 60, 0, 20, 0]);
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "10", 11: "1" }), thing(0, 0, 1)]), [0, 60, 0, 20, 0]);
  // Only along what it moves: this one never leaves its row.
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "0", 62: "1", 87: "1" }), thing(0, 0, 1)]), [-Infinity, Infinity, 0, 0, 0]);
  // The same for one the player passes: reversed, it can be passed again.
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "0", 29: "30", 87: "1" }), thing(0, 0, 1)]), [0, 0, -Infinity, Infinity, 0]);
});

test("a Move locked to the player or the camera has no end on that axis", () => {
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "0", 29: "45", 58: "1" }), thing(0, 0, 1)]), [-Infinity, Infinity, 0, 45, 0]);
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "45", 29: "0", 142: "1" }), thing(0, 0, 1)]), [0, 45, -Infinity, Infinity, 0]);
});

test("what cannot be told from the level is anywhere", () => {
  // A Move to a target, a dynamic one, a Follow, a group a spawn remaps to, a carried object.
  assert.deepEqual(travelOf([trigger(901, 1, { 100: "1", 71: "2" }), thing(0, 0, 1)]).slice(0, 4), ANYWHERE);
  assert.deepEqual(travelOf([trigger(901, 1, { 397: "1", 71: "2" }), thing(0, 0, 1)]).slice(0, 4), ANYWHERE);
  assert.deepEqual(travelOf([trigger(1347, 1, { 71: "2" }), thing(0, 0, 1)]).slice(0, 4), ANYWHERE);
  assert.deepEqual(travelOf([trigger(901, 3, { 28: "30", 29: "0" }), trigger(1268, 9, { 442: "3.1" }), thing(0, 0, 1)]).slice(0, 4), ANYWHERE);
  assert.deepEqual(travelOf([thing(0, 0)], new Set([0])), [...ANYWHERE, 1]);
  // One such trigger among bounded ones is enough.
  assert.deepEqual(travelOf([trigger(901, 1, { 28: "30", 29: "0" }), trigger(1347, 1, { 71: "2" }), thing(0, 0, 1)]).slice(0, 4), ANYWHERE);
});

test("a Rotate keeps an object within its distance to the centre", () => {
  // The centre is group 2's only object, at (100, 0); the object 50 from it.
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2", 68: "90" }), thing(100, 0, 2), thing(100, 50, 1)]), [50, 150, -50, 50, 1]);
  // However often it turns.
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2", 69: "5", 62: "1", 87: "1" }), thing(100, 0, 2), thing(100, 50, 1)]), [50, 150, -50, 50, 1]);
  // The centre itself, turned about itself, stays.
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2", 68: "90" }), thing(100, 50, 1), thing(100, 0, 1, 2)]), [100, 100, 0, 0, 1]);
  // No centre, or a centre group of several with no parent: it only spins.
  assert.deepEqual(travelOf([trigger(1346, 1, { 68: "90" }), thing(100, 50, 1)]), [100, 100, 50, 50, 1]);
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2", 68: "90" }), thing(100, 0, 2), thing(300, 0, 2), thing(100, 50, 1)]), [100, 100, 50, 50, 1]);
  // A parent (key 274) stands for such a group.
  assert.deepEqual(
    travelOf([trigger(1346, 1, { 71: "2", 68: "90" }), thing(100, 0, 2), { id: 1, x: 300, y: 0, groups: [2], props: { 274: "2" } }, thing(300, 40, 1)]),
    [260, 340, -40, 40, 1],
  );
});

test("a Rotate about a centre that Moves reaches as far as both ways are long", () => {
  // Fingerdash's fire chains: the object and its centre share a Move of 150
  // down. The turn is about the centre where it is by then and the object's
  // own Move comes on top, so the two can drift 300 apart on top of their 60.
  const box = travelOf([trigger(1346, 1, { 71: "2", 68: "360" }), trigger(901, 3, { 28: "0", 29: "-150" }), thing(0, 0, 2, 3), thing(0, 60, 1, 3)]);
  assert.deepEqual(box, [-360, 360, -150 - 360, 360, 1]);
  // Two centres, an aiming Rotate, or a centre turned about another: anywhere.
  assert.deepEqual(
    travelOf([trigger(1346, 1, { 71: "2" }), trigger(1346, 1, { 71: "3" }), thing(0, 0, 2), thing(90, 0, 3), thing(0, 60, 1)]).slice(0, 4),
    ANYWHERE,
  );
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2", 100: "1" }), thing(0, 0, 2), thing(0, 60, 1)]).slice(0, 4), ANYWHERE);
  assert.deepEqual(
    travelOf([trigger(1346, 1, { 71: "2" }), trigger(1346, 4, { 71: "5" }), thing(200, 0, 5), thing(0, 0, 2, 4), thing(0, 60, 1)]).slice(0, 4),
    ANYWHERE,
  );
  // A centre a spawn may remap is not known either.
  assert.deepEqual(travelOf([trigger(1346, 1, { 71: "2" }), trigger(1268, 9, { 442: "2.7" }), thing(0, 0, 2), thing(0, 60, 1)]).slice(0, 4), ANYWHERE);
});

test("the centre of its own Rotate is bounded only while the turn cannot carry it", () => {
  // The runtime keeps a matrix a group and applies an object's groups in the
  // order it lists them. Alone in group 2, the object is the centre group 2
  // turns about. A Move of that same group is added as it is.
  assert.deepEqual(travelOf([trigger(1346, 2, { 71: "2", 68: "180" }), trigger(901, 2, { 28: "100", 29: "0" }), thing(900, 400, 2)]), [900, 1000, 400, 400, 1]);
  // A Move of a group listed before it is turned with it: any direction.
  assert.deepEqual(travelOf([trigger(1346, 2, { 71: "2", 68: "180" }), trigger(901, 1, { 28: "100", 29: "0" }), thing(900, 400, 1, 2)]), [800, 1000, 300, 500, 1]);
  // One listed after it takes the object off the point it turns about, and
  // every turn then carries it further.
  assert.deepEqual(
    travelOf([trigger(1346, 2, { 71: "2", 68: "180" }), trigger(901, 1, { 28: "100", 29: "0" }), thing(900, 400, 2, 1)]).slice(0, 4),
    ANYWHERE,
  );
  // An object turned about such a centre goes where it goes.
  assert.deepEqual(
    travelOf([trigger(1346, 3, { 71: "3", 68: "180" }), trigger(1346, 4, { 71: "3", 68: "180" }), trigger(901, 1, { 28: "100", 29: "0" }), thing(900, 400, 1, 3), thing(900, 460, 4)]),
    [900 - 100 - 160, 900 + 100 + 160, 400 - 100 - 160, 400 + 100 + 160, 1],
  );
  assert.deepEqual(
    travelOf([trigger(1346, 3, { 71: "3", 68: "180" }), trigger(1346, 4, { 71: "3", 68: "180" }), trigger(901, 1, { 28: "100", 29: "0" }), thing(900, 400, 3, 1), thing(900, 460, 4)]).slice(0, 4),
    ANYWHERE,
  );
  // Two groups of one object turned about the same centre: once it Moves, they turn about different points.
  assert.deepEqual(
    travelOf([trigger(1346, 4, { 71: "3", 68: "180" }), trigger(1346, 5, { 71: "3", 68: "180" }), trigger(901, 1, { 28: "100", 29: "0" }), thing(900, 400, 1, 3), thing(900, 460, 4, 5)]).slice(0, 4),
    ANYWHERE,
  );
});

// --- against the runtime -------------------------------------------------------

test("in made-up levels of Moves and Rotates, played, no object leaves its box", () => {
  // The bounds are only as good as their reading of the runtime, so the
  // runtime is asked: a few hundred small levels, each with up to six Moves
  // and Rotates over up to five groups, the objects in up to three of them
  // in any order, some the centres of their own turns.
  let seed = 20261223;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const table = loadObjectTable();
  const out = new Float64Array(5);
  const at: [number, number] = [0, 0];
  let bounded = 0;
  let turned = 0;
  for (let round = 0; round < 300; round++) {
    const placed: Placed[] = [];
    const groupCount = 2 + Math.floor(rnd() * 4);
    const group = (): number => 1 + Math.floor(rnd() * groupCount);
    const triggers = 1 + Math.floor(rnd() * 6);
    for (let k = 0; k < triggers; k++) {
      // Passed one after another by a player that only runs.
      const x = 100 + Math.floor(rnd() * 2600);
      const common = { 51: String(group()), 10: pick(["0", "0.3", "1", "2.5"]) };
      if (rnd() < 0.5) {
        const props: Record<number, string> = {
          ...common,
          28: String(pick([0, 0, 30, -60, 150, -200])),
          29: String(pick([0, 0, 45, -90, 120])),
          30: String(pick([0, 0, 1, 2, 5, 6, 7, 9, 12, 16, 18])),
          85: pick(["2", "0.5", "1", "3"]),
        };
        if (rnd() < 0.1) props[544] = "1";
        placed.push({ id: 901, x, y: 500, props });
      } else {
        const props: Record<number, string> = { ...common, 68: String(pick([90, 180, -270, 45, 360, 30])), 69: String(pick([0, 0, 0, 1, 2])), 30: String(pick([0, 0, 1, 6, 9])) };
        if (rnd() < 0.85) props[71] = String(group());
        if (rnd() < 0.2) props[70] = "1";
        placed.push({ id: 1346, x, y: 500, props });
      }
    }
    const first = placed.length;
    const count = 2 + Math.floor(rnd() * 5);
    for (let k = 0; k < count; k++) {
      const groups: number[] = [];
      for (let j = Math.floor(rnd() * 4); j > 0; j--) {
        const g = group();
        if (!groups.includes(g)) groups.push(g);
      }
      const props: Record<number, string> = groups.length > 0 && rnd() < 0.15 ? { 274: String(pick(groups)) } : {};
      // Decoration, well above where the player runs.
      placed.push({ id: 503, x: 3000 + Math.floor(rnd() * 400), y: 600 + Math.floor(rnd() * 300), groups, props });
    }
    // Long enough that the last trigger, at 2700, has its 2.5 seconds.
    const level = levelOf(placed, 4000);
    const sim = createSim(level, table, { visuals: true, seed: MACRO_SEED });
    const travel = travelBoxes(level, sim.triggers.index.movingGroups, sim.triggers.index.carriedObjects);
    const boxes: number[][] = [];
    for (let i = first; i < placed.length; i++) {
      travel(level.objects[i], out);
      boxes.push([...out]);
      if (!out.slice(0, 4).every(Number.isFinite)) continue;
      bounded++;
      if (out[4] === 1 && out[1] > out[0]) turned++;
    }
    while (!sim.state.dead && !sim.state.finished && sim.tick < 240 * 13) {
      sim.step({ jump: false, left: false, right: false });
      if (sim.tick % 4 !== 0) continue;
      for (let i = first; i < placed.length; i++) {
        sim.triggers.objectPositionTo(i, at);
        const box = boxes[i - first];
        const outside = Math.max(box[0] - at[0], at[0] - box[1], box[2] - at[1], at[1] - box[3]);
        if (outside > 0.01) {
          assert.fail(`round ${round}, tick ${sim.tick}: object ${i} is ${outside.toFixed(1)} outside ${box.slice(0, 4).join(", ")}\n${JSON.stringify(placed)}`);
        }
      }
    }
    assert.ok(!sim.state.dead && sim.tick > 2800, `round ${round} runs past every trigger (tick ${sim.tick})`);
  }
  assert.ok(bounded > 900, `objects with a bound: ${bounded}`);
  assert.ok(turned > 60, `of them, turned about a centre or moved while turned: ${turned}`);
});

// --- the official levels -------------------------------------------------------

const OBJECTS = builtPath("assets/objects.json");

for (const id of [20, 21, 22]) {
  const skip = !existsSync(OBJECTS) ? "run `npm run assets` first" : !existsSync(`${LEVELS_DIR}/${id}.txt`) ? "needs the official levels" : !readMacro(id) ? "no saved run" : false;
  test(`through the saved run of level ${id}, no hazard or gradient a trigger moves leaves its box`, { skip }, async () => {
    const objects = (JSON.parse(readFileSync(OBJECTS, "utf8")) as ObjectsFile).objects;
    const macro = readMacro(id)!;
    const level = await loadBotLevel(id);
    const sim = createSim(level, loadObjectTable(), { visuals: true, seed: (macro as { seed?: number }).seed ?? MACRO_SEED });
    const index = sim.triggers.index;
    const travel = travelBoxes(level, index.movingGroups, index.carriedObjects);
    const out = new Float64Array(5);
    const watched: { index: number; box: number[] }[] = [];
    let bounded = 0;
    for (const i of index.movingObjects) {
      const o = level.objects[i];
      if (objects[String(o.id)]?.k !== "hazard" && !SOFT_GLOW_IDS.has(o.id)) continue;
      travel(o, out);
      watched.push({ index: i, box: [out[0], out[1], out[2], out[3]] });
      if (out.slice(0, 4).every(Number.isFinite)) bounded++;
    }
    assert.ok(watched.length > 500, `level ${id} moves its hazards and lights (${watched.length})`);
    assert.ok(bounded > 300, `and many of them within bounds (${bounded} of ${watched.length})`);
    const events = [...macro.inputs].sort((a, b) => a.frame - b.frame);
    const hasP2 = events.some((e) => e.player2);
    const p1: PlayerInput = { jump: false, left: false, right: false };
    const p2: PlayerInput = { jump: false, left: false, right: false };
    const at: [number, number] = [0, 0];
    let next = 0;
    let worst = 0;
    while (!sim.state.dead && !sim.state.finished && sim.tick < 40_000) {
      while (next < events.length && events[next].frame <= sim.tick) {
        const e = events[next++];
        const into = e.player2 ? p2 : p1;
        if (e.button === 1) into.jump = e.down;
        else if (e.button === 2) into.left = e.down;
        else if (e.button === 3) into.right = e.down;
      }
      sim.step({ ...p1 }, sim.state2 && hasP2 ? { ...p2 } : undefined);
      if (sim.tick % 24 !== 0) continue;
      for (const w of watched) {
        sim.triggers.objectPositionTo(w.index, at);
        const outside = Math.max(w.box[0] - at[0], at[0] - w.box[1], w.box[2] - at[1], at[1] - w.box[3]);
        if (outside > worst) worst = outside;
      }
    }
    assert.ok(sim.state.finished, "the run plays to the end");
    assert.ok(worst < 0.01, `furthest outside its box: ${worst.toFixed(2)} units`);
  });
}
