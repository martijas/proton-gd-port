// The jump button as a queue of commands: each source has its own latch,
// and the step runs every command it is given, whatever the button's state.
// [gdp UILayer::handleKeypress :85141-85161 (latch +458), :85059-85075
//  (latch +459); the touch :85690-85715, :85807-85823;
//  GJBaseGameLayer::queueButton :438352-438363; processQueuedButtons
//  :464029-464045; handleButton :463902-463975; PlayerObject::pushButton
//  :160436-160453]

import { test } from "node:test";
import assert from "node:assert/strict";
import { InputState } from "../src/engine/loop";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { emptyLevel, HOLD, settle, simOn } from "./levelKit";

function fresh(twoPlayer = false, flip = false): InputState {
  const input = new InputState();
  input.setPlayers(twoPlayer, flip);
  return input;
}

test("a second key of the same source is dropped, and either key going up releases", () => {
  const input = fresh();
  input.keyDown("Space");
  input.keyDown("KeyW");
  assert.deepEqual(input.input(1).buttons, [true], "W is dropped while Space holds the latch");
  input.input(2);
  input.keyUp("KeyW");
  const step = input.input(1);
  assert.deepEqual(step.buttons, [false], "W going up releases");
  assert.equal(step.jump, false, "though Space is still down");
  input.input(2);
  input.keyUp("Space");
  assert.deepEqual(input.input(1).buttons, [false], "and Space going up releases again");
});

test("the mouse is a source of its own: a click while Space is held is a second press", () => {
  const input = fresh();
  input.keyDown("Space");
  input.input(1);
  input.input(2);
  input.pointer(true);
  let step = input.input(1);
  assert.deepEqual(step.buttons, [true]);
  assert.equal(step.jump, true);
  input.input(2);
  input.pointer(false);
  step = input.input(1);
  assert.deepEqual(step.buttons, [false]);
  assert.equal(step.jump, false, "the button is up after the mouse lets go");
});

test("outside a 2-player level player 2's key queues its own commands for player 1", () => {
  const input = fresh();
  input.keyDown("Space");
  input.keyDown("ArrowUp");
  const one = input.input(1);
  const two = input.input(2);
  assert.deepEqual(one.buttons, [true, true]);
  assert.deepEqual(two.buttons, [true, true], "a dual's player 2 hears the same");
  input.keyUp("ArrowUp");
  assert.deepEqual(input.input(1).buttons, [false]);
});

test("in a 2-player level each player's keys reach only that player, flipped or not", () => {
  let input = fresh(true);
  input.keyDown("ArrowUp");
  assert.equal(input.input(1).buttons, undefined);
  assert.deepEqual(input.input(2).buttons, [true]);
  input = fresh(true, true);
  input.keyDown("ArrowUp");
  input.pointer(true);
  assert.deepEqual(input.input(1).buttons, [true]);
  assert.deepEqual(input.input(2).buttons, [true]);
});

test("every command since the last step is kept, in order", () => {
  const input = fresh();
  let presses = 0;
  input.onPress = () => presses++;
  input.keyDown("Space");
  input.keyUp("Space");
  input.pointer(true);
  input.pointer(false);
  input.keyDown("KeyW");
  const step = input.input(1);
  assert.deepEqual(step.buttons, [true, false, true, false, true]);
  assert.equal(step.jump, true);
  assert.equal(presses, 3, "one count for each press");
  assert.equal(input.input(1).buttons, undefined, "and a step with nothing new has no commands");
});

test("a menu opening lets go of everything, and a key up after it is not the game's", () => {
  const input = fresh();
  input.keyDown("Space");
  input.input(1);
  input.input(2);
  input.clear();
  assert.deepEqual(input.input(1).buttons, [false]);
  input.input(2);
  input.keyUp("Space");
  assert.equal(input.input(1).buttons, undefined);
});

// --- the step ---------------------------------------------------------------

const ORB_YELLOW = 36;

function press(...buttons: boolean[]): PlayerInput {
  return { jump: buttons[buttons.length - 1], left: false, right: false, buttons };
}

function orbs(sim: Sim): number {
  return sim.events.filter((e) => e.type === "orb").length;
}

/** A cube that jumps at x ≈ 200 and holds, towards an orb in the jump's path. */
function towardsOrb(extraPressAt: number | null): Sim {
  const sim = simOn(emptyLevel([{ id: ORB_YELLOW, x: 262, y: 95 }]));
  settle(sim);
  while (sim.state.x < 200) sim.step(NO_INPUT);
  sim.step(press(true));
  for (let i = 0; i < 120; i++) {
    sim.step(i === extraPressAt ? press(true) : HOLD);
  }
  return sim;
}

test("a press on a button that is already down is a press again: it takes the orb", () => {
  assert.equal(orbs(towardsOrb(null)), 0, "the hold that made the jump does not take the orb");
  assert.equal(orbs(towardsOrb(20)), 1, "a second press on the way does");
});

test("a recorded run's jump and tap still work without commands", () => {
  const sim = simOn(emptyLevel());
  settle(sim);
  sim.step({ jump: false, tap: true, left: false, right: false });
  assert.equal(sim.events.filter((e) => e.type === "jump").length, 1);
});

test("a press and a release in one step jump once and leave the button up", () => {
  const sim = simOn(emptyLevel());
  settle(sim);
  sim.step(press(true, false));
  assert.equal(sim.events.filter((e) => e.type === "jump").length, 1);
  for (let i = 0; i < 200; i++) sim.step(NO_INPUT);
  assert.equal(sim.events.filter((e) => e.type === "jump").length, 1, "no second jump on landing");
});

test("a release on a button that is up is run all the same", () => {
  const sim = simOn(emptyLevel());
  settle(sim);
  sim.step(press(false, false));
  assert.ok(!sim.state.dead);
  assert.equal(sim.events.filter((e) => e.type === "jump").length, 0);
});

test("only the touch that pressed releases", () => {
  // [gdp UILayer::ccTouchBegan :85690-85715; ccTouchEnded :85807-85823]
  const input = fresh();
  input.pointer(true, 1);
  input.pointer(true, 2);
  assert.deepEqual(input.input(1).buttons, [true], "a second finger is not a press");
  input.input(2);
  input.pointer(false, 2);
  const step = input.input(1);
  assert.equal(step.buttons, undefined, "nor is its lifting a release");
  assert.equal(step.jump, true);
  input.input(2);
  input.pointer(false, 1);
  assert.deepEqual(input.input(1).buttons, [false]);
});

test("what was pressed while no level stepped is dropped, and a button still down stays down", () => {
  // [gdp GJBaseGameLayer::resetLevelVariables :462980-462981;
  //  PlayLayer::resetLevel :106001-106004]
  const input = fresh();
  input.keyDown("Space");
  input.keyUp("Space");
  input.keyDown("Space");
  input.drop();
  const step = input.input(1);
  assert.equal(step.buttons, undefined);
  assert.equal(step.tap, undefined);
  assert.equal(step.jump, true, "the first step presses it, the sim's button being up");
});
