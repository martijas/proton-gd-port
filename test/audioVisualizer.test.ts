// The Audio Visualizer option: the engine's metering of the music and sound
// effect buses, the two meters it feeds, and turning it on and off.
// [gdp GJBaseGameLayer::updateAudioVisualizer :434204-434245;
//  toggleAudioVisualizer :434264-434310; FMODLevelVisualizer
//  :506238-506465; sub_2F3C28 :63858-63900]

import { test } from "node:test";
import assert from "node:assert/strict";
import { BusMeter, LevelTap, busLevel, peakOf } from "../src/audio/levelMeter";
import { AudioVisualizer, visualizerRects, visualizerScreenRects } from "../src/render/levelVisualizer";

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);

test("a bus's level is the mean of its two sides' peaks, back from its volume", () => {
  assert.equal(busLevel([0.4, 0.6], 1), 0.5);
  assert.equal(busLevel([0.3], 1), 0.3, "mono: channel 0");
  near(busLevel([0.2, 0.2], 0.5), 0.4, "divided by the volume");
  assert.equal(busLevel([0, 0], 0), 0, "a muted bus reads 0");
  assert.equal(peakOf(new Float32Array([0.1, -0.7, 0.3])), Math.fround(0.7));
});

test("the meter jumps to a new peak, then eases while under the falling peak", () => {
  const m = new BusMeter();
  m.update(0.8, 1);
  assert.deepEqual([m.peak, m.peakTime, m.smoothed], [0.8, 1, 0.8]);
  // A tenth of a second later the peak has fallen 0.05: 0.5 is under it.
  m.update(0.5, 1.1);
  near(m.smoothed, 0.5 * 0.1 + 0.8 * 0.9, "eased");
  assert.equal(m.peak, 0.8, "the peak held");
  // A second later the peak has fallen 0.5, to 0.3: 0.5 is over it.
  m.update(0.5, 2.1);
  assert.deepEqual([m.peak, m.peakTime, m.smoothed], [0.5, 2.1, 0.5]);
  near(m.peakAge(2.4), 0.3, "age");
});

test("the meter: black bar, three faint bands, lit bands to the level, peak line fading over half a second", () => {
  const rects = visualizerRects(0.7, 0.9, 0.1);
  assert.deepEqual(rects[0], { x: -5, y: -50, w: 10, h: 100, r: 0, g: 0, b: 0, a: 1 });
  // Faint copies.
  const faint = [
    [-48, 0.6 * 96, 255],
    [-48 + 0.6 * 96, 0.25 * 96, 255],
    [-48 + 0.85 * 96, 0.15 * 96, 0],
  ];
  rects.slice(1, 4).forEach((r, i) => {
    near(r.y, faint[i][0], `band ${i} y`);
    near(r.h, faint[i][1], `band ${i} h`);
    assert.deepEqual([r.x, r.w, r.g, r.a], [-3, 6, faint[i][2], 100 / 255]);
  });
  // Lit: green in full, yellow up to 0.7, no red.
  const lit = rects.slice(4, -1);
  assert.equal(lit.length, 2);
  near(lit[0].h, 0.6 * 96, "green full");
  near(lit[1].h, (0.7 - 0.6) * 96, "yellow to the level");
  assert.deepEqual([lit[1].r, lit[1].g, lit[1].b], [255, 255, 0]);
  // The peak line: red over 0.85, at 0.9 * 96 - 48, opacity (0.5 - 0.1) * 255 as a byte.
  const line = rects[rects.length - 1];
  assert.deepEqual([line.x, line.w, line.h, line.r, line.g, line.b], [-3, 6, 1, 255, 0, 0]);
  near(line.y, 0.9 * 96 - 48, "line y");
  assert.equal(line.a, 102 / 255);
  // No peak, no line; an old peak's line is clear.
  assert.equal(visualizerRects(0, 0, 0).length, 4);
  assert.equal(visualizerRects(0.1, 0.5, 2).at(-1)!.a, 0);
  assert.equal(visualizerRects(0.1, 0.5, 0).at(-1)!.g, 255, "green under 0.6");
});

test("the two meters stand at x 20 and 35, half way up the screen", () => {
  const off = { level: 0, peak: 0, age: 0 };
  const rects = visualizerScreenRects(320, off, off);
  assert.equal(rects.length, 8);
  assert.deepEqual([rects[0].x + 5, rects[0].y + 50], [20, 160]);
  assert.deepEqual([rects[4].x + 5, rects[4].y + 50], [35, 160]);
});

test("toggling sets the engine's tap every time, the meters only when it changed", () => {
  const calls: boolean[] = [];
  const v = new AudioVisualizer({ setOn: (on) => calls.push(on) });
  assert.equal(v.toggle(false), false);
  assert.equal(v.toggle(true), true);
  assert.equal(v.shown, true);
  assert.equal(v.toggle(true), false);
  assert.equal(v.toggle(false), true);
  assert.deepEqual(calls, [false, true, true, false]);
});

/** A stand-in for the Web Audio graph: each analyser reads a fixed level. */
function fakeEngine(levels: { music: number; sfx: number }) {
  let connected = 0;
  const node = () => ({
    connect: () => void connected++,
    disconnect: () => void connected--,
    gain: { value: 1 },
    channelCount: 2,
    channelCountMode: "max",
    channelInterpretation: "speakers",
  });
  let analysers = 0;
  const ctx = {
    destination: node(),
    createGain: () => node(),
    createChannelSplitter: () => node(),
    createAnalyser: () => {
      const which = analysers++ < 2 ? "music" : "sfx";
      return { ...node(), fftSize: 0, getFloatTimeDomainData: (b: Float32Array) => b.fill(levels[which]) };
    },
  };
  return { engine: { ctx, musicBus: node(), sfxBus: node() } as never, connected: () => connected };
}

test("the tap meters only while on, music and sound effects apart", () => {
  const levels = { music: 0.5, sfx: 0.25 };
  const { engine, connected } = fakeEngine(levels);
  const tap = new LevelTap(engine);
  tap.update(1 / 60);
  assert.equal(tap.music.peak, 0, "off: nothing metered");
  tap.setOn(true);
  assert.ok(connected() > 0);
  tap.update(1 / 60);
  assert.equal(tap.music.smoothed, 0.5);
  assert.equal(tap.sfx.smoothed, 0.25);
  near(tap.time, 2 / 60, "the engine clock runs on or off");
  tap.setOn(false);
  levels.music = 0.9;
  tap.update(1 / 60);
  assert.equal(tap.music.peak, 0.5, "off again: held where it was");
});
