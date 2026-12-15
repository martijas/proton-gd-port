// The list of checkpoints a run keeps, and the marker each one leaves in the
// level: the green gem (checkpoint_01_001.png, object id 44) standing where
// the player was when it was made.
//
// The marker is made with the checkpoint and is an object of the level from
// the moment the checkpoint is stored; taking a checkpoint away takes its
// marker with it. It has no glow sprite — only an object read from a level
// string gets one (addGlow, from objectFromVector alone) — so the removeGlow
// the game calls on it as it goes does nothing.
// [gdp PlayLayer::createCheckpoint :105208-105221; storeCheckpoint
//  :93925-93937; removeCheckpoint :93837-93876; markCheckpoint
//  :105241-105268; GameObject::removeGlow :166205-166216; addGlow's one
//  caller :184195]

import type { SimSnapshot } from "../physics/types";

/** A place a practice run, or a platformer's checkpoint object, can come back to. */
export interface Checkpoint {
  snapshot: SimSnapshot;
  /** The step it was made at (+3064), which the automatic checkpoints space themselves by. */
  tick: number;
  /** Where its marker stands: where the player was, in the port's own y (the game's less 90). */
  x: number;
  y: number;
  /**
   * Its marker is not shown (GameObject::makeInvisible): a platformer's
   * checkpoint object's own, and in a platformer's practice every one but
   * the newest.
   * [gdp PlayLayer::postUpdate :105345-105346; markCheckpoint :105256-105264]
   */
  hidden?: boolean;
}

/** How many checkpoints are kept: one more drops the oldest. [gdp PlayLayer::storeCheckpoint :93934-93935 (0x32)] */
export const CHECKPOINT_LIMIT = 50;

/**
 * Keeps a checkpoint, its marker with it, and forgets the oldest — marker
 * and all — once there are more than 50.
 * [gdp PlayLayer::storeCheckpoint :93925-93937; removeCheckpoint(…, 1)
 *  :93850-93861]
 */
export function storeCheckpoint(list: Checkpoint[], c: Checkpoint): void {
  list.push(c);
  if (list.length > CHECKPOINT_LIMIT) list.shift();
}

/**
 * markCheckpoint, after it has stored the new one: in a platformer's
 * practice the marker before the newest stops showing, so only the newest
 * is seen.
 * [gdp PlayLayer::markCheckpoint :105256-105264 (+10734 the platformer,
 *  +10908 practice)]
 */
export function hidePreviousMarker(list: Checkpoint[], platformerPractice: boolean): void {
  if (platformerPractice && list.length > 1) list[list.length - 2].hidden = true;
}

/**
 * Takes the newest checkpoint away, and its marker. In a platformer's
 * practice the one before it then shows its marker again, whatever hid it,
 * and counts as made now (`tick`), so the next automatic one waits its full
 * gap from here. False when there was none.
 * [gdp PlayLayer::removeCheckpoint(…, 0) :93849-93874 (makeVisible :93872,
 *  +3064 from the layer's +816 :93873)]
 */
export function removeLastCheckpoint(list: Checkpoint[], platformerPractice: boolean, tick: number): boolean {
  if (list.pop() === undefined) return false;
  if (platformerPractice && list.length > 0) {
    const last = list[list.length - 1];
    last.hidden = false;
    last.tick = tick;
  }
  return true;
}
