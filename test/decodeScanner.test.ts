// parseLevel reads the level string in place (indexOf over `;` and `,`)
// rather than splitting it. It must give exactly what the split-based reader
// it replaced gave, which is kept here as the reference: the official levels,
// the Tower floors, every level under test/levels, and the odd keys and
// segments levels can carry.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { decodeLevelString, parseHeader, parseHsv, parseLevel, parseObject } from "../src/level/decode";
import type { Level, LevelObject } from "../src/level/types";
import { LEVELS_DIR } from "../tools/paths";

/** The official levels, then the Tower floors (as decode.test.ts lists them). */
const OFFICIAL_LEVEL_IDS = [...Array.from({ length: 22 }, (_, i) => i + 1), 3001, 5001, 5002, 5003, 5004];
const TEST_LEVELS = new URL("./levels/", import.meta.url);

// ---------------------------------------------------------------------------
// The split-based reader, as it was.
// ---------------------------------------------------------------------------

function ccInt(v: string | undefined): number {
  return v === undefined ? 0 : parseInt(v, 10) || 0;
}

const LEGACY_OBJECT_COLORS: readonly number[] = [1005, 1006, 1, 2, 1007, 3, 4, 1003];

function referenceObject(segment: string, index: number): LevelObject | null {
  const parts = segment.split(",");
  if (parts.length < 4) return null;
  const props: Record<number, string> = {};
  let settings: Record<string, string> | null = null;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const k = Number(parts[i]);
    if (Number.isFinite(k)) props[k] = parts[i + 1];
    else (settings ??= {})[parts[i]] = parts[i + 1];
  }
  const read = Number(props[1]);
  if (!Number.isFinite(read)) return null;
  const id = read >= 1964 && read <= 2011 ? 1964 : read;
  const scaleKey = (k: number): number => (props[k] !== undefined ? Number.parseFloat(props[k]) || 0 : 0);
  const keyX = scaleKey(128);
  const keyY = scaleKey(129);
  const both = keyX === 0 && keyY === 0 ? scaleKey(32) : 0;
  const scaleX = keyX !== 0 ? keyX : both !== 0 ? both : 1;
  const scaleY = keyY !== 0 ? keyY : both !== 0 ? both : 1;
  const groups: number[] = [];
  if (props[57]) {
    const pieces = props[57].split(".");
    for (let k = 0; k < pieces.length && k < 10; k++) {
      const n = (ccInt(pieces[k]) << 16) >> 16;
      if (n >= 1 && n <= 9999) groups.push(n);
    }
  }
  const opt = (k: number): number | null => (props[k] !== undefined ? Number(props[k]) : null);
  const legacy = ccInt(props[19]);
  const channel = (k: number): number | null => {
    if (legacy !== 0 || props[k] === undefined) return null;
    const c = ccInt(props[k]);
    return c > 1100 ? 1101 : c > 0 ? c : null;
  };
  return {
    index,
    id,
    x: Number(props[2]) || 0,
    y: Number(props[3]) || 0,
    rotation: Number(props[6]) || 0,
    flipX: props[4] === "1",
    flipY: props[5] === "1",
    scaleX,
    scaleY,
    groups,
    zLayer: opt(24),
    zOrder: opt(25),
    baseColor: channel(21),
    detailColor: channel(22),
    legacyColor: LEGACY_OBJECT_COLORS[legacy - 1] ?? null,
    baseHsv: props[41] === "1" ? parseHsv(props[43]) : null,
    detailHsv: props[42] === "1" ? parseHsv(props[44]) : null,
    editorLayer: opt(20),
    props,
    settings,
  };
}

function referenceLevel(plain: string): Level {
  const segments = plain.split(";");
  const header = parseHeader(segments[0] ?? "");
  const objects: LevelObject[] = [];
  let maxX = 0;
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    const o = referenceObject(seg, objects.length);
    if (!o) continue;
    objects.push(o);
    if (o.x > maxX) maxX = o.x;
  }
  return { header, objects, lengthUnits: maxX + 30 * 12 };
}

/** Deep-equal, and with props and settings keys in the same order. */
function assertSameLevel(actual: Level, expected: Level, label: string): void {
  assert.equal(actual.objects.length, expected.objects.length, `${label}: object count`);
  assert.ok(isDeepStrictEqual(actual, expected), `${label}: levels differ`);
  for (let i = 0; i < expected.objects.length; i++) {
    const a = actual.objects[i];
    const e = expected.objects[i];
    if (!isDeepStrictEqual(Object.keys(a.props), Object.keys(e.props))) {
      assert.fail(`${label}: object ${i} props key order`);
    }
    if (!isDeepStrictEqual(a.settings && Object.keys(a.settings), e.settings && Object.keys(e.settings))) {
      assert.fail(`${label}: object ${i} settings key order`);
    }
  }
}

// ---------------------------------------------------------------------------

test("the official levels and the Tower floors read as the split-based reader read them", async () => {
  for (const id of OFFICIAL_LEVEL_IDS) {
    const plain = await decodeLevelString(readFileSync(`${LEVELS_DIR}/${id}.txt`, "latin1"));
    assertSameLevel(parseLevel(plain), referenceLevel(plain), `level ${id}`);
  }
});

test("every level under test/levels reads as the split-based reader read it", async () => {
  const files = readdirSync(TEST_LEVELS).filter((f) => f.endsWith(".txt"));
  assert.ok(files.length > 0);
  for (const f of files) {
    const plain = await decodeLevelString(readFileSync(new URL(f, TEST_LEVELS), "latin1"));
    assertSameLevel(parseLevel(plain), referenceLevel(plain), f);
  }
});

const EDGE_SEGMENTS: [string, string][] = [
  ["a plain object", "1,1,2,3"],
  ["fewer than four parts", "1,1,2"],
  ["just four parts", "1,1,2,"],
  ["an odd trailing key", "1,1,2,3,7"],
  ["an odd trailing key that is not a number", "1,1,2,3,kA2"],
  ["an empty key", ",a,1,1,2,3"],
  ["an empty value", "1,1,,5,2,3,6,"],
  ["only empty parts", ",,,"],
  ["a leading zero", "01,1,2,3"],
  ["a decimal key", "1.5,x,1,1,2,3"],
  ["a negative zero key", "-0,9,1,1,2,3"],
  ["an exponent key", "1e1,4,1,1,2,3"],
  ["a hex key", "0x10,1,1,1,2,3"],
  ["a key with a leading space", " 1,7,2,3"],
  ["a key with a trailing space", "1 ,7,2,3"],
  ["Infinity", "Infinity,1,1,1,2,3"],
  ["a settings key", "kA2,1,1,8,2,3,3,4,kA19,5"],
  ["duplicate keys", "1,1,2,3,1,2,kA2,1,kA2,3"],
  ["a negative key", "-5,a,1,1,2,3"],
  ["a 9-digit key", "123456789,1,1,1,2,3"],
  ["a 10-digit key", "1234567890,1,1,1,2,3"],
  ["a key past 2^32", "99999999999,1,1,1,2,3"],
  ["a 9-digit key of zeros", "000000000,z,1,1,2,3"],
  ["no id", "2,3,3,4"],
  ["an id that is not a number", "1,a,2,3"],
  ["groups, scale, colours and shifts", "1,1,2,15,3,15,57,3.0.70000.12,128,2,32,3,21,5,22,1200,41,1,43,1a1a1a0a0,20,7"],
];

test("odd keys and segments read as the split-based reader read them", () => {
  for (const [label, segment] of EDGE_SEGMENTS) {
    assert.ok(isDeepStrictEqual(parseObject(segment, 3), referenceObject(segment, 3)), `${label}: ${segment}`);
    for (const plain of [`kA13,0;${segment};`, `kA13,0;${segment}`, `;;${segment};;1,1,2,3`, segment]) {
      assertSameLevel(parseLevel(plain), referenceLevel(plain), `${label}: ${JSON.stringify(plain)}`);
    }
  }
  for (const plain of ["", ";", ";;;", "kA13,0", "kA13,0;", "kA13,0;1,1,2,3;1,1,2,3;;1,2"]) {
    assertSameLevel(parseLevel(plain), referenceLevel(plain), JSON.stringify(plain));
  }
});
