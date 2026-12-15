// Practice Music Sync: the level's own music plays in practice once the
// Music Unlocker is bought and its switch is on. The game's other way in,
// option 0125 on the player's own editor level, needs the editor.
// [gdp PlayLayer::toggleMusicInPractice, gd-ida-decomp.cpp:87472-87489;
//  GameStatsManager::isItemEnabled :357607-357624]

import { test } from "node:test";
import assert from "node:assert/strict";
import { musicInPractice } from "../src/game/practiceMusic";
import { defaultSave, setGv } from "../src/save/schema";

test("off for a fresh save", () => {
  assert.equal(musicInPractice(defaultSave()), false);
});

test("the switch alone does nothing: the Music Unlocker has to be owned", () => {
  const save = defaultSave();
  save.settings.practiceMusicSync = true;
  assert.equal(musicInPractice(save), false);
  save.shopItems = ["12:16"];
  assert.equal(musicInPractice(save), false);
});

test("owned but switched off, the practice track still plays", () => {
  const save = defaultSave();
  save.shopItems = ["12:17"];
  assert.equal(musicInPractice(save), false);
});

test("owned and switched on, practice plays the level's music", () => {
  const save = defaultSave();
  save.shopItems = ["12:17"];
  save.settings.practiceMusicSync = true;
  assert.equal(musicInPractice(save), true);
});

test("option 0125 alone does nothing here: no level is an editor level", () => {
  const save = defaultSave();
  setGv(save.settings, "0125", true);
  assert.equal(musicInPractice(save), false);
});
