// Settings' buttons for parts of 2.209 the port doesn't have: the account
// page's Log in and Register, Options' saved songs folder, editor steppers
// and Clear Plat. Saves, the key bindings' editor tabs, and Video Options'
// window controls. Each is drawn where the game draws it and says the one
// shared message when pressed.
// [2209 AccountLayer::customSetup; GameSettingsLayer::addSpecialContent;
//  KeybindingsLayer::setupTabs]

import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_DEAD_ENDS, ACCOUNT_LAYOUT, AccountScreen, GameOptionsScreen, OPTION_DEAD_END_IDS, OptionsScreen, VideoOptionsScreen } from "../src/ui/screens/settings";
import { KEYBIND_EDITOR_TABS, KeybindingsScreen } from "../src/ui/screens/keybindings";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import { defaultSave, type SaveV1 } from "../src/save/schema";
import type { Screen } from "../src/ui/screen";
import { viewportFor } from "../src/ui/viewport";
import type { Widget } from "../src/ui/widgets";
import type { Game } from "../src/game/game";

const VIEW = viewportFor(752, 418);

function fakeGame(): { game: Game; said: string[]; pushed: Screen[] } {
  const save: SaveV1 = defaultSave();
  const said: string[] = [];
  const pushed: Screen[] = [];
  const game = {
    save: { get: () => save, set: (fn: (s: SaveV1) => void) => fn(save), flush: () => undefined, settingsChanged: () => undefined },
    input: { clear: () => undefined },
    stack: { pop: () => undefined, push: (s: Screen) => void pushed.push(s) },
    say: (m: string) => void said.push(m),
    audio: { setVolumes: () => undefined, setMenuMusic: () => undefined, ui: () => undefined },
    scene: {},
    view: VIEW,
  } as unknown as Game;
  return { game, said, pushed };
}

function buttons(screen: Screen): Map<string, Widget & { kind: "button" }> {
  const out = new Map<string, Widget & { kind: "button" }>();
  for (const w of screen.build(VIEW)) if (w.kind === "button") out.set(w.id, w);
  return out;
}

function texts(screen: Screen): string[] {
  return screen.build(VIEW).flatMap((w) => (w.kind === "text" ? [w.text] : w.kind === "button" && w.label?.text ? [w.label.text] : []));
}

test("the account page is the game's logged-out page, and Log in and Register say they aren't here", () => {
  const { game, said, pushed } = fakeGame();
  const screen = new AccountScreen(game);
  const b = buttons(screen);
  const cy = VIEW.height / 2;
  for (const [id, text, dy] of [["login", "Log in", ACCOUNT_LAYOUT.login], ["accountHelp", "Help", ACCOUNT_LAYOUT.help], ["register", "Register", ACCOUNT_LAYOUT.register]] as const) {
    const w = b.get(id);
    assert.ok(w, `${id} is drawn`);
    assert.equal(w.label?.text, text);
    assert.ok(Math.abs(w.rect.y + w.rect.h / 2 - (cy + dy)) < 0.01, `${id} sits at cy ${dy}`);
  }
  assert.deepEqual([ACCOUNT_LAYOUT.login, ACCOUNT_LAYOUT.help, ACCOUNT_LAYOUT.register], [30, -15, -60]);
  assert.ok(texts(screen).includes("Not logged in"));
  // Save, Load and More only show once logged in.
  assert.ok(!b.has("save") && !b.has("load") && !b.has("more"));
  for (const id of ACCOUNT_DEAD_ENDS) {
    said.length = 0;
    assert.equal(screen.onPress(id), true);
    assert.deepEqual(said, [NOT_IN_PORT]);
  }
  // Help is the port's own, and real.
  said.length = 0;
  screen.onPress("accountHelp");
  assert.equal(said.length, 0);
  assert.equal(pushed.length, 1);
});

test("Options draws the saved songs folder, the editor steppers and Clear Plat. Saves, and each says it isn't here", () => {
  const { game, said } = fakeGame();
  const screen = new OptionsScreen(game);
  const seen = new Set<string>();
  const look = (tab: string, page: number): void => {
    screen.onPress(`tab:${tab}`);
    while (screen.at.page !== page) screen.onPress("next");
    for (const id of buttons(screen).keys()) seen.add(id);
  };
  look("audio", 0);
  look("editor", 0);
  look("other", 1);
  for (const id of OPTION_DEAD_END_IDS) {
    assert.ok(seen.has(id), `${id} is drawn`);
    said.length = 0;
    assert.equal(screen.onPress(id), true);
    assert.deepEqual(said, [NOT_IN_PORT], id);
  }
  // Clear Plat. Saves is on the Other tab's second page, 44 right of centre.
  screen.onPress("tab:other");
  const clear = buttons(screen).get("clearPlatSaves")!;
  assert.equal(clear.label?.text, "Clear Plat. Saves");
  assert.ok(Math.abs(clear.rect.x + clear.rect.w / 2 - (VIEW.width / 2 + 44)) < 0.01);
});

test("the pause menu's Options has no saved songs folder, as the game's", () => {
  const { game } = fakeGame();
  const screen = new GameOptionsScreen(game);
  screen.onPress("tab:audio");
  assert.ok(!buttons(screen).has("savedSongs"));
});

test("the key bindings have the game's Editor, Tools and View tabs, which say they aren't here", () => {
  const { game, said } = fakeGame();
  const screen = new KeybindingsScreen(game);
  const b = buttons(screen);
  assert.deepEqual([...KEYBIND_EDITOR_TABS], ["editor", "tools", "view"]);
  const tabs = [...b.keys()].filter((id) => id.startsWith("tab:"));
  assert.deepEqual(tabs, ["tab:gameplay", "tab:practice", "tab:editor", "tab:tools", "tab:view", "tab:search"]);
  const before = screen.actions().map((a) => a.id);
  for (const id of KEYBIND_EDITOR_TABS) {
    said.length = 0;
    assert.equal(screen.onPress(`tab:${id}`), true);
    assert.deepEqual(said, [NOT_IN_PORT]);
    assert.deepEqual(screen.actions().map((a) => a.id), before, "the tab shown stays");
  }
});

test("Video Options' borderless, fix and advanced say the shared message", () => {
  const { game, said } = fakeGame();
  const screen = new VideoOptionsScreen(game);
  for (const id of ["fix", "advanced"]) {
    said.length = 0;
    screen.onPress(id);
    assert.deepEqual(said, [NOT_IN_PORT]);
  }
});
