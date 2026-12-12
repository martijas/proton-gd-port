// Where the death tracker and the Death Markers popup open from: the pause
// menu's skull and marker, and the level-complete skull.
// [2209 PauseLayer::onSideButtonPressed tags 2 and 3; EndLevelLayer::onDeathTracker]

import type { Game } from "../game/game";
import { DeathMarkerSettingsScreen } from "../ui/screens/deathMarkerSettings";
import { openDeathTracker } from "../ui/screens/deathTracker";
import { PAUSE_SIDE_HOOKS } from "../ui/screens/play";
import type { TrackedLevel } from "./run";

/** The level being played, as the tracker keys it. */
export function playedLevel(game: Game): TrackedLevel | null {
  const run = game.run;
  if (!run) return null;
  return { id: run.id, online: run.online !== undefined || run.demo === true };
}

PAUSE_SIDE_HOOKS.deathTracker = (game) => {
  const level = playedLevel(game);
  if (level && game.run) openDeathTracker(game, { level, name: game.run.name });
};
PAUSE_SIDE_HOOKS.deathMarkers = (game) => {
  game.stack.push(new DeathMarkerSettingsScreen(game, playedLevel(game)));
};
