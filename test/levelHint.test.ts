// The first levels' one-time hint after a death.
// [gdp PlayLayer::showHint :91708-91771; destroyPlayer :93177-93189]
import { test } from "node:test";
import assert from "node:assert/strict";
import { Mods } from "../src/mods";
import { PlayScreen, levelHint, levelHintAlpha } from "../src/ui/screens/play";

const base = { id: 1, official: true, attempt: 2, shown: false, jumped: false, ringJumped: false };

test("level 1 tells a player who never jumped to jump, from the second attempt", () => {
  assert.deepEqual(levelHint(base), { text: "Tap to jump over the spikes", scale: 0.7, hold: 3 });
  assert.equal(levelHint({ ...base, attempt: 1 }), null);
  assert.equal(levelHint({ ...base, jumped: true }), null);
  assert.equal(levelHint({ ...base, shown: true }), null);
  assert.equal(levelHint({ ...base, official: false }), null);
});

test("level 3 tells a player who never used an orb about orbs", () => {
  assert.deepEqual(levelHint({ ...base, id: 3, jumped: true }), { text: "Tap while touching a ring to jump mid air", scale: 0.6, hold: 4 });
  assert.equal(levelHint({ ...base, id: 3, ringJumped: true }), null);
  assert.equal(levelHint({ ...base, id: 2 }), null);
});

test("the hint fades in over half a second, holds, and fades out", () => {
  assert.equal(levelHintAlpha(0, 3), 0);
  assert.equal(levelHintAlpha(0.25, 3), 0.5);
  assert.equal(levelHintAlpha(2, 3), 1);
  assert.equal(levelHintAlpha(3.75, 3), 0.5);
  assert.equal(levelHintAlpha(4, 3), null);
});

test("a death in level 1 brings it up once a visit", () => {
  const state = { dead: true, finished: false };
  const run = { id: 1, name: "Stereo Madness", practice: false, attempt: 2, jumps: 0, lastPercent: 0, attemptStartedAt: 0, level: { header: { platformer: false } } };
  const game = {
    sim: { startPosition: -1, state, progress: () => 0.1, coinsTaken: () => [], triggers: { visual: { options: { editRespawnTime: false, respawnTime: 1 } } } },
    run,
    checkpoints: [],
    stack: { push: () => undefined, pop: () => undefined, top: null, freezesLevel: false },
    audio: { finishLevel: () => undefined, playerDied: () => undefined },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    runSaves: () => true,
    practiceMusic: () => false,
    commitJumps: () => undefined,
    recordRun: () => false,
    runProgress: () => ({ best: 0 }),
    awardOrbs: () => 0,
    restart: () => undefined,
    respawn: () => undefined,
    save: { get: () => ({ settings: { autoRetry: false, gv: {} } }) },
  } as unknown as ConstructorParameters<typeof PlayScreen>[0];
  const screen = new PlayScreen(game);
  const hint = () => (screen as unknown as { hint: { text: string; t: number } | null }).hint;
  screen.update(1 / 60);
  assert.equal(hint()?.text, "Tap to jump over the spikes");
  // It runs out after 4 s, and the next death does not bring it back.
  for (let i = 0; i < 300; i++) screen.update(1 / 60);
  assert.equal(hint(), null);
  state.dead = false;
  screen.update(1 / 60);
  state.dead = true;
  run.attempt = 3;
  screen.update(1 / 60);
  assert.equal(hint(), null);
});
