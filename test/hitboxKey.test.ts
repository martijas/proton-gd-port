// P is the practice hitbox key, never a pause key.
// [gdp UILayer::handleKeypress :85117-85136; PlayLayer::toggleDebugDraw :88402-88407]
import { test } from "node:test";
import assert from "node:assert/strict";
import { Mods } from "../src/mods";
import { PlayScreen } from "../src/ui/screens/play";
import { defaultSettings, gvOn, setGv } from "../src/save/schema";

function screen(practice: boolean, key: boolean) {
  const settings = defaultSettings();
  if (key) setGv(settings, "0163", true);
  const save = { settings };
  const pushed: unknown[] = [];
  const game = {
    run: { practice },
    stack: { push: (s: unknown) => void pushed.push(s) },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    save: { get: () => save, set: (f: (s: typeof save) => void) => f(save) },
  } as unknown as ConstructorParameters<typeof PlayScreen>[0];
  return { s: new PlayScreen(game), pushed, shown: () => gvOn(settings, "0166") };
}

test("P with the key option on, in practice, shows and hides the hitboxes", () => {
  const t = screen(true, true);
  t.s.onKey("KeyP", true);
  assert.equal(t.shown(), true);
  t.s.onKey("KeyP", true);
  assert.equal(t.shown(), false);
  assert.equal(t.pushed.length, 0);
});

test("P does nothing outside practice or with the option off, and never pauses", () => {
  for (const [practice, key] of [[false, true], [true, false], [false, false]]) {
    const t = screen(practice, key);
    t.s.onKey("KeyP", true);
    assert.equal(t.shown(), false);
    assert.equal(t.pushed.length, 0);
  }
  const esc = screen(false, false);
  esc.s.onKey("Escape", true);
  assert.equal(esc.pushed.length, 1);
});
