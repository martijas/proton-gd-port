// The pause menu stays shut once the level is complete and while the end or
// retry screen is up. [gdp PlayLayer::canPauseGame :93417-93423]
import { test } from "node:test";
import assert from "node:assert/strict";
import { Mods } from "../src/mods";
import { PlayScreen } from "../src/ui/screens/play";
import { defaultSettings } from "../src/save/schema";

function screen(finished: boolean, above: string[]) {
  const save = { settings: defaultSettings() };
  const pushed: unknown[] = [];
  const game = {
    run: { practice: false },
    sim: { state: { finished, dead: false } },
    stack: { push: (s: unknown) => void pushed.push(s), has: (n: string) => above.includes(n) },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    save: { get: () => save, set: (f: (s: typeof save) => void) => f(save) },
  } as unknown as ConstructorParameters<typeof PlayScreen>[0];
  return { s: new PlayScreen(game), pushed };
}

test("Escape and the pause button pause a level in play", () => {
  const t = screen(false, []);
  assert.equal(t.s.canPause(), true);
  assert.equal(t.s.onKey("Escape", true), true);
  assert.equal(t.s.onPress("pause"), true);
  assert.equal(t.pushed.length, 2);
});

test("a completed level does not pause", () => {
  const t = screen(true, []);
  assert.equal(t.s.canPause(), false);
  assert.equal(t.s.onKey("Escape", true), true);
  assert.equal(t.s.onPress("pause"), true);
  assert.equal(t.pushed.length, 0);
});

test("the end screen and the retry screen keep the pause menu shut", () => {
  for (const name of ["complete", "retry"]) {
    const t = screen(false, [name]);
    assert.equal(t.s.canPause(), false);
    t.s.onKey("Escape", true);
    t.s.onPress("pause");
    assert.equal(t.pushed.length, 0, name);
  }
});
