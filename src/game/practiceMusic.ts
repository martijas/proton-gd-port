import { shopItemOwned, type SaveV1 } from "../save/schema";

/**
 * Whether the level's own music plays in practice: the Music Unlocker
 * bought and its Practice Music Sync switch on. The game works it out once,
 * as the level opens, so a change made from the pause menu waits for the
 * next visit.
 *
 * The game's other way in, option 0125 on one of the player's own editor
 * levels, needs the editor, which the port does not have: no level here is
 * of that kind, so that half is always false.
 * [gdp PlayLayer::toggleMusicInPractice :87472-87489 (+10909);
 *  GameStatsManager::isItemEnabled :357607-357624 (owned and switched on)]
 */
export function musicInPractice(save: Pick<SaveV1, "shopItems" | "settings">): boolean {
  return save.settings.practiceMusicSync && shopItemOwned(save, 12, 17);
}
