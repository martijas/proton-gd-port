// Practice's automatic checkpoints. A ground mode gets one when it lands off
// a jump, if there is none yet or the last is more than 500 steps old (100
// with Quick-Checkpoints). A flying mode takes one every 20th flying step
// under the same rule and keeps it only after flying that long again; a mode
// change, the checkpoint button and a death throw the waiting one away. A
// platformer's flying modes get theirs at once, always 500 apart. Dying
// within 0.1 s of one laid at once takes it back.
// [gdp PlayerObject::tryPlaceCheckpoint :150642-150747; updateCheckpointTest
//  :150764-150798; removePendingCheckpoint :150611-150625;
//  removePlacedCheckpoint :143366-143379 (from checkCollisions
//  :465005-465007); updateCheckpointMode :150591-150595; hitGround
//  :150192-150196]

import { test } from "node:test";
import assert from "node:assert/strict";
import { FIRST_START_HOLD, Game } from "../src/game/game";
import { ResumeHold } from "../src/game/resumeHold";
import { Camera } from "../src/render/camera";
import { Mods } from "../src/mods";
import { defaultSave, setGv } from "../src/save/schema";
import { loadObjectTable } from "./helpers";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import type { LevelHeader } from "../src/level/types";
import { buildLevel, HOLD, makeHeader, type Placed } from "./levelKit";

interface Setup {
  placed?: Placed[];
  header?: Partial<LevelHeader>;
  gv?: Record<string, boolean>;
}

/** A Game with only what restart, respawn, tick and the checkpoints touch. */
function stubGame(setup: Setup = {}) {
  const save = defaultSave();
  for (const [key, on] of Object.entries(setup.gv ?? {})) setGv(save.settings, key, on);
  const held = { input: NO_INPUT as PlayerInput };
  const game = Object.assign(Object.create(Game.prototype) as object, {
    run: {
      id: 1,
      name: "Level",
      // No floor blocks: the player runs on the ground. The far block only makes the level long.
      level: buildLevel([...(setup.placed ?? []), { id: 1, x: 9000, y: 915 }], makeHeader(setup.header)),
      practice: true,
      lastPercent: 0,
      attemptStartedAt: 0,
      jumps: 0,
      attemptLabel: { x: 0, y: 0 },
      attempt: 0,
    },
    save: { get: () => save },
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
    stack: { ticks: true },
    resume: new ResumeHold(),
    input: { input: (n: number) => (n === 1 ? held.input : NO_INPUT), setPlayers: () => undefined, drop: () => undefined },
    loading: false,
  }) as unknown as Game;
  const hidden = game as unknown as { tick(): void; endFrame(): void; layQueuedCheckpoint(): void; flightCheckpoint: unknown; run: { practice: boolean } };
  // The two frames a reset holds pass before each tick, so every tick here
  // is a step. [gdp GJBaseGameLayer::preResumeGame :430083-430087]
  const rawTick = hidden.tick;
  hidden.tick = () => {
    hidden.endFrame();
    hidden.endFrame();
    rawTick.call(game);
  };
  game.restart();
  // Past the second the first attempt of a visit holds. [gdp PlayLayer::setupHasCompleted :106465-106474]
  for (let i = 0; i < FIRST_START_HOLD; i++) hidden.tick();
  const sim = () => game.sim as Sim;
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) hidden.tick();
  };
  /** One jump: hold until off the ground, then run until landed. Returns the landing's step. */
  const jump = (): number => {
    held.input = HOLD;
    for (let i = 0; i < 20 && sim().state.onGround; i++) tick();
    held.input = NO_INPUT;
    assert.equal(sim().state.onGround, false, "the jump left the ground");
    for (let i = 0; i < 400 && !sim().state.onGround && !sim().state.dead; i++) tick();
    return sim().tick;
  };
  return { game, hidden, held, sim, tick, jump, frameEnd: () => hidden.layQueuedCheckpoint() };
}

test("running along the ground lays nothing; the landing after a jump does", () => {
  const { game, tick, jump } = stubGame();
  tick(4 * 240);
  assert.equal(game.checkpoints.length, 0, "no checkpoint for time spent on the ground");
  const landed = jump();
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, landed, "laid on the step it landed");
});

test("ground checkpoints are more than 500 steps apart", () => {
  const { game, tick, jump, sim } = stubGame();
  tick(30);
  const first = jump();
  assert.equal(game.checkpoints.length, 1);
  jump();
  assert.equal(game.checkpoints.length, 1, "too soon after the last one");
  // A landing exactly 500 steps on is still too soon: the gap is strict.
  const airtime = first - 30;
  tick(first + 500 - airtime - 4 - sim().tick);
  let landed = jump();
  assert.ok(landed - first <= 500 && landed - first > 490, `landed ${landed - first} steps on`);
  assert.equal(game.checkpoints.length, 1);
  tick(first + 501 - sim().tick);
  landed = jump();
  assert.equal(game.checkpoints.length, 2);
  assert.equal(game.checkpoints[1].tick, landed);
});

test("Quick-Checkpoints brings the gap down to 100 steps", () => {
  const { game, tick, jump, sim } = stubGame({ gv: { "0068": true } });
  tick(30);
  const first = jump();
  jump();
  assert.ok(sim().tick - first > 100, "the second landing is over 100 steps on");
  assert.equal(game.checkpoints.length, 2);
  const slow = stubGame();
  slow.tick(30);
  slow.jump();
  slow.jump();
  assert.equal(slow.game.checkpoints.length, 1, "500 without it");
});

test("nothing is laid with Auto-Checkpoints off, or outside practice", () => {
  const off = stubGame({ gv: { "0027": false } });
  off.tick(30);
  off.jump();
  assert.equal(off.game.checkpoints.length, 0);
  const normal = stubGame();
  normal.hidden.run.practice = false;
  normal.tick(30);
  normal.jump();
  assert.equal(normal.game.checkpoints.length, 0);
});

/** A spike the cube meets `after` units past where its first jump lands. */
function spikeAfterLanding(after: number): { stub: ReturnType<typeof stubGame>; landed: number } {
  const probe = stubGame();
  probe.tick(30);
  probe.jump();
  const stub = stubGame({ placed: [{ id: 8, x: probe.sim().state.x + after, y: 15 }] });
  stub.tick(30);
  const landed = stub.jump();
  assert.equal(stub.sim().state.dead, false, "landed alive");
  assert.equal(stub.game.checkpoints.length, 1, "the landing laid one");
  return { stub, landed };
}

test("dying within 0.1 s of an automatic checkpoint takes it back", () => {
  const { stub, landed } = spikeAfterLanding(30);
  for (let i = 0; i < 100 && !stub.sim().state.dead; i++) stub.tick();
  assert.equal(stub.sim().state.dead, true);
  assert.ok(stub.sim().tick - landed <= 24, `died ${stub.sim().tick - landed} steps after it`);
  assert.equal(stub.game.checkpoints.length, 0, "the checkpoint is gone");
});

test("dying later than 0.1 s after it keeps the checkpoint", () => {
  const { stub, landed } = spikeAfterLanding(90);
  for (let i = 0; i < 200 && !stub.sim().state.dead; i++) stub.tick();
  assert.equal(stub.sim().state.dead, true);
  assert.ok(stub.sim().tick - landed > 24, `died ${stub.sim().tick - landed} steps after it`);
  assert.equal(stub.game.checkpoints.length, 1);
});

test("a checkpoint from the button is not taken back by a death", () => {
  const probe = stubGame();
  probe.tick(100);
  const stub = stubGame({ placed: [{ id: 8, x: probe.sim().state.x + 30, y: 15 }] });
  stub.tick(100);
  stub.game.queueCheckpoint();
  stub.frameEnd();
  assert.equal(stub.game.checkpoints.length, 1);
  for (let i = 0; i < 100 && !stub.sim().state.dead; i++) stub.tick();
  assert.equal(stub.sim().state.dead, true);
  assert.equal(stub.game.checkpoints.length, 1);
});

test("a ship's checkpoint is taken on the 20th flying step and kept once it has flown on more than the gap", () => {
  const { game, hidden, tick, sim } = stubGame({ header: { startMode: "ship" } });
  tick(19);
  assert.equal(hidden.flightCheckpoint, null);
  tick();
  assert.notEqual(hidden.flightCheckpoint, null, "taken, not kept yet");
  assert.equal(game.checkpoints.length, 0);
  tick(500);
  assert.equal(sim().tick, 520);
  assert.equal(game.checkpoints.length, 0, "500 steps on is not more than 500");
  tick(19);
  assert.equal(game.checkpoints.length, 0, "only every 20th step looks");
  tick();
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, 20, "the one taken back then");
  assert.equal(hidden.flightCheckpoint, null);

  const quick = stubGame({ header: { startMode: "ship" }, gv: { "0068": true } });
  quick.tick(120);
  assert.equal(quick.game.checkpoints.length, 0);
  quick.tick(20);
  assert.equal(quick.game.checkpoints.length, 1);
  assert.equal(quick.game.checkpoints[0].tick, 20);
});

test("the checkpoint button throws the waiting one away", () => {
  const { game, hidden, tick } = stubGame({ header: { startMode: "ship" } });
  tick(30);
  assert.notEqual(hidden.flightCheckpoint, null);
  game.queueCheckpoint();
  assert.equal(hidden.flightCheckpoint, null);
});

test("leaving the flying mode throws the waiting one away", () => {
  // A cube portal (12) some way in.
  const { game, hidden, tick, sim } = stubGame({ header: { startMode: "ship" }, placed: [{ id: 12, x: 200, y: 45 }] });
  tick(30);
  assert.notEqual(hidden.flightCheckpoint, null);
  for (let i = 0; i < 400 && sim().state.mode === "ship"; i++) tick();
  assert.equal(sim().state.mode, "cube");
  assert.equal(hidden.flightCheckpoint, null);
  tick(700);
  assert.equal(game.checkpoints.length, 0, "never kept");
});

test("a respawn throws the waiting one away", () => {
  const { game, hidden, tick } = stubGame({ header: { startMode: "ship" } });
  tick(10);
  game.queueCheckpoint();
  (hidden as unknown as { layQueuedCheckpoint(): void }).layQueuedCheckpoint();
  assert.equal(game.checkpoints.length, 1);
  tick(600);
  assert.notEqual(hidden.flightCheckpoint, null, "one is waiting, over 500 steps after the button's");
  game.respawn();
  assert.equal(hidden.flightCheckpoint, null);
});

test("a platformer's flying mode gets its checkpoint at once, 500 apart whatever Quick-Checkpoints says", () => {
  const { game, hidden, tick } = stubGame({ header: { startMode: "ship", platformer: true }, gv: { "0068": true } });
  tick(20);
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, 20);
  assert.equal(hidden.flightCheckpoint, null);
  tick(500);
  assert.equal(game.checkpoints.length, 1);
  tick(20);
  assert.equal(game.checkpoints.length, 2);
  assert.equal(game.checkpoints[1].tick, 540);
});

test("a death soon after an automatic checkpoint takes the newest one away, whichever it is", () => {
  // [gdp PlayerObject::removePlacedCheckpoint :143372-143376 -> PlayLayer::removeCheckpoint(0) :93837-93861]
  const { stub, landed } = spikeAfterLanding(30);
  stub.tick();
  stub.game.queueCheckpoint();
  stub.frameEnd();
  assert.equal(stub.game.checkpoints.length, 2, "the button's on top of the automatic one");
  for (let i = 0; i < 100 && !stub.sim().state.dead; i++) stub.tick();
  assert.equal(stub.sim().state.dead, true);
  assert.equal(stub.game.checkpoints.length, 1);
  assert.equal(stub.game.checkpoints[0].tick, landed, "the automatic one is what is left");
});

test("a ship that dies with its waiting checkpoint already old enough keeps it", () => {
  // The game still looks every 20th step while the ship lies dead, with the
  // step count stopped at the death. [gdp PlayLayer::destroyPlayer :93190;
  //  GJBaseGameLayer::processCommands :464109-464115; update :469992-469993]
  const probe = stubGame({ header: { startMode: "ship" } });
  probe.tick(545);
  const at = probe.sim().state.x;
  const { game, hidden, tick, sim } = stubGame({ header: { startMode: "ship" }, placed: [{ id: 8, x: at, y: 15 }] });
  for (let i = 0; i < 600 && !sim().state.dead; i++) tick();
  assert.equal(sim().state.dead, true);
  assert.ok(sim().tick > 520 && sim().tick < 540, `died on step ${sim().tick}`);
  assert.equal(game.checkpoints.length, 1);
  assert.equal(game.checkpoints[0].tick, 20);
  assert.equal(hidden.flightCheckpoint, null);

  // Dying before it is old enough loses it.
  const early = stubGame({ header: { startMode: "ship" } });
  early.tick(400);
  const soon = stubGame({ header: { startMode: "ship" }, placed: [{ id: 8, x: early.sim().state.x, y: 15 }] });
  for (let i = 0; i < 600 && !soon.sim().state.dead; i++) soon.tick();
  assert.equal(soon.sim().state.dead, true);
  assert.ok(soon.sim().tick <= 520, `died on step ${soon.sim().tick}`);
  assert.equal(soon.game.checkpoints.length, 0);
});
