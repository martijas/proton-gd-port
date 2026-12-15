// The 2.209 play screens: the pause menu's layout and side buttons, the HUD's
// numbers, the end screen's phrases and reward column, and the save fields
// they read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAMES } from "../src/ui/art";
import {
  alignRow,
  bounceOut,
  endCoinGap,
  END_PHRASES,
  endPhrase,
  hudPercent,
  hudTime,
  markPracticeUsed,
  pauseCoinBadge,
  pauseSideButtons,
  PauseScreen,
  pickableStarts,
  practiceButtonsAt,
  rewardColumn,
  runTime,
  showsPracticeHint,
  sideButtonPlaces,
  snapVolume,
} from "../src/ui/screens/play";
import { viewportFor } from "../src/ui/viewport";
import { migrate } from "../src/save/store";
import { defaultSettings } from "../src/save/schema";

test("a row lines up its items' middles round the centre, gap apart", () => {
  // [2209 GameToolbox::alignItemsHorisontally]
  assert.deepEqual(alignRow([10, 20], 10, 100), [85, 110]);
  assert.deepEqual(alignRow([30, 30, 30], 20, 0), [-50, 0, 50]);
});

test("the HUD's percentage and a platformer's clock", () => {
  // [2209 PlayLayer::updateProgressbar, updateTimeLabel]
  assert.equal(hudPercent(0.4275, false), "42%");
  assert.equal(hudPercent(0.4275, true), "42.75%");
  assert.equal(hudPercent(1.2, true), "100.00%", "held to 100");
  assert.equal(hudPercent(0.5, false, 3), "50.000%", "the mod's own places");
  assert.equal(hudTime(12_345), "12.34");
  assert.equal(hudTime(5), "0.00");
});

test("a platformer's run time, to the thousandth", () => {
  // [2209 PauseLayer::setupProgressBars]
  assert.equal(runTime(1_234), "1.234");
  assert.equal(runTime(61_005), "01:01.005");
  assert.equal(runTime(3_723_004), "01:02:03.004");
});

test("the pause menu's side buttons, by level and mode", () => {
  // [2209 PauseLayer::customSetup loop 0..9]
  const ids = (o: Parameters<typeof pauseSideButtons>[0]) => pauseSideButtons(o).map((b) => `${b.side[0]}:${b.id.slice(5)}`);
  assert.deepEqual(ids({ platformer: false, practice: false, official: true }), ["r:options", "r:hide", "l:death", "l:marker", "l:quests"]);
  assert.deepEqual(ids({ platformer: false, practice: true, official: false }), ["r:options", "r:hide", "l:death", "l:marker", "l:chat", "l:quests", "r:practiceUI"]);
  assert.deepEqual(ids({ platformer: true, practice: false, official: false }), ["r:options", "r:hide", "l:marker", "l:chat", "l:quests", "l:platUI"]);
  // Both columns 36 in from the corners, 34 apart. On the phone's 675.6 x 320:
  // left at 36, right at 639.6, from 284 down.
  const at = sideButtonPlaces(pauseSideButtons({ platformer: false, practice: true, official: true }), 675.6, 320);
  const place = (id: string) => at.find((b) => b.id === id);
  assert.deepEqual([place("side:options")?.x, place("side:options")?.y], [639.6, 284]);
  assert.equal(place("side:practiceUI")?.y, 216);
  assert.deepEqual([place("side:death")?.x, place("side:quests")?.y], [36, 216]);
});

test("the pause menu's row is practice, resume, menu, restart, and one bar for the mode", () => {
  // [2209 PauseLayer::customSetup, setupProgressBars]
  const view = viewportFor(1140, 540);
  const game = (practice: boolean, platformer = false) =>
    ({
      run: { id: 1, name: "Level", practice, level: { header: { platformer }, objects: [] } },
      // The play clock, not the step count. [gdp getPlayTimerMilli :430263-430266]
      sim: { progress: () => 0.37, coinsTaken: () => [], tick: 2400, triggers: { levelTime: 10 } },
      checkpoints: [],
      currentStart: -1,
      stack: { pop: () => undefined, push: () => undefined },
      save: { get: () => ({ settings: { ...defaultSettings() } }) },
      runProgress: () => ({ best: 12, practiceBest: 50, coins: [false, false, false] }),
    }) as unknown as ConstructorParameters<typeof PauseScreen>[0];
  const widgets = new PauseScreen(game(false)).build(view);
  const buttons = widgets.flatMap((w) => (w.kind === "button" ? [w] : []));
  const row = ["mode", "resume", "quit", "retry"].map((id) => buttons.find((b) => b.id === id));
  assert.ok(row.every((b) => b !== undefined));
  const xs = row.map((b) => (b ? b.rect.x + b.rect.w / 2 : 0));
  assert.deepEqual([...xs].sort((a, b) => a - b), xs, "left to right in that order");
  const bars = widgets.filter((w) => w.kind === "progress");
  assert.equal(bars.length, 2, "one bar: the best and this attempt over it");
  assert.deepEqual(
    bars.map((b) => b.kind === "progress" && b.value),
    [0.12, 0.37],
  );
  const texts = widgets.flatMap((w) => (w.kind === "text" ? [w.text] : []));
  assert.ok(texts.includes("Normal Mode") && !texts.includes("Practice Mode"));
  assert.ok(texts.includes("37%") && texts.includes("Best: 12%"));

  const practice = new PauseScreen(game(true)).build(view).flatMap((w) => (w.kind === "text" ? [w.text] : []));
  assert.ok(practice.includes("Practice Mode") && practice.includes("Best: 50%"));

  const plat = new PauseScreen(game(false, true)).build(view);
  assert.equal(plat.filter((w) => w.kind === "progress").length, 0, "a platformer has no bar");
  assert.ok(plat.some((w) => w.kind === "text" && w.text === "Time: 10.000"));
  assert.ok(plat.some((w) => w.kind === "button" && w.id === "retryFull"));
});

test("the practice hint shows until practice has been used", () => {
  // [2209 PauseLayer::customSetup, onPracticeMode: GameManager +0x3a2]
  assert.equal(showsPracticeHint(false, true), false, "never for a platformer");
  assert.equal(showsPracticeHint(true, false), false, "nor in practice");
  assert.equal(showsPracticeHint(false, false), true);
  markPracticeUsed();
  assert.equal(showsPracticeHint(false, false), false);
});

test("the pause menu's coins: lit when taken, collected when owned, dimmed when not", () => {
  // [2209 PauseLayer::customSetup]
  assert.deepEqual(pauseCoinBadge({ official: true, verified: false, taken: true, owned: false }), { frame: FRAMES.coinUi1On, tint: { r: 255, g: 255, b: 255 }, alpha: 1 });
  assert.deepEqual(pauseCoinBadge({ official: true, verified: false, taken: false, owned: false }), { frame: FRAMES.coinUi1Off, tint: { r: 191, g: 191, b: 191 }, alpha: 191 / 255 });
  assert.deepEqual(pauseCoinBadge({ official: true, verified: false, taken: false, owned: true }), { frame: FRAMES.coinUi1Collected, tint: { r: 127, g: 127, b: 127 }, alpha: 125 / 255 });
  const unverified = pauseCoinBadge({ official: false, verified: false, taken: false, owned: false });
  assert.deepEqual([unverified.frame, unverified.tint], [FRAMES.coinUi2Off, { r: 95, g: 65, b: 28 }]);
});

test("the end screen's phrase and reward column", () => {
  // [2209 EndLevelLayer::getEndText, customSetup]
  assert.equal(END_PHRASES.length, 18);
  assert.equal(endPhrase(0, false), "Awesome!");
  assert.equal(endPhrase(1 / 18, false), "Awesome!", "two of eighteen");
  assert.equal(endPhrase(0.999, false), "Y u do dis?");
  assert.notEqual(endPhrase(0, true), "Awesome!");
  assert.deepEqual(rewardColumn(1), { offset: 0, step: -38 });
  assert.deepEqual(rewardColumn(2), { offset: 5, step: -38 });
  assert.deepEqual(rewardColumn(3), { offset: 16, step: -34 });
  assert.deepEqual([endCoinGap(3), endCoinGap(4), endCoinGap(5)], [20, 15, 13]);
  assert.equal(bounceOut(1), 1);
});

test("practice's buttons, volumes, and the new settings in an old save", () => {
  // [2209 UILayer::updateCheckState; PauseLayer::musicSliderChanged]
  assert.deepEqual(practiceButtonsAt(undefined, 600), { x: 300, y: 40, opacity: 1 });
  assert.deepEqual(practiceButtonsAt({ x: 100, y: 90, opacity: 0.4 }, 600), { x: 100, y: 90, opacity: 0.4 });
  assert.equal(snapVolume(0.02), 0);
  assert.equal(snapVolume(0.5), 0.5);
  const old = migrate({ version: 2, settings: { musicVolume: 0.5 } });
  assert.deepEqual(
    [old.settings.flipPauseButton, old.settings.confirmExit, old.settings.percentDecimals, old.settings.showPlayTime, old.settings.doNot],
    [false, false, false, false, false],
  );
  assert.deepEqual(old.settings.practiceButtons, { x: 0, y: 0, opacity: 1 });
  const kept = migrate({ version: 2, settings: { confirmExit: true, practiceButtons: { x: 50, y: 60, opacity: 7 } } });
  assert.equal(kept.settings.confirmExit, true);
  assert.deepEqual(kept.settings.practiceButtons, { x: 50, y: 60, opacity: 1 }, "opacity held to 1");
});

test("the pause menu's start position picker", () => {
  // In practice, the start positions marked for online play, left to right;
  // 0 is the level's start, and the pick is played on resume or restart.
  // [2209 GJBaseGameLayer::getStartPosObjectsForCurrentMode; PauseLayer::
  //  onChangeStartpos, onResume, onRestart; StartPosObject::getDisplayName]
  const calls: string[] = [];
  const objects = [
    { id: 31, index: 4, x: 900, settings: { kA50: "1" } },
    { id: 31, index: 2, x: 300, settings: { kA50: "1", kA53: "Ship" } },
    { id: 31, index: 7, x: 600, settings: {} },
    { id: 1, index: 0, x: 0 },
  ];
  const game = (practice: boolean) =>
    ({
      run: { id: 1, name: "Level", practice, level: { header: { platformer: false }, objects } },
      checkpoints: [],
      currentStart: 2,
      stack: { pop: () => calls.push("pop"), push: () => calls.push("push") },
      save: { get: () => ({ settings: { ...defaultSettings() } }) },
      runProgress: () => ({ best: 0, practiceBest: 0 }),
      pickStartPos: (i: number) => calls.push(`pick ${i}`),
      respawn: () => calls.push("respawn"),
      restart: () => calls.push("restart"),
    }) as unknown as ConstructorParameters<typeof PauseScreen>[0];
  assert.deepEqual(pickableStarts(game(false)), [], "none outside practice");
  assert.deepEqual(pickableStarts(game(true)), [
    { index: 2, name: "Ship" },
    { index: 4, name: "Unnamed" },
  ]);
  const view = viewportFor(1140, 540);
  const pause = new PauseScreen(game(true));
  const text = () => pause.build(view).flatMap((w) => (w.kind === "text" ? [w.text] : []));
  assert.ok(text().includes("1: Ship"), "the one being played");
  pause.onPress("startNext");
  assert.ok(text().includes("2: Unnamed"));
  pause.onPress("startNext");
  assert.ok(text().includes("None"), "past the last, the level's start");
  pause.onPress("retry");
  assert.deepEqual(calls, ["pop", "pick -1"], "a restart with a new pick starts from it");

  calls.length = 0;
  const same = new PauseScreen(game(true));
  same.onPress("startNext");
  same.onPress("startPrev");
  same.onPress("resume");
  assert.deepEqual(calls, ["pop"], "the same start: a plain resume");
});
