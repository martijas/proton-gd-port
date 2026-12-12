// The default death effect past its circle: the icon's fade, the explosion
// and the shatter (render/deathEffect.ts cites the game for every number).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  captureSize,
  DEATH_EXPLOSION_Z,
  DEATH_PIECES_Z,
  DeathEffects,
  deathScale,
  deathShakeOffset,
  iconFade,
  makePieces,
  pieceGrid,
  pieceSpeed,
  splitSizes,
  stepPieces,
  type DeathStart,
  type Piece,
} from "../src/render/deathEffect";
import { drawLayerRuns, type ZRuns } from "../src/render/batchNodes";
import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, UPLOAD_UNIT } from "../src/engine/gl/spriteBatch";
import { defFromPlist } from "../src/render/playerParticles";
import { xSpeedFor } from "../src/physics/constants";
import type { ParticleFile } from "../src/assets/miscTypes";

/** A fixed stream of rolls, repeated. */
function rolls(...values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}

/** A small deterministic generator. */
function seeded(seed = 7): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const particles = JSON.parse(readFileSync(new URL("../prebuilt/assets/particles.json", import.meta.url), "utf8")) as ParticleFile;
const quad = { u0: 0, v0: 0, du: 1, dv: 1, sheet: 3, rotated: 0 };
const explosion = { def: defFromPlist(particles.effects.explodeEffect), quad };
const fire = { def: defFromPlist(particles.effects.fireballEffect), quad };

function start(over: Partial<DeathStart> = {}): DeathStart {
  return {
    which: 1,
    x: 300,
    y: 15,
    size: 1,
    colour: { r: 0, g: 255, b: 119 },
    xVelocity: xSpeedFor(1),
    born: 2,
    explosion,
    fire,
    shatter: true,
    ...over,
  };
}

test("the death's size: 0.9 for a full-size player, 0.6 mini; the render texture 36 and 24", () => {
  assert.equal(deathScale(1), Math.fround(0.9));
  assert.equal(deathScale(0.6), Math.fround(0.6));
  assert.equal(captureSize(deathScale(1)), 36);
  assert.equal(captureSize(deathScale(0.6)), 24);
});

test("the icon fades to nothing over 0.05 s", () => {
  assert.equal(iconFade(0), 1);
  assert.equal(iconFade(-1), 1);
  assert.ok(Math.abs(iconFade(0.025) - 127 / 255) < 1e-9);
  assert.equal(iconFade(0.05), 0);
  assert.equal(iconFade(1), 0);
});

test("the pieces are thrown at the classic x speed times 0.9 times 0.8", () => {
  assert.ok(Math.abs(pieceSpeed(xSpeedFor(1)) - 3.739) < 0.001);
});

test("the grid: 2 to 4 each way, one column over 0.95, one row over 0.9", () => {
  // Rolls: sign, cols, sign, rows, then the last.
  assert.deepEqual(pieceGrid(rolls(0, 0, 0, 0, 0.5)), { cols: 2, rows: 2 });
  assert.deepEqual(pieceGrid(rolls(0, 0.99, 0, 0.5, 0.5)), { cols: 4, rows: 3 });
  assert.deepEqual(pieceGrid(rolls(0, 0.99, 0, 0.99, 0.96)), { cols: 1, rows: 4 });
  assert.deepEqual(pieceGrid(rolls(0, 0.99, 0, 0.99, 0.92)), { cols: 4, rows: 1 });
});

test("the widths: 0.55 to 1.45 of a cell, rounded, the last what is left", () => {
  assert.deepEqual(splitSizes(3, 36, rolls(0, 0)), [7, 7, 22]);
  assert.deepEqual(splitSizes(3, 36, rolls(0, 1)), [17, 17, 2]);
  assert.deepEqual(splitSizes(1, 24, rolls(0.3)), [24]);
  // Four wide columns leave the last one negative, as in the game.
  const wide = splitSizes(4, 36, rolls(0, 1));
  assert.deepEqual(wide, [13, 13, 13, -3]);
});

test("the pieces put the icon back together, with the game's rolls", () => {
  const pieces = makePieces({ cols: 2, rows: 2, size: 36, speed: 4 }, rolls(0.5), null);
  assert.equal(pieces.length, 4);
  // 0.5 of a roll: every width a cell, so a 2 × 2 grid of 18s.
  assert.deepEqual(
    pieces.map((p) => [p.x, p.y, p.rx, p.ry, p.w, p.h]),
    [
      [-9, -9, 0, 0, 18, 18],
      [-9, 9, 0, 18, 18, 18],
      [9, -9, 18, 0, 18, 18],
      [9, 9, 18, 18, 18, 18],
    ],
  );
  for (const p of pieces) {
    assert.equal(p.vy, 6);
    assert.equal(p.vx, 2);
    assert.equal(p.life, Math.fround(1.4));
    assert.equal(p.fade, 0.5);
    assert.equal(p.spin, 0);
  }
  // Every second one trails a fire.
  let made = 0;
  const withFire = makePieces({ cols: 3, rows: 2, size: 36, speed: 4 }, seeded(), () => {
    made++;
    return null;
  });
  assert.equal(withFire.length, 6);
  assert.equal(made, 3);
});

test("a piece falls, bounces on the floor without ever stopping, spins and fades", () => {
  const p: Piece = { x: 0, y: 0, rx: 0, ry: 0, w: 10, h: 18, vx: 3, vy: 6, life: 1.4, fade: 0.5, spin: 2, rotation: 0, opacity: 255, fire: null };
  const pieces = [p];
  const dt = 1 / 60;
  // k = 0.9: gravity 0.45 a step, friction 0.982.
  stepPieces(pieces, dt, -15);
  assert.ok(Math.abs(p.vy - 5.55) < 1e-5);
  assert.ok(Math.abs(p.vx - 3 * 0.982) < 1e-5);
  assert.ok(Math.abs(p.y - 5.55 * 0.9) < 1e-4);
  assert.ok(Math.abs(p.rotation - 1.8) < 1e-5);
  let lowest = Infinity;
  let bounced = false;
  for (let i = 0; i < 70; i++) {
    const vy = p.vy;
    stepPieces(pieces, dt, -15);
    lowest = Math.min(lowest, p.y);
    if (vy < 0 && p.vy > 0) {
      bounced = true;
      assert.ok(p.vy >= 1.5);
    }
  }
  assert.ok(bounced);
  // It rests on the floor by half its smaller side.
  assert.ok(lowest >= -15 + 5 - 1e-6);
  // At 1.4 − 71/60 ≈ 0.22 s left it is fading.
  assert.ok(p.opacity < 255 && p.opacity > 0);
  for (let i = 0; i < 20; i++) stepPieces(pieces, dt, -15);
  assert.equal(pieces.length, 0, "gone once its 1.4 s are up");
});

test("the death shake goes to a corner", () => {
  assert.deepEqual(deathShakeOffset(rolls(0.9, 0.9)), [1, 1]);
  assert.deepEqual(deathShakeOffset(rolls(0.1, 0.1)), [-1, -1]);
});

test("a death: the explosion at z 100, then the pieces with their trails at z 101", () => {
  const deaths = new DeathEffects(seeded(3));
  deaths.start(start());
  assert.equal(deaths.iconOpacity(1, 2), 1);
  assert.equal(deaths.iconOpacity(2, 2), 0, "the other player is just gone");
  assert.equal(deaths.iconOpacity(1, 2.05), 0);
  assert.deepEqual(deaths.wantsCapture(), { which: 1, size: 36 });
  // Before the capture only the explosion draws.
  let n = deaths.build(2 + 1 / 60);
  assert.ok(n > 0 && n <= 100);
  assert.equal(deaths.runs, 1);
  assert.equal(deaths.runZ[0], DEATH_EXPLOSION_Z);
  // In the player's colour 1, added.
  const bytes = new Uint8Array(deaths.data.buffer);
  assert.equal(bytes[46], BLEND.ADD_PARTICLE);
  deaths.captured();
  assert.equal(deaths.wantsCapture(), null);
  n = deaths.build(2 + 2 / 60);
  assert.equal(deaths.runs, 2);
  assert.equal(deaths.runZ[1], DEATH_PIECES_Z);
  const pieces = deaths.pieces.length;
  assert.ok(pieces >= 2 && pieces <= 16);
  // The last instance is a piece on the render texture, covering.
  const last = (n - 1) * INSTANCE_BYTES;
  assert.equal(bytes[last + 44], UPLOAD_UNIT);
  assert.equal(bytes[last + 46], BLEND.NORMAL);
  // Its texture is the right way up: its top samples the higher row.
  const f = (n - 1) * INSTANCE_FLOATS;
  assert.ok(deaths.data[f + 9] < 0);
  // Both runs are drawn in T1, among its batches.
  const order: string[] = [];
  const none: ZRuns = {
    runZ: new Int16Array(0),
    runStart: new Int32Array(0),
    runCount: new Int32Array(0),
    layerRunFirst: new Int32Array(9),
    layerRuns: new Int32Array(9),
  };
  drawLayerRuns(none, null, 5, (buffer, count, start) => order.push(`${buffer}:${start}+${count}`), undefined, null, null, deaths);
  assert.deepEqual(order, [`4:0+${n}`]);
  // All of it is gone after 1.4 s, and the death with it.
  assert.ok(deaths.build(2 + 1.5) === 0);
  assert.equal(deaths.active, false);
});

test("no particles: no explosion and no trails, the pieces still", () => {
  const deaths = new DeathEffects(seeded(5));
  deaths.start(start({ explosion: null, fire: null }));
  deaths.captured();
  const n = deaths.build(2.1);
  assert.equal(n, deaths.pieces.length);
  assert.equal(deaths.runs, 1);
  assert.equal(deaths.runZ[0], DEATH_PIECES_Z);
});

test("a mini player's pieces come from a 24-unit square; player 2's death is its own", () => {
  const deaths = new DeathEffects(seeded(9));
  deaths.start(start({ which: 2, size: 0.6 }));
  assert.deepEqual(deaths.wantsCapture(), { which: 2, size: 24 });
  assert.equal(deaths.iconOpacity(1, 2), 0);
  assert.equal(deaths.iconOpacity(2, 2), 1);
});

test("a render texture that cannot be had leaves the pieces out", () => {
  const deaths = new DeathEffects(seeded(11));
  deaths.start(start({ explosion: null }));
  deaths.abandonCapture();
  assert.equal(deaths.build(2.1), 0);
  assert.equal(deaths.active, false);
});

test("clear ends it", () => {
  const deaths = new DeathEffects(seeded(13));
  deaths.start(start());
  deaths.clear();
  assert.equal(deaths.active, false);
  assert.equal(deaths.build(2.1), 0);
  assert.equal(deaths.iconOpacity(1, 2), 0);
});
