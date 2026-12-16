// The Options trigger's lock on a player's controls (keys 165 and 199), and
// what giving them back does.
// [gdp PlayerObject::disablePlayerControls, gd-ida-decomp.cpp:159619-159634;
//  enablePlayerControls :160557-160579; pushButton :160435-160443;
//  releaseButton :159506-159512; switchedDirTo :159435-159443; handleButton
//  :463936-463998; loadUpToPosition :469509-469510]

import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { emptyLevel, makeHeader, simOn, stepN, STANDING_Y, type Placed } from "./levelKit";
import { makeSim } from "./helpers";

const OPTIONS = 2899;
const JUMP: PlayerInput = { jump: true, left: false, right: false };
const LEFT: PlayerInput = { jump: false, left: true, right: false };
const RIGHT: PlayerInput = { jump: false, left: false, right: true };
const BOTH: PlayerInput = { jump: false, left: true, right: true };

interface Controls {
  controlsOff: boolean;
  downJump: boolean;
  downDir: number;
  leftHeld: boolean;
  rightHeld: boolean;
}
const controls = (sim: Sim) => sim.state as unknown as Controls;

/** An Event trigger listening for `events`, and a Pickup in group 5 that counts them in item 1. */
function listener(events: string): Placed[] {
  return [
    { id: 3604, x: 0, y: 300, props: { 51: "5", 430: events } },
    { id: 1817, x: 0, y: 900, props: { 62: "1", 87: "1", 80: "1", 77: "1" } },
  ];
}

function level(extra: Placed[], platformer = false) {
  const l = emptyLevel([...listener("69.70.71.72.73.74"), ...extra], makeHeader({ platformer }));
  l.objects.find((o) => o.id === 1817)!.groups = [5];
  return l;
}

/** Steps with `input` until player 1 is past `x`. */
function runPast(sim: Sim, input: PlayerInput, x: number): void {
  for (let guard = 0; guard < 4000 && sim.state.x <= x; guard++) stepN(sim, input, 1);
  assert.ok(sim.state.x > x, `should get past ${x}`);
}

test("taking the controls away lets go of the button, and a press is then only noted", () => {
  const sim = simOn(level([{ id: OPTIONS, x: 200, y: 300, props: { 165: "1" } }]));
  runPast(sim, NO_INPUT, 230);
  assert.equal(controls(sim).controlsOff, true);
  const events = sim.triggers.itemCount(1);
  stepN(sim, JUMP, 40, (s) => assert.equal(s.state.y, STANDING_Y, "no jump while the controls are off"));
  assert.equal(sim.state.holding, false);
  assert.equal(controls(sim).downJump, true, "the press is noted");
  assert.equal(sim.triggers.itemCount(1), events, "and raises no Jump Push");
  stepN(sim, NO_INPUT, 1);
  assert.equal(controls(sim).downJump, false, "so is the release");
  assert.equal(sim.triggers.itemCount(1), events, "which raises no Jump Release");
});

test("a button held when the controls go is let go, and stays noted", () => {
  const sim = simOn(level([{ id: OPTIONS, x: 200, y: 300, props: { 165: "1" } }]), {}, "ship");
  runPast(sim, JUMP, 230);
  assert.equal(sim.state.holding, false, "the ship's button is up");
  assert.equal(controls(sim).downJump, true, "but the map still has it down");
});

test("giving the controls back presses the held jump on the spot, with no button event", () => {
  const sim = simOn(
    level([
      { id: OPTIONS, x: 200, y: 300, props: { 165: "1" } },
      { id: OPTIONS, x: 500, y: 300, props: { 165: "-1" } },
    ]),
  );
  runPast(sim, NO_INPUT, 260);
  const events = sim.triggers.itemCount(1);
  let jumpedAt = -1;
  for (let guard = 0; guard < 2000 && jumpedAt < 0; guard++) {
    stepN(sim, JUMP, 1);
    if (sim.state.y > STANDING_Y) jumpedAt = sim.state.x;
  }
  assert.ok(jumpedAt > 500 && jumpedAt < 510, `the jump comes as the trigger is passed, at ${jumpedAt}`);
  assert.equal(controls(sim).controlsOff, false);
  assert.equal(sim.state.holding, true);
  assert.equal(sim.triggers.itemCount(1), events, "no Jump Push: the press is not handleButton's");
});

test("giving the controls back to a player that has them presses a held jump again", () => {
  // A UFO hops once a press. Held across an Options trigger that writes -1,
  // it hops again there: pushButton arms the press afresh. [:160577-160579,
  //  :160446-160454]
  const hops = (extra: Placed[]) => {
    const sim = simOn(level(extra), { y: 300 }, "ufo");
    stepN(sim, NO_INPUT, 30);
    const from = sim.tick;
    runPast(sim, JUMP, 460);
    return sim.events.filter((e) => e.type === "jump" && e.tick > from).length;
  };
  assert.equal(hops([]), 1, "one hop for one press");
  assert.equal(hops([{ id: OPTIONS, x: 400, y: 600, props: { 165: "-1" } }]), 2, "and one more at the trigger");
});

test("only the direction pressed last comes back with the controls", () => {
  // Left, then right as well: the map keeps right alone. With the controls
  // back only right is held, so letting go of right stops the player where
  // two fresh presses would have left it walking left.
  // [gdp switchedDirTo :159439-159441; enablePlayerControls :160570-160575]
  const sim = makeSim(
    level(
      [{ id: OPTIONS, x: 100, y: 300, props: { 165: "1" } }],
      true,
    ),
    undefined,
    { start: { x: 15, y: STANDING_Y, mode: "cube" } },
  );
  // Walk right into the lock.
  for (let guard = 0; guard < 4000 && !controls(sim).controlsOff; guard++) stepN(sim, RIGHT, 1);
  assert.equal(controls(sim).controlsOff, true);
  assert.equal(controls(sim).rightHeld, false, "the lock lets go of right");
  assert.equal(controls(sim).downDir, 3, "which the map keeps");
  stepN(sim, NO_INPUT, 1);
  assert.equal(controls(sim).downDir, 0);
  stepN(sim, LEFT, 1);
  stepN(sim, BOTH, 1);
  assert.equal(controls(sim).downDir, 3, "right was pressed last");
  assert.equal(controls(sim).leftHeld, false);
  // The unlock, as a spawned trigger would give it.
  const events = sim.triggers.itemCount(1);
  sim.triggers.pendingPlayer.push({ kind: "controls", player: 1, off: false });
  stepN(sim, BOTH, 1);
  assert.equal(controls(sim).rightHeld, true);
  assert.equal(controls(sim).leftHeld, false, "left stays up though its key is down");
  assert.equal(sim.triggers.itemCount(1), events, "no Left or Right Push");
  stepN(sim, LEFT, 1);
  assert.equal(controls(sim).rightHeld, false);
  assert.equal(controls(sim).leftHeld, false, "letting go of right leaves nothing held");
});

test("a Player Control trigger's release is forgotten by the map even with the controls off", () => {
  // [gdp releaseButton :159506-159512: the map first, then the +2075 return]
  const sim = simOn(
    level([
      { id: OPTIONS, x: 200, y: 300, props: { 165: "1" } },
      { id: 1932, x: 300, y: 300, props: { 540: "1" } },
      { id: OPTIONS, x: 400, y: 300, props: { 165: "-1" } },
    ]),
  );
  runPast(sim, JUMP, 250);
  assert.equal(controls(sim).downJump, true);
  runPast(sim, JUMP, 330);
  assert.equal(controls(sim).downJump, false, "Stop Jump forgot it");
  runPast(sim, JUMP, 460);
  assert.equal(controls(sim).controlsOff, false);
  assert.equal(sim.state.holding, false, "so the unlock has nothing to press");
});

test("a start position's warm-up ends with the controls back", () => {
  // [gdp loadUpToPosition :469509-469510]
  const sim = makeSim(
    emptyLevel([
      { id: OPTIONS, x: 200, y: 300, props: { 165: "1" } },
      { id: 31, x: 600, y: 45, settings: {} },
    ]),
  );
  assert.ok(sim.state.x > 500, "the run starts at the start position");
  assert.equal(controls(sim).controlsOff, false);
  stepN(sim, NO_INPUT, 5);
  stepN(sim, JUMP, 3);
  assert.ok(sim.state.y > STANDING_Y, "and the player can jump");
});

test("the lock rides a snapshot and the state hash", () => {
  const sim = simOn(level([{ id: OPTIONS, x: 200, y: 300, props: { 165: "1" } }]));
  runPast(sim, NO_INPUT, 190);
  const before = sim.snapshot();
  runPast(sim, NO_INPUT, 230);
  const locked = sim.stateHash();
  const snap = sim.snapshot();
  sim.restore(before);
  assert.equal(controls(sim).controlsOff, false);
  sim.restore(snap);
  assert.equal(controls(sim).controlsOff, true);
  assert.equal(sim.stateHash(), locked);
  (sim.state as unknown as Controls).controlsOff = false;
  assert.notEqual(sim.stateHash(), locked, "the hash tells a locked player from a free one");
});
