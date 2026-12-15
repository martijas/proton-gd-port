// The squash and stretch a platformer cube does when it jumps standing still.
//
// animatePlatformerJump(k) runs one sequence, tagged 13, on the icon sprite
// (+373) and again on its glow (+376): three CCScaleTo legs, each in a
// CCEaseInOut of rate 2 and each divided by the gravity multiplier (+589).
// Upright it goes tall and thin (0.8, 1.35k) in 0.1 s, short and wide
// (1.1, 0.9) in 0.25 s, and back to (1, 1) in 0.15 s; lying on its side
// (the whole part of |rotation| in 46..134 or 226..314) the two axes trade.
// A CCScaleTo starts from the scale the node has when it starts, so a jump
// taken mid-squash carries on from there.
//
// exitPlatformerAnimateJump, while a sequence is still running, stops it and
// eases the scale back to (1, 1) in 0.1 s (rate 2, tag 14), from wherever it
// was; that time is not divided by the gravity multiplier.
// stopPlatformerJumpAnimation stops both and sets the scale to 1 at once.
//
// It is only a look. The player carries it, on its own clock, so it goes
// through checkpoints and replays with everything else.
// [gdp PlayerObject::animatePlatformerJump :145286-145388 (0x3F4CCCCD = 0.8,
//  a2 * 1.35, 0x3F8CCCCD = 1.1, 0x3F666666 = 0.9; 0.1, 0.25, 0.15 over +589);
//  exitPlatformerAnimateJump :142268-142294 (0x3DCCCCCD = 0.1, rate
//  0x40000000 = 2); stopPlatformerJumpAnimation :142312-142330]

/** The physics steps in a second, which the player's clock counts. */
const TICKS = 240;

export const SQUASH_STRETCH = Math.fround(0.8);
export const SQUASH_STRETCH_LONG = 1.35;
export const SQUASH_WIDE = Math.fround(1.1);
export const SQUASH_SHORT = Math.fround(0.9);
/** The three legs' lengths in seconds, before the gravity multiplier divides them. */
export const SQUASH_LEGS = [0.1, 0.25, 0.15] as const;
/** exitPlatformerAnimateJump's ease back. */
export const SQUASH_EXIT_SECONDS = Math.fround(0.1);

/** One squash, as the player keeps it. Never changed in place. */
export interface JumpSquash {
  /** The player's clock when the sequence started. */
  readonly start: number;
  /** animatePlatformerJump's factor: 1.2 off a red pad, else 1. */
  readonly k: number;
  /** The player lay on its side, so the axes trade. */
  readonly side: boolean;
  /** The gravity multiplier at the start, which divides the legs. */
  readonly gravity: number;
  /** The scale the first leg starts from. */
  readonly fromX: number;
  readonly fromY: number;
  /** The clock when exitPlatformerAnimateJump cut it short; -1 if it has not. */
  readonly exit: number;
  /** The scale the ease back starts from. */
  readonly exitX: number;
  readonly exitY: number;
}

/** CCEaseInOut at rate 2. */
function easeInOut2(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
}

function part(elapsed: number, length: number): number {
  if (!(length > 0)) return 1;
  return elapsed >= length ? 1 : elapsed <= 0 ? 0 : easeInOut2(elapsed / length);
}

/** How long the three legs take in all, in seconds. */
export function squashLength(s: JumpSquash): number {
  if (!(s.gravity > 0)) return 0;
  return (SQUASH_LEGS[0] + SQUASH_LEGS[1] + SQUASH_LEGS[2]) / s.gravity;
}

/** Whether the tag-13 sequence is still on the icon at `clock`. */
export function squashRunning(s: JumpSquash | null | undefined, clock: number): boolean {
  if (!s || s.exit >= 0) return false;
  return (clock - s.start) / TICKS < squashLength(s);
}

/** The icon's scale at `clock`: (1, 1) with no squash, or once it is over. */
export function squashScale(s: JumpSquash | null | undefined, clock: number): { sx: number; sy: number } {
  if (!s) return { sx: 1, sy: 1 };
  if (s.exit >= 0) {
    const e = part((clock - s.exit) / TICKS, SQUASH_EXIT_SECONDS);
    return { sx: s.exitX + (1 - s.exitX) * e, sy: s.exitY + (1 - s.exitY) * e };
  }
  const long = s.k * SQUASH_STRETCH_LONG;
  const first = s.side ? { sx: long, sy: SQUASH_STRETCH } : { sx: SQUASH_STRETCH, sy: long };
  const second = s.side ? { sx: SQUASH_SHORT, sy: SQUASH_WIDE } : { sx: SQUASH_WIDE, sy: SQUASH_SHORT };
  const g = s.gravity > 0 ? s.gravity : Infinity;
  const l0 = SQUASH_LEGS[0] / g;
  const l1 = SQUASH_LEGS[1] / g;
  const l2 = SQUASH_LEGS[2] / g;
  const age = (clock - s.start) / TICKS;
  if (age < l0) {
    const e = part(age, l0);
    return { sx: s.fromX + (first.sx - s.fromX) * e, sy: s.fromY + (first.sy - s.fromY) * e };
  }
  if (age < l0 + l1) {
    const e = part(age - l0, l1);
    return { sx: first.sx + (second.sx - first.sx) * e, sy: first.sy + (second.sy - first.sy) * e };
  }
  if (age < l0 + l1 + l2) {
    const e = part(age - l0 - l1, l2);
    return { sx: second.sx + (1 - second.sx) * e, sy: second.sy + (1 - second.sy) * e };
  }
  return { sx: 1, sy: 1 };
}

/** Whether a player turned `rotation` degrees lies on its side for the squash. [:145321-145349] */
export function squashOnSide(rotation: number): boolean {
  const a = Math.trunc(Math.abs(rotation));
  return (a >= 46 && a <= 134) || (a >= 226 && a <= 314);
}
