// Which keys move which player: GD sends player 2's button to player 1 unless
// the level is a 2-player one. [gdp GJBaseGameLayer::handleButton]

import { test } from "node:test";
import assert from "node:assert/strict";
import { InputState } from "../src/engine/loop";

function held(state: InputState, ...codes: string[]): void {
  const s = state as unknown as { keys: Set<string>; sync(): void };
  s.keys.clear();
  for (const c of codes) s.keys.add(c);
  s.sync();
}

test("in a 2-player level, Up is player 2's alone and W and Space are player 1's", () => {
  const input = new InputState();
  input.setPlayers(true, false);
  held(input, "ArrowUp");
  assert.equal(input.held, false);
  assert.equal(input.held2, true);
  held(input, "KeyW");
  assert.equal(input.held, true);
  assert.equal(input.held2, false);
  held(input, "Space");
  assert.equal(input.held, true);
  held(input, "ArrowLeft");
  assert.equal(input.left, false);
  assert.equal(input.left2, true);
});

test("in a 1-player level, player 2's keys move player 1 too", () => {
  const input = new InputState();
  input.setPlayers(false, false);
  held(input, "ArrowUp");
  assert.equal(input.held, true);
  held(input, "ArrowRight");
  assert.equal(input.right, true);
});

test("Flip 2-Player Controls swaps the players' keys", () => {
  const input = new InputState();
  input.setPlayers(true, true);
  held(input, "ArrowUp");
  assert.equal(input.held, true);
  assert.equal(input.held2, false);
  held(input, "Space");
  assert.equal(input.held, false);
  assert.equal(input.held2, true);
});

test("the player's own bindings decide the keys", () => {
  const input = new InputState();
  input.binds = { keybinds: { 10001: ["KeyJ"], 10002: ["KeyK"] } };
  input.setPlayers(true, false);
  held(input, "Space");
  assert.equal(input.held, false);
  held(input, "KeyJ");
  assert.equal(input.held, true);
  held(input, "KeyK");
  assert.equal(input.held2, true);
});
