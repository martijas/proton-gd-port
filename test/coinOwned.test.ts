// A coin sparkles until it is owned, and an owned coin is drawn dull. The
// first three user coins in the level are its coins, numbered from the left.
// [gdp EnhancedGameObject::updateUserCoin :181626-181670;
//  GJBaseGameLayer::hasUniqueCoin :420798-420863;
//  EnhancedGameObject::updateSyncedAnimation :621138;
//  PlayLayer::createObjects :106720-106724;
//  PlayLayer::createObjectsFromSetupFinished :102143-102156]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import { objectAnimationFor } from "../src/render/anim";
import { coinNumbers, coinsWithoutSparkle, ownedCoins } from "../src/render/coins";
import { ColorTable } from "../src/render/colors";
import { DrawList, type LiveScene } from "../src/render/drawList";
import { ParticleField } from "../src/render/particles";
import { defFromPlist } from "../src/render/playerParticles";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { builtPath } from "./helpers";
import { emptyLevel } from "./levelKit";

test("a secret coin's number is its key 12; the first three user coins are numbered from the left", () => {
  const level = emptyLevel([
    { id: 142, x: 100, y: 100, props: { 12: "2" } },
    { id: 1329, x: 900, y: 100 },
    { id: 1329, x: 300, y: 100 },
    { id: 1329, x: 600, y: 100, props: { 12: "1" } },
    { id: 1329, x: 150, y: 100 },
  ]);
  const at = level.objects.length - 5;
  const numbers = coinNumbers(level);
  assert.equal(numbers.get(at), 2, "the secret coin");
  assert.equal(numbers.get(at + 1), 3, "the rightmost of the three");
  assert.equal(numbers.get(at + 2), 1, "the leftmost");
  assert.equal(numbers.get(at + 3), 2, "the middle one, whatever its key 12");
  assert.equal(numbers.has(at + 4), false, "the fourth in the level's order is no coin, though it is leftmost");

  const owned = ownedCoins(level, (coin) => coin === 2);
  assert.deepEqual([...owned].sort((a, b) => a - b), [at, at + 3]);
  assert.deepEqual([...ownedCoins(level, null)], [], "nothing known, nothing owned");
  assert.deepEqual([...coinsWithoutSparkle(level, owned)].sort((a, b) => a - b), [at, at + 3, at + 4], "the owned ones and the fourth");
});

test("an owned coin plays the dull sheet in place of its own", () => {
  const all = (): boolean => true;
  for (const [id, rest, own, dull] of [
    [142, "secretCoin_01_001.png", "secretCoin_01", "secretCoin_b_01"],
    [1329, "secretCoin_2_01_001.png", "secretCoin_2_01", "secretCoin_2_b_01"],
  ] as const) {
    const fresh = objectAnimationFor(id, all);
    const had = objectAnimationFor(id, all, true);
    assert.ok(fresh && had);
    assert.deepEqual(fresh.framesFor(rest, false)?.map((f) => f.f), [1, 2, 3, 4].map((n) => `${own}_00${n}.png`));
    assert.deepEqual(had.framesFor(rest, false)?.map((f) => f.f), [1, 2, 3, 4].map((n) => `${dull}_00${n}.png`));
    assert.deepEqual([had.frames, had.time], [fresh.frames, fresh.time]);
  }
  // Nothing else has a sheet under minus its id.
  const wave = objectAnimationFor(1050, all);
  const waveOwned = objectAnimationFor(1050, all, true);
  assert.deepEqual(waveOwned?.framesFor("d_wave_01_001.png", false), wave?.framesFor("d_wave_01_001.png", false));
});

function coinAtlas(): AtlasSet {
  const names = ["secretCoin_01", "secretCoin_b_01"].flatMap((stem) => [1, 2, 3, 4].map((n) => `${stem}_00${n}.png`));
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 1024, h: 128, frames: names.map((n, k) => ({ n, x: k * 128, y: 0, w: 120, h: 120 })) }],
    frames: Object.fromEntries(names.map((n, k) => [n, [0, k] as [number, number]])),
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

test("the draw list draws an owned coin from the dull sheet", () => {
  const level = emptyLevel([{ id: 142, x: 100, y: 100, props: { 12: "1" } }]);
  const coin = level.objects.length - 1;
  const record = { k: "collectible", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, collectible: "secretCoin", f: "secretCoin_01_001.png" } as unknown as ObjectRecord;
  const atlas = coinAtlas();
  const table = ColorTable.resolve(level.header);
  const view = { x0: 50, y0: 50, x1: 150, y1: 150 };
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime } as LiveScene;
  const u = (owned: ReadonlySet<number> | undefined): number[] => {
    const list = DrawList.build(level, (id) => (id === 142 ? record : undefined), atlas, table, undefined, undefined, undefined, undefined, undefined, owned);
    const data = list.visible(view, live, 0);
    assert.equal(list.visibleCount, 1);
    return [...data.subarray(6, 10)];
  };
  const fresh = u(undefined);
  assert.deepEqual(u(new Set()), fresh);
  const dull = u(new Set([coin]));
  assert.notDeepEqual(dull, fresh, "another place on the sheet");
  // The dull frames are the atlas's last four, 512 px along a 1024 px page.
  assert.ok(fresh[0] < 0.5 && dull[0] >= 0.5, `from the dull half of the page, got ${dull} against ${fresh}`);
});

test("a coin has a sparkle, and an owned one does not", () => {
  const level = emptyLevel([
    { id: 142, x: 300, y: 100, props: { 12: "1" } },
    { id: 1329, x: 500, y: 100 },
  ]);
  const at = level.objects.length - 2;
  const records = new Map<number, ObjectRecord>([
    [142, { k: "collectible", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, pt: { e: "coinEffect", pos: 2, o: [0, -19] } } as unknown as ObjectRecord],
    [1329, { k: "collectible", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, pt: { e: "coinEffect", pos: 2, s: [1, 1, 1, null], en: [0.5, 0.5, 0.5, null], o: [0, -19] } } as unknown as ObjectRecord],
  ]);
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 64, h: 64, frames: [{ n: "particle_00_001.png", x: 0, y: 0, w: 32, h: 32 }] }],
    frames: { "particle_00_001.png": [0, 0] },
  };
  const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
  const def = defFromPlist({ maxParticles: 15, duration: -1, particleLifespan: 0.25, emitterType: 0, startColorAlpha: 1, finishColorAlpha: 1 });
  const quad = { u0: 0, v0: 0, du: 1, dv: 1, sheet: 13, rotated: 0 };
  const count = (without?: ReadonlySet<number>): number => {
    const field = new ParticleField(level, atlas);
    field.addBuiltIn(level, (id) => records.get(id), (name) => (name === "coinEffect" ? { def, texture: "square.png" } : null), () => quad, without);
    return field.emitterCount;
  };
  assert.equal(count(), 2, "both coins sparkle");
  assert.equal(count(coinsWithoutSparkle(level, ownedCoins(level, (coin) => coin === 1))), 0, "coin 1 of each is owned");
  assert.equal(count(new Set([at])), 1, "only the secret coin is owned");
});

const OBJECTS = `${builtPath("assets")}/objects.json`;

test("the object table gives both coins the sparkle, 19 units under the coin", { skip: existsSync(OBJECTS) ? false : "run `npm run assets` first" }, () => {
  const file = JSON.parse(readFileSync(OBJECTS, "utf8")) as { objects: Record<string, ObjectRecord> };
  assert.deepEqual(file.objects["142"].pt, { e: "coinEffect", pos: 2, k: 22, o: [0, -19] });
  assert.deepEqual(file.objects["1329"].pt, { e: "coinEffect", pos: 2, k: 31, s: [1, 1, 1, null], en: [0.5, 0.5, 0.5, null], o: [0, -19] });
});
