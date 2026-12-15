// Hide MG, the Options trigger's key 195: the one thing that shows or hides
// the middleground. A reset does not show it again, a checkpoint does not
// rewind it, and a middleground that is built again comes back shown.
// [gdp PlayLayer::toggleMGVisibility :87583-87591 -> GJMGLayer::
//  toggleVisible02 :382733-382743; processOptionsTrigger :429829-429831;
//  resetLevelVariables :463035-463036; PlayLayer::loadFromCheckpoint
//  :105587; GJBaseGameLayer::syncBGTextures :430727-430735;
//  swapMiddleground :418904-418937; createMiddleground :418214-418236]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { middlegroundLayerId } from "../src/triggers/runtime";
import { makeSim } from "./helpers";
import { emptyLevel, makeHeader, type Placed } from "./levelKit";

const OPTIONS = 2899;
const MG_TRIGGER = 3031;

/** A level whose middleground is `mg` (kA25), with the plain floor and `extra`. */
function level(extra: Placed[], mg = 1) {
  const header = makeHeader();
  return emptyLevel(extra, { ...header, raw: { ...header.raw, kA25: String(mg) } });
}

const start = { start: { x: 15, y: 45, mode: "cube" as const } };
const hidden = (sim: Sim): boolean => sim.triggers.visual.options.hideMiddleground;

function stepTo(sim: Sim, x: number): void {
  for (let i = 0; i < 2000 && sim.state.x < x; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.x >= x && !sim.state.dead);
}

const HIDE: Placed = { id: OPTIONS, x: 100, y: 300, props: { 195: "1" } };
const SHOW: Placed = { id: OPTIONS, x: 250, y: 300, props: { 195: "-1" } };

test("the Options trigger hides the middleground and shows it again", () => {
  const sim = makeSim(level([HIDE, SHOW]), undefined, start);
  assert.equal(hidden(sim), false);
  stepTo(sim, 130);
  assert.equal(hidden(sim), true);
  stepTo(sim, 280);
  assert.equal(hidden(sim), false);
});

test("the next attempt starts with it as the last one left it", () => {
  const lvl = level([HIDE]);
  const first = makeSim(lvl, undefined, start);
  stepTo(first, 130);
  const carry = first.triggers.middlegroundCarry();
  assert.deepEqual(carry, { hidden: true, id: 1 });
  const second = makeSim(lvl, undefined, { ...start, middleground: carry });
  assert.equal(hidden(second), true, "still hidden from the first tick");
  // Without the carry — another visit — it is shown, as a new layer is.
  assert.equal(hidden(makeSim(lvl, undefined, start)), false);
  // A trigger of the new attempt still shows it.
  const shown = makeSim(level([{ ...SHOW, x: 100 }]), undefined, { ...start, middleground: carry });
  stepTo(shown, 130);
  assert.equal(hidden(shown), false);
});

test("a practice respawn does not rewind it", () => {
  const sim = makeSim(level([HIDE]), undefined, start);
  stepTo(sim, 50);
  const checkpoint = sim.snapshot();
  stepTo(sim, 130);
  assert.equal(hidden(sim), true);
  sim.respawnFrom(checkpoint);
  assert.equal(hidden(sim), true, "the checkpoint was laid while it was shown");
  // And the other way: laid while hidden, shown since.
  const back = makeSim(level([HIDE, SHOW]), undefined, start);
  stepTo(back, 130);
  const laid = back.snapshot();
  stepTo(back, 280);
  back.respawnFrom(laid);
  assert.equal(hidden(back), false);
});

test("a plain restore is still the state it saved", () => {
  const sim = makeSim(level([HIDE]), undefined, start);
  const before = sim.snapshot();
  stepTo(sim, 130);
  sim.restore(before);
  assert.equal(hidden(sim), false);
});

test("a middleground that is built again comes back shown", () => {
  // An MG trigger to another id builds a new layer.
  const swapped = makeSim(level([HIDE, { id: MG_TRIGGER, x: 250, y: 300, props: { 533: "2" } }]), undefined, start);
  stepTo(swapped, 130);
  assert.equal(hidden(swapped), true);
  stepTo(swapped, 280);
  assert.equal(swapped.triggers.visual.middleground, 2);
  assert.equal(hidden(swapped), false);
  // To the id already shown, nothing is built and it stays hidden.
  const same = makeSim(level([HIDE, { id: MG_TRIGGER, x: 250, y: 300, props: { 533: "1" } }]), undefined, start);
  stepTo(same, 280);
  assert.equal(hidden(same), true);
  // An id past 3 over the third is the third again: nothing is built.
  // [gdp GameManager::loadMiddlegroundAsync :111782-111794]
  const past = makeSim(level([HIDE, { id: MG_TRIGGER, x: 250, y: 300, props: { 533: "5" } }], 3), undefined, start);
  stepTo(past, 280);
  assert.equal(past.triggers.visual.middleground, 5);
  assert.equal(hidden(past), true);
  // A reset whose level starts on another middleground than the one the
  // last attempt left builds it again too.
  const next = makeSim(level([HIDE]), undefined, { ...start, middleground: { hidden: true, id: 2 } });
  assert.equal(hidden(next), false);
});

test("the layer is built for ids 1 to 3", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9, -1].map(middlegroundLayerId), [0, 1, 2, 3, 3, 3, 0]);
});
