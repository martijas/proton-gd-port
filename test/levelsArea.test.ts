// The level select, the Stats list and the Creator's answers: the numbers and
// rules taken from 2.209, and the save fields they read.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSave } from "../src/save/schema";
import { migrate, SaveStore, type KeyValueStore } from "../src/save/store";
import { LEVEL_SELECT_COIN, progressOf } from "../src/save/unlocks";
import {
  levelLocked,
  levelStatsText,
  lockedText,
  requiredCoins,
  secretCoinDue,
  skyBlend,
  snapLooped,
  wrapPage,
} from "../src/ui/screens/levelSelect";
import { STAT_ROW, statRows } from "../src/ui/screens/stats";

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

test("Clubstep wants 10 secret coins, Theory of Everything 2 20 and Deadlocked 30; nothing else is locked", () => {
  const wanted: Record<number, number> = { 14: 10, 18: 20, 20: 30 };
  for (let id = 1; id <= 22; id++) assert.equal(requiredCoins(id), wanted[id] ?? 0, `level ${id}`);
  assert.equal(levelLocked(18, 19), true);
  assert.equal(levelLocked(18, 20), false);
  assert.equal(levelLocked(20, 29), true);
  assert.equal(levelLocked(20, 30), false);
  assert.equal(levelLocked(14, 9), true);
  assert.equal(levelLocked(14, 10), false);
  assert.equal(levelLocked(1, 0), false);
  assert.equal(lockedText(14, 3), "Collect 7 more <cy>Secret Coins</c> to unlock this <cl>level</c>!");
});

test("the sky holds, turns and holds across a slide", () => {
  assert.equal(skyBlend(0), 0);
  // t / 0.6667 - 0.2 reaches 0.2 at t = 0.2667 and 0.8 at t = 0.6667.
  assert.equal(skyBlend(0.26), 0);
  assert.ok(Math.abs(skyBlend(0.4667) - 0.5) < 1e-3);
  assert.equal(skyBlend(0.7), 1);
  assert.equal(skyBlend(1), 1);
});

test("the pages go round", () => {
  assert.equal(wrapPage(-1, 28), 27);
  assert.equal(wrapPage(28, 28), 0);
  assert.equal(wrapPage(57, 28), 1);
  assert.equal(snapLooped(-0.2 * 100, 100), 0);
  assert.equal(snapLooped(-0.7 * 100, 100), -1);
  assert.equal(snapLooped(130, 100, 1), 2);
  assert.equal(snapLooped(130, 100, 0), 1);
});

test("the hidden coin turns up only past two and a half times round, until taken", () => {
  assert.equal(secretCoinDue(70, 28, false), false);
  assert.equal(secretCoinDue(71, 28, false), true);
  assert.equal(secretCoinDue(71, 28, true), false);
});

test("the Level Stats text, with the practice line only when there are practice attempts", () => {
  const base = { name: "Stereo Madness", attempts: 0, practiceAttempts: 0, jumps: 0, normal: 0, practice: 0 };
  assert.equal(
    levelStatsText(base),
    "<cy>Stereo Madness</c>\n<cg>Total Attempts</c>: 0\n<cl>Total Jumps</c>: 0\n<cp>Normal</c>: 0%\n<co>Practice</c>: 0%",
  );
  assert.match(levelStatsText({ ...base, attempts: 5, practiceAttempts: 2 }), /Total Attempts<\/c>: 5\n<co>Practice Attempts<\/c>: 2\n/);
});

test("a level's jumps and practice attempts are kept, and an old save reads them as absent", () => {
  const store = new SaveStore(new Memory());
  store.recordAttempt(1, 30, true);
  store.recordAttempt(1, 40, false);
  store.recordLevelJumps(1, 12);
  const p = store.level(1);
  assert.equal(p.attempts, 2);
  assert.equal(p.practiceAttempts, 1);
  assert.equal(p.jumps, 12);
  assert.equal(store.get().totals.jumps, 12);

  const old = migrate({ version: 2, levels: { "1": { best: 50, practiceBest: 0, attempts: 3, completions: 0, coins: [false, false, false] } } });
  assert.equal(old.levels["1"].attempts, 3);
  assert.equal(old.levels["1"].jumps, undefined);
  assert.equal(old.levels["1"].practiceAttempts, undefined);
  const kept = migrate(JSON.parse(JSON.stringify(store.get())));
  assert.equal(kept.levels["1"].jumps, 12);
  assert.equal(kept.levels["1"].practiceAttempts, 1);
});

test("the level select's secret coin counts towards the secret coins", () => {
  const store = new SaveStore(new Memory());
  const before = progressOf(store.get(), () => 0, () => false).secretCoins;
  assert.equal(store.earnSecret(LEVEL_SELECT_COIN), true);
  store.addVaultCoin();
  assert.equal(store.earnSecret(LEVEL_SELECT_COIN), false);
  assert.equal(progressOf(store.get(), () => 0, () => false).secretCoins, before + 1);
});

test("the Stats list is the game's, in its order, rows 40 tall", () => {
  assert.equal(STAT_ROW, 40);
  const save = defaultSave();
  const rows = statRows(save, progressOf(save, () => 0, () => false));
  assert.deepEqual(
    rows.map((r) => r.label),
    [
      "Total Jumps:",
      "Total Attempts:",
      "Collected Stars:",
      "Collected Diamonds:",
      "Total orbs collected:",
      "Completed Levels:",
      "Completed Online Levels:",
      "Completed Insane Levels:",
      "Completed Demon Levels:",
      "Completed Daily Levels:",
      "Collected Secret Coins:",
      "Collected User Coins:",
      "Completed Map Packs:",
      "Completed Gauntlets:",
      "Liked/Disliked Levels:",
      "Rated Levels:",
      "Collected List Rewards:",
    ],
  );
  assert.ok(rows.every((r) => r.value === 0));
  save.totals.menuKills = 3;
  const more = statRows(save, progressOf(save, () => 0, () => false));
  assert.deepEqual(more[more.length - 1], { label: "Players destroyed:", value: 3 });
});

test("an alert's panel grows from the first line to the last: 140 for two lines, 200 for five", async () => {
  const { alertTextSpan } = await import("../src/ui/screens/messageAlert");
  const { alertLayout } = await import("../src/ui/screens/alert");
  const view = { width: 675.6, height: 320 } as Parameters<typeof alertLayout>[0];
  assert.equal(alertLayout(view, 360, alertTextSpan(2), [90]).panel.h, 140);
  assert.equal(alertLayout(view, 300, alertTextSpan(4), [90]).panel.h, 180);
  assert.equal(alertLayout(view, 300, alertTextSpan(5), [90]).panel.h, 200);
});
