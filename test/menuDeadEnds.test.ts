// The main menu and the loading screen against 2.209: every button the game
// draws for a player without an account is there and goes somewhere, and the
// loading screen's RobTop logo and fmod mark have their pictures.
// [2209 MenuLayer::init, updateUserProfileButton; LoadingLayer::init]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LOADING_LAYOUT, LOADING_PICTURES, MainMenuScreen } from "../src/ui/screens/menu";
import { defaultSave, type SaveV1 } from "../src/save/schema";
import { viewportFor } from "../src/ui/viewport";
import type { Game } from "../src/game/game";
import type { Screen } from "../src/ui/screen";

const PREBUILT = join(import.meta.dirname, "..", "prebuilt", "assets");

function fakeGame(): Game {
  const save: SaveV1 = defaultSave();
  const pushed: Screen[] = [];
  return {
    save: { get: () => save, set: (fn: (s: SaveV1) => void) => fn(save), flush: () => undefined, markMenuOpened: () => undefined },
    input: { clear: () => undefined },
    stack: { pop: () => undefined, push: (s: Screen) => void pushed.push(s), top: null },
    say: () => undefined,
    audio: { ui: () => undefined },
    scene: {},
    view: viewportFor(752, 418),
  } as unknown as Game;
}

test("the main menu has every button 2.209 draws for a player without an account", () => {
  const menu = new MainMenuScreen(fakeGame());
  const ids = new Set(menu.build(viewportFor(752, 418)).flatMap((w) => (w.kind === "button" ? [w.id] : [])));
  // The profile button only shows signed in, and the report-queue badge only
  // for moderators, so neither belongs here; the rest is the game's whole menu.
  const expected = ["play", "icons", "creator", "achievements", "settings", "stats", "newgrounds", "robtop", "facebook", "twitter", "youtube", "twitch", "discord", "news", "daily"];
  assert.deepEqual([...ids].sort(), [...expected].sort());
});

test("the loading screen's RobTop logo and fmod mark are pictures the build ships", () => {
  const file = JSON.parse(readFileSync(join(PREBUILT, "pictures.json"), "utf8")) as { images: Record<string, { image: string; w: number; h: number; pxPerUnit: number }> };
  for (const name of Object.values(LOADING_PICTURES)) {
    const entry = file.images[name];
    assert.ok(entry, `${name} is in pictures.json`);
    assert.ok(existsSync(join(PREBUILT, entry.image)), `${entry.image} exists`);
  }
  // 292 x 103 and 180 x 48 at hd. [GJ_LaunchSheet-hd.plist]
  assert.equal(file.images[LOADING_PICTURES.robtop].w / file.images[LOADING_PICTURES.robtop].pxPerUnit, 146);
  assert.equal(file.images[LOADING_PICTURES.fmod].h / file.images[LOADING_PICTURES.fmod].pxPerUnit, 24);
  assert.equal(LOADING_LAYOUT.robtopDy, 80);
  assert.equal(LOADING_LAYOUT.fmodDy, 20);
  assert.equal(LOADING_LAYOUT.fmodScale, 0.6);
});
