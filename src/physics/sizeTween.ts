// The bounce a size portal gives the player: its scale eases to the new size
// with an elastic overshoot. Only a look: every box is measured from the
// size itself, at once.
// [gdp PlayerObject::togglePlayerScale :150466-150484 (stopInternalAction 6,
//  then CCEaseElasticOut of CCScaleTo 0.5 s to +2016, tagged 6);
//  updatePlayerScale :147988-147993 (the same action stopped, the scale set)]

import { TICKS_PER_SECOND } from "./constants";

/** The size a mini player is drawn and measured at (+2016). */
const MINI_SIZE = 0.6;
/** CCScaleTo's duration. [gdp togglePlayerScale :150478 (0x3F000000)] */
export const SIZE_TWEEN_SECONDS = 0.5;
/** CCEaseElasticOut::create with no period given takes 0.3. */
const SIZE_TWEEN_PERIOD = 0.3;

/** cocos2d's CCEaseElasticOut::update. */
function elasticOut(t: number, period: number): number {
  if (t <= 0 || t >= 1) return Math.min(1, Math.max(0, t));
  return Math.pow(2, -10 * t) * Math.sin(((t - period / 4) * Math.PI * 2) / period) + 1;
}

export interface SizeTweened {
  mini: boolean;
  /** The player's clock, in ticks. */
  clock: number;
  /** The scale the tween started from; unread while `sizeAt` is below 0. */
  sizeFrom?: number;
  /** The clock when a size portal started the tween, or -1 (or absent) for none. */
  sizeAt?: number;
}

/** The scale the player is drawn at: its size, or the way there while the bounce runs. */
export function drawnSize(p: SizeTweened): number {
  const to = p.mini ? MINI_SIZE : 1;
  if (p.sizeAt === undefined || p.sizeAt < 0 || p.sizeFrom === undefined) return to;
  const t = (p.clock - p.sizeAt) / TICKS_PER_SECOND / SIZE_TWEEN_SECONDS;
  if (t >= 1) return to;
  return p.sizeFrom + (to - p.sizeFrom) * elasticOut(t, SIZE_TWEEN_PERIOD);
}
