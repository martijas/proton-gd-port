// The slow-machine watch: when it finds a machine slow, from frame times alone.

import { test } from "node:test";
import assert from "node:assert/strict";
import { SlowWatch, softwareRenderer } from "../src/engine/slowWatch";

/** Feeds `seconds` of drawn frames `gapMs` apart from `from`; returns the ms into the feed at which the watch fired, or NaN. */
function feed(watch: SlowWatch, from: number, seconds: number, gapMs: number, playing = true): number {
  let fired = Number.NaN;
  for (let t = from; t <= from + seconds * 1000 + 1e-6; t += gapMs) {
    watch.frame(t, true, playing);
    if (watch.slow && Number.isNaN(fired)) fired = t - from;
  }
  return fired;
}

test("a steady 12 fps is found slow after 10 s", () => {
  const watch = new SlowWatch();
  const at = feed(watch, 5000, 20, 1000 / 12);
  assert.ok(at >= 10_000 && at <= 10_500, `fired at ${at} ms`);
  assert.equal(watch.slow, true);
});

test("just under 40 fps is slow, just over is not", () => {
  assert.ok(!Number.isNaN(feed(new SlowWatch(), 0, 30, 1000 / 38)));
  assert.ok(Number.isNaN(feed(new SlowWatch(), 0, 30, 1000 / 42)));
});

test("60 fps never is, nor 30 fps for less than 10 s", () => {
  const watch = new SlowWatch();
  assert.ok(Number.isNaN(feed(watch, 0, 300, 1000 / 60)));
  assert.equal(watch.slow, false);
  assert.ok(Number.isNaN(feed(new SlowWatch(), 0, 9.5, 1000 / 30)));
});

test("a watch made quicker fires sooner, and still not on a short slow spell", () => {
  // Three windows of at least four gaps: 6 s at 12 fps, and 6 s at 2 fps too (a window of 8 gaps would be 4 s).
  const at12 = feed(new SlowWatch(3, 4), 0, 20, 1000 / 12);
  assert.ok(at12 >= 6000 && at12 <= 6500, `fired at ${at12} ms`);
  const at2 = feed(new SlowWatch(3, 4), 0, 20, 500);
  assert.ok(at2 >= 6000 && at2 <= 8000, `fired at ${at2} ms`);
  assert.ok(Number.isNaN(feed(new SlowWatch(3, 4), 0, 5, 1000 / 12)));
  assert.ok(Number.isNaN(feed(new SlowWatch(3, 4), 0, 300, 1000 / 60)));
});

test("frames that skip their picture are not gaps of their own", () => {
  // 60 Hz frames with every other one not drawn: 30 pictures a second.
  const watch = new SlowWatch();
  for (let i = 0; i < 60 * 12; i++) watch.frame((i * 1000) / 60, i % 2 === 0, true);
  assert.equal(watch.slow, true);
  // …and none drawn at all says nothing.
  const blind = new SlowWatch();
  for (let i = 0; i < 60 * 30; i++) blind.frame((i * 1000) / 60, false, true);
  assert.equal(blind.slow, false);
});

test("the 10 s do not run across a pause", () => {
  const watch = new SlowWatch();
  let t = 0;
  // 8 s slow, a pause, 8 s slow, a pause, …: never 10 s of one go.
  for (let i = 0; i < 10; i++) {
    assert.ok(Number.isNaN(feed(watch, t, 8, 1000 / 12)));
    t += 8000;
    feed(watch, t, 1, 1000 / 12, false);
    t += 1000;
  }
  assert.equal(watch.slow, false);
  // …and a full 10 s after one is found.
  const at = feed(watch, t, 12, 1000 / 12);
  assert.ok(at >= 10_000 && at <= 10_500, `fired at ${at} ms`);
});

test("slow frames outside play are not counted", () => {
  const watch = new SlowWatch();
  assert.ok(Number.isNaN(feed(watch, 0, 60, 100, false)));
});

test("a stall is not a slow window", () => {
  // 60 fps with a 600 ms stall every 1.5 s: the mean with the stalls in
  // would be 23 fps.
  const watch = new SlowWatch();
  let t = 0;
  for (let i = 0; i < 30; i++) {
    feed(watch, t, 1.5, 1000 / 60);
    t += 1500 + 600;
  }
  assert.equal(watch.slow, false);
});

test("a fast stretch starts the count over", () => {
  const watch = new SlowWatch();
  let t = 0;
  for (let i = 0; i < 6; i++) {
    assert.ok(Number.isNaN(feed(watch, t, 7, 1000 / 12)), "7 s slow");
    t += 7000 + 1000 / 12;
    feed(watch, t, 3, 1000 / 60);
    t += 3000 + 1000 / 60;
  }
  assert.equal(watch.slow, false);
});

test("the finding stays until reset", () => {
  const watch = new SlowWatch();
  feed(watch, 0, 12, 1000 / 12);
  assert.equal(watch.slow, true);
  feed(watch, 12_100, 30, 1000 / 60);
  feed(watch, 43_000, 2, 1000 / 60, false);
  assert.equal(watch.slow, true);
  watch.reset();
  assert.equal(watch.slow, false);
  assert.ok(Number.isNaN(feed(watch, 50_000, 9, 1000 / 12)), "and the count starts from nothing");
});

test("software renderers are told from their names", () => {
  for (const name of [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "Google SwiftShader",
    "llvmpipe (LLVM 15.0.7, 256 bits)",
    "softpipe",
    "Mesa Software Rasterizer",
    "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
  ]) {
    assert.equal(softwareRenderer(name), true, name);
  }
  for (const name of [
    "ANGLE (Intel, Mesa Intel(R) UHD Graphics 600 (GLK 2), OpenGL ES 3.2)",
    "ANGLE (NVIDIA, NVIDIA GeForce RTX 5090 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "Apple M2",
    "Mali-G52",
    "",
  ]) {
    assert.equal(softwareRenderer(name), false, name);
  }
});
