// The Options boxes in the save: every box is kept by its game variable,
// the ones the port had fields for stay in those fields, and a save from
// before any of it loads with everything off.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSave, gvOn, setGv, shopItemOwned } from "../src/save/schema";
import { migrate, SaveStore, type KeyValueStore } from "../src/save/store";

function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

test("a ticked box is kept and comes back after a reload", () => {
  const storage = memory();
  const store = new SaveStore(storage);
  store.set((s) => {
    setGv(s.settings, "0052", true);
    setGv(s.settings, "0172", true);
    setGv(s.settings, "0040", true);
    s.settings.musicOffsetMs = -35;
  });
  store.flush();
  const again = new SaveStore(storage).get().settings;
  assert.equal(gvOn(again, "0052"), true);
  assert.equal(gvOn(again, "0172"), true);
  assert.equal(gvOn(again, "0014"), false);
  assert.equal(again.showPercentage, true, "0040 is still the percentage's own field");
  assert.equal(again.gv["0040"], undefined);
  assert.equal(again.musicOffsetMs, -35);
});

test("unticking takes the box out of the save", () => {
  const s = defaultSave().settings;
  setGv(s, "0052", true);
  setGv(s, "0052", false);
  assert.deepEqual(s.gv, {});
  setGv(s, "0026", false);
  assert.equal(s.autoRetry, false);
});

test("an old save without the boxes loads with every one off", () => {
  const old = migrate({ version: 2, settings: { autoRetry: true, showPercentage: true } });
  assert.deepEqual(old.settings.gv, {});
  assert.equal(old.settings.musicOffsetMs, 0);
  assert.equal(old.settings.practiceMusicSync, false);
  assert.equal(gvOn(old.settings, "0040"), true);
  assert.equal(shopItemOwned(old, 12, 17), false);
});

test("junk in the boxes is dropped", () => {
  const s = migrate({ version: 2, settings: { gv: { "0052": true, "0053": false, abc: true, "0026": true }, musicOffsetMs: "x" } }).settings;
  assert.deepEqual(s.gv, { "0052": true });
  assert.equal(s.musicOffsetMs, 0);
});

test("the level hears what the Options changed", () => {
  const store = new SaveStore(memory());
  const heard: string[] = [];
  const stop = store.onSettingsChange((k) => heard.push(k));
  store.settingsChanged("0040");
  stop();
  store.settingsChanged("0145");
  assert.deepEqual(heard, ["0040"]);
});
