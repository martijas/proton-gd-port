// The main menu's wave runner lays its solid band, as the menu's player
// updates its HardStreak every frame, and a new runner starts without the
// old one's. [gdp MenuGameLayer::update :237510 -> PlayerObject::
//  updateEffects :142132-142135; MenuGameLayer::resetPlayer :237405-237410]

import { test } from "node:test";
import assert from "node:assert/strict";

import { MainMenuScreen } from "../src/ui/screens/menu";
import { defaultSave } from "../src/save/schema";
import { viewportFor } from "../src/ui/viewport";
import { UiBatch } from "../src/ui/draw";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { Game } from "../src/game/game";
import type { Widget } from "../src/ui/widgets";
import { loadObjectTable } from "./helpers";

const view = viewportFor(752, 418);
const RED = { r: 255, g: 0, b: 0 };

function fakeGame(): Game {
  const save = defaultSave();
  return {
    save: { get: () => save },
    objectTable: loadObjectTable(),
    strings: { playerColourCount: 1, playerColour: () => RED },
    ui: { art: { quad: () => ({ u0: 0, v0: 0, du: 1, dv: 1, unit: 3, w: 4, h: 4 }) } },
    scene: { player: { entityFor: () => undefined }, iconUnits: new Map(), bindPages: async () => undefined },
    audio: { ui: () => undefined },
    view,
  } as unknown as Game;
}

/** A fresh runner, with the dice set so it rolls `roll` for its mode. */
function runnerOf(menu: MainMenuScreen, roll: number): void {
  const random = Math.random;
  Math.random = () => roll;
  try {
    const m = menu as unknown as { runner: unknown; newRunner(): unknown };
    m.runner = m.newRunner();
  } finally {
    Math.random = random;
  }
}

/** The band's own instances; the ribbon, drawn just before it, is another. */
function bandOf(menu: MainMenuScreen, widgets = menu.build(view)): Extract<Widget, { kind: "instances" }> | undefined {
  const band = (menu as unknown as { band: { data: Float32Array } }).band.data;
  return widgets.find((w): w is Extract<Widget, { kind: "instances" }> => w.kind === "instances" && w.data.buffer === band.buffer);
}

test("a wave runner draws its band under its icon, in its colour 1", () => {
  const menu = new MainMenuScreen(fakeGame());
  runnerOf(menu, 0.4); // 0.36 ≤ 0.4 < 0.48: the wave
  // The same dice for its presses, so it goes the same way every run.
  const random = Math.random;
  Math.random = () => 0.4;
  try {
    for (let i = 0; i < 90; i++) menu.update(1 / 60);
  } finally {
    Math.random = random;
  }
  const widgets = menu.build(view);
  const band = bandOf(menu, widgets);
  assert.ok(band && band.count > 0, "the band is drawn");
  const iconAt = widgets.findIndex((w) => w.kind === "icon");
  assert.ok(widgets.indexOf(band) >= 0 && widgets.indexOf(band) < iconAt, "under the icon");
  const batch = new UiBatch();
  batch.instances(band.data, band.count);
  assert.equal(batch.count, band.count);
  const bytes = new Uint8Array(batch.buffer.buffer);
  // The first pass is the band in colour 1; with additive the white core follows.
  assert.deepEqual([bytes[40], bytes[41], bytes[42]], [255, 0, 0]);
  // It runs back from the runner along where it has been.
  const icon = widgets[iconAt] as Extract<Widget, { kind: "icon" }>;
  let minX = Infinity;
  for (let i = 0; i < band.count; i++) minX = Math.min(minX, batch.buffer[i * INSTANCE_FLOATS + 4]);
  assert.ok(minX < icon.x - 30, `the band reaches back from ${icon.x} to ${minX}`);
});

test("a cube runner draws no band, and a new runner drops the old one's", () => {
  const menu = new MainMenuScreen(fakeGame());
  runnerOf(menu, 0.4);
  for (let i = 0; i < 30; i++) menu.update(1 / 60);
  assert.ok(bandOf(menu));
  runnerOf(menu, 0.9); // past every roll: the cube
  assert.equal(bandOf(menu), undefined, "the old band is gone at once");
  for (let i = 0; i < 30; i++) menu.update(1 / 60);
  assert.equal(bandOf(menu), undefined);
});
