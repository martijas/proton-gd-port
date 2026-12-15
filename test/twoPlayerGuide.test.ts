// The guide a two-player level opens with: which levels show it, how it
// fades, and what it draws.
// [gdp PlayLayer::showTwoPlayerGuide :87084-87174; setupHasCompleted
//  :106318-106341, :106470-106474]

import { test } from "node:test";
import assert from "node:assert/strict";
import { GUIDE_DELAY_SECONDS, GUIDE_SECONDS, GUIDE_START_HOLD, showsTwoPlayerGuide, twoPlayerGuideAlpha } from "../src/game/game";
import { TICK_RATE } from "../src/physics/types";
import { FRAMES } from "../src/ui/art";
import type { ArtLookup } from "../src/ui/chrome";
import { twoPlayerGuideWidgets } from "../src/ui/screens/play";
import type { Widget } from "../src/ui/widgets";

test("only a two-player classic level entered from its start shows the guide", () => {
  assert.equal(showsTwoPlayerGuide(true, false, false), true);
  assert.equal(showsTwoPlayerGuide(false, false, false), false, "one player");
  assert.equal(showsTwoPlayerGuide(true, true, false), false, "a platformer");
  assert.equal(showsTwoPlayerGuide(true, false, true), false, "from a start position");
});

test("it fades in over 0.2 s, stays 0.8 s, fades out over 0.2 s and is gone", () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(twoPlayerGuideAlpha(0), 0);
  near(twoPlayerGuideAlpha(0.1), 0.5);
  near(twoPlayerGuideAlpha(0.2), 1);
  near(twoPlayerGuideAlpha(0.6), 1);
  near(twoPlayerGuideAlpha(1.0), 1);
  near(twoPlayerGuideAlpha(1.1), 0.5);
  near(twoPlayerGuideAlpha(1.2), 0);
  assert.equal(twoPlayerGuideAlpha(5), 0);
  assert.equal(twoPlayerGuideAlpha(-1), 0);
  near(GUIDE_SECONDS, 1.2);
});

test("the guide comes up 0.5 s in and the level holds 2 s, until 0.3 s after the guide is gone", () => {
  assert.equal(GUIDE_DELAY_SECONDS, 0.5);
  assert.equal(GUIDE_START_HOLD, Math.round(2.0 * TICK_RATE));
  assert.ok(Math.abs(GUIDE_START_HOLD / TICK_RATE - (GUIDE_DELAY_SECONDS + GUIDE_SECONDS + 0.3)) < 1e-9);
});

const ART: ArtLookup = {
  quad: (name) => (name === FRAMES.floorLine ? { u0: 0, v0: 0, du: 1, dv: 1, unit: 0, w: 444, h: 1.5 } : null) as ReturnType<ArtLookup["quad"]>,
  measure: (_font, text) => ({ width: text.length * 10, height: 20 }),
};

const texts = (ws: Widget[]) => ws.filter((w): w is Extract<Widget, { kind: "text" }> => w.kind === "text");

test("Player 1 on the left quarter, Player 2 on the right, a line down the middle", () => {
  const ws = twoPlayerGuideWidgets(ART, 480, 320, 0.5, false);
  const [p1, p2] = texts(ws);
  assert.deepEqual([p1.text, p2.text], ["Player 1", "Player 2"]);
  assert.deepEqual([p1.scale, p2.scale], [0.8, 0.8]);
  assert.deepEqual([p1.alpha, p2.alpha], [0.5, 0.5]);
  // Centred on (120, 160) and (360, 160): the label helper anchors by the middle.
  assert.deepEqual([p1.x + 40, p1.y + 10], [120, 160]);
  assert.deepEqual([p2.x + 40, p2.y + 10], [360, 160]);
  const line = ws.find((w) => w.kind === "sprite");
  assert.ok(line && line.kind === "sprite");
  assert.equal(line.frame, FRAMES.floorLine);
  assert.deepEqual([line.x, line.y, line.rotation, line.alpha], [240, 160, 90, 0.5]);
  assert.ok(Math.abs((line.scale ?? 0) - (320 * 1.2) / 444) < 1e-12, "1.2 screens long");
  assert.equal(line.tint?.additive, true);
});

test("Flip 2-Player Controls swaps the two labels", () => {
  const [p1, p2] = texts(twoPlayerGuideWidgets(ART, 480, 320, 1, true));
  assert.deepEqual([p1.text, p1.x + 40], ["Player 1", 360]);
  assert.deepEqual([p2.text, p2.x + 40], ["Player 2", 120]);
});

test("nothing is drawn once it has faded out", () => {
  assert.deepEqual(twoPlayerGuideWidgets(ART, 480, 320, 0, false), []);
});
