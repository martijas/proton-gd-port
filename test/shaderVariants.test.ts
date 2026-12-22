// The screen-effect shader's variants: the game's shader with the effects that
// are off cut out. They must draw what the full shader draws, so a variant may
// differ from it only in conditions that are false for its uniforms anyway.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { ShaderLayerFile } from "../src/assets/miscTypes";
import {
  ALL_EFFECTS,
  bandUniforms,
  EFFECT_GROUPS,
  effectMask,
  newBandUniforms,
  toGlsl300,
  variantsSupported,
  variantSource,
  type BandScene,
} from "../src/render/post";
import { createShaderState, TWEEN, type ShaderState } from "../src/triggers/shaderState";
import { builtPath } from "./helpers";

const SHADER_ASSET = builtPath("assets/shaderlayer.json");
const NO_SHADER = existsSync(SHADER_ASSET) ? false : "run `npm run assets` first";

function fragment(): string {
  return (JSON.parse(readFileSync(SHADER_ASSET, "utf8")) as ShaderLayerFile).fragment;
}

function bit(name: string): number {
  const i = EFFECT_GROUPS.findIndex((g) => g.name === name);
  assert.ok(i >= 0, name);
  return 1 << i;
}

test("every effect's condition is in the game's shader as often as expected", { skip: NO_SHADER }, () => {
  const source = fragment();
  for (const g of EFFECT_GROUPS) {
    assert.equal(source.split(`(${g.cond})`).length - 1, g.count, g.name);
  }
  assert.equal(variantsSupported(source), true);
});

test("a variant differs from the full shader only in the conditions it drops", { skip: NO_SHADER }, () => {
  const source = fragment();
  const lines = source.split("\n");
  const masks = [0, bit("hue"), bit("grayscale") | bit("hue"), bit("glitch"), bit("radial blur") | bit("lens"), ALL_EFFECTS ^ bit("split"), ALL_EFFECTS];
  for (const mask of masks) {
    const out = variantSource(source, mask);
    assert.ok(out !== null);
    assert.match(out, /void main\(\)/);
    assert.ok(toGlsl300(out).startsWith("#version 300 es\n"));
    const outLines = out.split("\n");
    assert.equal(outLines.length, lines.length, `mask ${mask}: same lines`);
    const dropped = EFFECT_GROUPS.filter((_, i) => !(mask & (1 << i)));
    let changed = 0;
    for (let n = 0; n < lines.length; n++) {
      if (outLines[n] === lines[n]) continue;
      changed++;
      // Put back each dropped condition in turn; one of them gives the line back.
      const back = dropped.some((g) => outLines[n].split("(false)").join(`(${g.cond})`) === lines[n]);
      assert.ok(back, `mask ${mask}, line ${n + 1}: ${outLines[n].trim()}`);
    }
    assert.equal(changed, dropped.reduce((sum, g) => sum + g.count, 0), `mask ${mask}: one line per dropped test`);
    for (const g of EFFECT_GROUPS) {
      const kept = (mask & (1 << EFFECT_GROUPS.indexOf(g))) !== 0;
      assert.equal(out.includes(`(${g.cond})`), kept, `mask ${mask}: ${g.name}`);
    }
  }
  assert.equal(variantSource(source, ALL_EFFECTS), source);
});

test("a shader that differs in any condition is never cut", { skip: NO_SHADER }, () => {
  const source = fragment();
  // One of the glitch's two tests gone.
  const once = source.replace("(_glitchTop > 0.0)", "(_glitchTop >= 0.0)");
  assert.equal(variantsSupported(once), false);
  assert.equal(variantSource(once, 0), null);
  // A condition tested a second time.
  const twice = source.replace("void main()", "bool x() { return (_sepiaValue > 0.0); }\nvoid main()");
  assert.equal(variantsSupported(twice), false);
  assert.equal(variantsSupported(""), false);
});

function scene(): BandScene {
  return { width: 1920, height: 1080, zoom: 1, angle: 0, colourOf: () => ({ r: 0, g: 0, b: 255 }), targetOnScreen: () => false };
}

function maskOf(st: ShaderState): number {
  return effectMask(bandUniforms(st, scene()));
}

test("the mask has a bit exactly for the effects the uniforms turn on", () => {
  // No effect: the hue's cosine is 1, so the shader runs its (identity) rotation.
  const off = createShaderState();
  assert.equal(maskOf(off), bit("hue"));
  const cases: [string, (st: ShaderState) => void][] = [
    ["chromatic", (st) => (st.v[TWEEN.CHROMATIC_X] = 2)],
    ["radial blur", (st) => (st.v[TWEEN.RADIAL] = 2)],
    ["motion blur", (st) => (st.v[TWEEN.MOTION_Y] = 2)],
    ["bulge", (st) => (st.v[TWEEN.BULGE] = 1)],
    ["pinch", (st) => (st.v[TWEEN.PINCH_X] = 1)],
    ["split", (st) => (st.v[TWEEN.SPLIT_COLS] = 1)],
    ["glitch", (st) => (st.v[TWEEN.GLITCH] = 1)],
    ["grayscale", (st) => (st.v[TWEEN.GRAYSCALE] = 0.5)],
    ["sepia", (st) => (st.v[TWEEN.SEPIA] = 0.5)],
    ["invert", (st) => (st.v[TWEEN.INVERT] = 0.5)],
    ["edit colour", (st) => (st.v[TWEEN.CC_G] = 0.5)],
    ["lens", (st) => (st.v[TWEEN.LENS_STRENGTH] = 0.5)],
    ["chromatic glitch", (st) => { st.s.cgOn = true; st.v[TWEEN.CG_STRENGTH] = 1; }],
    ["shock wave", (st) => { st.s.shockWaveStart = 1; st.s.shockWavePhase = 0.5; st.v[TWEEN.SW_STRENGTH] = 1; }],
    ["shock line", (st) => { st.s.shockLineStart = 1; st.s.shockLinePhase = 0.5; st.v[TWEEN.SL_STRENGTH] = 1; }],
  ];
  for (const [name, turnOn] of cases) {
    const st = createShaderState();
    turnOn(st);
    assert.equal(maskOf(st), bit("hue") | bit(name), name);
  }
  // A shock wave that has not started to run yet is still skipped by the shader.
  const still = createShaderState();
  still.s.shockWaveStart = 1;
  still.v[TWEEN.SW_STRENGTH] = 1;
  assert.equal(maskOf(still), bit("hue"));
  // A quarter turn of hue: cos is (all but) 0 in the game's degrees, yet not
  // exactly, so the rotation still runs.
  const hue = createShaderState();
  hue.v[TWEEN.HUE] = 90;
  assert.equal(maskOf(hue) & bit("hue"), bit("hue"));
});

test("an unset or unreadable value keeps its effect's branch", () => {
  const u = newBandUniforms();
  u.grayscale = NaN;
  u.shockWaveTime = NaN;
  u.radialBlurValue = NaN;
  u.colmod = NaN;
  const mask = effectMask(u);
  for (const name of ["grayscale", "shock wave", "radial blur", "split"]) assert.ok(mask & bit(name), name);
  assert.equal(EFFECT_GROUPS.length, 16);
  assert.equal(ALL_EFFECTS, 0xffff);
});
