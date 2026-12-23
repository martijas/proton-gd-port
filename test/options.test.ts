// The options pages and the graphics popup, laid out as the game lays them
// out. Positions come from the decompile; the labels are the game's own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { GameOptionsScreen, LinkListScreen, OPTIONS_TABS, optionPages, optionPosition, OptionsScreen, SUPPORT_LINKS, TUTORIAL_PAGES, TutorialScreen, VideoOptionsScreen } from "../src/ui/screens/settings";
import { defaultSave, gvOn, type SaveV1 } from "../src/save/schema";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import type { Screen } from "../src/ui/screen";
import { viewportFor } from "../src/ui/viewport";
import type { Widget } from "../src/ui/widgets";
import type { Game } from "../src/game/game";

function texts(widgets: Widget[]): string[] {
  return widgets.flatMap((w) => {
    if (w.kind === "text") return [w.text];
    if (w.kind === "button" && w.label?.text) return [w.label.text];
    return [];
  });
}

function fakeGame(): { game: Game; said: string[]; save: SaveV1; pushed: Screen[]; changed: string[] } {
  const save = defaultSave();
  const said: string[] = [];
  const pushed: Screen[] = [];
  const changed: string[] = [];
  const game = {
    save: {
      get: () => save,
      set: (fn: (s: SaveV1) => void) => fn(save),
      flush: () => undefined,
      settingsChanged: (k: string) => void changed.push(k),
    },
    input: { clear: () => undefined },
    stack: { pop: () => undefined, push: (s: Screen) => void pushed.push(s) },
    say: (m: string) => void said.push(m),
    audio: { setVolumes: () => undefined, setMenuMusic: () => undefined, ui: () => undefined },
    scene: {},
    view: viewportFor(752, 418),
  } as unknown as Game;
  return { game, said, save, pushed, changed };
}

test("Options is the game's six tabs, with every box in its order", () => {
  // [2209 GameSettingsLayer::setupTabs, buildTabContent]
  assert.deepEqual(OPTIONS_TABS.map((t) => t.label), ["Gameplay", "Visual", "Practice", "Editor", "Audio", "Other"]);
  const pages = OPTIONS_TABS.map((t) => optionPages(t).length);
  assert.deepEqual(pages, [1, 2, 1, 3, 1, 2]);
  const ids = (tab: string) => optionPages(OPTIONS_TABS.find((t) => t.id === tab)!).flat().map((e) => (e.kind === "gv" ? e.id : e.kind));
  assert.deepEqual(ids("gameplay"), ["0026", "0052", "0177", "0176", "0010", "0011", "0203", "bar", "0040", "0145"]);
  assert.deepEqual(ids("audio"), ["sync", "0144", "0083", "0018", "0142", "0159"]);
  // The editor's first page stops at ten, for its steppers.
  assert.equal(optionPages(OPTIONS_TABS.find((t) => t.id === "editor")!)[0].length, 10);
});

test("a box's slot: odd on the left, even on the right, rows 37 apart from 75 up", () => {
  // [2209 GameSettingsLayer::nextPosition]
  assert.deepEqual(optionPosition(0, 0, 1), { x: -160, y: 75 });
  assert.deepEqual(optionPosition(0, 0, 2), { x: 32, y: 75 });
  assert.deepEqual(optionPosition(0, 0, 3), { x: -160, y: 38 });
  assert.deepEqual(optionPosition(0, 0, 12), { x: 32, y: 75 - 5 * 37 });
});

test("every box ticks and is kept, the old fields included", () => {
  const { game, said, save } = fakeGame();
  const screen = new OptionsScreen(game);
  const view = viewportFor(752, 418);
  screen.onPress("tab:gameplay");
  const page = () => texts(screen.build(view));
  assert.ok(page().includes("Auto-Retry"));
  assert.ok(page().includes("Faster Reset"));
  assert.ok(page().includes("Gameplay") && page().includes("Other"), "the tabs are along the top");

  screen.onPress("toggle:0026");
  assert.equal(save.settings.autoRetry, false, "Auto-Retry is still its own field");
  screen.onPress("toggle:0052");
  assert.equal(gvOn(save.settings, "0052"), true);
  assert.equal(save.settings.gv["0052"], true);
  screen.onPress("toggle:0052");
  assert.equal(gvOn(save.settings, "0052"), false);
  screen.onPress("toggle:bar");
  assert.equal(save.settings.showProgressBar, true);
  assert.deepEqual(said, []);

  // A box with no info has no i button; one with info does, titled with its label.
  const ids = screen.build(view).flatMap((w) => (w.kind === "button" ? [w.id] : []));
  assert.ok(ids.includes("info:0026"));
  assert.ok(!ids.includes("info:0040"));
  assert.ok(!ids.includes("prev"), "one page, no arrows");
});

test("Visual has two pages that wrap, and Options opens where it was left", () => {
  const { game } = fakeGame();
  const view = viewportFor(752, 418);
  const screen = new OptionsScreen(game);
  screen.onPress("tab:visual");
  assert.ok(texts(screen.build(view)).includes("Hide Attempts"));
  screen.onPress("next");
  assert.ok(texts(screen.build(view)).includes("Hitbox On Death"));
  screen.onPress("next");
  assert.ok(texts(screen.build(view)).includes("Hide Attempts"), "round again");
  screen.onPress("prev");
  assert.deepEqual(new OptionsScreen(game).at, { tab: "visual", page: 1 });
  // Each tab keeps its own page while the popup is up. [2209 TabbedPopupLayer::showTab: tab +0x34]
  screen.onPress("tab:other");
  screen.onPress("next");
  screen.onPress("tab:visual");
  assert.deepEqual(screen.at, { tab: "visual", page: 1 });
  screen.onPress("tab:other");
  assert.deepEqual(screen.at, { tab: "other", page: 1 });
  screen.onPress("tab:gameplay");
});

test("the music sync bit starts over each time Options opens", () => {
  // [2209 GameSettingsLayer::showPracticeMusicSyncUnlockInfo: the counter is the layer's own]
  const { game, pushed } = fakeGame();
  const lineOf = (s: Screen): string => (s as unknown as { lines: { text: string }[] }).lines[0].text;
  const first = new OptionsScreen(game);
  first.onPress("tab:audio");
  first.onPress("toggle:sync");
  first.onPress("toggle:sync");
  assert.notEqual(lineOf(pushed[0]), lineOf(pushed[1]));
  const again = new OptionsScreen(game);
  again.onPress("toggle:sync");
  assert.equal(lineOf(pushed[2]), lineOf(pushed[0]));
  again.onPress("tab:gameplay");
});

test("the Audio tab: the offset is kept, and a locked Practice Music Sync stays off", () => {
  const { game, save, pushed } = fakeGame();
  const view = viewportFor(752, 418);
  const screen = new OptionsScreen(game);
  screen.onPress("tab:audio");
  const shown = texts(screen.build(view));
  assert.ok(shown.includes("Offset"));
  assert.ok(shown.includes("Practice Music Sync"));
  assert.ok(!shown.includes("Debug"));
  screen.onPress("toggle:sync");
  assert.equal(save.settings.practiceMusicSync, false);
  assert.equal(pushed.length, 1, "Scratch explains");
  save.shopItems = ["12:17"];
  screen.onPress("toggle:sync");
  assert.equal(save.settings.practiceMusicSync, true);
  const slider = screen.build(view).find((w) => w.kind === "slider" && w.id === "offset");
  assert.ok(slider && slider.kind === "slider");
  screen.onDrag("offset", 0, 0, slider.rect.x + slider.rect.w);
  assert.equal(save.settings.musicOffsetMs, 100);
  screen.onPress("tab:gameplay");
});

test("graphics shows the window size and the quality, and says what it cannot change", () => {
  const { game, said } = fakeGame();
  const screen = new VideoOptionsScreen(game);
  const page = texts(screen.build(viewportFor(752, 418)));
  assert.ok(page.includes("Video Options"));
  assert.ok(page.includes("Windowed Resolution"));
  assert.ok(page.includes("Texture Quality"));
  assert.ok(page.includes("Auto"), "a new save's quality");
  assert.ok(page.includes("Borderless"));
  assert.ok(page.includes("Fix"));
  assert.ok(page.includes("Advanced"));
  assert.ok(page.some((t) => /^\d+x\d+$/.test(t)), "a window size is shown");

  screen.onPress("advanced");
  assert.deepEqual(said, [NOT_IN_PORT]);
  screen.onPress("qualityUp");
  const after = texts(screen.build(viewportFor(752, 418)));
  assert.ok(after.includes("Low"), "the arrows step Auto, Low, Medium, High");
  screen.onPress("qualityDown");
  screen.onPress("qualityDown");
  assert.ok(texts(screen.build(viewportFor(752, 418))).includes("High"), "and round the other way");
});

test("the pause menu's gear opens the same Options, telling the level what changed", () => {
  // [2209 PauseLayer::onSideButtonPressed case 0 -> GameSettingsLayer::create(level, 0); didChangeGV]
  const { game, save, changed } = fakeGame();
  const screen = new GameOptionsScreen(game);
  assert.equal(screen.inLevel, true);
  assert.equal(screen.freezesLevel, true);
  const view = viewportFor(752, 418);
  screen.onPress("tab:gameplay");
  const shown = texts(screen.build(view));
  assert.ok(shown.includes("Progress Bar"));
  assert.ok(!shown.includes("Platformer UI"));
  screen.onPress("toggle:0040");
  assert.equal(save.settings.showPercentage, true);
  assert.deepEqual(changed, ["0040"]);
});

test("How To Play's wrapped pages start a line over the anchor, as the game draws them", () => {
  // [meas data/ref-2209/screens/settings-howtoplay*.png]
  assert.deepEqual(TUTORIAL_PAGES.map((p) => p.lift), [0, 0, 1, 1, 1]);
});

test("How To Play has the game's five pages, Next then Exit", () => {
  // [2209 TutorialLayer::init, loadPage, onNext]
  const { game } = fakeGame();
  const view = viewportFor(752, 418);
  const t = new TutorialScreen(game);
  assert.equal(TUTORIAL_PAGES.length, 5);
  assert.ok(texts(t.build(view)).includes("How To Play"));
  for (let i = 1; i < 5; i++) {
    assert.ok(texts(t.build(view)).includes("Next"));
    t.onPress("next");
  }
  assert.equal(t.page, 5);
  assert.ok(texts(t.build(view)).includes("Exit"));
  const next = t.build(view).find((w) => w.kind === "button" && w.id === "exit");
  assert.ok(next && next.kind === "button");
  assert.equal(next.rect.x + next.rect.w / 2, view.width / 2 + 158);
  assert.equal(next.rect.y + next.rect.h / 2, view.height / 2 - 80);
});

test("Support's links are the game's eleven, on the drop-down table", () => {
  // [2209 SupportLayer::onLinks]
  assert.equal(SUPPORT_LINKS.length, 11);
  assert.equal(SUPPORT_LINKS[1].name, "Wiki");
  const { game } = fakeGame();
  const list = new LinkListScreen(game, "Support Links", SUPPORT_LINKS);
  const shown = list.build(viewportFor(752, 418));
  assert.ok(shown.some((w) => w.kind === "list" && w.rows.length === 11));
});
