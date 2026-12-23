// The backgrounds scenery.json marks `opaque` are drawn without blending
// (Scene.drawBackdrop), which is only the same picture if no pixel of the
// image is under full alpha. The asset build measures that with the canvas
// package (tools/assets/scenery.ts fullyOpaque); this reads the same files
// with a PNG reader of its own, so the flag rests on two decoders agreeing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import type { SceneryFile } from "../src/assets/miscTypes";
import { builtPath } from "./helpers";

const sceneryPath = builtPath("assets/scenery.json");
const SKIP = existsSync(sceneryPath) ? false : "run `npm run assets` first";

function readScenery(): SceneryFile {
  return JSON.parse(readFileSync(sceneryPath, "utf8")) as SceneryFile;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The Paeth predictor of the PNG specification. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The lowest alpha of any pixel of a PNG, 0..255 (a 16-bit alpha by its high
 * byte, rounded down). An image with no alpha channel, no transparent
 * palette entry and no transparent colour is 255 by the format, with nothing
 * decoded; any other has every scanline unfiltered and every pixel read.
 */
function minAlpha(png: Buffer): number {
  assert.deepEqual([...png.subarray(0, 8)], PNG_MAGIC, "not a PNG");
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const name = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8]!;
      type = body[9]!;
      assert.equal(body[12], 0, "an interlaced PNG is not read here");
    } else if (name === "tRNS") trns = Buffer.from(body);
    else if (name === "IDAT") idat.push(body);
    at += 12 + length;
  }
  assert.ok(width > 0 && height > 0, "no IHDR");
  // Grey or RGB: the only transparency is one colour a tRNS chunk names.
  // Which pixels have it is not looked into: with the chunk, not opaque.
  if (type === 0 || type === 2) return trns ? 0 : 255;
  // A palette's alphas are the tRNS entries; entries past its end are 255.
  if (type === 3 && (!trns || trns.every((a) => a === 255))) return 255;
  assert.ok(type === 3 || type === 4 || type === 6, `colour type ${type}`);
  const channels = type === 3 ? 1 : type === 4 ? 2 : 4;
  const bits = channels * depth;
  const bpp = Math.max(1, bits >> 3);
  const stride = Math.ceil((width * bits) / 8);
  const raw = inflateSync(Buffer.concat(idat));
  assert.equal(raw.length, (stride + 1) * height, "the image data is not one filter byte and one row per line");
  const prev = new Uint8Array(stride);
  const row = new Uint8Array(stride);
  let min = 255;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp]! : 0;
      const b = prev[x]!;
      const c = x >= bpp ? prev[x - bpp]! : 0;
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      assert.ok(filter <= 4, `filter ${filter}`);
      row[x] = (line[x]! + predicted) & 255;
    }
    if (type === 3) {
      for (let x = 0; x < width; x++) {
        const index = depth === 8 ? row[x]! : (row[(x * depth) >> 3]! >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        const alpha = trns && index < trns.length ? trns[index]! : 255;
        if (alpha < min) min = alpha;
      }
    } else {
      // The alpha is the last sample of each pixel; its first byte is the
      // high one of a 16-bit sample.
      const sample = depth >> 3;
      for (let x = 0; x < width; x++) {
        const at = x * bpp + (channels - 1) * sample;
        const alpha = sample === 2 && row[at] === 255 && row[at + 1] !== 255 ? 254 : row[at]!;
        if (alpha < min) min = alpha;
      }
    }
    prev.set(row);
  }
  return min;
}

/** A PNG chunk; the reader above does not check the CRC, so it is left zero. */
function chunk(name: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(name, 4, "latin1");
  return Buffer.concat([head, body, Buffer.alloc(4)]);
}

/** An 8-bit RGBA PNG of `width` × `height` from straight RGBA bytes, each row under `filter`. */
function rgbaPng(width: number, height: number, rgba: number[], filter: 0 | 1 | 2): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const value = rgba[y * stride + x]!;
      const left = x >= 4 ? rgba[y * stride + x - 4]! : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + x]! : 0;
      raw[y * (stride + 1) + 1 + x] = (value - (filter === 1 ? left : filter === 2 ? up : 0)) & 255;
    }
  }
  return Buffer.concat([Buffer.from(PNG_MAGIC), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("the PNG reader finds one pixel a single step under full alpha, under every filter it is given", () => {
  const opaque = [10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255];
  const holed = [...opaque];
  holed[11] = 254;
  for (const filter of [0, 1, 2] as const) {
    assert.equal(minAlpha(rgbaPng(2, 2, opaque, filter)), 255);
    assert.equal(minAlpha(rgbaPng(2, 2, holed, filter)), 254);
  }
});

test("the PNG reader sees through the shipped art that has holes", { skip: SKIP }, () => {
  // The middlegrounds are silhouettes on nothing: were the reader to call
  // one opaque, its word on the backgrounds would be worth nothing.
  const scenery = readScenery();
  const layers = Object.values(scenery.foregrounds).flatMap((f) => (f.detail ? [f.base, f.detail] : [f.base]));
  assert.ok(layers.length > 0);
  for (const layer of layers) {
    assert.ok(minAlpha(readFileSync(builtPath(`assets/${layer.image}`))) < 255, `${layer.image} reads as opaque`);
  }
});

test("a background is marked opaque exactly when no pixel of it is under full alpha", { skip: SKIP }, () => {
  const scenery = readScenery();
  const ids = Object.keys(scenery.backgrounds);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    const entry = scenery.backgrounds[Number(id)]!;
    const lowest = minAlpha(readFileSync(builtPath(`assets/${entry.image}`)));
    if (entry.opaque) assert.equal(lowest, 255, `${entry.image} is marked opaque and has a pixel at alpha ${lowest}`);
    // The other way only costs speed, but it means the asset build's measure
    // and this one disagree, or that scenery.json was written without it.
    else assert.ok(lowest < 255, `${entry.image} is opaque and not marked`);
  }
});

test("only backgrounds carry the mark: nothing reads it on a ground or a middleground", { skip: SKIP }, () => {
  const scenery = readScenery();
  for (const table of [scenery.grounds, scenery.foregrounds]) {
    for (const entry of Object.values(table)) {
      assert.equal(entry.base.opaque, undefined);
      assert.equal(entry.detail?.opaque, undefined);
    }
  }
});
