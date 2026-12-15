// Enter Stop (3023) takes custom enter effects off a channel.
// [gdp GJBaseGameLayer::stopCustomEnterEffect, gd-ida-decomp.cpp:467642-467729;
//  removeCustomEnterEffects :453356-453387; EffectGameObject::triggerObject
//  :314976-314977]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { ENTER } from "../src/render/enterEffects";
import { statusOf } from "../src/triggers/registry";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed, stepN } from "./levelKit";

const fade = (x: number, props: Record<number, string> = {}): Placed => ({ id: 3020, x, y: 100, props: { 344: "4", 222: "60", ...props } });
const stop = (x: number, props: Record<number, string> = {}): Placed => ({ id: 3023, x, y: 100, props: { 344: "4", ...props } });

function run(extra: Placed[], ticks = 200) {
  const sim = makeSim(emptyLevel(extra), undefined, { visuals: true, start: { x: 45, y: 45 } });
  stepN(sim, NO_INPUT, ticks);
  const t = sim.triggers;
  return {
    in: t.customEnters(4, true).map((e) => e.effectId),
    out: t.customEnters(4, false).map((e) => e.effectId),
    codeIn: t.visual.enter.in[4],
    codeOut: t.visual.enter.out[4],
    sim,
  };
}

test("with no effect id it clears both lists of its channel, which go back to the plain fade", () => {
  const before = run([fade(60, { 225: "1" }), fade(90, { 225: "2" })]);
  assert.deepEqual(before.in, [1, 2]);
  assert.equal(before.codeIn, ENTER.custom);
  const r = run([fade(60, { 225: "1" }), fade(90, { 225: "2" }), stop(300)]);
  assert.deepEqual([r.in, r.out], [[], []]);
  assert.deepEqual([r.codeIn, r.codeOut], [ENTER.fade, ENTER.fade]);
});

test("key 217 picks the side: 1 the coming-in list, 2 the going-out one", () => {
  const a = run([fade(60), stop(300, { 217: "1" })]);
  assert.deepEqual([a.in.length, a.out.length], [0, 1]);
  assert.deepEqual([a.codeIn, a.codeOut], [ENTER.fade, ENTER.custom]);
  const b = run([fade(60), stop(300, { 217: "2" })]);
  assert.deepEqual([b.in.length, b.out.length], [1, 0]);
  assert.deepEqual([b.codeIn, b.codeOut], [ENTER.custom, ENTER.fade]);
});

test("with an effect id it takes off that one effect, and the channel stays custom while others are left", () => {
  const r = run([fade(60, { 225: "1" }), fade(90, { 225: "2" }), stop(300, { 225: "1" })]);
  assert.deepEqual([r.in, r.out], [[2], [2]]);
  assert.deepEqual([r.codeIn, r.codeOut], [ENTER.custom, ENTER.custom]);
  const last = run([fade(60, { 225: "1" }), stop(300, { 225: "1" })]);
  assert.deepEqual(last.in, []);
  assert.equal(last.codeIn, ENTER.fade, "the last one gone: the plain fade");
});

test("an id no effect carries, another channel, or a channel with no custom effects changes nothing", () => {
  const miss = run([fade(60, { 225: "1" }), stop(300, { 225: "5" })]);
  assert.deepEqual(miss.in, [1]);
  assert.equal(miss.codeIn, ENTER.custom);
  const other = run([fade(60), stop(300, { 344: "6" })]);
  assert.equal(other.in.length, 1);
  assert.equal(other.sim.triggers.visual.enter.in[6], ENTER.fade);
  // Channel 4 set to "from the bottom" by an old enter trigger: not custom, so left alone.
  const plain = run([{ id: 23, x: 60, y: 100, props: { 344: "4" } }, stop(300)]);
  assert.equal(plain.codeIn, ENTER.fromBottom);
});

test("the snapshot taken before it still holds the effects", () => {
  const sim = makeSim(emptyLevel([fade(60), stop(300)]), undefined, { visuals: true, start: { x: 45, y: 45 } });
  stepN(sim, NO_INPUT, 60);
  const snap = sim.snapshot();
  stepN(sim, NO_INPUT, 140);
  assert.equal(sim.triggers.customEnters(4, true).length, 0);
  sim.restore(snap);
  assert.equal(sim.triggers.customEnters(4, true).length, 1);
  assert.equal(sim.triggers.visual.enter.in[4], ENTER.custom);
});

test("it is listed as built", () => {
  assert.equal(statusOf(3023).status, "done");
});
