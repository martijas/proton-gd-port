// The two frames the game stands still after a reset or the pause menu, and
// the sound that waits for them: it comes back on the third frame, the
// first one that moves.
// [gdp GJBaseGameLayer::preResumeGame, gd-ida-decomp.cpp:430083-430087;
//  tryResumeAudio :430193-430207, first in update :469716; getModifiedDelta
//  :430227-430232, only once the game has started :469719-469720;
//  PlayLayer::resume :93531-93534; resetLevel :105779, :106055]

import { test } from "node:test";
import assert from "node:assert/strict";
import { RESUME_HOLD_FRAMES, ResumeHold } from "../src/game/resumeHold";
import { FIRST_START_HOLD, Game } from "../src/game/game";
import { Mods } from "../src/mods/index";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { Camera } from "../src/render/camera";
import { defaultSave } from "../src/save/schema";
import { loadObjectTable } from "./helpers";
import { buildLevel } from "./levelKit";

/** One frame as the game runs it: the sound first, then the step or the hold. Returns whether it stepped. */
function frame(hold: ResumeHold, log: string[], started = true): boolean {
  hold.tryResume(() => log.push("resume"));
  const steps = started && !hold.holding;
  hold.frame(started);
  return steps;
}

test("leaving the pause menu: two frames stand still, the sound returns with the third", () => {
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.preResume();
  hold.waiting = true;
  assert.equal(RESUME_HOLD_FRAMES, 2);
  assert.equal(frame(hold, log), false);
  assert.equal(frame(hold, log), false);
  assert.deepEqual(log, []);
  assert.equal(frame(hold, log), true);
  assert.deepEqual(log, ["resume"]);
  assert.equal(frame(hold, log), true);
  assert.deepEqual(log, ["resume"]);
  assert.equal(hold.waiting, false);
});

test("an attempt's music starts on the frame its first step runs", () => {
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.preResume();
  hold.defer("attempt", () => log.push("music"));
  assert.equal(hold.pending, true);
  frame(hold, log);
  frame(hold, log);
  assert.deepEqual(log, []);
  assert.equal(frame(hold, log), true);
  assert.deepEqual(log, ["music"]);
  assert.equal(hold.pending, false);
});

test("the hold does not run down before the game has started", () => {
  // The first attempt's one-second wait: the counter is only spent by a
  // started game, so the two frames come after it.
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.preResume();
  hold.waiting = true;
  for (let i = 0; i < 10; i++) assert.equal(frame(hold, log, false), false);
  assert.equal(hold.frames, 2);
  assert.deepEqual(log, []);
  frame(hold, log);
  frame(hold, log);
  assert.equal(frame(hold, log), true);
  assert.deepEqual(log, ["resume"]);
});

test("with no hold the waiting sound resumes at once, and only once", () => {
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.waiting = true;
  assert.equal(hold.tryResume(() => log.push("resume")), true);
  assert.equal(hold.tryResume(() => log.push("resume")), false);
  assert.deepEqual(log, ["resume"]);
});

test("a pause during the hold starts the two frames again, and the sound resumes before the music starts", () => {
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.preResume();
  hold.defer("attempt", () => log.push("music"));
  frame(hold, log);
  // Paused and resumed here.
  hold.preResume();
  hold.waiting = true;
  assert.equal(frame(hold, log), false);
  assert.equal(frame(hold, log), false);
  assert.equal(frame(hold, log), true);
  assert.deepEqual(log, ["resume", "music"]);
});

test("a new attempt drops what the last one had waiting; a second respawn takes the first one's place", () => {
  const hold = new ResumeHold();
  const log: string[] = [];
  hold.defer("attempt", () => log.push("old"));
  hold.dropDeferred();
  hold.defer("attempt", () => log.push("new"));
  hold.defer("respawn", () => log.push("first"));
  hold.defer("respawn", () => log.push("second"));
  hold.tryResume(() => log.push("resume"));
  assert.deepEqual(log, ["new", "second"]);
});

test("leaving the level clears the hold and says whether the sound was still waiting", () => {
  const hold = new ResumeHold();
  hold.preResume();
  hold.waiting = true;
  hold.defer("attempt", () => assert.fail("the level was left"));
  assert.equal(hold.clear(), true);
  assert.equal(hold.holding, false);
  assert.equal(hold.pending, false);
  assert.equal(hold.clear(), false);
});

// --- in the game ---------------------------------------------------------------

/** A Game with only what restart, the pause menu's way out and a frame touch. */
function stubGame() {
  const log: string[] = [];
  const stack = { ticks: true };
  const game = Object.assign(Object.create(Game.prototype) as object, {
    run: { id: 1, name: "Level", level: buildLevel([]), practice: false, lastPercent: 0, attemptStartedAt: 0, jumps: 0, attemptLabel: { x: 0, y: 0 }, attempt: 0 },
    save: { get: () => defaultSave() },
    objects: { table: loadObjectTable() },
    strings: { playerColour: () => ({ r: 255, g: 255, b: 255 }) },
    scene: { player: {}, camera: new Camera(), refreshPlayerPages: () => undefined, useSim: () => undefined, resetInterpolation: () => undefined, playSpawnEffect: () => undefined, tick: () => undefined },
    audio: { startAttempt: () => void log.push("music"), resumeLevel: () => void log.push("resume") },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    checkpoints: [],
    resume: new ResumeHold(),
    stack,
    input: { input: () => NO_INPUT, setPlayers: () => undefined, drop: () => undefined },
    loading: false,
  }) as unknown as Game;
  const hidden = game as unknown as { tick(): void; endFrame(): void };
  /** A drawn frame of `ticks` steps. */
  const drawn = (ticks = 4) => {
    for (let i = 0; i < ticks; i++) hidden.tick();
    hidden.endFrame();
  };
  game.restart();
  // Past the first attempt's second and its two frames.
  for (let i = 0; i < FIRST_START_HOLD; i++) hidden.tick();
  hidden.endFrame();
  drawn();
  drawn();
  return { game, log, stack, drawn, sim: () => game.sim as Sim };
}

test("in the game: the pause menu's way out holds two frames, then the sound and the level go on together", () => {
  const { game, log, stack, drawn, sim } = stubGame();
  assert.deepEqual(log, ["music"]);
  const before = sim().tick;
  assert.ok(before > 0, "the level is running");
  // The pause menu, open for a few frames.
  stack.ticks = false;
  drawn();
  drawn();
  assert.equal(sim().tick, before);
  stack.ticks = true;
  game.resumeFromPause();
  assert.deepEqual(log, ["music"], "the sound does not come back with the menu's closing");
  drawn();
  drawn();
  assert.equal(sim().tick, before, "two frames step nothing");
  assert.deepEqual(log, ["music"]);
  drawn();
  assert.deepEqual(log, ["music", "resume"]);
  assert.equal(sim().tick, before + 4, "the third frame steps");
  drawn();
  assert.deepEqual(log, ["music", "resume"], "resumed once");
});

test("in the game: a level left from the pause menu gets its sound back at once", () => {
  const { game, log } = stubGame();
  (game as unknown as { sim: Sim | null }).sim = null;
  game.resumeFromPause();
  assert.deepEqual(log, ["music", "resume"]);
});
