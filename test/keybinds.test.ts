// Key bindings: the game's defaults, the conflict rule, the chord text, the
// export file, and saves with and without bindings of their own.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION,
  ACTIONS,
  actionDown,
  actionsFor,
  bindChord,
  chordLabel,
  chordOf,
  conflictsFor,
  DEFAULT_KEYBINDS,
  encodeChord,
  exportKeybinds,
  groupForAction,
  groupsConflict,
  isDefault,
  keybindsOf,
  parseKeybindsFile,
  unbindChord,
} from "../src/input/keybinds";
import { migrate } from "../src/save/store";
import { defaultSave } from "../src/save/schema";

test("the defaults are the game's keyboard rows", () => {
  // [2209 GJKeybindManager::loadDefaults]
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.jumpP1], ["Space", "KeyW"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.jumpP2], ["ArrowUp"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.leftP1], ["KeyA"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.rightP2], ["ArrowRight"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.restart], ["KeyR"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.fullReset], ["Ctrl+KeyR"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.placeCheckpoint], ["KeyZ"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.deleteCheckpoint], ["KeyX"]);
  assert.deepEqual(DEFAULT_KEYBINDS[ACTION.practiceHitboxes], ["KeyP"]);
  assert.equal(DEFAULT_KEYBINDS[ACTION.pause], undefined, "Escape pauses; nothing else does by default");
  assert.equal(ACTIONS.filter((a) => a.tab === "gameplay").length, 18);
  assert.equal(ACTIONS.filter((a) => a.tab === "practice").length, 15);
});

test("chords: modifiers first, and the chip's text", () => {
  // [2209 GJKeybindManager::encodeChord, chordToString]
  assert.equal(encodeChord("KeyR", true), "Ctrl+KeyR");
  assert.equal(encodeChord("Digit1", true, true, true), "Ctrl+Alt+Shift+Digit1");
  assert.equal(chordLabel("Ctrl+KeyR"), "Ctrl+R");
  assert.equal(chordLabel("ArrowUp"), "Up");
  assert.equal(chordOf({ code: "KeyR", metaKey: true }), "Ctrl+KeyR");
});

test("two actions clash when they share a group, or either is global", () => {
  // [2209 GJKeybindManager::groupForAction, groupsConflict]
  assert.equal(groupForAction(10001), 1);
  assert.equal(groupForAction(1001), 0);
  assert.equal(groupForAction(20001), 2);
  assert.equal(groupsConflict(1, 1), true);
  assert.equal(groupsConflict(1, 2), false);
  assert.equal(groupsConflict(0, 2), true);
  assert.deepEqual(conflictsFor(DEFAULT_KEYBINDS, ACTION.jumpP2, "Space"), [ACTION.jumpP1]);
});

test("binding a chord takes it off whatever it clashed with", () => {
  const t = bindChord(DEFAULT_KEYBINDS, ACTION.jumpP2, "Space");
  assert.deepEqual(t[ACTION.jumpP2], ["ArrowUp", "Space"]);
  assert.deepEqual(t[ACTION.jumpP1], ["KeyW"]);
  const u = unbindChord(t, ACTION.jumpP2, "ArrowUp");
  assert.deepEqual(u[ACTION.jumpP2], ["Space"]);
  assert.equal(isDefault(DEFAULT_KEYBINDS), true);
  assert.equal(isDefault(u), false);
});

test("a level reads its keys through the table", () => {
  const save = defaultSave();
  assert.deepEqual(actionsFor(save, { code: "KeyR" }), [ACTION.restart]);
  assert.deepEqual(actionsFor(save, { code: "KeyR", ctrlKey: true }), [ACTION.fullReset]);
  assert.equal(actionDown(save, new Set(["KeyW"]), ACTION.jumpP1), true);
  save.keybinds = { [ACTION.jumpP1]: ["KeyJ"] };
  assert.equal(actionDown(save, new Set(["KeyW"]), ACTION.jumpP1), false);
  assert.equal(actionDown(save, new Set(["KeyJ"]), ACTION.jumpP1), true);
});

test("an old save loads with the defaults, and a saved table survives a reload", () => {
  const old = migrate({ version: 2, settings: { autoRetry: false } });
  assert.equal(old.keybinds, undefined);
  assert.equal(keybindsOf(old), DEFAULT_KEYBINDS);
  const mine = migrate(JSON.parse(JSON.stringify({ ...defaultSave(), keybinds: { "10001": ["KeyJ", "Ctrl+KeyK", "bad key!"], x: ["KeyA"] } })));
  assert.deepEqual(mine.keybinds, { "10001": ["KeyJ", "Ctrl+KeyK"] });
});

test("export and import round trip; a bad file is refused", () => {
  const t = bindChord(DEFAULT_KEYBINDS, ACTION.jumpP1, "KeyJ");
  const back = parseKeybindsFile(exportKeybinds(t));
  assert.ok(back);
  assert.deepEqual(back.binds[String(ACTION.jumpP1)], ["Space", "KeyW", "KeyJ"]);
  assert.equal(back.unknown, 0);
  assert.equal(parseKeybindsFile("not json"), null);
  assert.equal(parseKeybindsFile(JSON.stringify({ version: 99, binds: { "10001": ["KeyJ"] } })), null, "a newer file");
  assert.equal(parseKeybindsFile(JSON.stringify({ version: 1, binds: {} })), null, "an empty one");
  const mixed = parseKeybindsFile(JSON.stringify({ version: 1, binds: { "10001": ["KeyJ"], "20001": ["KeyZ"] } }));
  assert.equal(mixed?.unknown, 1);
});
