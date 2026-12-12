// The Creator menu and My Levels: every button 2.209 draws stands where it
// draws it, the ones the port does for real do it, and the editor's say the
// port's one line for what it doesn't have.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import { CreatorScreen, MY_LEVELS_BUTTONS, MyLevelsScreen, VERSUS_LINES } from "../src/ui/screens/creator";
import { alertLayout, alertTextSpan, wrapRich } from "../src/ui/screens/alert";
import type { ArtLookup } from "../src/ui/chrome";
import { viewportFor } from "../src/ui/viewport";

function fakeGame(said: string[], pushed: unknown[]) {
  return {
    view: viewportFor(1140, 540),
    ui: null,
    input: { clear: () => undefined },
    audio: { ui: () => undefined },
    stack: { top: null, pop: () => undefined, push: (s: unknown) => pushed.push(s) },
    say: (text: string) => said.push(text),
  };
}

function buttonsOf(widgets: ReturnType<MyLevelsScreen["build"]>) {
  return widgets.flatMap((w) => (w.kind === "button" ? [w] : []));
}

function mid(b: { rect: { x: number; y: number; w: number; h: number } }) {
  return { x: b.rect.x + b.rect.w / 2, y: b.rect.y + b.rect.h / 2 };
}

test("My Levels draws the editor's buttons where 2.209 does, and each says it isn't in the port", () => {
  const realFetch = globalThis.fetch;
  (globalThis as { fetch?: unknown }).fetch = undefined;
  try {
    const said: string[] = [];
    const game = fakeGame(said, []);
    const screen = new MyLevelsScreen(game as unknown as ConstructorParameters<typeof MyLevelsScreen>[0]);
    const view = game.view;
    const buttons = buttonsOf(screen.build(view));
    for (const id of MY_LEVELS_BUTTONS) assert.ok(buttons.some((b) => b.id === id), id);
    const at = (id: string) => mid(buttons.find((b) => b.id === id)!);
    const near = (a: { x: number; y: number }, x: number, y: number) => Math.abs(a.x - x) < 0.01 && Math.abs(a.y - y) < 0.01;
    // [2209 LevelBrowserLayer::init, type 98: New at half its width + 4 from the
    //  bottom-right corner, My Lists (2, 52) from it, import and backups 5 in
    //  and 46 / 82 up the left; find at (24, H/2 + 92); select-all at (W/2 - 150, H/2 - 121.5)]
    const d = 53.5 / 2 + 4;
    assert.ok(near(at("new"), view.width - d, d), "New");
    assert.ok(near(at("myLists"), view.width - d + 2, d + 52), "My Lists");
    assert.ok(near(at("import"), d - 5, d + 46), "import");
    assert.ok(near(at("backups"), d - 5, d + 82), "backups");
    assert.ok(near(at("find"), 24, view.height / 2 + 92), "find");
    assert.ok(near(at("folder"), view.width - 23, view.height / 2 + 87), "folder");
    assert.ok(near(at("selectAll"), view.width / 2 - 150, view.height / 2 - 121.5), "select all");
    for (const id of MY_LEVELS_BUTTONS) {
      said.length = 0;
      assert.equal(screen.onPress(id), true, id);
      assert.deepEqual(said, [NOT_IN_PORT], id);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the Creator's Create opens My Levels, Lists the Top Lists, and Versus talks", () => {
  const said: string[] = [];
  const pushed: { name?: string }[] = [];
  const game = fakeGame(said, pushed);
  const creator = new CreatorScreen(game as unknown as ConstructorParameters<typeof CreatorScreen>[0]);
  creator.onPress("create");
  assert.equal(pushed.pop()?.name, "myLevels");
  creator.onPress("lists");
  assert.equal(pushed.pop()?.name, "listBrowser");
  for (let i = 0; i < VERSUS_LINES.length + 1; i++) creator.onPress("versus");
  assert.equal(pushed.length, VERSUS_LINES.length + 1);
  assert.deepEqual(said, []);
  // The ones the port has nowhere to take you.
  for (const id of ["scores", "quests", "paths"]) {
    said.length = 0;
    creator.onPress(id);
    assert.deepEqual(said, [NOT_IN_PORT], id);
  }
});

test("Versus goes round twelve lines, the Keymaster first. [2209 CreatorLayer::onMultiplayer]", () => {
  assert.equal(VERSUS_LINES.length, 12);
  assert.equal(VERSUS_LINES[0].name, "The Keymaster");
  assert.equal(VERSUS_LINES[0].icon, 2);
  assert.deepEqual(
    VERSUS_LINES.map((l) => l.icon),
    [2, 2, 10, 2, 14, 2, 26, 4, 10, 2, 52, 17],
  );
});

test("an alert line stops short of the width, and the panel grows from the first line to the last", () => {
  const art: ArtLookup = { quad: () => null, measure: (_f, t, o) => ({ width: t.length * 10 * (o?.scale ?? 1), height: 20 }) };
  // "aaaa bbbb" is 90 wide: at a limit of 90 it no longer fits, since the
  // character that reaches the limit ends the line, the text's very last one
  // aside. [2209 MultilineBitmapFont::stringWithMaxWidth]
  assert.equal(wrapRich(art, "aaaa bbbb cc", { maxWidth: 90, lineHeight: 20 }).length, 2);
  assert.deepEqual(
    wrapRich(art, "aaaa bbbb cc", { maxWidth: 90, lineHeight: 20 }).map((l) => l.map((c) => c.ch).join("")),
    ["aaaa", "bbbb cc"],
  );
  assert.equal(wrapRich(art, "aaaa bbbb", { maxWidth: 90, lineHeight: 20 }).length, 1);
  const view = { width: 675.6, height: 320 } as Parameters<typeof alertLayout>[0];
  assert.equal(alertLayout(view, 300, alertTextSpan(1), [90]).panel.h, 140);
  assert.equal(alertLayout(view, 300, alertTextSpan(3), [90]).panel.h, 160);
});

test("the Rewards page's chests, which the port has no timers for, say they aren't in the port", async () => {
  const { RewardsScreen, REWARD_BUTTONS } = await import("../src/ui/screens/rewards");
  const realFetch = globalThis.fetch;
  (globalThis as { fetch?: unknown }).fetch = undefined;
  try {
    const said: string[] = [];
    const game = fakeGame(said, []);
    const page = new RewardsScreen(game as unknown as ConstructorParameters<typeof RewardsScreen>[0]);
    const ids = page.build(game.view).flatMap((w) => (w.kind === "button" ? [w.id] : []));
    for (const id of REWARD_BUTTONS) {
      assert.ok(ids.includes(id), id);
      said.length = 0;
      assert.equal(page.onPress(id), true, id);
      assert.deepEqual(said, [NOT_IN_PORT], id);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
