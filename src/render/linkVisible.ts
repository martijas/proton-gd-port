// Link Visible (3662): the groups whose objects show together.
//
// The object does nothing when it is reached. At load the game collects the
// target group (key 51) of every Link Visible object, and each group's
// objects become one set; groups that share an object are joined into one
// set. When the cull finds any object of a set on screen, every object of
// the set that is not switched off by a group is shown too, off screen or
// not.
//
// [gdp GJBaseGameLayer::generateVisibilityGroups :457154-457359 (the link id
//  at object +736 zeroed and key 51 collected :457216-457236; one id a
//  group, sets sharing an object joined :457242-457319; each set's objects,
//  each once :457323-457355); read by preUpdateVisibility :452794-452798,
//  :452838-452839, :452878-452879, :452888-452921]

import type { Level } from "../level/types";
import { clampGroupId } from "../level/decode";

export interface LinkSets {
  /** Each object's set, as an index into `members`, or -1 for an object in none. */
  readonly setOf: Int32Array;
  /** The objects of each set, each once. */
  readonly members: readonly Int32Array[];
}

const LINK_VISIBLE_ID = 3662;

/** The level's Link Visible sets, or null for a level with no such object. */
export function buildLinkSets(level: Level): LinkSets | null {
  const targets = new Set<number>();
  for (const o of level.objects) {
    if (o.id !== LINK_VISIBLE_ID) continue;
    targets.add(clampGroupId(Math.trunc(Number(o.props[51] ?? 0)) || 0));
  }
  if (targets.size === 0) return null;

  const byGroup = new Map<number, number[]>();
  for (const o of level.objects) {
    for (const g of o.groups) {
      if (!targets.has(g)) continue;
      let list = byGroup.get(g);
      if (!list) byGroup.set(g, (list = []));
      list.push(o.index);
    }
  }

  // The game's pass: a new id for each target group; an object already in a
  // set drags that whole set into the new one. [:457242-457319]
  const link = new Int32Array(level.objects.length);
  const sets = new Map<number, Set<number>>();
  let next = 0;
  for (const group of targets) {
    const id = ++next;
    const mine = new Set<number>([group]);
    sets.set(id, mine);
    const older = new Set<number>();
    for (const o of byGroup.get(group) ?? []) {
      if (link[o] > 0) older.add(link[o]);
      link[o] = id;
    }
    for (const old of older) {
      for (const g of sets.get(old) ?? []) {
        mine.add(g);
        for (const o of byGroup.get(g) ?? []) link[o] = id;
      }
      sets.delete(old);
    }
  }

  const setOf = new Int32Array(level.objects.length).fill(-1);
  const members: Int32Array[] = [];
  for (const groups of sets.values()) {
    const at = members.length;
    const list: number[] = [];
    for (const g of groups) {
      for (const o of byGroup.get(g) ?? []) {
        if (setOf[o] >= 0) continue;
        setOf[o] = at;
        list.push(o);
      }
    }
    members.push(Int32Array.from(list));
  }
  return { setOf, members };
}
