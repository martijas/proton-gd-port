// A Custom Particles object switched off by a Toggle trigger: its system is
// stopped, the particles already out finish, and nothing new comes out.
// [gdp GJBaseGameLayer::unclaimCustomParticle :416039-416068;
//  updateParticles :457035-457075]

import { test } from "node:test";
import assert from "node:assert/strict";

import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import { CUSTOM_PARTICLE_ID, ParticleField } from "../src/render/particles";
import { emptyLevel } from "./levelKit";

/** A particle string: `max` particles, a life of `life` seconds, 1000 a second, for ever. */
function customString(max: number, life: number): string {
  const t = new Array(72).fill(0);
  t[0] = max;
  t[1] = -1;
  t[2] = life;
  t[4] = 1000;
  t[7] = 100;
  t[17] = 10;
  t[29] = 10;
  for (const k of [21, 23, 25, 27, 33, 35, 37, 39]) t[k] = 1;
  return t.join("a");
}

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

const VIEW = { x0: 0, y0: -400, x1: 900, y1: 400 };

function setUp() {
  const level = emptyLevel([{ id: CUSTOM_PARTICLE_ID, x: 300, y: 100, props: { 145: customString(4, 0.5) } }]);
  const index = level.objects.length - 1;
  const field = new ParticleField(level, particleAtlas());
  let disabled = false;
  const scene = { levelTime: 0, colors: null, animationsOf: () => 0, objectDisabled: (i: number) => disabled && i === index };
  return { field, frame: (dt: number) => field.update(dt, VIEW, scene).count, toggle: (off: boolean) => void (disabled = off) };
}

test("the particles out when the object is switched off finish", () => {
  const { frame, toggle } = setUp();
  assert.equal(frame(1 / 10), 4);
  toggle(true);
  assert.equal(frame(1 / 10), 4, "still there the frame it goes off");
  assert.equal(frame(1 / 10), 4);
});

test("nothing new comes out, and the system is empty once they are spent", () => {
  const { frame, toggle } = setUp();
  frame(1 / 10);
  toggle(true);
  // 0.5 s of life: all gone after it, with none to replace them though the
  // rate would fill the system again in a step.
  for (let i = 0; i < 6; i++) frame(1 / 10);
  assert.equal(frame(1 / 10), 0);
  assert.equal(frame(1 / 10), 0);
});

test("switched on again, it emits again", () => {
  const { frame, toggle } = setUp();
  frame(1 / 10);
  toggle(true);
  for (let i = 0; i < 8; i++) frame(1 / 10);
  toggle(false);
  assert.equal(frame(1 / 10), 4);
});
