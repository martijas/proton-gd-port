// Performance Mode: one box on the Support page, saved on its own and never
// written over the player's Particles and Screen Effects. Saves from the old
// Low Detail Mode box (particles and shader effects both off) load with the
// mode on and those two back on; saves from when the box had an intensity
// picker and Ultra LDM still load, without them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSave, defaultSettings, PERFORMANCE_FPS, performanceModeOn, type SaveV1 } from "../src/save/schema";
import { migrate } from "../src/save/store";
import { InfoScreen, PERFORMANCE_HINT, SupportScreen } from "../src/ui/screens/settings";
import { viewportFor } from "../src/ui/viewport";
import type { Widget } from "../src/ui/widgets";
import type { Game } from "../src/game/game";
import type { Screen } from "../src/ui/screen";

test("a fresh save has Performance Mode off, and the mode is its own field", () => {
  const s = defaultSettings();
  assert.equal(s.performanceMode, false);
  assert.equal(performanceModeOn(s), false);
  // Particles and shader effects off is no longer the mode.
  assert.equal(performanceModeOn({ ...s, particles: false, shaders: false }), false);
  assert.equal(performanceModeOn({ ...s, performanceMode: true }), true);
  assert.equal(migrate(null).settings.performanceMode, false);
  assert.equal(defaultSave().version, 3);
  assert.equal(PERFORMANCE_FPS, 60);
});

test("a version-2 save with the old box ticked loads with the mode on and both choices back on", () => {
  const out = migrate({ version: 2, settings: { particles: false, shaders: false, musicVolume: 0.5 } });
  assert.equal(out.version, 3);
  assert.equal(out.settings.performanceMode, true);
  assert.equal(out.settings.particles, true);
  assert.equal(out.settings.shaders, true);
  assert.equal(out.settings.musicVolume, 0.5, "the other settings stay");
  // A version-1 save is older still and goes the same way.
  assert.equal(migrate({ version: 1, settings: { particles: false, shaders: false } }).settings.performanceMode, true);
});

test("a version-2 save with only one of the two off keeps it, with the mode off", () => {
  const p = migrate({ version: 2, settings: { particles: false } }).settings;
  assert.equal(p.performanceMode, false);
  assert.equal(p.particles, false);
  assert.equal(p.shaders, true);
  const sh = migrate({ version: 2, settings: { shaders: false } }).settings;
  assert.equal(sh.performanceMode, false);
  assert.equal(sh.shaders, false);
  assert.equal(sh.particles, true);
});

test("a version-3 save is the player's own choice and is not migrated again", () => {
  const out = migrate({ version: 3, settings: { particles: false, shaders: false, performanceMode: false } });
  assert.equal(out.settings.performanceMode, false);
  assert.equal(out.settings.particles, false);
  assert.equal(out.settings.shaders, false);
  // And it survives another load as it is, mode on or off.
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(out))).settings, out.settings);
  const on = migrate({ version: 3, settings: { particles: false, performanceMode: true } });
  assert.equal(on.settings.performanceMode, true);
  assert.equal(on.settings.particles, false, "the mode never writes the player's Particles");
  assert.deepEqual(migrate(JSON.parse(JSON.stringify(on))).settings, on.settings);
  // A value of the wrong type falls back to off.
  assert.equal(migrate({ version: 3, settings: { performanceMode: "yes" } }).settings.performanceMode, false);
});

test("a save from the intensity picker loads with the mode on, and the old keys gone", () => {
  const base = migrate(null);
  const old = { ...base, version: 2, settings: { ...base.settings, particles: false, shaders: false, ldmIntensity: "ultra", ultraLdm: true } };
  const loaded = migrate(JSON.parse(JSON.stringify(old)));
  assert.equal(performanceModeOn(loaded.settings), true);
  assert.equal("ldmIntensity" in loaded.settings, false);
  assert.equal("ultraLdm" in loaded.settings, false);
});

function fakeGame(): { game: Game; save: SaveV1; pushed: Screen[]; scene: Record<string, unknown> } {
  const save: SaveV1 = defaultSave();
  const pushed: Screen[] = [];
  const scene: Record<string, unknown> = {};
  const game = {
    save: { get: () => save, set: (fn: (s: SaveV1) => void) => fn(save), flush: () => undefined },
    input: { clear: () => undefined },
    stack: { pop: () => undefined, push: (s: Screen) => void pushed.push(s) },
    say: () => undefined,
    audio: { ui: () => undefined, setVolumes: () => undefined, setMenuMusic: () => undefined },
    scene,
    view: viewportFor(752, 418),
  } as unknown as Game;
  return { game, save, pushed, scene };
}

const VIEW = viewportFor(752, 418);

function texts(widgets: Widget[]): string[] {
  return widgets.flatMap((w) => (w.kind === "text" ? [w.text] : []));
}

function box(widgets: Widget[]): Widget | undefined {
  return widgets.find((w) => w.kind === "button" && w.id === "performance");
}

test("the Support page's box is Performance Mode, and it toggles only the mode", () => {
  const { game, save, pushed, scene } = fakeGame();
  save.settings.particles = false;
  const page = new SupportScreen(game);
  let widgets = page.build(VIEW);
  assert.ok(texts(widgets).includes("Performance Mode"));
  assert.ok(!texts(widgets).includes("Low Detail Mode"));
  assert.ok(box(widgets), "the box's button is there");

  assert.equal(page.onPress("performance"), true);
  assert.equal(save.settings.performanceMode, true);
  assert.equal(save.settings.particles, false, "the player's Particles is left as it was");
  assert.equal(save.settings.shaders, true, "and Screen Effects");
  assert.equal(scene.particlesEnabled, false);
  // Turning it on says what it does.
  assert.equal(pushed.length, 1);
  const info = pushed[0];
  assert.ok(info instanceof InfoScreen);
  assert.equal(info.title, "Performance Mode");
  assert.equal(info.text, PERFORMANCE_HINT);
  widgets = page.build(VIEW);
  const on = box(widgets);
  assert.ok(on && on.kind === "button");

  // Turning it off says nothing and gives back everything as the player set it.
  save.settings.particles = true;
  page.onPress("performance");
  assert.equal(save.settings.performanceMode, false);
  assert.equal(save.settings.particles, true);
  assert.equal(scene.particlesEnabled, true);
  assert.equal(pushed.length, 1);
});

test("the hint is plain and names none of the plumbing", () => {
  assert.equal(
    PERFORMANCE_HINT,
    "Runs the game faster on slower devices with simpler visuals: no particles, fewer screen effects, plain backgrounds, less decoration, and a lower resolution when needed. Levels play exactly the same. Some changes start with the next level you play.",
  );
  for (const word of ["DPR", "pixel ratio", "shader", "fps", "frame cap", "render"]) {
    assert.ok(!PERFORMANCE_HINT.toLowerCase().includes(word.toLowerCase()), word);
  }
});
