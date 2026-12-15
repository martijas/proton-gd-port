// A rated online level finished in under 10 seconds is left without the
// completion. [gdp PlayLayer::levelComplete :92665-92674, :92765-92768;
// updateAttemptTime :90501-90512]
import { test } from "node:test";
import assert from "node:assert/strict";
import { Mods } from "../src/mods";
import { CompleteScreen, PlayScreen, finishTooQuick } from "../src/ui/screens/play";

const quick = { official: false, practice: false, kept: true, saves: true, stars: 2, seconds: 9.9 };

test("only a rated, non-official, normal run from the start under 10 s is thrown away", () => {
  assert.equal(finishTooQuick(quick), true);
  assert.equal(finishTooQuick({ ...quick, seconds: 10 }), false);
  assert.equal(finishTooQuick({ ...quick, official: true }), false);
  assert.equal(finishTooQuick({ ...quick, practice: true }), false);
  assert.equal(finishTooQuick({ ...quick, kept: false }), false);
  assert.equal(finishTooQuick({ ...quick, stars: 0 }), false);
  assert.equal(finishTooQuick({ ...quick, saves: false }), false);
});

function finish(tick: number) {
  const pushed: unknown[] = [];
  let popped = 0;
  let recorded = 0;
  const run = { id: 99, name: "Level", online: { stars: 3 }, practice: false, attempt: 1, jumps: 0, lastPercent: 0, attemptStartedAt: 0, level: { header: { platformer: false } } };
  const game = {
    sim: { tick, startPosition: -1, state: { dead: false, finished: true }, progress: () => 1, coinsTaken: () => [], triggers: { levelTime: tick / 240, visual: { options: {} } } },
    run,
    checkpoints: [],
    stack: { push: (s: unknown) => void pushed.push(s), pop: () => void popped++, depth: 1, get top() { return popped ? null : { name: "play" }; }, freezesLevel: false },
    audio: { finishLevel: () => undefined, playMenuMusic: async () => undefined },
    mods: new Mods({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }),
    runSaves: () => true,
    runStars: () => 3,
    practiceMusic: () => false,
    commitJumps: () => undefined,
    recordRun: () => void recorded++,
    runProgress: () => ({ best: 0, completions: 0 }),
    awardOrbs: () => 0,
    save: { get: () => ({ settings: { gv: {} } }) },
  } as unknown as ConstructorParameters<typeof PlayScreen>[0];
  new PlayScreen(game).update(1 / 60);
  return { pushed, popped, recorded };
}

test("a 5 s finish leaves the level without the completion", () => {
  const r = finish(5 * 240);
  assert.equal(r.recorded, 0);
  assert.equal(r.pushed.length, 0);
  assert.equal(r.popped, 1);
});

test("a 12 s finish is a completion", () => {
  const r = finish(12 * 240);
  assert.equal(r.recorded, 1);
  assert.ok(r.pushed[0] instanceof CompleteScreen);
});
