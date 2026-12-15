// An object's colour groups: the groups whose pulses colour it, in the order
// the game applies them.
//
// The game fills the list once as the level starts, walking a sorted set of
// the groups a Pulse trigger can reach, so each object's list is in
// ascending group id whatever order the level string names its groups in,
// and holds each id once. groupColor then applies one group after another,
// each on top of the last, so with two groups pulsing at once the order
// shows.
//
// The game lists only the groups a Pulse trigger targets (or a spawn remap
// leads to), at most 10 of them; a group nothing pulses adds nothing here
// either, and an object is in at most 10 groups.
// [gdp PlayLayer::optimizeColorGroups :96556-96595; GameObject::
//  addToColorGroup :169721-169745; GameObject::groupColor :172908-172918]

import type { LevelObject } from "../level/types";

const cache = new WeakMap<readonly number[], readonly number[]>();

/** The object's groups from 1 to 9999, each once, lowest first. */
export function colourGroups(object: Pick<LevelObject, "groups">): readonly number[] {
  const groups = object.groups;
  if (groups.length < 2 && (groups.length === 0 || (groups[0] >= 1 && groups[0] <= 9999))) return groups;
  let list = cache.get(groups);
  if (!list || !sameSource(list, groups)) {
    const sorted = [...new Set(groups.filter((g) => g >= 1 && g <= 9999))].sort((a, b) => a - b);
    list = Object.assign(sorted, { from: groups.slice() });
    cache.set(groups, list);
  }
  return list;
}

/** Whether the cached list was made from the array as it is now (tests and tools edit groups in place). */
function sameSource(list: readonly number[], groups: readonly number[]): boolean {
  const from = (list as readonly number[] & { from: number[] }).from;
  if (from.length !== groups.length) return false;
  for (let i = 0; i < from.length; i++) if (from[i] !== groups[i]) return false;
  return true;
}

/**
 * The groups whose Alpha triggers fade the object: the same list, each group
 * once, so a group the level string names twice fades it once. The game
 * builds it as it builds the colour groups, from the groups an Alpha trigger
 * targets (or a spawn remap leads to), at most 10; a group nothing fades
 * is at 1, so leaving the others in changes nothing.
 * [gdp PlayLayer::optimizeOpacityGroups :96612-96651; GameObject::
 *  addToOpacityGroup :169823-169847 (the duplicate check :169834-169841);
 *  groupOpacityMod :170163-170182]
 */
export function opacityGroups(object: Pick<LevelObject, "groups">): readonly number[] {
  return colourGroups(object);
}
