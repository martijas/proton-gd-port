// The custom glow colour: enableCustomGlowColor, and the outline that wears it.
// [gdp PlayerObject::enableCustomGlowColor :146007-146013; updateGlowColor
//  :146248-146287; GJBaseGameLayer::createPlayer :417921-417929, :417979-417987]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import type { PlayerState } from "../src/physics/types";
import { PlayerRenderer } from "../src/render/player";
import { playerChannelColours, type Rgb } from "../src/render/colors";
import { IconSet } from "../src/assets/icons";
import type { IconFile } from "../src/assets/iconTypes";
import { INSTANCE_BYTES } from "../src/engine/gl/spriteBatch";
import type { GameMode } from "../src/level/types";
import { builtPath } from "./helpers";

const iconsPath = builtPath("assets/icons/icons.json");
const NO_ICONS = existsSync(iconsPath) ? false : "run `npm run assets` first";

function renderer(mode: GameMode): PlayerRenderer {
  const file = JSON.parse(readFileSync(iconsPath, "utf8")) as IconFile;
  const r = new PlayerRenderer();
  (r as unknown as { icons: IconSet }).icons = new (IconSet as unknown as new (f: IconFile) => IconSet)(file);
  r.setUnits(new Map(r.pagesFor(mode).map((page, i) => [page, 11 + i])));
  r.glow = true;
  return r;
}

function stateOf(mode: GameMode): PlayerState {
  return {
    x: 300, y: 105, yVel: 0, xSpeed: 5.193, xVel: 0, mode, speed: 1, mini: false, flipped: false,
    mirrored: false, reversed: false, rotated: false, onGround: true, onSlope: false,
    lastGroundY: Number.NaN, rotation: 0, holding: false, holdTicks: -1, dashing: false, dashAngle: 0,
    clock: 0, dashClock: 0, dashArtClock: 0, dashSpinRate: 0, dead: false, finished: false,
    killedBy: null, lastFlipTick: -1, orbReady: true,
  };
}

/** The tint of every instance of a build, as "r,g,b". */
function tints(r: PlayerRenderer, n: number): string[] {
  const bytes = new Uint8Array(r.data.buffer);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const o = i * INSTANCE_BYTES;
    out.push(`${bytes[o + 40]},${bytes[o + 41]},${bytes[o + 42]}`);
  }
  return out;
}

const key = (c: Rgb): string => `${c.r},${c.g},${c.b}`;
const P1: Rgb = { r: 255, g: 0, b: 0 };
const P2: Rgb = { r: 0, g: 200, b: 255 };
const CUSTOM: Rgb = { r: 12, g: 34, b: 56 };

for (const mode of ["cube", "ship", "robot"] as const) {
  test(`a ${mode}'s outline wears the custom glow colour when there is one`, { skip: NO_ICONS }, () => {
    const r = renderer(mode);
    const strong = key(playerChannelColours(P1, P2).p2);
    const plain = tints(r, r.build(stateOf(mode), P1, P2, 0));
    assert.ok(plain.includes(strong), `the outline in the strengthened colour 2: ${plain}`);
    assert.ok(!plain.includes(key(CUSTOM)));

    r.glowColour = CUSTOM;
    const custom = tints(r, r.build(stateOf(mode), P1, P2, 0));
    assert.equal(custom.length, plain.length);
    // Only outline layers changed colour: each was the strengthened colour 2 and is the custom one now.
    let changed = 0;
    for (let i = 0; i < plain.length; i++) {
      if (custom[i] === plain[i]) continue;
      changed++;
      assert.equal(plain[i], strong, `layer ${i} was the outline`);
      assert.equal(custom[i], key(CUSTOM), `layer ${i}`);
    }
    assert.ok(changed > 0, "an outline layer took the custom colour");

    r.glowColour = null;
    assert.deepEqual(tints(r, r.build(stateOf(mode), P1, P2, 0)), plain);
  });
}
