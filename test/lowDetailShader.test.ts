// Performance Mode's screen effects: what lowDetailShader keeps of the
// trigger runtime's layer, and that it never writes to it.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cloneShaderState,
  createShaderState,
  lowDetailShader,
  SHADER_LAYER,
  shaderActive,
  TWEEN,
  type ShaderState,
} from "../src/triggers/shaderState";

/** A layer whose band runs from `min` to `max`. */
function layer(min: number = SHADER_LAYER.BG, max: number = SHADER_LAYER.MAX): ShaderState {
  const st = createShaderState();
  st.layerMin = min;
  st.layerMax = max;
  return st;
}

function same(a: ShaderState, b: ShaderState): void {
  assert.equal(a.layerMin, b.layerMin);
  assert.equal(a.layerMax, b.layerMax);
  assert.equal(a.noPlayerParticles, b.noPlayerParticles);
  assert.equal(a.time, b.time);
  assert.deepEqual(Array.from(a.v), Array.from(b.v));
  assert.deepEqual(a.s, b.s);
  assert.deepEqual([...a.tweens], [...b.tweens]);
}

test("the trigger runtime's layer is never written", () => {
  const st = layer();
  st.v[TWEEN.RADIAL] = 3;
  st.v[TWEEN.HUE] = 90;
  st.v[TWEEN.PIXELATE_X] = 4;
  st.v[TWEEN.CG_RGB] = 2;
  st.s.cgOn = true;
  st.s.shockWaveStart = 5;
  st.v[TWEEN.SW_STRENGTH] = 2;
  st.tweens.set(TWEEN.HUE, { from: 0, to: 90, duration: 1, elapsed: 0.5, easing: 0, rate: 2 });
  const before = cloneShaderState(st);
  const out = lowDetailShader(st);
  assert.notEqual(out, st);
  assert.notEqual(out.v, st.v);
  assert.notEqual(out.s, st.s);
  same(st, before);
  assert.equal(shaderActive(out), false);
  assert.equal(out.v[TWEEN.PIXELATE_X], 1);
});

test("a colour effect on part of the scene stays", () => {
  const st = layer(SHADER_LAYER.P, SHADER_LAYER.P);
  st.v[TWEEN.GRAYSCALE] = 0.8;
  st.v[TWEEN.INVERT] = 1;
  st.v[TWEEN.LENS_STRENGTH] = 0.5;
  st.v[TWEEN.BULGE] = 1;
  const out = lowDetailShader(st);
  assert.equal(shaderActive(out), true);
  assert.equal(out.v[TWEEN.GRAYSCALE], Math.fround(0.8));
  assert.equal(out.v[TWEEN.INVERT], 1);
  assert.equal(out.v[TWEEN.LENS_STRENGTH], 0.5);
  assert.equal(out.v[TWEEN.BULGE], 0, "the bulge goes even there");
  // Grayscale alone on a partial band needs no copy.
  const gray = layer(SHADER_LAYER.B2, SHADER_LAYER.T1);
  gray.v[TWEEN.GRAYSCALE] = 1;
  assert.equal(lowDetailShader(gray), gray);
  assert.equal(shaderActive(lowDetailShader(gray)), true);
});

test("a band that stops short of the background or the ground keeps its colour", () => {
  for (const [min, max] of [[SHADER_LAYER.MG, SHADER_LAYER.MAX], [SHADER_LAYER.BG, SHADER_LAYER.T4]]) {
    const st = layer(min, max);
    st.v[TWEEN.HUE] = 45;
    assert.equal(lowDetailShader(st), st, `${min}..${max}`);
  }
});

test("a hue over the whole level goes, and with it the shader", () => {
  for (const [min, max] of [[SHADER_LAYER.BG, SHADER_LAYER.G], [0, SHADER_LAYER.MAX]]) {
    const st = layer(min, max);
    st.v[TWEEN.HUE] = 120;
    assert.equal(shaderActive(st), true);
    const out = lowDetailShader(st);
    assert.equal(shaderActive(out), false, `${min}..${max}`);
    assert.equal(out.v[TWEEN.HUE], 0);
  }
  // Every colour effect and the lens circle, back to what is "off" for each.
  const st = layer();
  st.v[TWEEN.GRAYSCALE] = 1;
  st.v[TWEEN.SEPIA] = 1;
  st.v[TWEEN.INVERT] = 1;
  st.v[TWEEN.CC_R] = 0.5;
  st.v[TWEEN.CC_ADD_B] = 0.2;
  st.v[TWEEN.LENS_STRENGTH] = 1;
  const out = lowDetailShader(st);
  assert.equal(shaderActive(out), false);
  assert.equal(out.v[TWEEN.CC_R], 1);
  assert.equal(out.v[TWEEN.CC_ADD_B], 0);
});

test("a radial blur goes on any band, and so does every other distortion", () => {
  for (const [min, max] of [[SHADER_LAYER.BG, SHADER_LAYER.MAX], [SHADER_LAYER.P, SHADER_LAYER.P], [SHADER_LAYER.T1, SHADER_LAYER.T2]]) {
    const st = layer(min, max);
    st.v[TWEEN.RADIAL] = 5;
    assert.equal(shaderActive(lowDetailShader(st)), false, `${min}..${max}`);
  }
  const distortions: [number, number][] = [
    [TWEEN.CHROMATIC_X, 3], [TWEEN.CHROMATIC_Y, -2], [TWEEN.PIXELATE_Y, 8], [TWEEN.MOTION_X, 1], [TWEEN.MOTION_Y, -1],
    [TWEEN.BULGE, 1], [TWEEN.PINCH_X, 1], [TWEEN.PINCH_Y, -1], [TWEEN.SPLIT_ROWS, 2], [TWEEN.SPLIT_COLS, 1],
    [TWEEN.GLITCH, 1],
  ];
  for (const [id, value] of distortions) {
    const st = layer(SHADER_LAYER.P, SHADER_LAYER.P);
    st.v[id] = value;
    assert.equal(shaderActive(st), true, `slot ${id} turns the shader on`);
    assert.equal(shaderActive(lowDetailShader(st)), false, `slot ${id}`);
  }
  // The shock wave and line, which need their start as well as a strength.
  const st = layer(SHADER_LAYER.P, SHADER_LAYER.P);
  st.s.shockWaveStart = 1;
  st.v[TWEEN.SW_STRENGTH] = 1;
  st.s.shockLineStart = 1;
  st.v[TWEEN.SL_STRENGTH] = 1;
  assert.equal(shaderActive(lowDetailShader(st)), false);
  // The chromatic glitch.
  const cg = layer();
  cg.s.cgOn = true;
  cg.v[TWEEN.CG_STRENGTH] = 1;
  assert.equal(shaderActive(cg), true);
  assert.equal(shaderActive(lowDetailShader(cg)), false);
  assert.equal(cg.s.cgOn, true);
});

test("a layer with nothing to drop comes back as itself", () => {
  const st = layer();
  assert.equal(lowDetailShader(st), st);
  // Pixelate's reset value is 0, which is as off as 1.
  assert.equal(st.v[TWEEN.PIXELATE_X], 0);
  st.v[TWEEN.PIXELATE_X] = 1;
  assert.equal(lowDetailShader(st), st);
  // The values the effects only read when on do not count.
  st.v[TWEEN.LENS_SIZE] = 3;
  st.v[TWEEN.SW_SPEED] = 2;
  st.v[TWEEN.BLUR_FADE] = 0.5;
  st.s.shockWaveStart = 4;
  assert.equal(lowDetailShader(st), st);
});

test("the copy is reused and follows each new layer", () => {
  const a = layer();
  a.v[TWEEN.RADIAL] = 1;
  a.v[TWEEN.SEPIA] = 0.5;
  const outA = lowDetailShader(a);
  const b = layer(SHADER_LAYER.P, SHADER_LAYER.T1);
  b.v[TWEEN.RADIAL] = 1;
  b.v[TWEEN.SEPIA] = 0.5;
  b.time = 12345;
  b.noPlayerParticles = true;
  const outB = lowDetailShader(b);
  assert.equal(outA, outB, "one copy, reused");
  assert.equal(outB.layerMin, SHADER_LAYER.P);
  assert.equal(outB.layerMax, SHADER_LAYER.T1);
  assert.equal(outB.time, 12345);
  assert.equal(outB.noPlayerParticles, true);
  assert.equal(outB.v[TWEEN.SEPIA], 0.5, "kept on a partial band");
  assert.equal(outB.tweens.size, 0);
});
