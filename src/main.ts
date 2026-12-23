// The game's entry point.
//
// Builds the one Game, shows the loading screen while it decodes its art, and
// hands over to the menu. Everything after that is the screen stack's.

import { NoGraphicsError } from "./engine/gl/context";
import { Game } from "./game/game";
import { LoadingScreen, MainMenuScreen } from "./ui/screens/menu";
// The death tracker's buttons in the pause and level-complete menus.
import "./deathTracker/hooks";

const canvas = document.getElementById("gl") as HTMLCanvasElement | null;
const fallback = document.getElementById("fallback") as HTMLElement | null;

function fail(message: string): void {
  if (fallback) {
    fallback.hidden = false;
    const line = fallback.querySelector("[data-role=why]");
    if (line) line.textContent = message;
  }
  if (canvas) canvas.hidden = true;
}

/**
 * Whether the hidden readout was asked for: `perf=1` in the page's address,
 * or "gd.perf" set to "1" in the page's storage, which is the way in where
 * the address cannot be edited (the game inside the catalog's window).
 */
function readoutWanted(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get("perf") === "1") return true;
    return window.localStorage.getItem("gd.perf") === "1";
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (!canvas) throw new Error("The game could not start.");
  const game = new Game(canvas);
  game.onGraphicsLost = () => fail("The picture stopped working. Reload the page to keep playing.");
  // Handed over before boot, not after: the loop starts first so the loading
  // screen can animate, and the interesting failures are the ones that happen
  // during boot rather than after it.
  if (import.meta.env.DEV) (window as unknown as { gd: Game }).gd = game;

  const loading = new LoadingScreen(game);
  game.stack.push(loading);
  game.start();

  // Before boot, so it sees the art being loaded; and fetched only when asked
  // for, so nobody else pays for it.
  if (readoutWanted()) {
    try {
      (await import("./debug/perfReadout")).attachPerfReadout(game);
    } catch (e) {
      console.warn(e);
    }
  }

  // Four steps, so the bar means something rather than sitting at nothing and
  // then jumping to full.
  const STEPS = 4;
  let done = 0;
  await game.boot((what) => {
    loading.step(what, done / STEPS);
    done++;
  });
  loading.step("Ready", 1);

  const menu = new MainMenuScreen(game);
  game.onSaveReset = () => {
    game.stack.clearTo(new MainMenuScreen(game));
    // A new save is Performance Mode off and the full-size art: if the game
    // booted with smaller art, it starts over for it (never over a level).
    game.reloadForTextures();
  };
  game.stack.replace(menu);
}

void main().catch((e: unknown) => {
  console.error(e);
  fail(
    e instanceof NoGraphicsError
      ? "Your browser's graphics acceleration is off or not working. Turn on hardware acceleration in the browser's settings, or restart your computer, then reload."
      : e instanceof Error && e.message.includes("could not be loaded")
        ? "Some of the game's files are missing. Try reloading."
        : "The game could not start. Try reloading.",
  );
});
