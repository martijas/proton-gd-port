// A colour channel's live opacity, a copy channel's fade, and the groups'
// opacity fades, as GJEffectManager runs them once a frame.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { ColorTable, applyHsv, type ColorChange } from "../src/render/colors";
import { opacityByte } from "../src/render/scenery";
import type { ColorChannel } from "../src/level/types";
import { NO_INPUT } from "../src/physics/types";
import { builtPath, makeSim } from "./helpers";
import { emptyLevel, makeHeader, STANDING_Y } from "./levelKit";

const SKIP = existsSync(builtPath("assets/objects.json")) ? false : "run `npm run assets` first";

function channel(id: number, over: Partial<ColorChannel> = {}): [number, ColorChannel] {
  return [id, { id, r: 255, g: 255, b: 255, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false, playerColor: 0, ...over }];
}

function table(...channels: [number, ColorChannel][]): ColorTable {
  return ColorTable.resolve(makeHeader({ colors: new Map(channels) }));
}

function change(over: Partial<ColorChange>): ColorChange {
  return { channel: 2, r: 0, g: 0, b: 0, duration: 0, opacity: 1, blending: false, copyId: 0, copyHsv: null, copyOpacity: false, ...over };
}

const rgb = (c: { r: number; g: number; b: number }) => ({ r: c.r, g: c.g, b: c.b });
const frame = (t: ColorTable, dt: number) => {
  t.update(dt);
  t.process();
};
const HALF_TURN = { h: 180, s: 1, v: 1, sChecked: false, vChecked: false };

test("a copy colour with a fade time comes in from the old colour", () => {
  // [gdp GJEffectManager::calculateInheritedColor :474542-474566]
  const t = table(channel(1, { r: 0, g: 0, b: 255 }), channel(2, { r: 255, g: 0, b: 0 }));
  t.startFade(change({ copyId: 1, duration: 1 }));
  frame(t, 0.5);
  assert.deepEqual(rgb(t.get(2)), { r: 127, g: 0, b: 127 }, "half way");
  frame(t, 0.5);
  assert.deepEqual(rgb(t.get(2)), { r: 0, g: 0, b: 255 }, "there");
});

test("a copy channel's own opacity fades, and multiplies a copied one", () => {
  // [gdp calculateInheritedColor :474615-474617; ColorAction::step :472959-473017]
  const t = table(channel(1, { opacity: 0.5 }), channel(2), channel(3));
  t.startFade(change({ channel: 2, copyId: 1, duration: 1, opacity: 0.5 }));
  t.startFade(change({ channel: 3, copyId: 1, copyOpacity: true, opacity: 0.5 }));
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0.75, "its own, half way, the source's not copied");
  assert.equal(t.get(3).a, 0.25, "its own times the source's");
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0.5);
  assert.equal(t.get(3).a, 0.25);
});

test("a copied opacity fades in from the one the channel showed", () => {
  // The source term is (1 - t) * from + source * t, times the fade's own.
  // [gdp calculateInheritedColor :474566; updateColor :415951-415955]
  const t = table(channel(1, { opacity: 0 }), channel(2));
  t.startFade(change({ copyId: 1, copyOpacity: true, duration: 1, opacity: 1 }));
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0.5, "its own stays 1; the source's term is half way from 1 to 0");
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0);
  // The next fade starts from what the channel shows now, not its own value.
  t.startFade(change({ duration: 1, opacity: 1 }));
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0.5);
});

test("key 210 brings the copy's shift in over the fade", () => {
  // [gdp calculateInheritedColor :474573-474594; GameToolbox::getMultipliedHSV]
  const red = { r: 255, g: 0, b: 0 };
  const make = (animateHsv: boolean) => {
    const t = table(channel(1, red), channel(2, red));
    t.startFade(change({ ...red, copyId: 1, copyHsv: HALF_TURN, duration: 1, animateHsv }));
    return t;
  };
  const ramped = make(true);
  const plain = make(false);
  frame(ramped, 0.5);
  frame(plain, 0.5);
  assert.deepEqual(rgb(ramped.get(2)), applyHsv(red, { ...HALF_TURN, h: 90 }), "a quarter turn half way");
  assert.deepEqual(rgb(plain.get(2)), applyHsv(red, HALF_TURN), "the whole shift without the key");
  frame(ramped, 0.5);
  assert.deepEqual(rgb(ramped.get(2)), applyHsv(red, HALF_TURN));
});

test("a copy fade stopped part way holds there", () => {
  // Only the clock is looked at. [gdp calculateInheritedColor :474542-474545]
  const t = table(channel(1, { r: 0, g: 0, b: 255 }), channel(2, { r: 255, g: 0, b: 0 }));
  t.startFade(change({ copyId: 1, duration: 1, trigger: 7 }));
  frame(t, 0.5);
  t.controlFades((f) => f.trigger === 7, 0);
  frame(t, 2);
  assert.deepEqual(rgb(t.get(2)), { r: 127, g: 0, b: 127 });
});

test("a plain channel's opacity still fades and lands", () => {
  const t = table(channel(2));
  t.startFade(change({ duration: 1, opacity: 0 }));
  frame(t, 0.25);
  assert.equal(t.get(2).a, 0.75);
  t.startFade(change({ opacity: 0.5 }));
  assert.equal(t.get(2).a, 0.5, "an instant one at once");
  t.startFade(change({ duration: 1, opacity: 0 }));
  frame(t, 0.5);
  assert.equal(t.get(2).a, 0.25, "from the instant one's value");
});

test("the ground line's opacity is cut down to a byte, not rounded", () => {
  // [gdp GJBaseGameLayer::updateLevelColors :418747, :418774-418777]
  assert.equal(opacityByte(0.5), 127);
  assert.equal(opacityByte(1), 255);
  assert.equal(opacityByte(0), 0);
  assert.equal(opacityByte(0.999), 254);
});

// --- the groups' opacity -----------------------------------------------------

const ALPHA = 1007;
const DT = 1 / 240;
/** Units a tick at normal speed. */
const PER_TICK = 311.58 / 240;

function alphaSim(triggers: { x: number; to: number; duration: number; group?: number }[]) {
  const level = emptyLevel(triggers.map((t) => ({ id: ALPHA, x: t.x, y: 600, props: { 51: String(t.group ?? 5), 35: String(t.to), 10: String(t.duration) } })));
  return makeSim(level, undefined, { start: { x: 15, y: STANDING_Y, mode: "cube" } });
}

test("an Alpha fade steps once a frame with the frame's time, from the frame it starts in", { skip: SKIP }, () => {
  // [gdp GJEffectManager::updateOpacityEffects :481366-481388;
  //  OpacityEffectAction::step :472613-472635]
  const sim = alphaSim([{ x: 30, to: 0, duration: 1 }]);
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  assert.equal(sim.triggers.groupAlphaOf(5), 1, "the steps alone move nothing");
  sim.triggers.updateVisuals(0.25);
  assert.equal(sim.triggers.groupAlphaOf(5), 0.75, "the first frame counts in full");
  sim.triggers.updateVisuals(0.5);
  assert.equal(sim.triggers.groupAlphaOf(5), 0.25);
  sim.triggers.updateVisuals(0.5);
  assert.equal(sim.triggers.groupAlphaOf(5), 0);
  sim.triggers.updateVisuals(0.5);
  assert.equal(sim.triggers.groupAlphaOf(5), 0);
});

test("a second Alpha on a group takes the first one's place", { skip: SKIP }, () => {
  // To 0 over 2 s, then half a second on to 1 over 0.2 s: the group is at 1
  // from then on. [gdp GJEffectManager::runOpacityActionOnGroup :481500-481546]
  const second = 30 + Math.round(120 * PER_TICK);
  const sim = alphaSim([
    { x: 30, to: 0, duration: 2 },
    { x: second, to: 1, duration: 0.2 },
  ]);
  const seen: number[] = [];
  for (let i = 0; i < 720; i++) {
    sim.step(NO_INPUT);
    sim.triggers.updateVisuals(DT);
    seen.push(sim.triggers.groupAlphaOf(5));
  }
  const low = seen.indexOf(Math.min(...seen));
  assert.ok(seen[low] < 0.8 && seen[low] > 0.7, `about a quarter gone when the second starts: ${seen[low]}`);
  assert.ok(seen[low + 1] > seen[low], "and it rises from where the group was");
  const settled = low + Math.ceil(0.2 * 240) + 2;
  for (let i = settled; i < seen.length; i++) assert.equal(seen[i], 1, `tick ${i}`);
});

test("an instant Alpha during a fade holds", { skip: SKIP }, () => {
  const sim = alphaSim([
    { x: 30, to: 0, duration: 2 },
    { x: 30 + Math.round(120 * PER_TICK), to: 0.6, duration: 0 },
  ]);
  const seen: number[] = [];
  for (let i = 0; i < 600; i++) {
    sim.step(NO_INPUT);
    sim.triggers.updateVisuals(DT);
    seen.push(sim.triggers.groupAlphaOf(5));
  }
  const at = seen.findIndex((a) => Math.abs(a - 0.6) < 1e-6);
  assert.ok(at > 0, "the instant one lands");
  for (let i = at; i < seen.length; i++) assert.ok(Math.abs(seen[i] - 0.6) < 1e-6, `tick ${i}: ${seen[i]}`);
});

test("a colour trigger's key 210 reaches the copy's shift", { skip: SKIP }, () => {
  // [gdp EffectGameObject::customObjectSetup :299371-299373 (+1448)]
  const run = (key210: string) => {
    const header = makeHeader({ colors: new Map([channel(1, { r: 255, g: 0, b: 0 }), channel(2, { r: 255, g: 0, b: 0 })]) });
    const level = emptyLevel([{ id: 899, x: 30, y: 600, props: { 23: "2", 7: "255", 8: "0", 9: "0", 10: "1", 50: "1", 49: "180a1a1a0a0", 210: key210 } }], header);
    const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: STANDING_Y, mode: "cube" } });
    for (let i = 0; i < 60; i++) sim.step(NO_INPUT);
    sim.triggers.updateVisuals(0.5);
    return rgb(sim.triggers.colors.get(2));
  };
  assert.deepEqual(run("1"), applyHsv({ r: 255, g: 0, b: 0 }, { ...HALF_TURN, h: 90 }));
  assert.deepEqual(run("0"), applyHsv({ r: 255, g: 0, b: 0 }, HALF_TURN));
});
