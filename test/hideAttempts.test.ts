// The "Attempt N" label is hidden by the level's Options trigger (key 532),
// by Hide Attempts in practice mode (0134) while in practice, or by Hide
// Attempts (0135). The trigger's flag is the layer's: no reset clears it and
// no checkpoint holds it.
// [gdp PlayLayer::toggleHideAttempts :87699-87726 (+11643);
//  PlayLayer::updateAttempts :92488-92505; processOptionsTrigger
//  :429844-429846]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { attemptLabelHidden, defaultSettings, setGv } from "../src/save/schema";
import { makeSim } from "./helpers";
import { emptyLevel, type Placed } from "./levelKit";

const OPTIONS = 2899;
const HIDE: Placed = { id: OPTIONS, x: 100, y: 300, props: { 532: "1" } };
const SHOW: Placed = { id: OPTIONS, x: 250, y: 300, props: { 532: "-1" } };
const start = { start: { x: 15, y: 45, mode: "cube" as const } };
const hidden = (sim: Sim): boolean => sim.triggers.visual.options.hideAttempts;

function stepTo(sim: Sim, x: number): void {
  for (let i = 0; i < 2000 && sim.state.x < x; i++) sim.step(NO_INPUT);
  assert.ok(sim.state.x >= x && !sim.state.dead);
}

test("either Hide Attempts option hides the label, the practice one only in practice", () => {
  const s = defaultSettings();
  assert.equal(attemptLabelHidden(s, false, false), false);
  assert.equal(attemptLabelHidden(s, true, false), true, "the level's own flag");
  setGv(s, "0134", true);
  assert.equal(attemptLabelHidden(s, false, false), false, "0134 is for practice");
  assert.equal(attemptLabelHidden(s, false, true), true);
  setGv(s, "0134", false);
  setGv(s, "0135", true);
  assert.equal(attemptLabelHidden(s, false, false), true);
  assert.equal(attemptLabelHidden(s, false, true), true);
});

test("the next attempt starts with the label as the last one left it", () => {
  const lvl = emptyLevel([HIDE]);
  const first = makeSim(lvl, undefined, start);
  assert.equal(hidden(first), false);
  stepTo(first, 130);
  assert.equal(hidden(first), true);
  const carry = first.triggers.hideAttemptsCarry();
  const second = makeSim(lvl, undefined, { ...start, hideAttempts: carry });
  assert.equal(hidden(second), true, "hidden from the first tick");
  // Another visit starts shown.
  assert.equal(hidden(makeSim(lvl, undefined, start)), false);
  // A trigger of the new attempt still shows it.
  const shown = makeSim(emptyLevel([{ ...SHOW, x: 100 }]), undefined, { ...start, hideAttempts: carry });
  stepTo(shown, 130);
  assert.equal(hidden(shown), false);
});

test("a practice respawn does not rewind it", () => {
  const sim = makeSim(emptyLevel([HIDE]), undefined, start);
  stepTo(sim, 50);
  const checkpoint = sim.snapshot();
  stepTo(sim, 130);
  sim.respawnFrom(checkpoint);
  assert.equal(hidden(sim), true, "the checkpoint was laid while it showed");
  const back = makeSim(emptyLevel([HIDE, SHOW]), undefined, start);
  stepTo(back, 130);
  const laid = back.snapshot();
  stepTo(back, 280);
  back.respawnFrom(laid);
  assert.equal(hidden(back), false, "laid while hidden, shown since");
});

test("a plain restore is still the state it saved", () => {
  const sim = makeSim(emptyLevel([HIDE]), undefined, start);
  const before = sim.snapshot();
  stepTo(sim, 130);
  sim.restore(before);
  assert.equal(hidden(sim), false);
});
