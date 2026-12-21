// The main menu's runner wears the gameplay effects: the ribbon (always the
// first streak, in colour 2) in the flying modes, and the dust, fire and
// sparks of whatever mode it rolled, with the ground drawn over all of it.
// [gdp MenuGameLayer::init :237829-237843 (streak 1, addAllParticles),
//  :237819-237826 (ground at z 100); resetPlayer :237203-237214, :237238-237336]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { MainMenuScreen } from "../src/ui/screens/menu";
import { defaultSave } from "../src/save/schema";
import { viewportFor } from "../src/ui/viewport";
import { UiBatch } from "../src/ui/draw";
import type { Game } from "../src/game/game";
import type { Widget } from "../src/ui/widgets";
import type { ParticleFile } from "../src/assets/miscTypes";
import type { EffectQuad } from "../src/render/effects";
import { builtPath, loadObjectTable } from "./helpers";

const view = viewportFor(752, 418);
const RED = { r: 255, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };
const QUAD: EffectQuad = { u0: 0, v0: 0, du: 0.01, dv: 0.01, unit: 3, w: 4, h: 4 };
const PARTICLES = builtPath("assets/particles.json");
const SKIP = existsSync(PARTICLES) ? false : "run `npm run assets` first";

function fakeGame(): Game {
  const save = defaultSave();
  return {
    save: { get: () => save },
    objectTable: loadObjectTable(),
    // Colour 0 is red, colour 1 blue.
    strings: { playerColourCount: 1, playerColour: (i: number) => (i === 1 ? BLUE : RED) },
    ui: { art: { quad: () => QUAD }, levelArt: () => ({ art: { unit: 3, quad: () => QUAD } }) },
    scene: { player: { entityFor: () => undefined }, iconUnits: new Map(), bindPages: async () => undefined },
    audio: { ui: () => undefined },
    view,
  } as unknown as Game;
}

interface Inside {
  runner: { colour2: number; x0: number } | null;
  newRunner(): Inside["runner"];
  trail: { data: Float32Array };
  particles: { data: Float32Array };
}

/** A menu whose runner rolled `roll` for its mode, wearing colour 1 = red, colour 2 = blue. */
function menuWith(roll: number, particles = false): MainMenuScreen {
  const menu = new MainMenuScreen(fakeGame());
  if (particles) menu.loadParticles(JSON.parse(readFileSync(PARTICLES, "utf8")) as ParticleFile, QUAD);
  const m = menu as unknown as Inside;
  const random = Math.random;
  Math.random = () => roll;
  try {
    m.runner = m.newRunner();
    m.runner!.colour2 = 1;
    m.runner!.x0 = 100;
    for (let i = 0; i < 60; i++) menu.update(1 / 60);
  } finally {
    Math.random = random;
  }
  return menu;
}

function instancesOf(widgets: Widget[], data: Float32Array): Extract<Widget, { kind: "instances" }> | undefined {
  return widgets.find((w): w is Extract<Widget, { kind: "instances" }> => w.kind === "instances" && w.data.buffer === data.buffer);
}

test("a ship runner lays the first streak in its colour 2, under its icon", () => {
  const menu = menuWith(0.05); // under 0.12: the ship
  const widgets = menu.build(view);
  const ribbon = instancesOf(widgets, (menu as unknown as Inside).trail.data);
  assert.ok(ribbon && ribbon.count > 0, "the ribbon is drawn");
  const iconAt = widgets.findIndex((w) => w.kind === "icon");
  assert.ok(widgets.indexOf(ribbon) < iconAt, "under the icon");
  const batch = new UiBatch();
  batch.instances(ribbon.data, ribbon.count);
  const bytes = new Uint8Array(batch.buffer.buffer);
  assert.deepEqual([bytes[40], bytes[41], bytes[42]], [0, 0, 255], "colour 2");
});

test("a cube runner lays no ribbon", () => {
  const menu = menuWith(0.95); // past every roll: the cube
  assert.equal(instancesOf(menu.build(view), (menu as unknown as Inside).trail.data), undefined);
});

test("a cube runner kicks up dust under its icon, and the ground covers it", { skip: SKIP }, () => {
  const menu = menuWith(0.95, true);
  const widgets = menu.build(view);
  const dust = instancesOf(widgets, (menu as unknown as Inside).particles.data);
  assert.ok(dust && dust.count > 0, "the dust is drawn");
  assert.equal(dust.x, 100, "moved onto the screen with the runner");
  const iconAt = widgets.findIndex((w) => w.kind === "icon");
  assert.ok(widgets.indexOf(dust) < iconAt, "under the icon");
  const ground = widgets.findIndex((w) => w.kind === "backdrop" && w.noSky === true);
  assert.ok(ground > iconAt, "the ground is drawn over the runner");
});
