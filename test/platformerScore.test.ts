// A platformer finish keeps its best time and points and the level's local
// score list, and the level page shows them.
// [gdp GJGameLevel::saveNewScore :287569-287600; storeNewLocalScore
//  :287488-287552; scoreVectorToString :287363-287455; PlayLayer::levelComplete
//  :92786-92804; LevelInfoLayer::setupPlatformerStats :246827-246896]

import { test } from "node:test";
import assert from "node:assert/strict";
import { SAVE_KEY } from "../src/save/schema";
import { addLocalScore, SaveStore, type KeyValueStore } from "../src/save/store";
import { parseHeader } from "../src/level/decode";
import { recordPlatformerScore } from "../src/ui/screens/play";
import { platformerStats } from "../src/ui/screens/online/info";
import { NO_ART } from "../src/ui/chrome";
import type { LevelRun } from "../src/game/game";
import { NO_INPUT } from "../src/physics/types";
import { emptyLevel, simOn, stepN } from "./levelKit";

class Memory implements KeyValueStore {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test("a best time is the lowest above 0; best points the highest, or anything when none is kept", () => {
  const store = new SaveStore(new Memory());
  store.recordScore(1, 0, false);
  assert.equal(store.level(1).bestTime ?? 0, 0, "a time of 0 is not a best");
  store.recordScore(1, 5000, false);
  store.recordScore(1, 7000, false);
  assert.equal(store.level(1).bestTime, 5000);
  store.recordScore(1, 4000, false);
  assert.equal(store.level(1).bestTime, 4000);

  store.recordScore(2, -30, true);
  assert.equal(store.level(2).bestPoints, -30, "a stored 0 is taken over even by a negative");
  store.recordScore(2, -50, true);
  assert.equal(store.level(2).bestPoints, -30);
  store.recordScore(2, 12, true);
  assert.equal(store.level(2).bestPoints, 12);
});

test("the local list skips a repeat, sorts best first and keeps 10", () => {
  assert.deepEqual(addLocalScore([3000, 5000], 3000, false), [3000, 5000]);
  assert.deepEqual(addLocalScore([5000, 3000], 4000, false), [3000, 4000, 5000]);
  assert.deepEqual(addLocalScore([1, 9], 5, true), [9, 5, 1]);
  const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.deepEqual(addLocalScore(ten, 11, false), ten, "a worse 11th time drops off");
  assert.deepEqual(addLocalScore(ten, 0, false), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  const store = new SaveStore(new Memory());
  store.recordScore(1, 0, false);
  store.recordScore(1, 0, false);
  assert.deepEqual(store.level(1).localTimes, [0], "a time of 0 still joins the list, once");
});

test("the scores survive a reload", () => {
  const memory = new Memory();
  const store = new SaveStore(memory);
  store.recordScore(4, 1234, false);
  store.recordScore(4, 77, true);
  store.flush();
  assert.ok(memory.getItem(SAVE_KEY));
  const again = new SaveStore(memory);
  assert.equal(again.level(4).bestTime, 1234);
  assert.equal(again.level(4).bestPoints, 77);
  assert.deepEqual(again.level(4).localTimes, [1234]);
  assert.deepEqual(again.level(4).localPoints, [77]);
});

function run(platformer: boolean, practice = false, header = ""): LevelRun {
  const h = parseHeader(`kA22,${platformer ? 1 : 0}${header}`);
  return { id: 9, practice, level: { header: h } } as unknown as LevelRun;
}

test("a platformer finish keeps its points less the time, then the time", () => {
  const calls: [number, boolean][] = [];
  const game = { recordScore: (_r: LevelRun, v: number, p: boolean) => void calls.push([v, p]) };
  recordPlatformerScore(game, run(true), 2500, { points: 3000, touched: true });
  assert.deepEqual(calls, [[500, true], [2500, false]]);

  calls.length = 0;
  recordPlatformerScore(game, run(true, false, ",kA43,1"), 2500, { points: 3000, touched: true });
  assert.deepEqual(calls, [[3000, true], [2500, false]], "kA43 keeps the points whole");

  calls.length = 0;
  recordPlatformerScore(game, run(true), 0, { points: 0, touched: false });
  assert.deepEqual(calls, [[0, false]], "untouched points are not kept; a time of 0 still is");

  calls.length = 0;
  recordPlatformerScore(game, run(true, true), 2500, { points: 3000, touched: true });
  recordPlatformerScore(game, run(false), 2500, { points: 3000, touched: true });
  assert.deepEqual(calls, [], "nothing for practice or a classic level");
});

test("kA43 is read from the header, off by default", () => {
  assert.equal(parseHeader("kA22,1").pointsKeepTime, false);
  assert.equal(parseHeader("kA22,1,kA43,1").pointsKeepTime, true);
});

test("a collectible or an Item Edit writing 0 marks the points touched, and a snapshot keeps it", () => {
  const plain = simOn(emptyLevel());
  stepN(plain, NO_INPUT, 2);
  assert.deepEqual(plain.triggers!.pointsScore(), { points: 0, touched: false });

  const edit = simOn(emptyLevel([{ id: 3619, x: 0, y: 300, props: { 80: "1", 476: "1", 479: "0", 478: "3" } }]));
  stepN(edit, NO_INPUT, 2);
  assert.deepEqual(edit.triggers!.pointsScore(), { points: 0, touched: true });

  const sim = simOn(emptyLevel([{ id: 1614, x: 60, y: 45, props: { 383: "5" } }]));
  const before = sim.snapshot();
  stepN(sim, NO_INPUT, 100);
  assert.deepEqual(sim.triggers!.pointsScore(), { points: 5, touched: true });
  const after = sim.snapshot();
  sim.respawnFrom(before);
  assert.deepEqual(sim.triggers!.pointsScore(), { points: 0, touched: false });
  sim.respawnFrom(after);
  assert.deepEqual(sim.triggers!.pointsScore(), { points: 5, touched: true }, "a checkpoint brings the flag back");
});

test("the level page shows the best time and points", () => {
  const texts = (w: ReturnType<typeof platformerStats>) => w.map((x) => (x.kind === "text" ? x.text : ""));
  assert.deepEqual(texts(platformerStats(NO_ART, {}, 240)), ["No Best Time"]);
  assert.deepEqual(texts(platformerStats(NO_ART, { bestTime: 12345 }, 240)), ["Best Time: 12.345"]);
  assert.deepEqual(texts(platformerStats(NO_ART, { bestTime: 75006, bestPoints: 1234567 }, 240)), ["Best Time: 01:15.006", "Best Points: 1,234,567"]);
  assert.deepEqual(texts(platformerStats(NO_ART, { bestTime: 3600000 }, 240)), ["Best Time: 01:00:00.000"]);
  const [none] = platformerStats(NO_ART, { bestPoints: -5 }, 240);
  const [some, pts] = platformerStats(NO_ART, { bestTime: 1, bestPoints: -5 }, 240);
  // Centred labels: the widget's y is the middle less half its height.
  assert.equal(none.kind === "text" && some.kind === "text" ? some.y - none.y : NaN, 10, "No Best Time sits 10 lower");
  assert.equal(some.kind === "text" && pts.kind === "text" ? some.y - pts.y : NaN, 28);
});
