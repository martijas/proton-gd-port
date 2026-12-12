// The icon kit's buttons for parts of the game the port doesn't have (the
// shop, the shards page): they stand where 2.209 draws them and say so when
// pressed. And the Vault's codes name the game's own descriptions.

import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSave } from "../src/save/schema";
import { CODE_SECRETS, describeAchievement, LEVEL_SELECT_COIN } from "../src/save/unlocks";
import { NOT_IN_PORT } from "../src/ui/notInPort";
import { IconKitScreen, SHOP_ROPE } from "../src/ui/screens/iconKit";
import { viewportFor } from "../src/ui/viewport";

function fakeGame(said: string[]) {
  const view = viewportFor(1140, 540);
  const save = defaultSave();
  return {
    view,
    save: { get: () => save, set: () => undefined, flush: () => undefined },
    icons: { file: { kinds: {} }, icon: () => undefined },
    strings: { achievements: () => [], facts: () => undefined },
    mods: { on: () => false },
    scene: { bindPages: async () => undefined, refreshPlayerPages: () => undefined },
    audio: { ui: () => undefined },
    stack: { pop: () => undefined, push: () => undefined },
    orbTotal: () => 0,
    say: (text: string) => said.push(text),
  };
}

test("the icon kit's shop rope and shards button stand where 2.209 has them and aren't in the port", () => {
  // [2209 GJGarageLayer::init: shopRope_001 at (w/2 - 135, top - 25),
  //  GJ_shardsBtn_001 at (30, top - 80); onShop, onShards]
  const said: string[] = [];
  const game = fakeGame(said);
  const kit = new IconKitScreen(game as unknown as ConstructorParameters<typeof IconKitScreen>[0]);
  const realFetch = globalThis.fetch;
  (globalThis as { fetch?: unknown }).fetch = undefined;
  let buttons;
  try {
    buttons = kit.build(game.view).flatMap((w) => (w.kind === "button" ? [w] : []));
  } finally {
    globalThis.fetch = realFetch;
  }
  const mid = (id: string) => {
    const b = buttons.find((w) => w.id === id);
    assert.ok(b, id);
    return { x: b.rect.x + b.rect.w / 2, y: b.rect.y + b.rect.h / 2 };
  };
  const { width: w, height: h } = game.view;
  const rope = mid("shop");
  assert.ok(Math.abs(rope.x - (w / 2 + SHOP_ROPE.x + 1)) < 0.01 && Math.abs(rope.y - (h + SHOP_ROPE.y - 1.5)) < 0.01, "the rope hangs 135 left of centre");
  const shards = mid("shards");
  assert.ok(Math.abs(shards.x - 30) < 0.01 && Math.abs(shards.y - (h - 80)) < 0.01, "shards over the paint pot");
  assert.ok(buttons.some((b) => b.id === "paint"), "the paint pot stays real");

  assert.equal(kit.onPress("shop"), true);
  assert.equal(kit.onPress("shards"), true);
  assert.deepEqual(said, [NOT_IN_PORT, NOT_IN_PORT]);
});

test("the codes' achievements say what the game says, before and after", () => {
  // [2209 AchievementManager::addManualAchievements]
  const facts = { stat: null, threshold: null } as never;
  for (const id of CODE_SECRETS) {
    assert.equal(describeAchievement(id, facts, () => ""), "A secret is required", id);
    assert.notEqual(describeAchievement(id, facts, () => "", true), "Earned elsewhere in the game", id);
  }
  assert.equal(describeAchievement("geometry.ach.secret05", facts, () => "", true), "Found the secret");
  assert.equal(describeAchievement("geometry.ach.secret06", facts, () => "", true), "Stole the Vault Keepers coin");
  assert.equal(describeAchievement(LEVEL_SELECT_COIN, facts, () => "", true), "Found the hidden coin");
});
