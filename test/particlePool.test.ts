// The objects' own particle systems come from one pool per key, at most 40
// systems each: with more same-key orbs on screen, only 40 show particles.
// [gdp GJBaseGameLayer::getParticleKey :458837-458840; createParticle
//  :458861-458925; claimParticle :431656-431700; unclaimParticle
//  :431722-431746; init :462102-462105]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { BuiltInParticle, ObjectRecord } from "../src/assets/objectTypes";
import type { LevelObject } from "../src/level/types";
import { BUILT_IN_POOL_MAX, ParticleField, builtInParticleKey, type ParticleDef } from "../src/render/particles";
import { defFromPlist } from "../src/render/playerParticles";
import { emptyLevel } from "./levelKit";
import type { Placed } from "./levelKit";

function atlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 64, h: 64, frames: [{ n: "particle_00_001.png", x: 0, y: 0, w: 32, h: 32 }] }],
    frames: { "particle_00_001.png": [0, 0] },
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

function ring(): ParticleDef {
  return defFromPlist({ maxParticles: 30, duration: -1, particleLifespan: 0.6, emitterType: 1, maxRadius: 40, startParticleSize: 6 });
}

const YELLOW_ORB: BuiltInParticle = { e: "ringEffect", pos: 2, k: 11, z: 4 };
const PINK_ORB: BuiltInParticle = { e: "ringEffect", pos: 2, k: 12, z: 4 };

function record(pt: BuiltInParticle): ObjectRecord {
  return { k: "orb", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, pt } as unknown as ObjectRecord;
}

/** `n` objects of `id` side by side from x = 1000, then a field with their systems. */
function field(groups: { id: number; n: number; props?: Record<number, string> }[]) {
  const placed: Placed[] = [];
  let x = 1000;
  for (const g of groups) for (let i = 0; i < g.n; i++) placed.push({ id: g.id, x: (x += 10), y: 100, props: g.props });
  const level = emptyLevel(placed);
  const records = new Map([
    [36, record(YELLOW_ORB)],
    [141, record(PINK_ORB)],
  ]);
  const f = new ParticleField(level, atlas());
  f.addBuiltIn(level, (id) => records.get(id), () => ({ def: ring(), texture: "square.png" }), () => ({ u0: 0, v0: 0, du: 1, dv: 1, sheet: 13, rotated: 0 }));
  const orbs = level.objects.filter((o: LevelObject) => records.has(o.id));
  return { f, orbs };
}

const ALL = { x0: 0, y0: -400, x1: 3000, y1: 400 };
const NONE = { x0: -9000, y0: -400, x1: -8000, y1: 400 };
const scene = { levelTime: 0, colors: null, animationsOf: () => 0 };

test("the pool key is kind, effect, z and position type, one after the other", () => {
  assert.equal(builtInParticleKey(YELLOW_ORB), "11ringEffect.plist42");
  assert.equal(builtInParticleKey({ e: "bumpEffect", pos: 2, k: 34 }), "34bumpEffect.plist02");
});

test("with 45 same-key orbs on screen only 40 have particles; another key has its own pool", () => {
  assert.equal(BUILT_IN_POOL_MAX, 40);
  const { f, orbs } = field([
    { id: 36, n: 45 },
    { id: 141, n: 3 },
  ]);
  f.update(1 / 60, ALL, scene);
  const yellow = orbs.filter((o) => o.id === 36);
  const pink = orbs.filter((o) => o.id === 141);
  assert.equal(yellow.filter((o) => f.hasBuiltInSystem(o.index)).length, 40);
  assert.equal(pink.filter((o) => f.hasBuiltInSystem(o.index)).length, 3);
  assert.equal(f.builtInPoolOf(yellow[0].index)?.size, 40);
  assert.equal(f.builtInPoolOf(pink[0].index)?.size, 3);
});

test("an orb left out waits until it is shown again, not for a free system", () => {
  const { f, orbs } = field([{ id: 36, n: 41 }]);
  f.update(1 / 60, ALL, scene);
  const without = orbs.filter((o) => !f.hasBuiltInSystem(o.index));
  assert.equal(without.length, 1);
  // One that had a system is switched off: its system goes back to the pool,
  // but the one left out is still on screen and does not take it.
  const giver = orbs.find((o) => f.hasBuiltInSystem(o.index))!;
  const off = { ...scene, objectDisabled: (i: number) => i === giver.index };
  f.update(1 / 60, ALL, off);
  assert.equal(f.hasBuiltInSystem(giver.index), false);
  assert.equal(f.hasBuiltInSystem(without[0].index), false, "still waiting to be shown again");
  // Off screen and back: now it takes the free one.
  f.update(1 / 60, NONE, off);
  f.update(1 / 60, ALL, off);
  assert.equal(f.hasBuiltInSystem(without[0].index), true);
});

test("a hidden orb (key 135) counts towards the pool but never claims", () => {
  const { f, orbs } = field([
    { id: 36, n: 2 },
    { id: 36, n: 1, props: { 135: "1" } },
  ]);
  f.update(1 / 60, ALL, scene);
  assert.equal(f.builtInPoolOf(orbs[0].index)?.size, 3);
  assert.equal(f.builtInPoolOf(orbs[0].index)?.free, 1);
  assert.equal(f.hasBuiltInSystem(orbs[2].index), false);
});

test("Low Detail Mode makes no built-in systems", () => {
  // [gdp GJBaseGameLayer::createParticle :458879-458880]
  const { f, orbs } = field([{ id: 36, n: 2 }]);
  const r = f.update(1 / 30, ALL, { ...scene, lowDetail: true });
  assert.equal(r.count, 0);
  assert.equal(orbs.some((o) => f.hasBuiltInSystem(o.index)), false);
  f.update(1 / 30, ALL, scene);
  assert.equal(orbs.every((o) => f.hasBuiltInSystem(o.index)), true);
});
