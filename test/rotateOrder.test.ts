// An object in several groups stands where its groups' moves, turns and
// scales take it in the order they happen, as the game does it: a Move adds
// to each object's position, and a Rotate or a Scale about a centre works
// from where each object stands at that moment. The order an object lists its
// groups in plays no part.
// [gdp GJBaseGameLayer::moveObjects, gd-ida-decomp.cpp:427700-427768 (the
//  object's +800/+808); processRotationActions :439939 (the centre, from
//  getUnmodifiedPosition :167217), :439994-440003 (the object through the
//  turn about it); processTransformActions :440265-440490; the passes of a
//  step in processMoveActionsStep :469394-469402]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import type { Level } from "../src/level/types";
import { createSim } from "../src/physics/index";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { LEVELS_DIR, loadBotLevel, loadObjectTable, MACRO_SEED, readMacro } from "./helpers";
import { emptyLevel, type Placed, simOn, stepN } from "./levelKit";

function withGroups(extra: Placed[], groups: Record<number, number[]>): { level: Level; at: (i: number) => number } {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  for (const [i, g] of Object.entries(groups)) level.objects[first + Number(i)].groups = g;
  return { level, at: (i) => first + i };
}

const move = (x: number, group: number, dx: number, dy: number, seconds: number): Placed => ({
  id: 901,
  x,
  y: 300,
  props: { 51: String(group), 28: String(dx), 29: String(dy), 10: String(seconds) },
});
const rotate = (x: number, group: number, centre: number, degrees: number, seconds: number): Placed => ({
  id: 1346,
  x,
  y: 300,
  props: { 51: String(group), 71: String(centre), 68: String(degrees), 10: String(seconds) },
});
const scale = (x: number, group: number, centre: number, by: number): Placed => ({
  id: 2067,
  x,
  y: 300,
  props: { 51: String(group), 71: String(centre), 150: String(by), 151: String(by), 10: "0" },
});

function where(sim: Sim, index: number): [number, number] {
  return sim.triggers.objectPositionTo(index, [0, 0]);
}

function near(a: number, b: number, what: string, eps = 1e-6): void {
  assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);
}

/** Both orders an object can list two groups in. */
const ORDERS: readonly (readonly [string, (a: number, b: number) => number[]])[] = [
  ["as listed", (a, b) => [a, b]],
  ["the other way round", (a, b) => [b, a]],
];

for (const [name, order] of ORDERS) {
  test(`a block turned about a centre that is moving stays as far from it (groups ${name})`, () => {
    // The centre (groups 10 and 30) and a block 60 above it (10 and 20):
    // group 10 moves 150 right over 2 s while group 20 makes a full turn
    // about group 30. The block goes round the centre as the centre travels.
    const { level, at } = withGroups(
      [move(300, 10, 150, 0, 2), rotate(300, 20, 30, 360, 2), { id: 1, x: 900, y: 400 }, { id: 1, x: 900, y: 460 }],
      { 2: order(10, 30), 3: order(10, 20) },
    );
    const sim = simOn(level);
    let furthest = 0;
    let turned = 0;
    stepN(sim, NO_INPUT, 240 * 5, () => {
      const c = where(sim, at(2));
      const b = where(sim, at(3));
      furthest = Math.max(furthest, Math.abs(Math.hypot(b[0] - c[0], b[1] - c[1]) - 60));
      turned = Math.max(turned, Math.abs(b[0] - c[0]));
    });
    near(furthest, 0, "how far its distance from the centre strays", 1e-6);
    assert.ok(turned > 59, `it did go round (${turned})`);
    const c = where(sim, at(2));
    const b = where(sim, at(3));
    near(c[0], 1050, "the centre's x");
    near(b[0], 1050, "the block's x", 1e-6);
    near(b[1], 460, "the block's y", 1e-6);
  });

  test(`a move after a turn is not turned with it, and a turn after a move starts from where the move left things (groups ${name})`, () => {
    const run = (first: Placed, second: Placed): { centre: [number, number]; block: [number, number] } => {
      const { level, at } = withGroups([first, second, { id: 1, x: 900, y: 400 }, { id: 1, x: 900, y: 460 }], {
        2: order(10, 30),
        3: order(10, 20),
      });
      const sim = simOn(level);
      stepN(sim, NO_INPUT, 240 * 5);
      return { centre: where(sim, at(2)), block: where(sim, at(3)) };
    };
    // A quarter turn clockwise takes the block from above the centre to its
    // right; the move takes both 150 to the right, before or after.
    for (const [what, r] of [
      ["turn, then move", run(rotate(300, 20, 30, 90, 0.5), move(700, 10, 150, 0, 0.5))],
      ["move, then turn", run(move(300, 10, 150, 0, 0.5), rotate(700, 20, 30, 90, 0.5))],
    ] as const) {
      near(r.centre[0], 1050, `${what}: the centre's x`);
      near(r.centre[1], 400, `${what}: the centre's y`);
      near(r.block[0], 1110, `${what}: the block's x`, 1e-6);
      near(r.block[1], 400, `${what}: the block's y`, 1e-6);
    }
  });

  test(`a block that is the centre of its own turn stays where its moves put it (groups ${name})`, () => {
    // Alone in group 2, it is the centre group 2 turns about; group 1 moves
    // it 90 to the right while it turns, and it goes on turning afterwards.
    const { level, at } = withGroups(
      [rotate(300, 2, 2, 1290, 3), move(450, 1, 90, 0, 1), { id: 1, x: 900, y: 400 }],
      { 2: order(1, 2) },
    );
    const sim = simOn(level);
    let off = 0;
    stepN(sim, NO_INPUT, 240 * 6, () => {
      const p = where(sim, at(2));
      off = Math.max(off, Math.abs(p[1] - 400), p[0] - 990, 900 - p[0]);
    });
    near(off, 0, "how far it leaves the line of its move", 1e-6);
    const p = where(sim, at(2));
    near(p[0], 990, "its x", 1e-6);
    near(p[1], 400, "its y", 1e-6);
  });

  test(`a scale about a centre and a move of another group land the same either way round (groups ${name})`, () => {
    const run = (first: Placed, second: Placed): [number, number] => {
      const { level, at } = withGroups([first, second, { id: 1, x: 900, y: 400 }, { id: 1, x: 900, y: 460 }], {
        2: order(10, 30),
        3: order(10, 20),
      });
      const sim = simOn(level);
      stepN(sim, NO_INPUT, 240 * 5);
      near(where(sim, at(2))[0], 1050, "the centre's x");
      return where(sim, at(3));
    };
    // Twice as far from the centre, wherever the centre is by then.
    for (const [what, p] of [
      ["scale, then move", run(scale(300, 20, 30, 2), move(700, 10, 150, 0, 0.5))],
      ["move, then scale", run(move(300, 10, 150, 0, 0.5), scale(700, 20, 30, 2))],
    ] as const) {
      near(p[0], 1050, `${what}: the block's x`, 1e-6);
      near(p[1], 520, `${what}: the block's y`, 1e-6);
    }
  });
}

test("a snapshot puts an object of several groups back, from before its first turn and from the middle of one", () => {
  const { level, at } = withGroups(
    [move(300, 10, 150, 0, 2), rotate(300, 20, 30, 360, 2), { id: 1, x: 900, y: 400 }, { id: 1, x: 900, y: 460 }],
    { 2: [10, 30], 3: [10, 20] },
  );
  const sim = simOn(level);
  const boxCentre = (): [number, number] => {
    const box = sim.hitboxOf(at(3));
    assert.ok(box);
    const r = box.type === "rect" ? box.rect : null;
    assert.ok(r, "an upright box at these moments");
    return [r.x + r.w / 2, r.y + r.h / 2];
  };
  stepN(sim, NO_INPUT, 60);
  const before = sim.snapshot();
  const restAt = where(sim, at(3));
  assert.deepEqual(restAt, [900, 460]);
  // To the middle of the turn: half way round, the centre 75 along.
  const ticksToMid = Math.round(240 * 1.5);
  stepN(sim, NO_INPUT, ticksToMid);
  const mid = sim.snapshot();
  const midAt = where(sim, at(3));
  const midHash = sim.triggers.hash();
  assert.ok(Math.hypot(midAt[0] - 900, midAt[1] - 460) > 20, "it has moved by the middle");
  stepN(sim, NO_INPUT, 240 * 4);
  const endAt = where(sim, at(3));
  near(endAt[0], 1050, "the end's x", 1e-6);
  near(endAt[1], 460, "the end's y", 1e-6);
  const endHash = sim.triggers.hash();
  assert.notEqual(endHash, midHash);

  sim.restore(mid);
  assert.deepEqual(where(sim, at(3)), midAt, "back in the middle");
  assert.equal(sim.triggers.hash(), midHash);
  stepN(sim, NO_INPUT, 240 * 4);
  assert.deepEqual(where(sim, at(3)), endAt, "and the same end from there");
  assert.equal(sim.triggers.hash(), endHash);
  const endBox = boxCentre();
  near(endBox[0], endAt[0], "its hitbox's x at the end", 1e-6);
  near(endBox[1], endAt[1], "its hitbox's y at the end", 1e-6);

  sim.restore(before);
  assert.deepEqual(where(sim, at(3)), restAt, "back at rest");
  const restBox = boxCentre();
  near(restBox[0], 900, "its hitbox's x at rest", 1e-9);
  near(restBox[1], 460, "its hitbox's y at rest", 1e-9);
  stepN(sim, NO_INPUT, ticksToMid);
  assert.deepEqual(where(sim, at(3)), midAt, "the same middle again");
  stepN(sim, NO_INPUT, 240 * 4);
  assert.deepEqual(where(sim, at(3)), endAt, "and the same end");
});

// Fingerdash turns three chains of fire about a centre each while a Move
// carries chain and centre up together (groups 100-111, 46 s to 54 s). Every
// block of a chain shares the centre's other groups, so nothing but the turn
// moves it against the centre: it stays as far from the centre as it rests.
{
  const id = 21;
  const skip = !existsSync(`${LEVELS_DIR}/${id}.txt`) ? "needs the official levels" : !readMacro(id) ? "no saved run" : false;
  test("through Fingerdash's saved run, what turns about a centre that moves with it keeps its distance from it", { skip }, async () => {
    const macro = readMacro(id)!;
    const level = await loadBotLevel(id);
    const sim = createSim(level, loadObjectTable(), { visuals: false, seed: (macro as { seed?: number }).seed ?? MACRO_SEED });
    const byGroup = new Map<number, number[]>();
    level.objects.forEach((o, i) => {
      for (const g of o.groups) {
        const list = byGroup.get(g);
        if (list) list.push(i);
        else byGroup.set(g, [i]);
      }
    });
    const watched: { index: number; centre: number; rest: number }[] = [];
    const seen = new Set<number>();
    for (const t of level.objects) {
      if (t.id !== 1346) continue;
      const target = Number(t.props[51] ?? 0);
      const centreGroup = Number(t.props[71] ?? 0);
      const centres = byGroup.get(centreGroup) ?? [];
      if (centres.length !== 1 || target === centreGroup) continue;
      const centre = centres[0];
      const shared = level.objects[centre].groups.filter((g) => g !== centreGroup).sort().join(",");
      for (const i of byGroup.get(target) ?? []) {
        if (i === centre || seen.has(i)) continue;
        const o = level.objects[i];
        const others = o.groups.filter((g) => g !== target);
        if (others.length === 0 || others.sort().join(",") !== shared) continue;
        seen.add(i);
        const c = level.objects[centre];
        watched.push({ index: i, centre, rest: Math.hypot(o.x - c.x, o.y - c.y) });
      }
    }
    assert.ok(watched.length > 100, `Fingerdash has such chains (${watched.length} blocks)`);
    const events = [...macro.inputs].sort((a, b) => a.frame - b.frame);
    const p1: PlayerInput = { jump: false, left: false, right: false };
    const a: [number, number] = [0, 0];
    const c: [number, number] = [0, 0];
    let next = 0;
    let worst = 0;
    let carried = 0;
    while (!sim.state.dead && !sim.state.finished && sim.tick < 40_000) {
      while (next < events.length && events[next].frame <= sim.tick) {
        const e = events[next++];
        if (e.player2) continue;
        if (e.button === 1) p1.jump = e.down;
        else if (e.button === 2) p1.left = e.down;
        else if (e.button === 3) p1.right = e.down;
      }
      sim.step({ ...p1 });
      if (sim.tick % 12 !== 0) continue;
      for (const w of watched) {
        sim.triggers.objectPositionTo(w.index, a);
        sim.triggers.objectPositionTo(w.centre, c);
        worst = Math.max(worst, Math.abs(Math.hypot(a[0] - c[0], a[1] - c[1]) - w.rest));
        const o = level.objects[w.centre];
        carried = Math.max(carried, Math.hypot(c[0] - o.x, c[1] - o.y));
      }
    }
    assert.ok(sim.state.finished, "the run plays to the end");
    assert.ok(carried > 100, `the centres were carried (${carried.toFixed(1)} units)`);
    assert.ok(worst < 0.01, `furthest a block strays from its rest distance: ${worst.toFixed(2)} units`);
  });
}
