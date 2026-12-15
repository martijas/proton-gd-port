// Practice's checkpoint button and key only ask for a checkpoint. It is laid
// after the frame's steps, where the player then is; a player dead by then
// gets none; a pause holds it. And the list keeps 50: the 51st drops the
// oldest.
// [gdp UILayer::onCheck :83630-83645; PlayLayer::queueCheckpoint
//  :91862-91866; postUpdate :105306-105310; markCheckpoint :105250-105266;
//  storeCheckpoint :93925-93937; removeCheckpoint :93850-93861]

import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_START_HOLD, Game } from "../src/game/game";
import { ResumeHold } from "../src/game/resumeHold";
import { Camera } from "../src/render/camera";
import { Mods } from "../src/mods";
import { defaultSave } from "../src/save/schema";
import { loadObjectTable } from "./helpers";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { buildLevel } from "./levelKit";

/** A Game with only what restart, respawn, tick and the checkpoints touch. */
function stubGame() {
  const stack = { ticks: true };
  const game = Object.assign(Object.create(Game.prototype) as object, {
    run: {
      id: 1,
      name: "Level",
      // No blocks: the player runs on the ground.
      level: buildLevel([]),
      practice: true,
      lastPercent: 0,
      attemptStartedAt: 0,
      jumps: 0,
      attemptLabel: { x: 0, y: 0 },
      attempt: 0,
    },
    save: { get: () => defaultSave() },
    objects: { table: loadObjectTable() },
    strings: { playerColour: () => ({ r: 255, g: 255, b: 255 }) },
    scene: {
      player: {},
      camera: new Camera(),
      refreshPlayerPages: () => undefined,
      useSim: () => undefined,
      resetInterpolation: () => undefined,
      playSpawnEffect: () => undefined,
      tick: () => undefined,
    },
    audio: { startAttempt: () => undefined, respawn: () => undefined },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    checkpoints: [],
    stack,
    resume: new ResumeHold(),
    input: { input: () => NO_INPUT, setPlayers: () => undefined, drop: () => undefined },
    loading: false,
  }) as unknown as Game;
  const raw = game as unknown as { tick(): void; endFrame(): void; layQueuedCheckpoint(): void };
  // The two frames a reset holds pass before each tick, so every tick here
  // is a step. [gdp GJBaseGameLayer::preResumeGame :430083-430087]
  const hidden = {
    tick: () => {
      raw.endFrame();
      raw.endFrame();
      raw.tick();
    },
    layQueuedCheckpoint: () => raw.layQueuedCheckpoint(),
  };
  game.restart();
  // Past the second the first attempt of a visit holds. [gdp PlayLayer::setupHasCompleted :106465-106474]
  for (let i = 0; i < FIRST_START_HOLD; i++) hidden.tick();
  return {
    game,
    stack,
    tick: () => hidden.tick(),
    /** The part of a drawn frame that comes after its steps. */
    frameEnd: () => hidden.layQueuedCheckpoint(),
  };
}

test("a checkpoint asked for is laid after the frame's steps", () => {
  const { game, tick, frameEnd } = stubGame();
  const sim = game.sim as Sim;
  for (let i = 0; i < 10; i++) tick();
  frameEnd();
  game.queueCheckpoint();
  assert.equal(game.checkpoints.length, 0, "the press lays nothing by itself");
  for (let i = 0; i < 4; i++) tick();
  assert.equal(game.checkpoints.length, 0);
  frameEnd();
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, 14, "where the player is after the steps");
  assert.equal(game.checkpoints[0].x, sim.state.x);
  frameEnd();
  assert.equal(game.checkpoints.length, 1, "one press, one checkpoint");
});

test("a player dead by the end of the frame gets no checkpoint, and the press is spent", () => {
  const { game, tick, frameEnd } = stubGame();
  const sim = game.sim as Sim;
  tick();
  game.queueCheckpoint();
  sim.state.dead = true;
  frameEnd();
  assert.equal(game.checkpoints.length, 0);
  sim.state.dead = false;
  frameEnd();
  assert.equal(game.checkpoints.length, 0, "it does not come back");
});

test("a pause holds the checkpoint until the level runs again", () => {
  const { game, stack, tick, frameEnd } = stubGame();
  tick();
  game.queueCheckpoint();
  stack.ticks = false;
  frameEnd();
  assert.equal(game.checkpoints.length, 0);
  stack.ticks = true;
  tick();
  frameEnd();
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, 2);
});

test("a restart and a respawn drop a checkpoint still asked for", () => {
  const { game, tick, frameEnd } = stubGame();
  tick();
  game.queueCheckpoint();
  game.restart();
  frameEnd();
  assert.equal(game.checkpoints.length, 0);

  tick();
  assert.equal(game.placeCheckpoint(), true);
  game.queueCheckpoint();
  game.respawn();
  frameEnd();
  assert.equal(game.checkpoints.length, 1, "only the one laid before");
});

test("outside practice the press asks for nothing", () => {
  const { game, tick, frameEnd } = stubGame();
  (game.run as { practice: boolean }).practice = false;
  tick();
  game.queueCheckpoint();
  (game.run as { practice: boolean }).practice = true;
  frameEnd();
  assert.equal(game.checkpoints.length, 0);
});

test("the 51st checkpoint drops the oldest", () => {
  const { game, tick } = stubGame();
  for (let i = 0; i < 50; i++) {
    tick();
    assert.equal(game.placeCheckpoint(), true);
  }
  assert.equal(game.checkpoints.length, 50);
  assert.equal(game.checkpoints[0].tick, 1);
  tick();
  game.placeCheckpoint();
  assert.equal(game.checkpoints.length, 50);
  assert.equal(game.checkpoints[0].tick, 2, "the first is forgotten");
  assert.equal(game.checkpoints[49].tick, 51);
});
