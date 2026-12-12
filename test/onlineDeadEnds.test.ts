// The online screens' buttons for parts of the game the port doesn't have
// (account, social, rating and editor buttons) are drawn where 2.209 draws
// them, and pressing one says the one shared "not in this port" line.

import { test } from "node:test";
import assert from "node:assert/strict";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import type { OnlineLevel, OnlineList } from "../src/online/api";
import type { Widget } from "../src/ui/widgets";
import type { UiViewport } from "../src/ui/viewport";
import { LevelDetailsScreen, OnlineLevelScreen } from "../src/ui/screens/online/info";
import { LevelBrowserScreen } from "../src/ui/screens/online/browser";
import { listLevelsSource } from "../src/ui/screens/online/lists";
import { copyKind } from "../src/online/robtop";

const VIEW = { width: 570, height: 320 } as UiViewport;

const LEVEL: OnlineLevel = {
  id: 128,
  name: "1st level",
  description: "",
  author: "RobTop",
  face: 9,
  stars: 0,
  demon: true,
  featured: false,
  epic: 0,
  downloads: 10,
  likes: 5,
  length: 2,
  coins: 0,
  verifiedCoins: false,
  twoPlayer: false,
  objects: 100,
  version: 1,
  song: { kind: "official", index: 0 },
  copy: 1,
};

const LIST: OnlineList = {
  id: 5,
  name: "A list",
  description: "",
  author: "Someone",
  face: 3,
  downloads: 1,
  likes: 1,
  featured: false,
  version: 1,
  levels: [128],
  diamonds: 0,
  levelsToClaim: 0,
};

function fakeGame() {
  const said: string[] = [];
  const progress = { attempts: 0, jumps: 0, best: 0, practiceBest: 0, completions: 0, coins: [] };
  const game = {
    said,
    view: VIEW,
    ui: undefined,
    say: (text: string) => said.push(text),
    audio: { ui: () => undefined },
    stack: { push: () => undefined, pop: () => undefined, replace: () => undefined },
    strings: { song: () => ({ title: "Stereo Madness", artist: "ForeverBound" }) },
    save: {
      onlineLevel: () => progress,
      isFavourite: () => false,
      isSaved: () => false,
      get: () => ({ savedLevels: [], onlineExtras: {}, online: {} }),
    },
  };
  return game;
}

function buttonIds(widgets: Widget[]): string[] {
  const out: string[] = [];
  const walk = (ws: Widget[]): void => {
    for (const w of ws) {
      if (w.kind === "button") out.push(w.id);
      if (w.kind === "list") w.rows.forEach(walk);
    }
  };
  walk(widgets);
  return out;
}

function frameAt(widgets: Widget[], id: string): string | undefined {
  const s = widgets.find((w) => w.kind === "sprite" && w.pressedBy === id);
  return s && s.kind === "sprite" ? s.frame : undefined;
}

function pressAll(screen: { onPress(id: string): boolean }, game: ReturnType<typeof fakeGame>, ids: string[]): void {
  for (const id of ids) {
    game.said.length = 0;
    assert.equal(screen.onPress(id), true, id);
    assert.deepEqual(game.said, [NOT_IN_PORT], `${id} says the shared line`);
  }
}

test("the level page draws the game's account, rating and editor buttons as dead ends", () => {
  const game = fakeGame();
  const screen = new OnlineLevelScreen(game as never, { level: LEVEL });
  const widgets = screen.build(VIEW);
  const ids = buttonIds(widgets);
  const deadEnds = ["profile", "leaderboard", "like", "rateStars", "rateDemon", "clone", "levelOptions", "addToList", "folder", "moveToTop", "moveToBottom"];
  for (const id of deadEnds) assert.ok(ids.includes(id), `${id} is drawn`);
  assert.equal(frameAt(widgets, "like"), "GJ_like2Btn_001.png");
  assert.equal(frameAt(widgets, "rateStars"), "GJ_starBtn_001.png");
  assert.equal(frameAt(widgets, "rateDemon"), "GJ_rateDiffBtn_001.png");
  assert.equal(frameAt(widgets, "clone"), "GJ_duplicateBtn_001.png", "free to copy");
  assert.equal(frameAt(widgets, "levelOptions"), "GJ_optionsBtn_001.png");
  pressAll(screen, game, deadEnds);
  // [2209 LevelInfoLayer::init] the column runs 50 apart from the top corner.
  const like = widgets.find((w) => w.kind === "sprite" && w.pressedBy === "like");
  assert.ok(like && like.kind === "sprite");
  assert.equal(like.x, VIEW.width - 30);
  assert.equal(like.y, VIEW.height - 30 - 150);
});

test("a rated level has no rate buttons, a daily no saved-level buttons, and an uncopyable level a locked copy", () => {
  const game = fakeGame();
  const rated = new OnlineLevelScreen(game as never, { level: { ...LEVEL, stars: 10, demon: false, copy: 0 } }).build(VIEW);
  const ids = buttonIds(rated);
  assert.ok(!ids.includes("rateStars") && !ids.includes("rateDemon"));
  assert.equal(frameAt(rated, "clone"), "GJ_duplicateLockedBtn_001.png");
  const clone = rated.find((w) => w.kind === "button" && w.id === "clone");
  assert.ok(clone && clone.kind === "button" && clone.enabled === false, "a level that can't be copied takes no press");
  const daily = new OnlineLevelScreen(game as never, { special: -1, heading: "Daily" }) as unknown as { info: OnlineLevel; build(v: UiViewport): Widget[] };
  daily.info = LEVEL;
  const dailyIds = buttonIds(daily.build(VIEW));
  for (const id of ["favourite", "folder", "addToList", "moveToTop", "moveToBottom"]) assert.ok(!dailyIds.includes(id), `${id} is hidden on a daily`);
});

test("the level's comments page draws posting, reporting, the profile and the comment views as dead ends", () => {
  const game = fakeGame();
  const screen = new LevelDetailsScreen(game as never, LEVEL);
  const widgets = screen.build(VIEW);
  const ids = buttonIds(widgets);
  const deadEnds = ["comment", "report", "profile", "extended", "smallMode"];
  for (const id of deadEnds) assert.ok(ids.includes(id), `${id} is drawn`);
  assert.equal(frameAt(widgets, "comment"), "GJ_chatBtn_001.png");
  assert.equal(frameAt(widgets, "report"), "GJ_reportBtn_001.png");
  pressAll(screen, game, [...deadEnds, "cprofile:0", "clike:0", "cmore:0"]);
});

test("the saved levels draw the folder and saved lists, and a creator's name is a dead end", () => {
  const game = fakeGame();
  const saved = new LevelBrowserScreen(game as never, "Saved", { kind: "saved" });
  // The select-all picture loads over the network; without fetch it is simply not drawn.
  const g = globalThis as { fetch?: unknown };
  const realFetch = g.fetch;
  g.fetch = undefined;
  let ids: string[];
  try {
    ids = buttonIds(saved.build(VIEW));
  } finally {
    g.fetch = realFetch;
  }
  for (const id of ["folder", "savedLists"]) assert.ok(ids.includes(id), `${id} is drawn`);
  pressAll(saved, game, ["folder", "savedLists", "selectAll", "profile:128"]);
});

test("a list's page draws its like, copy, comments, favourite and creator as dead ends", () => {
  const game = fakeGame();
  const page = new LevelBrowserScreen(game as never, LIST.name, { ...listLevelsSource(LIST), list: LIST });
  const widgets = page.build(VIEW);
  const ids = buttonIds(widgets);
  const deadEnds = ["listProfile", "listComments", "listLike", "listCopy", "listFavourite"];
  for (const id of [...deadEnds, "listRefresh", "listInfo"]) assert.ok(ids.includes(id), `${id} is drawn`);
  assert.equal(frameAt(widgets, "listLike"), "GJ_like2Btn_001.png");
  pressAll(page, game, deadEnds);
});

test("the copy passcode decodes from the download", () => {
  assert.equal(copyKind(undefined), 0);
  assert.equal(copyKind("0"), 0);
  assert.equal(copyKind("Aw=="), 1, '"1" XORed with "2"');
  assert.equal(copyKind(btoa(Array.from("1234567", (c, i) => String.fromCharCode(c.charCodeAt(0) ^ "26364".charCodeAt(i % 5))).join(""))), 2);
});

test("searching Followed, Friends or lists by creator says the shared line", async () => {
  const input = { style: {}, setAttribute() {}, addEventListener() {}, blur() {}, focus() {}, remove() {}, value: "x" };
  const g = globalThis as { document?: unknown };
  const had = g.document;
  g.document = { createElement: () => input, body: { append() {} } };
  try {
    const { SearchScreen } = await import("../src/ui/screens/online/search");
    const game = fakeGame();
    pressAll(new SearchScreen(game as never), game, ["q:followed", "q:friends"]);
    pressAll(new SearchScreen(game as never, true), game, ["user"]);
  } finally {
    g.document = had;
  }
});

test("a copied level's comments page opens its original for real, and its page shows the copy mark", () => {
  const game = fakeGame();
  const pushed: unknown[] = [];
  (game.stack as { push: (s: unknown) => void }).push = (s: unknown) => void pushed.push(s);
  const copied = { ...LEVEL, original: 55 };
  const details = new LevelDetailsScreen(game as never, copied);
  const ids = buttonIds(details.build(VIEW));
  assert.ok(ids.includes("original"), "Original is drawn");
  assert.ok(!buttonIds(new LevelDetailsScreen(game as never, LEVEL).build(VIEW)).includes("original"), "not on an original level");
  assert.equal(details.onPress("original"), true);
  assert.deepEqual(game.said, [], "Original is real, not a dead end");
  assert.equal(pushed.length, 1);
  const source = (pushed[0] as { source: { query: { type: number; str: string } } }).source;
  assert.deepEqual([source.query.type, source.query.str], [0, "55"], "[2209 InfoLayer::onOriginal] searches the original's id");
  const page = new OnlineLevelScreen(game as never, { level: copied }).build(VIEW);
  assert.ok(page.some((w) => w.kind === "sprite" && w.frame === "collaborationIcon_001.png"));
  assert.ok(!page.some((w) => w.kind === "sprite" && w.frame === "GJ_viewProfileTxt_001.png"), "the copy mark takes the hint's place");
});
