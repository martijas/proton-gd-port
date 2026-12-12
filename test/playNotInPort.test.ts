// The play screens' buttons for parts of the game the port doesn't have: they
// stand where 2.209 draws them and say so when pressed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import { CompleteScreen, endCornerButtons, PAUSE_SIDE_HOOKS, PauseScreen } from "../src/ui/screens/play";
import { viewportFor } from "../src/ui/viewport";
import { defaultSettings } from "../src/save/schema";

function fakeGame(o: { online: boolean; platformer?: boolean; said: string[] }) {
  const view = viewportFor(1140, 540);
  return {
    view,
    run: {
      id: 1,
      name: "Level",
      practice: false,
      attempt: 3,
      jumps: 10,
      attemptStartedAt: 0,
      online: o.online ? { coins: 0, verifiedCoins: false } : undefined,
      level: { header: { platformer: o.platformer ?? false }, objects: [] },
    },
    sim: { progress: () => 0.5, coinsTaken: () => [], tick: 240 },
    checkpoints: [],
    currentStart: -1,
    input: { clear: () => undefined },
    audio: { ui: () => undefined },
    stack: { pop: () => undefined, push: () => undefined },
    save: { get: () => ({ settings: { ...defaultSettings() } }) },
    runProgress: () => ({ best: 12, practiceBest: 50, coins: [false, false, false] }),
    say: (text: string) => o.said.push(text),
  };
}

test("the end screen's corners: the skull for a classic level, the leaderboard for one from the servers", () => {
  // [2209 EndLevelLayer::customSetup]
  assert.deepEqual(endCornerButtons({ platformer: false, online: false }), { deathTracker: true, leaderboard: false });
  assert.deepEqual(endCornerButtons({ platformer: false, online: true }), { deathTracker: true, leaderboard: true });
  assert.deepEqual(endCornerButtons({ platformer: true, online: true }), { deathTracker: false, leaderboard: true });
  assert.deepEqual(endCornerButtons({ platformer: true, online: false }), { deathTracker: false, leaderboard: false });
});

test("the end screen's leaderboard button stands top right and isn't in the port", () => {
  const said: string[] = [];
  const game = fakeGame({ online: true, said });
  const screen = new CompleteScreen(game as unknown as ConstructorParameters<typeof CompleteScreen>[0], false);
  // Past the drop-in, so the table rests in place.
  const later = performance.now() + 5000;
  const realNow = performance.now.bind(performance);
  performance.now = () => later;
  // No pictures to fetch here: the cup's area stands without its picture.
  const realFetch = globalThis.fetch;
  (globalThis as { fetch?: unknown }).fetch = undefined;
  try {
    const buttons = screen.build(game.view).flatMap((w) => (w.kind === "button" ? [w] : []));
    const cup = buttons.find((b) => b.id === "endLeaderboard");
    const skull = buttons.find((b) => b.id === "endDeathTracker");
    assert.ok(cup && skull, "both corner buttons");
    const mid = (b: typeof cup) => ({ x: b.rect.x + b.rect.w / 2, y: b.rect.y + b.rect.h / 2 });
    const cx = game.view.width / 2;
    const cy = game.view.height / 2 + 5;
    assert.ok(Math.abs(mid(cup).x - (cx + 178)) < 0.01 && Math.abs(mid(cup).y - (cy + 115)) < 0.01, "178 right, 115 up from the layer's middle");
    assert.ok(Math.abs(mid(skull).x - (cx - 178)) < 0.01, "the skull opposite");
    // Pressed over the frame's untrimmed size. [GJ_GameSheet03-hd.plist: spriteSourceSize {92,95}]
    assert.deepEqual([cup.rect.w, cup.rect.h], [46, 47.5]);
    const official = new CompleteScreen(fakeGame({ online: false, said }) as unknown as ConstructorParameters<typeof CompleteScreen>[0], false);
    assert.ok(!official.build(game.view).some((w) => w.kind === "button" && w.id === "endLeaderboard"), "none for the game's own levels");
  } finally {
    performance.now = realNow;
    globalThis.fetch = realFetch;
  }
  assert.equal(screen.onPress("endLeaderboard"), true);
  assert.deepEqual(said, [NOT_IN_PORT]);
});

test("the pause menu's comments, quests and platformer controls buttons aren't in the port", () => {
  // [2209 PauseLayer::customSetup, onSideButtonPressed]
  const said: string[] = [];
  const game = fakeGame({ online: true, platformer: true, said });
  const pause = new PauseScreen(game as unknown as ConstructorParameters<typeof PauseScreen>[0]);
  const ids = pause.build(game.view).flatMap((w) => (w.kind === "button" ? [w.id] : []));
  for (const id of ["side:chat", "side:quests", "side:platUI"]) {
    assert.ok(ids.includes(id), id);
    assert.equal(pause.onPress(id), true);
  }
  assert.deepEqual(said, [NOT_IN_PORT, NOT_IN_PORT, NOT_IN_PORT]);
  if (!PAUSE_SIDE_HOOKS.deathMarkers) {
    pause.onPress("side:marker");
    assert.equal(said.length, 4);
  }
});
