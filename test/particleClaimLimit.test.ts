// The game bounds its particle systems by what the ones in use may hold
// between them, not by the particles alive.
// [gdp GJBaseGameLayer::claimCustomParticle, gd-ida-decomp.cpp:453134-453196
//  (none once +10744 is past 99999; the system's size added); updateParticles
//  :457013-457033 (counted again every frame); claimParticle :431656-431700]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { CLAIM_LIMIT, CUSTOM_PARTICLE_ID, ParticleField } from "../src/render/particles";
import { emptyLevel, type Placed } from "./levelKit";

/** A 72-token definition: a long life, white, texture 0, then `over`. */
function customString(over: Record<number, number> = {}): string {
  const t = new Array(72).fill(0);
  t[0] = 1; // max particles
  t[1] = -1; // duration: for ever
  t[2] = 10; // life
  t[4] = 1000; // emission rate
  t[7] = 100; // speed
  t[17] = 10; // start size
  t[29] = 10; // end size
  for (const k of [21, 23, 25, 27, 33, 35, 37, 39]) t[k] = 1;
  for (const [k, v] of Object.entries(over)) t[Number(k)] = v;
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
const emitter = (x: number, over: Record<number, number>, props: Record<number, string> = {}): Placed => ({
  id: CUSTOM_PARTICLE_ID,
  x,
  y: 100,
  props: { 145: customString(over), ...props },
});

function fieldOf(extra: Placed[]) {
  const level = emptyLevel(extra);
  const first = level.objects.length - extra.length;
  const field = new ParticleField(level, particleAtlas());
  const frame = (view = VIEW, dt = 1 / 60) => field.update(dt, view, { levelTime: 0, colors: null, animationsOf: () => 0 });
  return { level, first, field, frame };
}

test("more than 3000 particles are alive and drawn at once", () => {
  // Ten systems of 600, each filled in one step (rate -1 is the editor's "max").
  const extra = Array.from({ length: 10 }, (_, i) => emitter(100 + i * 50, { 0: 600, 4: -1 }));
  const { field, frame } = fieldOf(extra);
  const out = frame();
  assert.equal(out.count, 6000);
  assert.equal(field.particleCount, 6000);
  assert.ok(out.data.length >= 6000 * INSTANCE_FLOATS, "the buffer grew to hold them");
  assert.equal(frame().count, 6000, "and they stay");
});

test("past 99999 between the systems in use, the next Custom Particles object gets none until one is handed back", () => {
  // Two of 50000 come on screen and are counted: 100000. The third, drawn
  // after them, is refused; so is it on every later frame.
  const extra = [emitter(100, { 0: 50000 }), emitter(200, { 0: 50000 }), emitter(300, { 0: 7 }, { 25: "5" })];
  const { first, field, frame } = fieldOf(extra);
  frame();
  assert.equal(field.claimedParticles, 100000);
  assert.ok(field.claimedParticles > CLAIM_LIMIT);
  assert.deepEqual([0, 1, 2].map((k) => field.hasSystem(first + k)), [true, true, false]);
  frame();
  assert.equal(field.hasSystem(first + 2), false, "still none");
  assert.equal(field.claimedParticles, 100000, "counted afresh each frame, not added up");
});

test("at 99999 exactly a system is still given", () => {
  const extra = [emitter(100, { 0: 99999 }), emitter(200, { 0: 7 }, { 25: "5" }), emitter(300, { 0: 7 }, { 25: "6" })];
  const { first, field, frame } = fieldOf(extra);
  frame();
  assert.deepEqual([0, 1, 2].map((k) => field.hasSystem(first + k)), [true, true, false]);
  assert.equal(field.claimedParticles, 100006);
});

test("a Spawn Particle trigger spawns nothing past the limit, and is not tried again", () => {
  const extra = [emitter(100, { 0: 50000 }), emitter(200, { 0: 50000 }), emitter(300, { 0: 5, 2: 0.5 }, { 135: "1" })];
  const { level, first, field, frame } = fieldOf(extra);
  const source = level.objects[first + 2];
  const alone = fieldOf([emitter(300, { 0: 5, 2: 0.5 }, { 135: "1" })]);
  alone.field.spawn(alone.level.objects[alone.first], 450, 100, 0, 1, 1);
  assert.equal(alone.frame().count, 5, "under the limit it bursts");
  assert.equal(alone.field.claimedParticles, 5);

  frame();
  const before = field.particleCount;
  field.spawn(source, 450, 100, 0, 1, 1);
  frame();
  assert.equal(field.claimedParticles, 100000, "nothing was added for it");
  // Off screen the two big systems stop and hand back; the spawn does not come late.
  const away = { x0: 50000, y0: -400, x1: 50900, y1: 400 };
  for (let i = 0; i < 4; i++) frame(away, 6);
  assert.ok(before > 0);
  assert.equal(field.particleCount, 0);
  assert.equal(field.claimedParticles, 0);
});
