// The outline the game turns on by itself: only for a colour 1 of pure black,
// not for any dark colour. [gdp PlayerObject::updateGlowColor :146119-146158,
//  :146225; updatePlayerGlow :148039-148054; SimplePlayer::updateColors
//  :331762-331790]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import type { PlayerState } from "../src/physics/types";
import { PlayerRenderer, forcesGlow } from "../src/render/player";
import type { Rgb } from "../src/render/colors";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import { builtPath } from "./helpers";

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

function renderer(): PlayerRenderer {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  const r = new PlayerRenderer();
  (r as unknown as { icons: IconSet }).icons = new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
  r.setUnits(new Map(r.pagesFor("cube").map((page, i) => [page, 11 + i])));
  r.glow = false;
  return r;
}

const STATE: PlayerState = {
  x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode: "cube", speed: 1, mini: false, flipped: false,
  mirrored: false, reversed: false, rotated: false, onGround: true, onSlope: false,
  lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
  clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
  killedBy: null, lastFlipTick: -1, orbReady: true,
};

const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const DARK: Rgb = { r: 50, g: 0, b: 0 };
const P2: Rgb = { r: 0, g: 200, b: 255 };

test("only pure black forces the outline", () => {
  assert.equal(forcesGlow(BLACK), true);
  assert.equal(forcesGlow(DARK), false);
  assert.equal(forcesGlow({ r: 0, g: 0, b: 1 }), false);
  // The game's own dark colours (sum under 100) other than black get none.
  const colours = (JSON.parse(readFileSync("prebuilt/assets/strings.json", "utf8")) as { playerColours: number[][] }).playerColours;
  for (const [r, g, b] of colours) {
    assert.equal(forcesGlow({ r, g, b }), r === 0 && g === 0 && b === 0, `${r},${g},${b}`);
  }
});

test("a dark but not black icon is drawn without the outline, a black one with it", { skip: NO_ICONS }, () => {
  const r = renderer();
  const dark = r.build(STATE, DARK, P2, 0);
  const black = r.build(STATE, BLACK, P2, 0);
  assert.ok(black > dark, `black ${black} layers, dark ${dark}`);
  r.glow = true;
  assert.equal(r.build(STATE, DARK, P2, 0), black, "the saved setting gives the dark one the same outline");
});
