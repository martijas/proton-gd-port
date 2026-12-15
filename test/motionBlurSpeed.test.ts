// The Motion Blur's follow: the blur on each axis is scaled by how fast its
// target moves, eased by key 191.
// [gdp GJBaseGameLayer::speedForShaderTarget, gd-ida-decomp.cpp:424376-424426;
//  updateShaderLayer :424662-424683; ShaderLayer::updateMotionBlurSpeedX/Y
//  :658670-658716; preMotionBlurShader :658586-658612; triggerMotionBlurX/Y
//  :661113-661183; the stamp of lastPosition, moveObjects :427729-427740]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT } from "../src/physics/types";
import { bandUniforms, motionBlurSpeed, updateMotionBlurSpeed, type BandScene } from "../src/render/post";
import { applyShaderTrigger, createShaderState, type ShaderState } from "../src/triggers/shaderState";
import { parseTrigger } from "../src/triggers/spec";
import { buildLevel, emptyLevel, simOn, stepN } from "./levelKit";

function fire(st: ShaderState, props: Record<number, string | number>): void {
  const raw: Record<number, string> = {};
  for (const [k, v] of Object.entries(props)) raw[Number(k)] = String(v);
  applyShaderTrigger(st, parseTrigger(buildLevel([{ id: 2915, x: 0, y: 0, props: raw }]).objects[0]));
}

function scene(over: Partial<BandScene> = {}): BandScene {
  return {
    width: 1920,
    height: 1080,
    zoom: 1,
    angle: 0,
    colourOf: () => ({ r: 255, g: 255, b: 255, blending: false }),
    targetOnScreen: () => false,
    ...over,
  };
}

test("the speed is the target's own, or eased toward it when key 191 is above 1", () => {
  assert.equal(motionBlurSpeed(5, 2, 0, 1), 2);
  assert.equal(motionBlurSpeed(5, 2, 1, 1), 2, "1 does not ease");
  assert.equal(motionBlurSpeed(4, 2, 4, 1), 3.5, "a quarter of the gap at 60 frames a second");
  assert.equal(motionBlurSpeed(4, 2, 4, 2), 3, "half of it at 30");
  assert.equal(motionBlurSpeed(4, 2, 4, 0), 3.5, "no time passed: the easing as it is");
});

test("Motion Blur keeps key 191 for the axis it sets", () => {
  const st = createShaderState();
  fire(st, { 188: 1, 180: 3, 138: 1, 191: 8 });
  assert.equal(st.s.motionTargetX, -1);
  assert.equal(st.s.motionEaseX, 8);
  assert.equal(st.s.motionEaseY, 0);
  fire(st, { 190: 1, 189: 3, 51: 7, 191: 2 });
  assert.equal(st.s.motionTargetY, 7);
  assert.equal(st.s.motionEaseY, 2);
  assert.equal(st.s.motionEaseX, 8, "the other axis keeps its own");
});

test("each axis reads its own target: across from the x target, up from the y target", () => {
  const st = createShaderState();
  fire(st, { 188: 1, 180: 3, 138: 1 });
  fire(st, { 190: 1, 189: 3, 51: 7 });
  const asked: number[] = [];
  const sc = scene({
    motionSpeed: [0, 0],
    targetSpeed: (target, out) => {
      asked.push(target);
      if (target === -1) (out[0] = 2.5), (out[1] = 100);
      else (out[0] = 100), (out[1] = -1.5);
    },
  });
  updateMotionBlurSpeed(st, sc, 1);
  assert.deepEqual(asked, [-1, 7]);
  assert.deepEqual(sc.motionSpeed, [2.5, -1.5]);
});

test("an axis with no target is not asked and reads 0, which the blur does not use", () => {
  const st = createShaderState();
  fire(st, { 188: 1, 180: 3 });
  const sc = scene({ motionSpeed: [9, 9], targetSpeed: () => assert.fail("no target to ask") });
  updateMotionBlurSpeed(st, sc, 1);
  assert.deepEqual(sc.motionSpeed, [0, 0]);
  const free = bandUniforms(st, sc).motionBlurValue[0];
  assert.ok(free !== 0);
  assert.equal(bandUniforms(st, scene({ motionSpeed: [7, 7] })).motionBlurValue[0], free, "1 whatever the speed");
});

test("the blur is its strength times the target's speed, and all but gone for a still target", () => {
  const st = createShaderState();
  fire(st, { 188: 1, 180: 3 });
  const free = bandUniforms(st, scene()).motionBlurValue[0];
  fire(st, { 188: 1, 180: 3, 138: 1 });
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < Math.abs(want) * 1e-5, `${what}: ${got} against ${want}`);
  near(bandUniforms(st, scene({ motionSpeed: [2, 0] })).motionBlurValue[0], free * 2, "twice as fast");
  near(bandUniforms(st, scene({ motionSpeed: [0, 0] })).motionBlurValue[0], free * 0.001, "still");
});

test("a group's speed is its main object's last move, kept after it stops, and nothing before it moves", () => {
  // A Move of 120 across over half a second on the one block of group 5.
  const level = emptyLevel([
    { id: 901, x: 150, y: 300, props: { 51: "5", 28: "120", 10: "0.5" } },
    { id: 2915, x: 0, y: 300, props: { 188: "1", 180: "3", 51: "5" } },
    { id: 2915, x: 0, y: 330, props: { 190: "1", 189: "3", 51: "6" } },
    { id: 1, x: 600, y: 600 },
    { id: 1, x: 700, y: 600 },
  ]);
  const n = level.objects.length;
  level.objects[n - 2].groups = [5];
  level.objects[n - 1].groups = [6];
  const sim = simOn(level);
  const out: [number, number] = [9, 9];
  stepN(sim, NO_INPUT, 5);
  sim.triggers.groupStepMove(5, out);
  assert.deepEqual(out, [0, 0], "not moved yet");
  let moving: number | null = null;
  let at = sim.triggers.objectPosition(n - 2)[0];
  for (let i = 0; i < 400; i++) {
    stepN(sim, NO_INPUT, 1);
    const x = sim.triggers.objectPosition(n - 2)[0];
    sim.triggers.groupStepMove(5, out);
    if (x !== at) {
      assert.ok(Math.abs(out[0] - (x - at)) < 1e-3, `a step's move: ${out[0]} against ${x - at}`);
      moving = x - at;
    } else if (moving !== null) {
      assert.ok(Math.abs(out[0] - moving) < 1e-3, `kept at rest: ${out[0]} against ${moving}`);
    }
    at = x;
  }
  assert.ok(moving !== null && moving > 0, "the block moved");
  assert.ok(Math.abs(at - 720) < 1e-3, `and stopped at 720: ${at}`);
  sim.triggers.groupStepMove(6, out);
  assert.deepEqual(out, [0, 0], "a group that never moved");
  sim.triggers.groupStepMove(99, out);
  assert.deepEqual(out, [0, 0], "a group with no main object");
});
