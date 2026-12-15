// A platformer's ship is the jetpack: its own icon, standing where the
// player is, with the cube up and forward at 0.6.
// [gdp PlayerObject::toggleFlyMode :152828-152856;
//  updatePlayerJetpackFrame :146912-146991]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import type { PlayerState } from "../src/physics/types";
import { JETPACK, PlayerRenderer, VEHICLES } from "../src/render/player";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { GameMode } from "../src/level/types";
import { builtPath } from "./helpers";

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

function iconSet(): IconSet {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  return new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
}

function renderer(platformer: boolean): { r: PlayerRenderer; icons: IconSet } {
  const icons = iconSet();
  const r = new PlayerRenderer();
  (r as unknown as { icons: IconSet }).icons = icons;
  r.platformer = platformer;
  r.setUnits(new Map(r.pagesFor("ship").map((page, i) => [page, 11 + i])));
  r.glow = true;
  return { r, icons };
}

function stateOf(mode: GameMode): PlayerState {
  return {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode, speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: false, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true,
  };
}

const P1 = { r: 255, g: 0, b: 0 };
const P2 = { r: 0, g: 200, b: 255 };

test("the jetpack stays put and holds the cube at (6, 4), 0.6", () => {
  assert.deepEqual(JETPACK, { kind: "jetpack", y: 0, rider: { x: 6, y: 4, scale: 0.6 } });
  assert.deepEqual(VEHICLES.ship, { kind: "ship", y: -5, rider: { x: 0, y: 5, scale: 0.55 } });
});

test("a ship is the jetpack only in a platformer", { skip: NO_ICONS }, () => {
  const classic = renderer(false).r;
  const { r, icons } = renderer(true);
  assert.equal(classic.vehicleFor("ship")?.kind, "ship");
  assert.equal(r.vehicleFor("ship")?.kind, "jetpack");
  // The UFO is the UFO in both.
  assert.equal(r.vehicleFor("ufo")?.kind, "ufo");

  const jetpack = icons.icon("jetpack", 1);
  const ship = icons.icon("ship", 1);
  const cube = icons.icon("cube", 1);
  assert.ok(jetpack && ship && cube);
  assert.ok(r.pagesFor("ship").includes(jetpack.page), "the jetpack's page is asked for");

  const n = r.build(stateOf("ship"), P1, P2, 0);
  assert.equal(n, jetpack.layers.length + cube.layers.length);
  const platformerData = Float32Array.from(r.data.subarray(0, n * INSTANCE_FLOATS));
  const m = classic.build(stateOf("ship"), P1, P2, 0);
  assert.equal(m, ship.layers.length + cube.layers.length);

  // The cube is drawn last in both: the same layers, 0.6 against 0.55 across.
  const riderAt = (count: number): number => (count - cube.layers.length) * INSTANCE_FLOATS;
  const wide = Math.hypot(platformerData[riderAt(n)], platformerData[riderAt(n) + 1]);
  const narrow = Math.hypot(classic.data[riderAt(m)], classic.data[riderAt(m) + 1]);
  assert.ok(Math.abs(wide / narrow - 0.6 / 0.55) < 1e-4, `${wide} / ${narrow}`);
  // And it rides 6 forward and 1 lower than in the ship (4 against 5), less
  // what the smaller scale does to the layer's own offset.
  const dx = platformerData[riderAt(n) + 4] - classic.data[riderAt(m) + 4];
  assert.ok(Math.abs(dx - 6) < 0.5, `rider x moved ${dx}`);

  // The Ghost Trail's copy of the cube is at the size it rides at.
  assert.equal(r.iconSprite("ship")?.scale, 0.6);
  assert.equal(classic.iconSprite("ship")?.scale, 0.55);
});

test("the chosen jetpack is drawn, and a missing one falls back to the first", { skip: NO_ICONS }, () => {
  const { r, icons } = renderer(true);
  const second = icons.icon("jetpack", 2);
  const first = icons.icon("jetpack", 1);
  const cube = icons.icon("cube", 1);
  assert.ok(first && cube);
  if (second) {
    r.choice = { ...r.choice, jetpack: 2 };
    r.setUnits(new Map(r.pagesFor("ship").map((page, i) => [page, 11 + i])));
    assert.ok(r.pagesFor("ship").includes(second.page));
    assert.equal(r.build(stateOf("ship"), P1, P2, 0), second.layers.length + cube.layers.length);
  }
  r.choice = { ...r.choice, jetpack: 9999 };
  r.setUnits(new Map(r.pagesFor("ship").map((page, i) => [page, 11 + i])));
  assert.ok(r.pagesFor("ship").includes(first.page));
  assert.equal(r.build(stateOf("ship"), P1, P2, 0), first.layers.length + cube.layers.length);
});
