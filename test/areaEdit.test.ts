// Edit Area: a change with no duration is written at once and leaves a tween
// already running on that field alone; a timed one takes that tween's place.
// [gdp EnterEffectInstance::animateValue :717228-717392]

import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyLevel, stepN } from "./levelKit";
import { makeSim } from "./helpers";
import { NO_INPUT } from "../src/physics/types";

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-4, `${msg ?? ""} got ${a}, want ${b}`);

/**
 * An Area Fade (or Tint) at the start, in group 9, on a block that is its own
 * centre, and Edit Area triggers on group 9 further along. The opacity at the
 * centre is the area's key 286 itself.
 */
function editLevel(areaId: number, areaProps: Record<number, string>, edits: { x: number; id: number; props: Record<number, string> }[]) {
  const level = emptyLevel([
    { id: areaId, x: 0, y: 300, props: { 51: "7", 71: "7", 222: "100", ...areaProps } },
    { id: 1, x: 300, y: 900 },
    ...edits.map((e) => ({ id: e.id, x: e.x, y: 300, props: { 51: "9", ...e.props } })),
  ]);
  const area = level.objects.findIndex((o) => o.id === areaId);
  level.objects[area].groups = [9];
  const block = area + 1;
  level.objects[block].groups = [7];
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: 45 } });
  const runTo = (x: number) => {
    for (let i = 0; i < 2000 && sim.state.x <= x; i++) stepN(sim, NO_INPUT, 1);
    assert.ok(sim.state.x > x, "the player got there");
  };
  const frame = (dt: number) => {
    sim.triggers.updateVisuals(dt);
    return sim.triggers.areaVisualOf(block);
  };
  return { sim, runTo, frame };
}

test("an instant Edit Area leaves a timed edit of the same field running", () => {
  // [gdp animateValue :717261-717265: setValue and return, before the erase]
  const { runTo, frame } = editLevel(3009, { 286: "0", 275: "1" }, [
    { x: 60, id: 3014, props: { 286: "1", 10: "1" } },
    { x: 120, id: 3014, props: { 286: "0.5" } },
  ]);
  runTo(70);
  near(frame(0.25)?.opacity ?? -1, 0.25, "a quarter of the way");
  runTo(130);
  // The running tween writes over the instant value on its next step...
  near(frame(0.25)?.opacity ?? -1, 0.5, "half way, by the first edit");
  near(frame(0.25)?.opacity ?? -1, 0.75, "still the first edit");
  // ...and ends where it was going.
  near(frame(0.5)?.opacity ?? -1, 1, "the first edit's end");
  near(frame(0.25)?.opacity ?? -1, 1, "and it stays");
});

test("an instant Edit Area on its own is there on the next frame", () => {
  const { runTo, frame } = editLevel(3009, { 286: "0", 275: "1" }, [{ x: 60, id: 3014, props: { 286: "0.5" } }]);
  runTo(70);
  near(frame(0)?.opacity ?? -1, 0.5);
});

test("a timed Edit Area in the same step as an instant one starts from the instant value", () => {
  // [gdp loadTransitions passes the stored field as `from`, which setValue has just written]
  const { runTo, frame } = editLevel(3009, { 286: "0", 275: "1" }, [
    { x: 60, id: 3014, props: { 286: "0.5" } },
    { x: 60, id: 3014, props: { 286: "1", 10: "1" } },
  ]);
  runTo(70);
  near(frame(0.5)?.opacity ?? -1, 0.75, "half way from 0.5 to 1");
  near(frame(0.5)?.opacity ?? -1, 1);
});

test("a timed Edit Area takes the place of the one running on that field", () => {
  // [gdp animateValue :717266-717391]
  const { runTo, frame } = editLevel(3009, { 286: "0", 275: "1" }, [
    { x: 60, id: 3014, props: { 286: "1", 10: "1" } },
    { x: 120, id: 3014, props: { 286: "0", 10: "1" } },
  ]);
  runTo(70);
  near(frame(0.5)?.opacity ?? -1, 0.5);
  runTo(130);
  near(frame(0.5)?.opacity ?? -1, 0.25, "half way back from 0.5");
  near(frame(0.5)?.opacity ?? -1, 0);
});

test("an Edit Area with HSV on moves an Area Tint's hue, saturation and brightness only", () => {
  // [gdp loadTransitions :717745-717773; setValue :717026-717034]
  const { runTo, frame } = editLevel(3010, { 260: "1", 265: "1", 278: "1", 49: "10a1a1a0a0" }, [
    { x: 60, id: 3015, props: { 278: "1", 49: "50a0.5a0a1a1", 10: "1" } },
    { x: 120, id: 3015, props: { 278: "1" } },
  ]);
  runTo(50);
  assert.deepEqual(frame(0)?.tints[0]?.hsv, { h: 10, s: 1, v: 1, sChecked: false, vChecked: false });
  runTo(70);
  const half = frame(0.5)?.tints[0]?.hsv;
  near(half?.h ?? -1, 30);
  near(half?.s ?? -1, 0.75);
  near(half?.v ?? -1, 0.5);
  assert.equal(half?.sChecked, false, "the ticks stay as the area was made");
  assert.equal(half?.vChecked, false);
  assert.deepEqual(frame(0.5)?.tints[0]?.hsv, { h: 50, s: 0.5, v: 0, sChecked: false, vChecked: false });
  // No key 49: hue 0, saturation 1, brightness 1, at once.
  runTo(130);
  assert.deepEqual(frame(0)?.tints[0]?.hsv, { h: 0, s: 1, v: 1, sChecked: false, vChecked: false });
});

test("an Edit Area with HSV on does not turn a channel tint into an HSV one", () => {
  const { runTo, frame } = editLevel(3010, { 260: "1", 265: "1" }, [{ x: 60, id: 3015, props: { 278: "1", 49: "50a0.5a0a1a1" } }]);
  runTo(70);
  assert.equal(frame(0)?.tints[0]?.hsv, null);
});

test("a checkpoint keeps the HSV an Area Tint had when it was taken", () => {
  const { sim, runTo, frame } = editLevel(3010, { 260: "1", 265: "1", 278: "1", 49: "10a1a1a0a0" }, [
    { x: 60, id: 3015, props: { 278: "1", 49: "50a1a1a0a0" } },
  ]);
  runTo(50);
  frame(0);
  const saved = sim.triggers.capture();
  runTo(70);
  assert.equal(frame(0)?.tints[0]?.hsv?.h, 50);
  sim.triggers.restore(saved);
  assert.equal(frame(0)?.tints[0]?.hsv?.h, 10);
});

test("an area fired again drops the Edit Area tweens running on it", () => {
  // [gdp addAreaEffect :467783 reloads the same trigger's instance;
  //  loadValuesFromObject :717871-717890 empties the tween map and reloads the HSV]
  const level = emptyLevel([
    { id: 3009, x: 0, y: 300, props: { 51: "7", 71: "7", 222: "100", 286: "0", 275: "1", 62: "1", 87: "1" } },
    { id: 1, x: 300, y: 900 },
    { id: 1268, x: 30, y: 300, props: { 51: "9" } },
    { id: 3014, x: 60, y: 300, props: { 51: "9", 286: "1", 10: "1" } },
    { id: 1268, x: 120, y: 300, props: { 51: "9" } },
  ]);
  const area = level.objects.findIndex((o) => o.id === 3009);
  const block = level.objects.findIndex((o) => o.id === 1);
  level.objects[area].groups = [9];
  level.objects[block].groups = [7];
  const sim = makeSim(level, undefined, { visuals: true, start: { x: 15, y: 45 } });
  const runTo = (x: number) => {
    for (let i = 0; i < 2000 && sim.state.x <= x; i++) stepN(sim, NO_INPUT, 1);
  };
  const frame = (dt: number) => {
    sim.triggers.updateVisuals(dt);
    return sim.triggers.areaVisualOf(block);
  };
  runTo(70);
  near(frame(0.25)?.opacity ?? -1, 0.25, "the edit is running");
  runTo(130);
  near(frame(0.25)?.opacity ?? -1, 0, "back to the area's own value");
  near(frame(1)?.opacity ?? -1, 0, "and the edit does not come back");
});
