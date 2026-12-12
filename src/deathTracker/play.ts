// What the play screen calls on the death tracker: a death, a finish and a
// pause, worked out from the game as it stands.

import type { Game } from "../game/game";
import { GAME_GROUND_Y } from "../physics/constants";
import { TICK_RATE } from "../physics/types";
import { markerViewRect } from "../render/deathMarkers";

function attemptSeconds(game: Game): number {
  const run = game.run;
  const sim = game.sim;
  if (!run?.tracker || !sim) return 0;
  return Math.max(0, (sim.tick - run.tracker.startTick) / TICK_RATE);
}

/**
 * A death: recorded when the game would record it, and maybe the death
 * markers. Returns how long the respawn waits for the markers, 0 for none.
 * [2209 PlayLayer::destroyPlayer]
 */
export function trackDeath(game: Game, percent: number, newBest: boolean, best: number): number {
  const run = game.run;
  const sim = game.sim;
  const tracker = run?.tracker;
  if (!run || !sim || !tracker) return 0;
  return tracker.died({
    x: sim.state.x,
    y: sim.state.y + GAME_GROUND_Y,
    pct: percent,
    steps: sim.tick - tracker.startTick,
    practice: run.practice,
    fromStartPos: sim.startPosition >= 0 || sim.spoofedStart,
    cheated: !game.runSaves(),
    platformer: run.level.header.platformer,
    newBest,
    best,
    attemptSeconds: attemptSeconds(game),
    view: markerViewRect(game),
  });
}

/** A finish. [2209 PlayLayer::levelComplete] */
export function trackCompletion(game: Game): void {
  const run = game.run;
  const sim = game.sim;
  if (!run?.tracker || !sim) return;
  run.tracker.completed(run.practice, sim.startPosition >= 0 || sim.spoofedStart, !game.runSaves(), attemptSeconds(game));
}

/** The pause menu opened: the play time so far is counted. [2209 PlayLayer::pauseGame: dtFlushCells, dtCommitPlaytime] */
export function trackPause(game: Game): void {
  const run = game.run;
  if (!run?.tracker || !game.sim || game.sim.state.dead || game.sim.state.finished) return;
  run.tracker.commit(attemptSeconds(game), run.practice, !game.runSaves());
}
