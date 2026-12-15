// How long a death waits, and whether the level then starts over by itself.
// [gdp PlayLayer::destroyPlayer :93302-93352; delayedResetLevel :107313-107318]
import { test } from "node:test";
import assert from "node:assert/strict";
import { Mods } from "../src/mods";
import { PlayScreen, RetryScreen, autoRetryDelay, retriesAlone, retryScreenDelay } from "../src/ui/screens/play";

test("the wait before a death starts over: 1 s, 0.5 s with Faster Reset, never under the level's own", () => {
  assert.equal(autoRetryDelay(false, 0), 1);
  assert.equal(autoRetryDelay(true, 0), 0.5);
  assert.equal(autoRetryDelay(true, 1), 1, "an Options trigger's time is a floor");
  assert.equal(autoRetryDelay(false, 3.5), 3.5);
  assert.equal(retryScreenDelay(0), 0.5);
  assert.equal(retryScreenDelay(4), 4);
  assert.equal(retriesAlone(false, false), false);
  assert.equal(retriesAlone(true, false), true);
  assert.equal(retriesAlone(false, true), true, "practice always starts over by itself");
});

function play(opts: { autoRetry: boolean; practice?: boolean; fasterReset?: boolean; levelTime?: number }) {
  const state = { dead: true, finished: false };
  const pushed: unknown[] = [];
  let restarts = 0;
  let respawns = 0;
  const run = { id: 3, name: "Level", practice: !!opts.practice, attempt: 1, jumps: 0, lastPercent: 0, attemptStartedAt: 0, level: { header: { platformer: false } } };
  const game = {
    sim: {
      startPosition: -1,
      state,
      progress: () => 0.3,
      coinsTaken: () => [],
      triggers: { visual: { options: { editRespawnTime: opts.levelTime !== undefined, respawnTime: opts.levelTime ?? 1 } } },
    },
    run,
    checkpoints: [],
    stack: { push: (s: unknown) => void pushed.push(s), pop: () => undefined, top: null },
    audio: { finishLevel: () => undefined, playerDied: () => undefined },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    runSaves: () => true,
    practiceMusic: () => false,
    commitJumps: () => undefined,
    recordRun: () => false,
    runProgress: () => ({ best: 100 }),
    awardOrbs: () => 0,
    restart: () => void restarts++,
    respawn: () => void respawns++,
    save: { get: () => ({ settings: { autoRetry: opts.autoRetry, gv: { "0052": !!opts.fasterReset } } }) },
  } as unknown as ConstructorParameters<typeof PlayScreen>[0];
  const screen = new PlayScreen(game);
  /** Steps at 240 a second until something happens, and says when. */
  const until = (limit: number): number => {
    for (let i = 1; i <= limit * 240; i++) {
      screen.update(1 / 240);
      if (restarts + respawns + pushed.length > 0) return i / 240;
    }
    return Infinity;
  };
  return { until, state, pushed, counts: () => ({ restarts, respawns }) };
}

const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 0.01, `${got} is not ${want}`);

test("Auto-Retry starts over after a second, half a second with Faster Reset", () => {
  const plain = play({ autoRetry: true });
  near(plain.until(5), 1);
  assert.deepEqual(plain.counts(), { restarts: 1, respawns: 0 });
  near(play({ autoRetry: true, fasterReset: true }).until(5), 0.5);
  near(play({ autoRetry: true, fasterReset: true, levelTime: 2 }).until(5), 2);
  near(play({ autoRetry: true, levelTime: 2 }).until(5), 2);
});

test("a restart that already happened is not repeated", () => {
  const p = play({ autoRetry: true });
  for (let i = 0; i < 120; i++) p.until(1 / 240);
  p.state.dead = false;
  assert.equal(p.until(3), Infinity, "alive again: the wait is over");
});

test("without Auto-Retry the death screen comes up after half a second, or the level's time", () => {
  const p = play({ autoRetry: false });
  near(p.until(5), 0.5);
  assert.ok(p.pushed[0] instanceof RetryScreen);
  assert.deepEqual(p.counts(), { restarts: 0, respawns: 0 });
  near(play({ autoRetry: false, levelTime: 3 }).until(5), 3);
  near(play({ autoRetry: false, fasterReset: true }).until(5), 0.5);
});

test("practice starts over by itself with Auto-Retry off", () => {
  const p = play({ autoRetry: false, practice: true });
  near(p.until(5), 1);
  assert.equal(p.pushed.length, 0, "no death screen");
  assert.deepEqual(p.counts(), { restarts: 0, respawns: 1 });
});
