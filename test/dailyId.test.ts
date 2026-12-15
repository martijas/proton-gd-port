// A copy served as a daily, weekly or event level keeps its own progress.
// [gdp GJGameLevel::setDailyID :261129-261140; GJGameLevel::create
//  :270505-270510; GameStatsManager::getLevelKey :353650-353657;
//  getCurrencyKey :342926-342928]
import { test } from "node:test";
import assert from "node:assert/strict";
import { levelFrom, pairs } from "../src/online/robtop";
import { progressKey } from "../src/online/api";
import { migrate, SaveStore } from "../src/save/store";
import { Game } from "../src/game/game";

const entry = (extra: string) => pairs(`1:5003:2:Daily:15:2:18:4${extra}`);

test("key 41 is the daily number, left out when 0 or missing", () => {
  assert.equal(levelFrom(entry(":41:1234"), new Map(), new Map()).dailyId, 1234);
  assert.equal("dailyId" in levelFrom(entry(":41:0"), new Map(), new Map()), false);
  assert.equal("dailyId" in levelFrom(entry(""), new Map(), new Map()), false);
});

test("a daily copy's progress has its own key", () => {
  assert.equal(progressKey({ id: 5003 }), "5003");
  assert.equal(progressKey({ id: 5003, dailyId: 0 }), "5003");
  assert.equal(progressKey({ id: 5003, dailyId: 1234 }), "d1234");
});

test("the save keeps a daily copy's progress across a reload", () => {
  const save = migrate({ version: 2, online: { d1234: { best: 40 }, "5003": { best: 10 }, junk: { best: 1 } } });
  assert.equal(save.online.d1234?.best, 40);
  assert.equal(save.online["5003"]?.best, 10);
  assert.equal("junk" in save.online, false);
});

test("beating the daily does not mark the ordinary level beaten", () => {
  const stored = new Map<string, string>();
  const store = new SaveStore({ getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) });
  const online = levelFrom(entry(":41:1234"), new Map(), new Map());
  const fake = { save: store } as unknown as Game;
  const run = { id: online.id, online, practice: false } as unknown as Parameters<Game["recordRun"]>[0];
  Game.prototype.recordRun.call(fake, run, 100);
  assert.equal(Game.prototype.runProgress.call(fake, run).completions, 1);
  assert.equal(store.onlineLevel("d1234").completions, 1);
  assert.equal(store.onlineLevel(5003).completions, 0);
  const plain = { ...run, online: { ...online, dailyId: undefined } };
  assert.equal(Game.prototype.runProgress.call(fake, plain).completions, 0);
});
