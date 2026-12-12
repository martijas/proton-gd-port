// The icon kit's numbers and rules, as 2.209 has them, checked without a
// browser: the colour page's layout, the paging, the sizes in the grid, what
// the info window says, and the save fields the kit keeps.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSave, DEFAULT_PLAYER_NAME } from "../src/save/schema";
import { migrate, playerName } from "../src/save/store";
import { availability, freeByDefault, progressOf } from "../src/save/unlocks";
import {
  arrowPage,
  colourSlotOffset,
  COLOUR_SLOTS,
  colouredWords,
  elasticOut,
  KIND_NAMES,
  pageCountFor,
  pageOf,
  parseColourTags,
  plainText,
  previewScale,
  scaleForKind,
  TAB_SCALE,
  unlockedByDefault,
  unlockInfo,
  unlockSentence,
} from "../src/ui/screens/iconKit";

test("the colour page holds every colour once, in 143 slots", () => {
  assert.equal(COLOUR_SLOTS.length, 143);
  const colours = COLOUR_SLOTS.filter((c) => c >= 0);
  assert.equal(new Set(colours).size, colours.length);
  assert.deepEqual([...colours].sort((a, b) => a - b), Array.from({ length: 107 }, (_, i) => i));
  // The greys run along the bottom right, white to black.
  assert.deepEqual(COLOUR_SLOTS.slice(136), [12, 91, 17, 102, 18, 94, 15]);
});

test("the colour page's swatches sit 24 apart in blocks of four", () => {
  // The first slot: 198 left of the centre, 37 above it.
  assert.deepEqual(colourSlotOffset(0), { x: -198, y: 37 });
  // The second block starts 12 further right.
  assert.equal(colourSlotOffset(4).x - colourSlotOffset(3).x, 36);
  assert.equal(colourSlotOffset(1).x - colourSlotOffset(0).x, 24);
  // The second band is 9.6 lower than its row would put it.
  assert.ok(Math.abs(colourSlotOffset(54).y - (-59 + 96 - 3 * 24 - 9.6)) < 1e-9);
  // The greys: col 10 shifted right, 4.8 up from row 7.
  const grey = colourSlotOffset(136);
  assert.equal(grey.x, -198 + 10 * 24 + 12);
  assert.ok(Math.abs(grey.y - (-59 + 96 - 7 * 24 + 4.8)) < 1e-9);
});

test("each tab pages by 36 with one more page than whole pages, wrapping at the ends", () => {
  assert.equal(pageCountFor(485), 14);
  assert.equal(pageCountFor(96), 3);
  assert.equal(pageCountFor(8), 1);
  assert.equal(pageCountFor(72), 3);
  // A tab opens on the page holding its chosen icon.
  assert.equal(pageOf(1), 0);
  assert.equal(pageOf(36), 0);
  assert.equal(pageOf(37), 1);
  assert.equal(pageOf(0), 0);
  assert.equal(arrowPage(0, -1, 485), 13);
  assert.equal(arrowPage(13, 1, 485), 0);
  assert.equal(arrowPage(2, 1, 485), 3);
});

test("the grid draws each kind at its own size, and the tabs at 0.9", () => {
  assert.equal(scaleForKind("cube"), 0.8);
  assert.equal(scaleForKind("ship"), 0.6);
  assert.equal(scaleForKind("ball"), 0.75);
  assert.equal(scaleForKind("ufo"), 0.68);
  assert.equal(scaleForKind("wave"), 0.8);
  assert.equal(scaleForKind("robot"), 0.65);
  assert.equal(scaleForKind("spider"), 0.65);
  assert.equal(scaleForKind("swing"), 0.7);
  assert.equal(scaleForKind("jetpack"), 0.6);
  assert.equal(scaleForKind("death"), 0.8);
  assert.equal(scaleForKind("special"), 0.8);
  assert.equal(scaleForKind("shipFire"), 0.8);
  assert.equal(scaleForKind("item"), 0.8);
  assert.equal(TAB_SCALE, 0.9);
  assert.equal(previewScale("cube"), 1.6);
  assert.equal(previewScale("jetpack"), 1.5);
});

test("what comes free: cubes 1 to 4, colours 0 to 3, the first of the rest, no extras", () => {
  assert.ok(unlockedByDefault("cube", 4));
  assert.ok(!unlockedByDefault("cube", 5));
  assert.ok(unlockedByDefault("colour2", 3));
  assert.ok(!unlockedByDefault("colour2", 4));
  assert.ok(unlockedByDefault("death", 1));
  assert.ok(!unlockedByDefault("death", 2));
  assert.ok(freeByDefault("shipFire", 1));
  assert.ok(!freeByDefault("shipFire", 2));
  assert.ok(!freeByDefault("item", 18));
  const p = progressOf(defaultSave(), () => 0, () => false);
  assert.equal(availability("special", 1, [], p).state, "unlocked");
  assert.equal(availability("death", 2, [], p).state, "elsewhere");
});

test("the info window says where each thing comes from", () => {
  const levelName = (id: number): string => (id === 1 ? "Stereo Madness" : `Level ${id}`);
  const achievements = [
    { id: "geometry.ach.level01b", stat: null, threshold: null, reward: "icon_05" },
    { id: "geometry.ach.mappacks03", stat: 7, threshold: 10, reward: "special_02" },
  ];
  assert.deepEqual(unlockInfo("cube", 2, achievements, levelName), {
    title: "Default",
    body: "This <cg>Cube</c> is <cl>unlocked</c> by default.",
  });
  // The game's own wording and title for a main level. [2209 AchievementManager::addManualAchievements]
  assert.deepEqual(unlockInfo("cube", 5, achievements, levelName), {
    title: "Stereo Madness!",
    body: "Complete 'Stereo Madness' in Normal mode to <cl>unlock</c> this <cg>Cube</c>!",
  });
  assert.equal(unlockSentence("geometry.ach.level02a", { stat: null, threshold: null, reward: null }, levelName), "Complete 'Level 2' in Practice mode");
  assert.equal(unlockSentence("geometry.ach.tower01", { stat: null, threshold: null, reward: null }, levelName).includes("Normal mode"), false);
  assert.equal(unlockInfo("special", 2, achievements, levelName).body, "Complete 10 Map Packs to <cl>unlock</c> this <cg>Trail</c>!");
  assert.equal(unlockInfo("item", 18, achievements, levelName).title, "Mechanic Shop");
  assert.match(unlockInfo("ship", 40, achievements, levelName).body, /somewhere else/);
  assert.equal(unlockSentence("geometry.ach.x", { stat: 99, threshold: 3, reward: null }, levelName), "");
  assert.equal(KIND_NAMES.colour1, "Main Color");
  assert.equal(KIND_NAMES.shipFire, "Ship Fire");
});

test("colour markup splits into runs, and a word stays whole across a colour change", () => {
  assert.deepEqual(parseColourTags("a <cg>Cube</c>!"), [{ text: "a " }, { text: "Cube", tint: { r: 64, g: 227, b: 72 } }, { text: "!" }]);
  assert.equal(plainText("This <cg>Cube</c> is <cl>unlocked</c>."), "This Cube is unlocked.");
  const words = colouredWords("this <cg>Cube</c>! next");
  assert.equal(words.length, 3);
  assert.deepEqual(
    words[1].pieces.map((p) => p.text),
    ["Cube", "!"],
  );
});

test("the colour page springs in and settles", () => {
  assert.equal(elasticOut(0), 0);
  assert.equal(elasticOut(1), 1);
  assert.ok(elasticOut(0.3) > 0.9);
});

test("the kit's save fields default, survive a round trip, and heal", () => {
  const fresh = defaultSave();
  assert.equal(fresh.player.kind, "cube");
  assert.equal(fresh.player.glowColour, -1);
  assert.equal(fresh.player.trail, 1);
  assert.equal(fresh.player.shipFire, 1);
  assert.equal(fresh.player.deathEffect, 1);
  assert.deepEqual(fresh.player.items, []);
  assert.equal(fresh.player.name, DEFAULT_PLAYER_NAME);
  assert.equal(fresh.player.nameSet, false);
  assert.equal(fresh.settings.noExplode, false);

  // A save from before the fields: the defaults.
  const old = migrate({ version: 2, player: { icons: { cube: 3 }, colour1: 1, colour2: 2, glow: true }, settings: {} });
  assert.equal(old.player.kind, "cube");
  assert.equal(old.player.name, "Player");
  assert.equal(old.player.icons.cube, 3);

  const set = migrate({
    version: 2,
    player: { kind: "ship", glowColour: 12, trail: 3, shipFire: 2, deathEffect: 5, items: [18, 20, 20], name: "Abc123", nameSet: true },
    settings: { noExplode: true },
  });
  assert.equal(set.player.kind, "ship");
  assert.equal(set.player.glowColour, 12);
  assert.equal(set.player.trail, 3);
  assert.equal(set.player.shipFire, 2);
  assert.equal(set.player.deathEffect, 5);
  assert.deepEqual(set.player.items, [18, 20]);
  assert.equal(set.player.name, "Abc123");
  assert.equal(set.player.nameSet, true);
  assert.equal(set.settings.noExplode, true);

  const bad = migrate({ version: 2, player: { kind: "dragon", glowColour: -7, trail: 0, items: "x", name: "!!" } });
  assert.equal(bad.player.kind, "cube");
  assert.equal(bad.player.glowColour, -1);
  assert.equal(bad.player.trail, 1);
  assert.deepEqual(bad.player.items, []);
  assert.equal(bad.player.name, "Player");
});

test("a name keeps letters and digits, at most 15, and an empty one is Player", () => {
  assert.equal(playerName("Ro b_Top!"), "RobTop");
  assert.equal(playerName("abcdefghijklmnopqrstu"), "abcdefghijklmno");
  assert.equal(playerName(""), "Player");
  assert.equal(playerName(42), "Player");
});
