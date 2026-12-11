// The flash and the pop a spider's jump gives the player.
//
// Beside its circles and its gust (circleWaves.ts, spiderDash.ts),
// playSpiderDashEffect turns the player white and pops the spider:
//
// - flashPlayer(0.3, 0.05, white, white) sets both of the player's colours to
//   white at once — the icon, the vehicle, the robot and the spider, through
//   setColor and setSecondColor, but not the outline (updateGlowColor is not
//   called) — and keeps the time. PlayerObject::update then holds the white
//   for 0.05 s and blends back to the player's own colours over 0.3 s,
//   GameToolbox::multipliedColorValue moving each channel from white towards
//   the colour and cutting it to a whole number. So it applies to whatever
//   the player is, a cube a spider pad took as much as the spider itself.
// - The spider's sprite (+1744, the GJSpiderSprite) has its tag-10 action
//   stopped, its scale set to 0.4, and a CCScaleTo back to 1 over 0.45 s
//   wrapped in a CCEaseElasticOut of period 0.35, tagged 10. Only the spider
//   shows it; resetObject stops it and puts the scale back to 1.
//
// A new jump restarts both. They are visual only and age on the
// simulation's clock, as the gust does, so a pause holds them.
// [gdp PlayerObject::playSpiderDashEffect :145877-145885 (0x3E99999A = 0.3,
//  0x3D4CCCCD = 0.05, 0xFFFFFF; 0x3ECCCCCD = 0.4, 0x3EE66666 = 0.45,
//  0x3EB33333 = 0.35); spiderTestJumpY :156477-156485 and spiderTestJumpX
//  :156963-156969, the spider pad's and orb's copies; flashPlayer
//  :145665-145684 (+1640 the start, +1648 the length, +1652 the hold);
//  PlayerObject::update :160952-160993; GameToolbox::multipliedColorValue
//  :43177-43217; resetObject :153631-153632]

import { elasticOut } from "../engine/math";
import type { Rgb } from "./colors";

/** How long the player takes to come back from white. [:145879 (1050253722 = 0x3E99999A)] */
export const SPIDER_FLASH_SECONDS = Math.fround(0.3);
/** How long it stays white first. [:145879 (1028443341 = 0x3D4CCCCD)] */
export const SPIDER_FLASH_HOLD = Math.fround(0.05);
/** The scale the spider pops from. [:145881 (1053609165 = 0x3ECCCCCD)] */
export const SPIDER_POP_FROM = Math.fround(0.4);
/** The CCScaleTo back to 1. [:145882 (0x3EE66666)] */
export const SPIDER_POP_SECONDS = Math.fround(0.45);
/** Its CCEaseElasticOut's period. [:145883 (0x3EB33333)] */
export const SPIDER_POP_PERIOD = Math.fround(0.35);

const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/**
 * How far back from the flash's colour the player is, `age` seconds after
 * the flash: 0 still the flash's colour, 1 its own again. It holds for
 * `hold`, then moves evenly over `length`. [gdp PlayerObject::update
 * :160952-160993 (elapsed ≤ 0 leaves the flash's colour; at `length` the
 * start goes back to −1 and the own colours return)]
 */
export function flashProgress(age: number, length: number, hold: number): number {
  const elapsed = age - hold;
  if (elapsed >= length) return 1;
  if (elapsed <= 0) return 0;
  return Math.fround(elapsed / length);
}

/**
 * GameToolbox::multipliedColorValue: `from` moved `t` of the way to `to`,
 * each channel cut to a whole number; `t` at or past 1 is `to`, at or under 0
 * `from`. [:43177-43217]
 */
export function multipliedColour(from: Rgb, to: Rgb, t: number): Rgb {
  if (t >= 1) return { r: to.r, g: to.g, b: to.b };
  if (t <= 0) return { r: from.r, g: from.g, b: from.b };
  const ch = (a: number, b: number): number => Math.trunc(Math.fround(a + Math.fround((b - a) * t)));
  return { r: ch(from.r, to.r), g: ch(from.g, to.g), b: ch(from.b, to.b) };
}

/** The colour `own` shows `age` seconds after a spider's flash. */
export function spiderFlashColour(own: Rgb, age: number): Rgb {
  return multipliedColour(WHITE, own, flashProgress(age, SPIDER_FLASH_SECONDS, SPIDER_FLASH_HOLD));
}

/** The spider's scale `age` seconds after its pop: 0.4 springing back to 1. */
export function spiderPopScale(age: number): number {
  if (age >= SPIDER_POP_SECONDS) return 1;
  if (age <= 0) return SPIDER_POP_FROM;
  return SPIDER_POP_FROM + (1 - SPIDER_POP_FROM) * elasticOut(age / SPIDER_POP_SECONDS, SPIDER_POP_PERIOD);
}

/** What the flash and the pop do to one player's drawing now. */
export interface PlayerLook {
  /** Colours 1 and 2 as they show: white blending back to the player's own. */
  p1: Rgb;
  p2: Rgb;
  /** The spider's scale inside the player. */
  spiderScale: number;
}

/** When each player last jumped as a spider, on the simulation's clock. */
export class SpiderJumpLooks {
  private readonly born: [number, number] = [-Infinity, -Infinity];

  /** Player `which` jumped `born` seconds into the run. */
  add(which: 1 | 2, born: number): void {
    this.born[which - 1] = born;
  }

  /** Whether player `which` is still flashing or popping at `seconds`. */
  active(which: 1 | 2, seconds: number): boolean {
    const age = seconds - this.born[which - 1];
    return age >= 0 && age < Math.max(SPIDER_FLASH_HOLD + SPIDER_FLASH_SECONDS, SPIDER_POP_SECONDS);
  }

  /** How player `which`, in its own `p1` and `p2`, looks at `seconds`. */
  look(which: 1 | 2, p1: Rgb, p2: Rgb, seconds: number): PlayerLook {
    if (!this.active(which, seconds)) return { p1, p2, spiderScale: 1 };
    const age = seconds - this.born[which - 1];
    return { p1: spiderFlashColour(p1, age), p2: spiderFlashColour(p2, age), spiderScale: spiderPopScale(age) };
  }

  clear(): void {
    this.born[0] = -Infinity;
    this.born[1] = -Infinity;
  }
}
