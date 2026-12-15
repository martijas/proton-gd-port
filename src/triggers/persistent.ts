// Persistent Item Setup (3641): mark item or timer ids so a death restart
// keeps their values, and optionally zero them. Leaving the level drops them.
//
// [gdp GJBaseGameLayer::activatePersistentItemTrigger :459244-459387;
//  GJEffectManager::toggleItemPersistent :479657-479680,
//  transferPersistentItems :479697-479725,
//  updateCountForItem mirrors into the persistent map :487423-487426]

import type { TimerRun } from "./runtime";

/**
 * What a death restart of this visit carries into the next attempt. A timer
 * is marked by its id alone, whether or not it has been started: `timers`
 * and `timerRuns` hold only the marked timers that exist, which the restart
 * leaves as they are, running or not.
 * [gdp GJEffectManager::resetEffects :488233, :488255-488272 (every timer
 *  not in the set at +556 is erased, the rest untouched);
 *  toggleTimerPersistent :482130-482142 (ids only)]
 */
export interface PersistentCarry {
  readonly items: ReadonlyMap<number, number>;
  readonly timerIds: ReadonlySet<number>;
  readonly timers: ReadonlyMap<number, number>;
  readonly timerRuns: ReadonlyMap<number, TimerRun>;
}

/**
 * What a Persistent Item Setup fire works on. The maps are read through
 * this each time they are needed, as setCount can fire Count triggers and
 * leave its caller with other maps than it started with.
 */
export interface PersistentState {
  readonly items: Map<number, number>;
  readonly timers: Map<number, number>;
  readonly persistentItems: Map<number, number>;
  readonly persistentTimers: Set<number>;
  /** Sets an item's count as any trigger does, armed Count triggers included. */
  setCount(id: number, value: number): void;
}

/** Keys on a Persistent Item Setup trigger. [customObjectSetup :301172-301192] */
export interface PersistentSpec {
  item: number;
  persistent: boolean;
  targetAll: boolean;
  reset: boolean;
  timer: boolean;
}

export function persistentSpecOf(props: Record<number, string | undefined>): PersistentSpec {
  const flag = (k: number): boolean => {
    const v = props[k];
    return v !== undefined && Number(v) !== 0;
  };
  return {
    item: Math.trunc(Number(props[80] ?? 0)) || 0,
    persistent: flag(491),
    targetAll: flag(492),
    reset: flag(493),
    timer: flag(494),
  };
}

/**
 * Applies one Persistent Item Setup fire.
 *
 * Reset zeroes a timer only if that timer exists: marking an id never makes
 * a timer. Reset zeroes an item through setCount, so a Count trigger armed
 * on it fires.
 * [gdp GJBaseGameLayer::activatePersistentItemTrigger :459244-459387:
 *  timers, all :459316-459323 and one :459327-459336 (GJEffectManager::
 *  timerExists :474946-474949); items, all :459356-459374 (the ids copied
 *  first, updateCountForItem each, then removePersistentFromAllItems
 *  :476053-476056) and one :459378-459386]
 */
export function applyPersistentTrigger(spec: PersistentSpec, state: PersistentState, clampId: (id: number) => number): void {
  if (spec.timer) {
    const marked = state.persistentTimers;
    const timers = state.timers;
    if (spec.targetAll) {
      if (spec.reset) for (const id of [...marked]) if (timers.has(id)) timers.set(id, 0);
      if (!spec.persistent) marked.clear();
    } else {
      const id = clampId(spec.item);
      if (spec.persistent) marked.add(id);
      else marked.delete(id);
      if (spec.reset && timers.has(id)) timers.set(id, 0);
    }
    return;
  }
  if (spec.targetAll) {
    if (spec.reset) for (const id of [...state.persistentItems.keys()]) state.setCount(id, 0);
    if (!spec.persistent) state.persistentItems.clear();
    return;
  }
  const id = clampId(spec.item);
  if (spec.persistent) state.persistentItems.set(id, state.items.get(id) ?? 0);
  else state.persistentItems.delete(id);
  if (spec.reset) state.setCount(id, 0);
}

/**
 * Puts persistent values into the live maps after a death restart. Only a
 * marked timer that existed comes back; a marked id with no timer stays
 * without one. [gdp GJEffectManager::transferPersistentItems :479697-479725;
 *  resetEffects :488255-488272]
 */
export function transferPersistent(
  items: Map<number, number>,
  timers: Map<number, number>,
  timerRuns: Map<number, TimerRun>,
  carry: PersistentCarry,
): void {
  for (const [id, n] of carry.items) {
    if (n === 0) items.delete(id);
    else items.set(id, n);
  }
  for (const [id, n] of carry.timers) {
    if (!carry.timerIds.has(id)) continue;
    timers.set(id, n);
    const run = carry.timerRuns.get(id);
    if (run) timerRuns.set(id, run);
  }
}
