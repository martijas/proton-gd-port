// Performance Mode's scene parts: the plain sky's colour, the background
// art's mean it is shaded by, and the sheet decode pool that bounds boot
// memory.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSheets, plainSky, SHEET_DECODES } from "../src/render/scene";
import { imageMean, MEAN_SIZE, pixelMean } from "../src/render/scenery";

test("decodeSheets keeps each sheet in its slot and at most three decodes in flight", async () => {
  const count = 11;
  let inFlight = 0;
  let most = 0;
  const released: number[] = [];
  const out = await decodeSheets(
    count,
    async (i) => {
      inFlight++;
      most = Math.max(most, inFlight);
      // Finish out of order: later sheets first in each wave.
      await new Promise((r) => setTimeout(r, (count - i) % 4));
      inFlight--;
      return { sheet: i };
    },
    (source, i) => {
      assert.equal(source.sheet, i);
      released.push(i);
      return `tex${i}`;
    },
  );
  assert.equal(SHEET_DECODES, 3);
  assert.equal(most, 3);
  assert.deepEqual(out, Array.from({ length: count }, (_, i) => `tex${i}`));
  assert.deepEqual([...released].sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i));
});

test("decodeSheets with fewer sheets than the pool decodes them all", async () => {
  const out = await decodeSheets(2, async (i) => i * 10, (s) => s + 1);
  assert.deepEqual(out, [1, 11]);
  assert.deepEqual(await decodeSheets(0, async () => 0, (s) => s), []);
});

test("a failed decode rejects the load and starts no more", async () => {
  const started: number[] = [];
  await assert.rejects(
    decodeSheets(
      10,
      async (i) => {
        started.push(i);
        if (i === 1) throw new Error("sheet 1 did not load");
        await new Promise((r) => setTimeout(r, 5));
        return i;
      },
      (s) => s,
    ),
    /sheet 1/,
  );
  // 0, 1 and 2 start together; 1 fails at once, and 3 is never asked for.
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started.sort((a, b) => a - b), [0, 1, 2]);
});

test("pixelMean averages straight sRGB values, weighted by alpha", () => {
  const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 0]);
  const m = pixelMean(px);
  assert.ok(m);
  assert.equal(m.r, 0.5);
  assert.equal(m.g, 0);
  assert.equal(m.b, 0.5);
  assert.equal(pixelMean(new Uint8ClampedArray([9, 9, 9, 0])), null);
  const grey = pixelMean(new Uint8ClampedArray(MEAN_SIZE * MEAN_SIZE * 4).fill(51));
  assert.ok(grey);
  assert.ok(Math.abs(grey.r - 0.2) < 1e-9);
});

test("imageMean is null with no canvas to draw into", () => {
  // Node has neither OffscreenCanvas nor a document.
  assert.equal(imageMean({} as CanvasImageSource), null);
});

test("the plain sky is the background channel shaded by the art's mean", () => {
  const sky = plainSky({ r: 255, g: 102, b: 0 }, { r: 0.5, g: 0.5, b: 1 });
  assert.equal(sky.r, 0.5);
  assert.ok(Math.abs(sky.g - 0.2) < 1e-9);
  assert.equal(sky.b, 0);
  // A white mean is the channel itself, as the clear colour was before.
  const plain = plainSky({ r: 51, g: 102, b: 204 }, { r: 1, g: 1, b: 1 });
  assert.deepEqual(plain, { r: 51 / 255, g: 102 / 255, b: 204 / 255 });
});
