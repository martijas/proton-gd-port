// A Custom Particles object (2065) always has a colour sprite, and its
// default detail channel is white (1011): with no key 22 its second colour is
// white, not its main colour.
// [gdp GameObject::setupCustomSprites :610247-610249
//  (setDefaultSecondaryColorMode(1011)); setDefaultSecondaryColorMode
//  :171294-171309; ParticleGameObject::applyParticleSettings :306240-306299]

import { test } from "node:test";
import assert from "node:assert/strict";

import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ColorSource } from "../src/render/colors";
import { CUSTOM_PARTICLE_ID, ParticleField } from "../src/render/particles";
import { emptyLevel } from "./levelKit";

function particleAtlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 64, h: 64, frames: [{ n: "particle_00_001.png", x: 0, y: 0, w: 32, h: 32 }] }],
    frames: { "particle_00_001.png": [0, 0] },
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

/** One particle, alive two seconds, a uniform colour (token 58). */
function definition(): string {
  const t = new Array(72).fill(0);
  t[0] = 1;
  t[1] = -1;
  t[2] = 2;
  t[4] = 1000;
  t[17] = 10;
  t[29] = 10;
  for (const k of [21, 23, 25, 27, 33, 35, 37, 39]) t[k] = 1;
  t[58] = 1;
  return t.join("a");
}

/** The particle's rgb half way through its life: half main, half detail. */
function halfWay(detailColor: number | null): number[] {
  const level = emptyLevel([{ id: CUSTOM_PARTICLE_ID, x: 300, y: 100, props: { 145: definition(), 147: "1" } }]);
  const object = level.objects[level.objects.length - 1];
  object.baseColor = 10;
  object.detailColor = detailColor;
  const colors: ColorSource = {
    get: (id) => ({
      ...(id === 10 ? { r: 255, g: 0, b: 0 } : id === 11 ? { r: 0, g: 0, b: 255 } : id === 1011 ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 }),
      a: 1,
      blending: false,
    }),
  };
  const field = new ParticleField(level, particleAtlas());
  const view = { x0: 0, y0: -400, x1: 600, y1: 400 };
  let rgb: number[] = [];
  for (let i = 0; i <= 60; i++) {
    const { data, count } = field.update(1 / 60, view, { levelTime: i / 60, colors, animationsOf: () => 0 });
    assert.equal(count, 1);
    rgb = [...new Uint8Array(data.buffer).slice(40, 43)];
  }
  return rgb;
}

test("custom particles with no detail channel run from the main colour to white", () => {
  const [r, g, b] = halfWay(null);
  assert.equal(r, 255);
  assert.ok(g > 100 && g < 150 && b === g, `half way to white, got ${r} ${g} ${b}`);
});

test("custom particles with a detail channel run to that channel", () => {
  const [r, g, b] = halfWay(11);
  assert.equal(g, 0);
  assert.ok(r > 100 && r < 150 && b > 100 && b < 150, `half way to blue, got ${r} ${g} ${b}`);
});
