// What the Game ties together round the loop, none of it the level's own:
// the offer of Performance Mode (once, at a menu, never during play), the
// word to the page the game is framed in, a lost graphics context ending in a
// reload with smaller art, the reload a change of art needs and when it is
// refused, and the frame callback's fan-out.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Game, HOST_SLOW_GAPS, HOST_SLOW_WINDOWS } from "../src/game/game";
import { FrameBudget } from "../src/engine/frameBudget";
import { SlowWatch, softwareRenderer } from "../src/engine/slowWatch";
import { defaultSave, type SaveV1, type TextureEnv, type TextureRes } from "../src/save/schema";
import { ConfirmScreen } from "../src/ui/screens/alert";
import { InfoScreen, PERFORMANCE_HINT, PERFORMANCE_HINT_RELOAD, SupportScreen, VideoOptionsScreen } from "../src/ui/screens/settings";
import { ScreenStack, type Screen } from "../src/ui/screen";
import { viewportFor } from "../src/ui/viewport";

// The page, as far as this file's code touches it.
const page = {
  posted: [] as { message: unknown; origin: string }[],
  session: new Map<string, string>(),
  reloads: 0,
  timers: [] as ({ fn: () => void; ms: number } | null)[],
};
const fakeWindow = {
  parent: { postMessage: (message: unknown, origin: string) => void page.posted.push({ message, origin }) },
  location: { origin: "https://games.example", reload: () => void page.reloads++ },
  sessionStorage: {
    getItem: (k: string) => page.session.get(k) ?? null,
    setItem: (k: string, v: string) => void page.session.set(k, v),
  },
  setTimeout: (fn: () => void, ms: number) => page.timers.push({ fn, ms }),
  clearTimeout: (id: number) => {
    if (id > 0) page.timers[id - 1] = null;
  },
};
(globalThis as unknown as { window: unknown }).window = fakeWindow;

beforeEach(() => {
  page.posted.length = 0;
  page.session.clear();
  page.reloads = 0;
  page.timers.length = 0;
  fakeWindow.parent = { postMessage: (message: unknown, origin: string) => void page.posted.push({ message, origin }) };
});

function screen(name: string, extra: Partial<Screen> = {}): Screen {
  return { name, build: () => [], ...extra };
}

interface Hidden {
  offerPerformance(): void;
  tellHost(on: boolean): void;
  contextLost(): void;
  contextRestored(): void;
  frameDone(now: number, drawn: boolean, workMs: number): void;
  applyPerformance(draw: boolean): void;
  backAtMenu(): void;
  textureEnv: TextureEnv | null;
  textureRes: TextureRes | null;
  slowWatch: SlowWatch;
  sim: unknown;
  run: unknown;
  loading: boolean;
  graphicsLost: boolean;
}

function stubGame(over: Record<string, unknown> = {}) {
  const save: SaveV1 = defaultSave();
  const calls = { flush: 0, stop: 0, start: 0, pacerReset: 0, paused: 0, released: 0, resized: [] as number[] };
  const stack = new ScreenStack();
  const game = Object.assign(Object.create(Game.prototype) as object, {
    save: { get: () => save, set: (fn: (s: SaveV1) => void) => fn(save), flush: () => void calls.flush++ },
    stack,
    input: { clear: () => undefined },
    ui: { art: undefined },
    gl: { rendererName: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 600 (GLK 2), OpenGL ES 3.2)", resize: (s: number) => void calls.resized.push(s) },
    loop: { stop: () => void calls.stop++, start: () => void calls.start++, pacer: { reset: () => void calls.pacerReset++ }, budget: null, drawFps: 0 },
    budget: new FrameBudget(),
    audio: { engine: { pauseGame: () => void calls.paused++ }, setVolumes: () => undefined, setMenuMusic: () => undefined },
    scene: { releaseLevelArt: () => void calls.released++ },
    slowWatch: new SlowWatch(),
    hostWatch: new SlowWatch(HOST_SLOW_WINDOWS, HOST_SLOW_GAPS),
    hostQuiet: false,
    frameListeners: [],
    hostToldPerformance: null,
    performanceWas: false,
    topWas: null,
    sim: null,
    run: null,
    loading: false,
    graphicsLost: false,
    graphicsLostTimer: 0,
    textureRes: "uhd",
    textureEnv: { pxWidth: 1366, pxHeight: 768, maxTextureSize: 16384, stepDown: 0 },
    onGraphicsLost: null,
    view: viewportFor(1366, 768),
    ...over,
  }) as unknown as Game;
  return { game, hidden: game as unknown as Hidden, save, stack, calls };
}

/** Feeds the watch a level played at `fps` for `seconds`. */
function play(hidden: Hidden, fps: number, seconds: number, from = 0): number {
  const gap = 1000 / fps;
  let now = from;
  for (; now < from + seconds * 1000; now += gap) hidden.frameDone(now, true, 1);
  return now;
}

const OFFER_TEXT =
  "The game is running slowly on this device. Turn on <cy>Performance Mode</c>? The visuals get simpler and levels play exactly the same. You can change this in Settings, under Help.";

test("a level that runs slowly brings the offer at the next menu, never over the level", () => {
  const { game, hidden, save, stack } = stubGame({ sim: { tick: 0 } });
  stack.push(screen("menu"));
  stack.push(screen("levels"));
  stack.push(screen("play"));
  assert.equal(game.playing, true);
  play(hidden, 15, 14);
  assert.equal(hidden.slowWatch.slow, true, "14 s at 15 frames a second is slow");
  // Still playing: nothing comes up, and nothing is written.
  hidden.offerPerformance();
  assert.equal(stack.top?.name, "play");
  assert.equal(save.settings.performanceAsked, false);
  // The retry and end screens are over a level whose effects still run: not there either.
  for (const name of ["retry", "complete"]) {
    stack.push(screen(name, { ticksBelow: false }));
    hidden.offerPerformance();
    assert.equal(stack.top?.name, name);
    stack.pop();
  }
  // The pause menu is a menu.
  stack.push(screen("pause", { ticksBelow: false, freezesLevel: true }));
  hidden.offerPerformance();
  const top = stack.top;
  assert.ok(top instanceof ConfirmScreen);
  assert.equal(save.settings.performanceAsked, true, "marked before an answer is given");
  const opts = (top as unknown as { opts: { title: string; text: string; cancel: string; ok: string; width: number } }).opts;
  assert.equal(opts.title, "Performance Mode");
  assert.equal(opts.text, OFFER_TEXT);
  assert.equal(opts.cancel, "No");
  assert.equal(opts.ok, "Turn On");
  assert.equal(opts.width, 380);
});

test("Turn On turns the mode on; over an open level nothing reloads", () => {
  const { hidden, save, stack } = stubGame({ sim: { tick: 0 }, run: {} });
  stack.push(screen("play"));
  play(hidden, 15, 14);
  stack.push(screen("pause", { ticksBelow: false, freezesLevel: true }));
  hidden.offerPerformance();
  assert.equal(stack.top?.onPress?.("confirm:ok", 0, 0), true);
  assert.equal(save.settings.performanceMode, true);
  assert.equal(stack.top?.name, "pause", "the alert is gone");
  assert.equal(page.reloads, 0, "the level is still open");
  // And it is never asked again, slow or not.
  hidden.slowWatch.reset();
  save.settings.performanceMode = false;
  play(hidden, 15, 14, 100_000);
  hidden.offerPerformance();
  assert.equal(stack.top?.name, "pause");
});

test("Turn On at a menu reloads for the smaller art when the texture quality is Auto", () => {
  const { hidden, save, stack, calls } = stubGame({ sim: { tick: 0 } });
  stack.push(screen("levels"));
  stack.push(screen("play"));
  play(hidden, 20, 14);
  // The level is left.
  stack.pop();
  hidden.sim = null;
  hidden.offerPerformance();
  assert.ok(stack.top instanceof ConfirmScreen);
  stack.top.onPress("confirm:ok");
  assert.equal(save.settings.performanceMode, true);
  assert.equal(page.reloads, 1);
  assert.ok(calls.flush >= 2, "the save is written before the page goes");
});

test("Turn On does not reload when the player chose their own texture quality", () => {
  const { hidden, save, stack } = stubGame({ sim: { tick: 0 } });
  save.settings.textureQuality = "high";
  stack.push(screen("levels"));
  stack.push(screen("play"));
  play(hidden, 20, 14);
  stack.pop();
  hidden.sim = null;
  hidden.offerPerformance();
  stack.top?.onPress?.("confirm:ok", 0, 0);
  assert.equal(save.settings.performanceMode, true);
  assert.equal(page.reloads, 0);
});

test("No and Escape both count as an answer", () => {
  for (const answer of ["no", "escape"]) {
    const { hidden, save, stack } = stubGame({ sim: { tick: 0 } });
    stack.push(screen("levels"));
    stack.push(screen("play"));
    play(hidden, 15, 14);
    stack.pop();
    hidden.sim = null;
    hidden.offerPerformance();
    assert.ok(stack.top instanceof ConfirmScreen);
    if (answer === "no") stack.top.onPress("confirm:cancel");
    else stack.top.onKey("Escape", true);
    assert.equal(stack.top?.name, "levels");
    assert.equal(save.settings.performanceMode, false);
    assert.equal(save.settings.performanceAsked, true);
    hidden.offerPerformance();
    assert.equal(stack.top?.name, "levels", `not asked twice after ${answer}`);
    assert.equal(page.reloads, 0);
  }
});

test("a level that runs well, a menu's frames and a mode already on bring no offer", () => {
  // 60 frames a second.
  let s = stubGame({ sim: { tick: 0 } });
  s.stack.push(screen("levels"));
  s.stack.push(screen("play"));
  play(s.hidden, 60, 30);
  s.stack.pop();
  s.hidden.sim = null;
  s.hidden.offerPerformance();
  assert.equal(s.stack.top?.name, "levels");
  assert.equal(s.save.settings.performanceAsked, false);

  // Slow frames with no level being played are not the level's.
  s = stubGame();
  s.stack.push(screen("levels"));
  play(s.hidden, 10, 30);
  s.hidden.offerPerformance();
  assert.equal(s.stack.top?.name, "levels");
  // Nor a level that is still loading, or one under its pause menu.
  s = stubGame({ sim: { tick: 0 }, loading: true });
  s.stack.push(screen("play"));
  play(s.hidden, 10, 30);
  assert.equal(s.hidden.slowWatch.slow, false);
  s = stubGame({ sim: { tick: 0 } });
  s.stack.push(screen("play"));
  s.stack.push(screen("pause", { freezesLevel: true }));
  play(s.hidden, 10, 30);
  assert.equal(s.hidden.slowWatch.slow, false);

  // With the mode on there is nothing to offer, and nothing is watched.
  s = stubGame({ sim: { tick: 0 } });
  s.save.settings.performanceMode = true;
  s.stack.push(screen("play"));
  play(s.hidden, 10, 30);
  assert.equal(s.hidden.slowWatch.slow, false);
  s.stack.push(screen("pause", { freezesLevel: true }));
  s.hidden.offerPerformance();
  assert.equal(s.stack.top?.name, "pause");
  assert.equal(s.save.settings.performanceAsked, false);
});

test("the offer waits for a menu it may come up over", () => {
  const { hidden, save, stack } = stubGame({ sim: { tick: 0 } });
  stack.push(screen("menu"));
  stack.push(screen("play"));
  play(hidden, 15, 14);
  stack.pop();
  hidden.sim = null;
  // Not over the loading screen, another alert, or a page being typed in.
  for (const name of ["loading", "confirm", "info", "search", "textEntry", "settings"]) {
    stack.push(screen(name));
    hidden.offerPerformance();
    assert.equal(stack.top?.name, name);
    assert.equal(save.settings.performanceAsked, false);
    stack.pop();
  }
  // Nor while a level is being opened.
  hidden.loading = true;
  hidden.offerPerformance();
  assert.equal(stack.top?.name, "menu");
  hidden.loading = false;
  hidden.offerPerformance();
  assert.ok(stack.top instanceof ConfirmScreen);
});

test("a browser drawing without the graphics card is offered the mode at the main menu", () => {
  assert.equal(softwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)"), true);
  const software = { rendererName: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)" };
  const { hidden, save, stack } = stubGame({ gl: software });
  // Not while the game is still loading, or on another page.
  stack.push(screen("loading"));
  hidden.offerPerformance();
  assert.equal(stack.top?.name, "loading");
  stack.replace(screen("menu"));
  stack.push(screen("levels"));
  hidden.offerPerformance();
  assert.equal(stack.top?.name, "levels");
  stack.pop();
  hidden.offerPerformance();
  assert.ok(stack.top instanceof ConfirmScreen);
  assert.equal(save.settings.performanceAsked, true);
  // A real graphics card at the main menu is asked nothing.
  const real = stubGame();
  real.stack.push(screen("menu"));
  real.hidden.offerPerformance();
  assert.equal(real.stack.top?.name, "menu");
});

test("a game made without its constructor draws without the offer", () => {
  const { hidden, stack } = stubGame({ slowWatch: undefined });
  stack.push(screen("menu"));
  assert.doesNotThrow(() => hidden.offerPerformance());
  assert.equal(stack.top?.name, "menu");
});

test("the page the game is framed in is told the mode once, and again at each change", () => {
  const { hidden, save, stack, calls } = stubGame();
  stack.push(screen("menu"));
  hidden.tellHost(false);
  assert.deepEqual(page.posted, [{ message: { type: "proton-game-performance", on: false }, origin: "https://games.example" }]);
  // Unchanged frames say nothing more.
  hidden.applyPerformance(true);
  hidden.applyPerformance(true);
  assert.equal(page.posted.length, 1);
  save.settings.performanceMode = true;
  hidden.applyPerformance(true);
  hidden.applyPerformance(true);
  assert.equal(page.posted.length, 2);
  assert.deepEqual(page.posted[1].message, { type: "proton-game-performance", on: true });
  save.settings.performanceMode = false;
  hidden.applyPerformance(true);
  assert.deepEqual(page.posted[2].message, { type: "proton-game-performance", on: false });
  assert.equal(page.posted.length, 3);
  assert.ok(calls.resized.length > 0);
});

test("a game drawing slowly in a frame asks the page round it to keep still, once and for good", () => {
  const { hidden, save, stack } = stubGame();
  stack.push(screen("menu"));
  hidden.tellHost(false);
  assert.equal(page.posted.length, 1);
  // Smooth frames ask for nothing, at a menu or in a level.
  let now = play(hidden, 60, 20);
  assert.equal(page.posted.length, 1);
  // Two pictures a second at the main menu, the mode off: asked within 8 s.
  const from = now;
  for (; now < from + 8000 && page.posted.length === 1; now += 500) hidden.frameDone(now, true, 20);
  assert.equal(page.posted.length, 2);
  assert.deepEqual(page.posted[1].message, { type: "proton-game-performance", on: true });
  assert.ok(now - from >= 5000, `asked after ${now - from} ms`);
  // It stays asked: the game catching up says nothing, and neither does the mode going on and off.
  play(hidden, 60, 30, now);
  hidden.applyPerformance(true);
  save.settings.performanceMode = true;
  hidden.applyPerformance(true);
  save.settings.performanceMode = false;
  hidden.applyPerformance(true);
  assert.equal(page.posted.length, 2);
});

test("slow frames while a level loads and a short slow spell ask for nothing; pictures skipped are not counted as drawn", () => {
  const loading = stubGame({ loading: true });
  loading.hidden.tellHost(false);
  play(loading.hidden, 5, 30);
  assert.equal(page.posted.length, 1);

  // 4 s at 10 pictures a second, smooth again, then 4 s more: never 6 s in a row.
  page.posted.length = 0;
  const steady = stubGame();
  steady.hidden.tellHost(false);
  let now = play(steady.hidden, 60, 30);
  now = play(steady.hidden, 10, 4, now);
  now = play(steady.hidden, 60, 10, now);
  play(steady.hidden, 10, 4, now);
  assert.equal(page.posted.length, 1);

  // 60 Hz frames with every other picture held or capped away: 30 pictures a second, which is slow.
  page.posted.length = 0;
  const capped = stubGame();
  capped.hidden.tellHost(false);
  for (let i = 0; i < 60 * 20; i++) capped.hidden.frameDone((i * 1000) / 60, i % 2 === 0, 1);
  assert.equal(page.posted.length, 2);
  assert.deepEqual(page.posted[1].message, { type: "proton-game-performance", on: true });
});

test("unframed, a slow game watches nothing and asks nobody", () => {
  const { hidden } = stubGame();
  (fakeWindow as { parent: unknown }).parent = fakeWindow;
  play(hidden, 2, 30);
  assert.equal(page.posted.length, 0);
  assert.equal((hidden as unknown as { hostQuiet: boolean }).hostQuiet, false);
  // A game made without its constructor has no watch to feed.
  const bare = stubGame({ hostWatch: undefined });
  assert.doesNotThrow(() => play(bare.hidden, 2, 30));
});

test("unframed, or with a parent that throws, nothing is sent and nothing breaks", () => {
  const own = stubGame();
  (fakeWindow as { parent: unknown }).parent = fakeWindow;
  own.hidden.tellHost(true);
  assert.equal(page.posted.length, 0);
  (fakeWindow as { parent: unknown }).parent = {
    postMessage: () => {
      throw new Error("blocked");
    },
  };
  const blocked = stubGame();
  assert.doesNotThrow(() => blocked.hidden.tellHost(true));
});

test("the budget is told whether a level is being played", () => {
  const { game, hidden, stack } = stubGame();
  stack.push(screen("menu"));
  hidden.applyPerformance(true);
  assert.equal(game.budget.playing, false, "a menu");
  hidden.sim = { tick: 0 };
  stack.push(screen("play"));
  hidden.applyPerformance(true);
  assert.equal(game.budget.playing, true);
  hidden.loading = true;
  hidden.applyPerformance(true);
  assert.equal(game.budget.playing, false, "a level still loading");
  hidden.loading = false;
  stack.push(screen("pause", { freezesLevel: true }));
  hidden.applyPerformance(true);
  assert.equal(game.budget.playing, false, "under the pause menu");
});

test("every frame listener hears every frame, until it leaves", () => {
  const { game, hidden } = stubGame();
  const a: number[] = [];
  const b: [number, boolean, number][] = [];
  const offA = game.onFrame((now) => void a.push(now));
  game.onFrame((now, drawn, workMs) => void b.push([now, drawn, workMs]));
  hidden.frameDone(16, true, 2);
  hidden.frameDone(33, false, 0.5);
  offA();
  hidden.frameDone(50, true, 3);
  assert.deepEqual(a, [16, 33]);
  assert.deepEqual(b, [[16, true, 2], [33, false, 0.5], [50, true, 3]]);
});

test("a lost graphics context stops the game, saves, and reloads when it comes back", () => {
  const { hidden, calls } = stubGame();
  hidden.contextLost();
  assert.equal(calls.stop, 1);
  assert.ok(calls.pacerReset >= 1);
  assert.equal(calls.paused, 1, "the sound stops with the picture");
  assert.equal(calls.flush, 1);
  assert.equal(page.reloads, 0, "not before it is back");
  assert.equal(page.timers.length, 1);
  assert.equal(page.timers[0]?.ms, 4000);
  // A second event for the same loss does nothing more.
  hidden.contextLost();
  assert.equal(calls.stop, 1);
  hidden.contextRestored();
  assert.equal(page.reloads, 1);
  assert.equal(page.timers[0], null, "the wait is called off");
});

test("a context that does not come back in 4 s is reported, and still reloads if it then does", () => {
  let said = 0;
  const { hidden } = stubGame({ onGraphicsLost: () => void said++ });
  hidden.contextLost();
  assert.equal(said, 0);
  page.timers[0]?.fn();
  assert.equal(said, 1);
  hidden.contextRestored();
  assert.equal(page.reloads, 1);
});

test("a restore with no loss before it reloads nothing", () => {
  const { hidden } = stubGame();
  hidden.contextRestored();
  assert.equal(page.reloads, 0);
});

test("the first loss steps the art down only where memory is likely short", () => {
  const nav = globalThis.navigator as { deviceMemory?: number };
  const had = Object.getOwnPropertyDescriptor(nav, "deviceMemory");
  const memory = (gb: number | undefined): void => void Object.defineProperty(nav, "deviceMemory", { value: gb, configurable: true });
  try {
    // An unknown or roomy device, mode off: no step.
    for (const gb of [undefined, 8]) {
      page.session.clear();
      memory(gb);
      stubGame().hidden.contextLost();
      assert.equal(page.session.get("gd.texStep"), undefined, `${gb} GB`);
    }
    // 4 GB or less: one step.
    for (const gb of [4, 2, 0.5]) {
      page.session.clear();
      memory(gb);
      stubGame().hidden.contextLost();
      assert.equal(page.session.get("gd.texStep"), "1", `${gb} GB`);
    }
    // Performance Mode on, whatever the device.
    page.session.clear();
    memory(undefined);
    const on = stubGame();
    on.save.settings.performanceMode = true;
    on.hidden.contextLost();
    assert.equal(page.session.get("gd.texStep"), "1");
  } finally {
    if (had) Object.defineProperty(nav, "deviceMemory", had);
    else delete nav.deviceMemory;
  }
});

test("a second loss in the session always steps down, and the step stops at two", () => {
  const nav = globalThis.navigator as { deviceMemory?: number };
  Object.defineProperty(nav, "deviceMemory", { value: 8, configurable: true });
  try {
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.texStep"), undefined);
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.texStep"), "1");
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.texStep"), "2");
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.texStep"), "2");
  } finally {
    delete nav.deviceMemory;
  }
});

test("losses long apart are each a first loss: no step on a roomy device, and the reloads go on", () => {
  const nav = globalThis.navigator as { deviceMemory?: number };
  Object.defineProperty(nav, "deviceMemory", { value: 8, configurable: true });
  const realNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    let said = 0;
    // Six losses, each eleven minutes after the last: a tab open for days.
    for (let loss = 1; loss <= 6; loss++) {
      const { hidden } = stubGame({ onGraphicsLost: () => void said++ });
      hidden.contextLost();
      hidden.contextRestored();
      assert.equal(page.reloads, loss, "every one reloads");
      assert.equal(page.session.get("gd.glLost"), "1");
      assert.equal(page.session.get("gd.texStep"), undefined, "and none steps the art down");
      now += 11 * 60_000;
    }
    assert.equal(said, 0);
    // Two inside ten minutes are a run again.
    stubGame().hidden.contextLost();
    now += 9 * 60_000;
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.glLost"), "2");
    assert.equal(page.session.get("gd.texStep"), "1");
    // A step once taken stays for the session, however long ago.
    now += 60 * 60_000;
    stubGame().hidden.contextLost();
    assert.equal(page.session.get("gd.glLost"), "1");
    assert.equal(page.session.get("gd.texStep"), "1");
  } finally {
    Date.now = realNow;
    delete nav.deviceMemory;
  }
});

test("a session that keeps losing its context stops reloading and says so", () => {
  let said = 0;
  for (let loss = 1; loss <= 3; loss++) {
    const { hidden } = stubGame({ onGraphicsLost: () => void said++ });
    hidden.contextLost();
    hidden.contextRestored();
    assert.equal(page.reloads, loss);
  }
  assert.equal(said, 0);
  const { hidden } = stubGame({ onGraphicsLost: () => void said++ });
  hidden.contextLost();
  assert.equal(said, 1, "at once, with no wait");
  hidden.contextRestored();
  assert.equal(page.reloads, 3, "and no fourth reload");
});

test("the art loaded is stale once the settings ask for another set, and only a menu reloads for it", () => {
  const { game, hidden, save } = stubGame();
  assert.equal(game.textureResStale(), false);
  assert.equal(game.reloadForTextures(), false);
  save.settings.performanceMode = true;
  assert.equal(game.textureResStale(), true, "Auto with the mode on wants the half-size set");
  // Never with a level open or opening.
  hidden.sim = { tick: 0 };
  assert.equal(game.canReload(), false);
  assert.equal(game.reloadForTextures(), false);
  hidden.sim = null;
  hidden.run = {};
  assert.equal(game.reloadForTextures(), false);
  hidden.run = null;
  hidden.loading = true;
  assert.equal(game.reloadForTextures(), false);
  hidden.loading = false;
  assert.equal(page.reloads, 0);
  assert.equal(game.reloadForTextures(), true);
  assert.equal(page.reloads, 1);
  // The player's own quality is not the mode's to change.
  save.settings.textureQuality = "high";
  assert.equal(game.textureResStale(), false);
  save.settings.textureQuality = "low";
  assert.equal(game.textureResStale(), true);
  // Before the game has booted there is nothing loaded to be stale.
  hidden.textureRes = null;
  assert.equal(game.textureResStale(), false);
  // The step down the session booted with is part of the question.
  hidden.textureRes = "hd";
  hidden.textureEnv = { pxWidth: 1366, pxHeight: 768, maxTextureSize: 16384, stepDown: 1 };
  save.settings.textureQuality = "auto";
  save.settings.performanceMode = false;
  assert.equal(game.textureResStale(), false);
});

test("the Support page's box reloads for the art: after the hint turning on, at once turning off", () => {
  const { game, save, stack } = stubGame();
  stack.push(screen("menu"));
  const support = new SupportScreen(game);
  stack.push(support);
  support.onPress("performance");
  assert.equal(save.settings.performanceMode, true);
  const hint = stack.top;
  assert.ok(hint instanceof InfoScreen);
  assert.equal(hint.text, PERFORMANCE_HINT_RELOAD);
  assert.equal(page.reloads, 0, "not before the hint has been read");
  hint.onPress("ok");
  assert.equal(page.reloads, 1);
  assert.equal(stack.top, support);

  // Off again, as a game booted with the mode on: the half-size set is loaded.
  const on = stubGame({ textureRes: "hd" });
  on.save.settings.performanceMode = true;
  const page2 = new SupportScreen(on.game);
  on.stack.push(page2);
  page.reloads = 0;
  page2.onPress("performance");
  assert.equal(on.save.settings.performanceMode, false);
  assert.equal(on.stack.top, page2, "turning off says nothing");
  assert.equal(page.reloads, 1);
});

test("the Support page's box reloads nothing when the art stays the same", () => {
  // Medium, and its half-size set loaded: the mode changes nothing about the art.
  const { game, save, stack } = stubGame({ textureRes: "hd" });
  save.settings.textureQuality = "medium";
  const support = new SupportScreen(game);
  stack.push(support);
  support.onPress("performance");
  const hint = stack.top;
  assert.ok(hint instanceof InfoScreen);
  assert.equal(hint.text, PERFORMANCE_HINT);
  hint.onKey("Enter", true);
  assert.equal(page.reloads, 0);
  support.onPress("performance");
  assert.equal(page.reloads, 0);
});

test("the reload hint is plain and names none of the plumbing", () => {
  assert.equal(
    PERFORMANCE_HINT_RELOAD,
    "Runs the game faster on slower devices with simpler visuals: no particles, fewer screen effects, plain backgrounds, less decoration, and a lower resolution when needed. Levels play exactly the same. The game will reload when you press OK.",
  );
  for (const text of [PERFORMANCE_HINT_RELOAD, OFFER_TEXT]) {
    for (const word of ["DPR", "pixel ratio", "shader", "fps", "frame cap", "render", "texture", "GPU", "WebGL", "sheet"]) {
      assert.ok(!text.toLowerCase().includes(word.toLowerCase()), word);
    }
  }
});

test("the Video page reloads only when its quality wants other art than is loaded", () => {
  const apply = (from: SaveV1["settings"]["textureQuality"], to: SaveV1["settings"]["textureQuality"], loaded: TextureRes, mode = false): number => {
    const { game, save, stack } = stubGame({ textureRes: loaded, say: () => undefined });
    save.settings.textureQuality = from;
    save.settings.performanceMode = mode;
    const video = new VideoOptionsScreen(game);
    stack.push(video);
    (video as unknown as { quality: string }).quality = to;
    page.reloads = 0;
    (video as unknown as { apply(): void }).apply();
    assert.equal(save.settings.textureQuality, to);
    return page.reloads;
  };
  assert.equal(apply("auto", "high", "uhd"), 0, "Auto and High are the same art with the mode off");
  assert.equal(apply("high", "auto", "uhd"), 0);
  assert.equal(apply("auto", "medium", "uhd"), 1);
  assert.equal(apply("auto", "low", "uhd"), 1);
  assert.equal(apply("medium", "low", "hd"), 1);
  // With the mode on, Auto is the half-size set: Medium is the same art, High is not.
  assert.equal(apply("auto", "medium", "hd", true), 0);
  assert.equal(apply("auto", "high", "hd", true), 1);
});

test("icon pages the menus brought in are let go when the main menu is back", () => {
  const { hidden, stack, calls } = stubGame();
  stack.push(screen("loading"));
  hidden.backAtMenu();
  stack.replace(screen("menu"));
  hidden.backAtMenu();
  hidden.backAtMenu();
  assert.equal(calls.released, 0, "nothing at boot, nothing while it stays up");
  stack.push(screen("icons"));
  hidden.backAtMenu();
  assert.equal(calls.released, 0);
  stack.pop();
  hidden.backAtMenu();
  assert.equal(calls.released, 1);
  hidden.backAtMenu();
  assert.equal(calls.released, 1, "once");
});

test("a level being opened lets the menus' icon pages go before it asks for its own", () => {
  // The order is the whole point: let go after the level's pages were asked
  // for, the player would start the level without them.
  const begin = String((Game.prototype as unknown as { begin: unknown }).begin);
  const release = begin.indexOf("releaseLevelArt");
  const preload = begin.indexOf("preloadPlayerPages");
  assert.ok(release >= 0, "art is let go as a level opens");
  assert.ok(preload > release, "and before the level's pages are asked for");
});

test("art gone stale over an open level is put right at the main menu, and only there", () => {
  // The offer taken over the pause menu: the mode is on, the full-size art still loaded.
  const { hidden, save, stack, calls } = stubGame({ sim: { tick: 0 }, run: {} });
  stack.push(screen("menu"));
  hidden.backAtMenu();
  stack.push(screen("levels"));
  stack.push(screen("play"));
  hidden.backAtMenu();
  save.settings.performanceMode = true;
  hidden.backAtMenu();
  assert.equal(page.reloads, 0, "not in the level");
  // The level is left for the level select: still nothing.
  stack.pop();
  hidden.sim = null;
  hidden.run = null;
  hidden.backAtMenu();
  assert.equal(page.reloads, 0);
  // Back at the main menu the game starts over, and frees nothing first.
  stack.pop();
  hidden.backAtMenu();
  assert.equal(page.reloads, 1);
  assert.equal(calls.released, 0);
  // Staying there does not reload again.
  hidden.backAtMenu();
  assert.equal(page.reloads, 1);
});
