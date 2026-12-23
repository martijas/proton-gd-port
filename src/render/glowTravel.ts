// Where a trigger can carry an object, worked out once a level from the
// triggers as they are placed, without playing it. Performance Mode's soft
// glow (drawList.ts, softGlowGuard) keeps a gradient that can come to lie on
// a hazard, and a hazard a Move brings up to a light has to count as being
// there.
//
// Two movements are bounded, the two a level mostly moves its hazards with:
// a plain Move (901) by its offsets, and a plain Rotate (1346) by the
// distance to its centre. Whatever else moves a group, or moves it in a way
// that depends on the play, leaves it without a bound: the answer is then
// "anywhere", never a guess. Draw-only: nothing here is read by the sim.

import type { Level, LevelObject } from "../level/types";
import { flag, int, MOVEMENT_TRIGGERS, num, parseTrigger } from "../triggers/spec";

/** Elastic and Back, the easings that pass their ends (key 30). [easing.ts] */
const OVERSHOOTS: ReadonlySet<number> = new Set([4, 5, 6, 16, 17, 18]);

/**
 * How long the way of an eased Move is, in offsets: 1 for a curve that only
 * goes forward. Bounce falls back three times; Back passes an end by under a
 * fifth; Elastic swings about its end with a period of `rate`, each swing
 * 2^(-5 rate) of the one before.
 * [easing.ts easedValue, bounceTime]
 */
function wander(easing: number, rate: number): number {
  if (easing >= 7 && easing <= 9) return 2;
  if (easing >= 16 && easing <= 18) return 1.5;
  if (easing >= 4 && easing <= 6) {
    const period = rate > 0 ? rate : 2;
    return 1 + 2 / (1 - Math.pow(2, -5 * period));
  }
  return 1;
}

/** What the triggers aimed at one group can do to it. */
interface GroupTravel {
  /** How far its Moves can shift it from rest: x0..x1 and y0..y1, an end ±Infinity for no bound. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** The centre groups (key 71) of its plain Rotates. */
  centres: number[];
  /** Those groups' main objects, once asked for (mainsOf). */
  mains?: number[];
  /** A Rotate turns its members, about a centre or where they stand. */
  turns: boolean;
  /** The length of the way its Moves take it along, there and back counted; Infinity for no bound. */
  path: number;
}

/**
 * Into `out`, the box an object's own position stays in through any play of
 * the level: out[0]..out[1] in x and out[2]..out[3] in y, an end ±Infinity
 * where nothing bounds it; out[4] is 1 when a trigger can also turn the
 * object, so its own box is to be taken at its widest.
 */
export type TravelBox = (object: LevelObject, out: Float64Array) => void;

/**
 * The travel of every object in `level`. `movingGroups` and `carried` are the
 * trigger index's (TriggerIndex.movingGroups, carriedObjects): an object in
 * neither stays where it rests.
 *
 * A group's bound is the sum of what each trigger aimed at it can add:
 *  - Move (901) with plain offsets (keys 28, 29): the offset, on the side it
 *    points to. An Elastic or Back easing passes both ends of it: one offset
 *    back and two forward. Touched or spawned, it can fire once for each
 *    player: twice. With Multi Trigger (key 87) it can fire again without
 *    end: no bound on the axes it moves. Locked to the player or the camera
 *    on an axis (keys 58, 59, 141, 142): no bound on that axis.
 *  - Move to a target (key 100) or dynamic (key 397): no bound.
 *  - Rotate (1346), plain: the group turns about its centre group's main
 *    object (its parent, key 274, else its only member), or on the spot with
 *    none. An object stays within its distance to that object, stretched
 *    by the whole length of the way the Moves take either along (the turn
 *    is about the centre where it is by then, and the object's own Moves
 *    come on top of it, a Move both share included). The centre may itself
 *    be moved, but not turned about a third object, and an object with two
 *    centres, or two groups turned about one, has no bound.
 *  - An object that is the centre of its own Rotate stays where its Moves
 *    put it, as in the game: the turn is about where the object stands
 *    (runtime.ts listM). The bound kept here is wider than that, from when
 *    the port turned such an object about a point off itself: the length of
 *    its way in any direction when only groups listed before the turned one
 *    move it, and no bound when one listed after it does. The same goes for
 *    such an object as another's centre. Wider than needed, never too tight.
 *  - Rotate that aims or follows (keys 100, 394), every other movement
 *    trigger, a keyframe, a UI trigger, a group a spawn remaps to (key 442)
 *    or a Rotate whose centre a spawn remaps, and a moving group no trigger
 *    here accounts for: no bound.
 * An object an Advanced Follow's leader carries has none either.
 * [spec.ts buildTriggerIndex (what makes a group a moving one, mirrored
 *  here); runtime.ts runMove, runRotate, rotateGroup, mainObject, activate]
 */
export function travelBoxes(
  level: Level,
  movingGroups: ReadonlySet<number> | undefined,
  carried: ReadonlySet<number> | undefined,
): TravelBox {
  const travel = new Map<number, GroupTravel>();
  const of = (g: number): GroupTravel => {
    let t = travel.get(g);
    if (!t) travel.set(g, (t = { x0: 0, x1: 0, y0: 0, y1: 0, centres: [], turns: false, path: 0 }));
    return t;
  };
  const unbounded = (g: number): void => {
    if (!(g > 0)) return;
    const t = of(g);
    t.x0 = t.y0 = -Infinity;
    t.x1 = t.y1 = Infinity;
    t.path = Infinity;
  };
  const moves = movingGroups !== undefined && movingGroups.size > 0;

  // A group's parents (key 274), for a Rotate's centre; and what the spawns
  // remap, which sends a trigger's groups elsewhere as it fires.
  const parents = new Map<number, number[]>();
  const remapped = new Set<number>();
  if (moves) {
    for (const o of level.objects) {
      const named = o.props[274];
      if (named) {
        for (const part of named.split(".")) {
          const g = Math.trunc(Number(part));
          if (!(g > 0)) continue;
          const list = parents.get(g);
          if (list) list.push(o.index);
          else parents.set(g, [o.index]);
        }
      }
      const remap = o.props[442];
      if (remap) {
        const parts = remap.split(".").map((v) => Math.trunc(Number(v)));
        for (let k = 0; k + 1 < parts.length; k += 2) {
          if (parts[k] > 0) remapped.add(parts[k]);
          unbounded(parts[k + 1]);
        }
      }
    }
    for (const o of level.objects) {
      // A keyframe (3032) names the group its animation moves; a UI trigger
      // (3613) pins its group to the screen.
      if (o.id !== 3032 && o.id !== 3613 && !MOVEMENT_TRIGGERS.has(o.id)) continue;
      const s = parseTrigger(o);
      if (o.id === 901 && !flag(s, 100) && !(flag(s, 397) && s.target2 > 0)) {
        if (s.target <= 0) continue;
        const t = of(s.target);
        // Without Multi Trigger it fires once for a player: once when passed,
        // and at most once for each of the two when touched or spawned. With
        // it, whenever it is reached again. [runtime.ts activate, hasFired]
        const again = s.multi;
        const times = s.spawnTriggered || s.touch ? 2 : 1;
        const over = OVERSHOOTS.has(s.easing);
        const dx = num(s, 28) * times;
        const dy = num(s, 29) * times;
        if (flag(s, 58) || flag(s, 141) || (again && dx !== 0)) {
          t.x0 = -Infinity;
          t.x1 = Infinity;
          t.path = Infinity;
        } else {
          t.x0 += Math.min(dx, 0) * (over ? 2 : 1) - (over ? Math.max(dx, 0) : 0);
          t.x1 += Math.max(dx, 0) * (over ? 2 : 1) - (over ? Math.min(dx, 0) : 0);
        }
        if (flag(s, 59) || flag(s, 142) || (again && dy !== 0)) {
          t.y0 = -Infinity;
          t.y1 = Infinity;
          t.path = Infinity;
        } else {
          t.y0 += Math.min(dy, 0) * (over ? 2 : 1) - (over ? Math.max(dy, 0) : 0);
          t.y1 += Math.max(dy, 0) * (over ? 2 : 1) - (over ? Math.min(dy, 0) : 0);
        }
        t.path += (Math.abs(dx) + Math.abs(dy)) * wander(s.easing, s.easingRate);
        continue;
      }
      if (o.id === 1346 && !flag(s, 100) && !flag(s, 394) && !remapped.has(s.target2)) {
        if (s.target <= 0) continue;
        const t = of(s.target);
        t.turns = true;
        if (s.target2 > 0) t.centres.push(s.target2);
        continue;
      }
      unbounded(s.target);
      if (o.id === 3016) unbounded(s.target2);
      if (o.id >= 3006 && o.id <= 3008) unbounded(int(s, 226));
    }
    for (const g of movingGroups) if (!travel.has(g)) unbounded(g);
  }

  // The members of the groups a Rotate turns about, to find each one's main
  // object: asked for only by a level that has such a Rotate.
  let members: Map<number, number[]> | null = null;
  const mainObjects = (centre: number, into: Set<number>): void => {
    const named = parents.get(centre);
    if (named) {
      for (const index of named) into.add(index);
      return;
    }
    if (!members) {
      members = new Map();
      const wanted = new Set<number>();
      for (const t of travel.values()) for (const c of t.centres) wanted.add(c);
      for (const o of level.objects) {
        for (const g of o.groups) {
          if (!wanted.has(g)) continue;
          const list = members.get(g);
          if (list) list.push(o.index);
          else members.set(g, [o.index]);
        }
      }
    }
    const list = members.get(centre);
    if (list && list.length === 1) into.add(list[0]);
  };

  /** The main objects a group's Rotates turn it about: none when it only spins. */
  const mainsOf = (t: GroupTravel): number[] => {
    if (!t.mains) {
      const found = new Set<number>();
      for (const c of t.centres) mainObjects(c, found);
      t.mains = [...found];
    }
    return t.mains;
  };

  /**
   * One object's shift by its groups' Moves, into `sum`, and its Rotates'
   * pivots, into `pivots`. Into `way`: the length of the way its Moves take
   * it along; how many of its groups are turned about a pivot; and the
   * length of the Moves of the groups it lists before and after the one
   * that is (of the last such, with several). Answers whether a Rotate
   * turns it at all.
   */
  const sum = new Float64Array(4);
  const way = new Float64Array(4);
  const shiftOf = (object: LevelObject, pivots: Set<number>): boolean => {
    let turns = false;
    let path = 0;
    let centred = 0;
    let before = 0;
    let after = 0;
    sum[0] = sum[1] = sum[2] = sum[3] = 0;
    for (const g of object.groups) {
      if (!movingGroups!.has(g)) continue;
      const t = travel.get(g);
      if (!t) {
        sum[0] = sum[2] = -Infinity;
        sum[1] = sum[3] = Infinity;
        path = after = Infinity;
        continue;
      }
      sum[0] += t.x0;
      sum[1] += t.x1;
      sum[2] += t.y0;
      sum[3] += t.y1;
      path += t.path;
      if (t.turns) turns = true;
      const mains = mainsOf(t);
      if (mains.length > 0) {
        centred++;
        before += after;
        after = 0;
        for (const index of mains) pivots.add(index);
      } else {
        after += t.path;
      }
    }
    way[0] = path;
    way[1] = centred;
    way[2] = before;
    way[3] = after;
    return turns;
  };
  /**
   * `sum` as it stands, for an object that is the centre of its own Rotate
   * and of no other: left alone when no other group moves it, widened to
   * the length of its way all round when only groups listed before the
   * turned one do, and false, for no bound, when one listed after it does.
   * (Wider than the runtime needs since it turns an object about where it
   * stands: see the note on travelBoxes.)
   */
  const ownCentre = (): boolean => {
    if (way[3] > 0) return false;
    if (way[2] > 0) {
      sum[0] = Math.min(sum[0], -way[0]);
      sum[1] = Math.max(sum[1], way[0]);
      sum[2] = Math.min(sum[2], -way[0]);
      sum[3] = Math.max(sum[3], way[0]);
    }
    return true;
  };
  const anywhere = (out: Float64Array): void => {
    out[0] = out[2] = -Infinity;
    out[1] = out[3] = Infinity;
    out[4] = 1;
  };
  const pivots = new Set<number>();
  const pivotsOfPivot = new Set<number>();

  return (object, out) => {
    out[0] = out[1] = object.x;
    out[2] = out[3] = object.y;
    out[4] = 0;
    if (carried !== undefined && carried.has(object.index)) return anywhere(out);
    if (!moves || object.groups.length === 0) return;
    pivots.clear();
    if (shiftOf(object, pivots)) out[4] = 1;
    // Turned about itself it only spins (ownCentre); about one other object
    // it keeps to a circle about wherever that object has been moved to.
    const own = pivots.delete(object.index);
    if (pivots.size === 0) {
      if (own && (way[1] > 1 || !ownCentre())) return anywhere(out);
      out[0] += sum[0];
      out[1] += sum[1];
      out[2] += sum[2];
      out[3] += sum[3];
      return;
    }
    if (pivots.size > 1 || own || way[1] > 1) return anywhere(out);
    const far = way[0];
    const [index] = pivots;
    const pivot = level.objects[index];
    if (!pivot || (carried !== undefined && carried.has(index))) return anywhere(out);
    pivotsOfPivot.clear();
    shiftOf(pivot, pivotsOfPivot);
    const pivotOwn = pivotsOfPivot.delete(index);
    if (pivotsOfPivot.size > 0 || way[1] > 1 || (pivotOwn && !ownCentre())) return anywhere(out);
    // The turn is about where the centre is as it goes, and the object's own
    // Moves are added to what the turn makes of it: each can stretch the
    // distance between the two by the whole length of its way, a group both
    // are in included. [runtime.ts rotateGroup, listM]
    const radius = Math.hypot(object.x - pivot.x, object.y - pivot.y) + far + way[0];
    out[0] = pivot.x + sum[0] - radius;
    out[1] = pivot.x + sum[1] + radius;
    out[2] = pivot.y + sum[2] - radius;
    out[3] = pivot.y + sum[3] + radius;
  };
}
