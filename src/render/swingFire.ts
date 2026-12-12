// The swing's thrusters: three flames on the back of the swing copter.
//
// The game gives every player three PlayerFireBoostSprites, each a plain
// sprite of fireBoost_001.png hung from its top centre (anchor 0.5, 1), so a
// flame's scale stretches it away from its nozzle. They sit in the player's
// art layer (+1164) at z −1, under the icon, and only the swing shows them:
//
// - +382, the main one, straight out of the back: (−14, 0), turned 90°,
//   base scale 0.96. It pulses for as long as the player is a swing.
// - +383, the lower one: (−9.5, −10), turned 45°, so it blows down and back.
// - +384, the upper one: (−9.5, 10), turned 135°, blowing up and back. Both
//   side flames have a base scale of 0.72.
//
// The art layer keeps a y scale of 1 in the swing, so gravity never turns the
// flames over (or the swing's icon: see player.ts). What changes with gravity
// is which side flame burns: updateSwingFire runs on every gravity flip in
// the swing and pops the flame on the side away from where the swing is being
// pulled — the upper one while gravity is normal and the swing falls, the
// lower one once a click turns gravity up — and shrinks the other. Rotated
// gameplay swaps the two. The burning flame's swingBurstEffect sparks run
// with it (playerParticles.ts).
//
// The animations are linear CCScaleTos, each from the scale the flame has
// when it starts, so a quick second click turns a half-grown flame back:
//
// - loopFireAnimation: for ever, 0.06 s to 1.2s by s, then 0.06 s to 0.6s by
//   1.5s, where s is the flame's base scale: short and fat, long and thin.
// - animateFireIn: 0.06 s to 0.6s by 1.5s, then the loop.
// - animateFireOut: 0.4 s to 0.01 by 0.01, which is where it stays, still
//   shown.
//
// Leaving the swing, and death, hide all three and stop them where they are
// (disableSwingFire). They age on the simulation's clock, as the spider's
// gust does, so a pause holds them and a replay shows the same flames.
// [gdp PlayerFireBoostSprite::init :140534-140550; loopFireAnimation
//  :140700-140722; animateFireIn :151019-151036; animateFireOut :151051-151058
//  (0x3D75C28F = 0.06, 0x3ECCCCCD = 0.4); PlayerObject::init :162292-162334
//  (0x3F75C290 = 0.96, 0x3F3851EC = 0.72); updateSwingFire :151075-151104;
//  flipGravity :151195-151207; toggleSwingMode :152569-152636 (0x3C23D70A =
//  0.01); disableSwingFire :145116-145125; playerDestroyed :149958;
//  updatePlayerArt :145431-145452 (scale y 1 in the swing)]

import type { GameMode } from "../level/types";

/** Each CCScaleTo of the pulse and of the pop. [:140712, :151027 (0x3D75C28F)] */
export const FIRE_STEP = Math.fround(0.06);
/** animateFireOut's shrink. [:151056 (0x3ECCCCCD)] */
export const FIRE_OUT_SECONDS = Math.fround(0.4);
/** What a flame shrinks to, and where the side flames start. [:151056; :152615-152616 (0x3C23D70A)] */
export const FIRE_GONE = Math.fround(0.01);
/** The main flame's base scale (+508). [:162302 (1064682128 = 0x3F75C290)] */
export const FIRE_BACK_BASE = Math.fround(0.96);
/** The side flames' base scale. [:162300 (1060655596 = 0x3F3851EC)] */
export const FIRE_SIDE_BASE = Math.fround(0.72);

export type FlameName = "back" | "lower" | "upper";

/** Where a flame sits in the art layer: its nozzle, its turn (degrees clockwise) and its base scale. */
export interface FlamePlace {
  x: number;
  y: number;
  rotation: number;
  base: number;
}

/** [PlayerObject::init :162318-162333 (90°, 45°, 135°)] */
export const SWING_FLAMES: Readonly<Record<FlameName, FlamePlace>> = {
  back: { x: -14, y: 0, rotation: 90, base: FIRE_BACK_BASE },
  lower: { x: -9.5, y: -10, rotation: 45, base: FIRE_SIDE_BASE },
  upper: { x: -9.5, y: 10, rotation: 135, base: FIRE_SIDE_BASE },
};

/** The order they are drawn in: the order init adds them, all at z −1. [:162292-162310] */
export const FLAME_ORDER: readonly FlameName[] = ["back", "lower", "upper"];

export interface FlameScale {
  sx: number;
  sy: number;
}

/** What a flame is doing: one of the three actions from `from` at `start`, or holding `from`. */
export interface FlameAction {
  kind: "loop" | "in" | "out" | "still";
  /** When it started, in seconds on the simulation's clock. */
  start: number;
  /** The scale it had then, which a CCScaleTo starts from. */
  from: FlameScale;
}

function toward(from: FlameScale, to: FlameScale, t: number): FlameScale {
  const k = Math.min(1, Math.max(0, t));
  return { sx: from.sx + (to.sx - from.sx) * k, sy: from.sy + (to.sy - from.sy) * k };
}

/**
 * loopFireAnimation `age` seconds in, from `from`: the first half-step starts
 * where the flame was, every later one where the one before it ended.
 * [:140700-140722]
 */
function loopScale(from: FlameScale, base: number, age: number): FlameScale {
  const fat = { sx: base * 1.2, sy: base };
  const thin = { sx: base * 0.6, sy: base * 1.5 };
  if (age < FIRE_STEP) return toward(from, fat, age / FIRE_STEP);
  const into = (age - FIRE_STEP) % (2 * FIRE_STEP);
  return into < FIRE_STEP ? toward(fat, thin, into / FIRE_STEP) : toward(thin, fat, (into - FIRE_STEP) / FIRE_STEP);
}

/** A flame's scale at `seconds` under `action`, for a flame of base scale `base`. */
export function flameScale(action: FlameAction, base: number, seconds: number): FlameScale {
  const age = Math.max(0, seconds - action.start);
  switch (action.kind) {
    case "still":
      return { ...action.from };
    case "out":
      return toward(action.from, { sx: FIRE_GONE, sy: FIRE_GONE }, age / FIRE_OUT_SECONDS);
    case "in": {
      const thin = { sx: base * 0.6, sy: base * 1.5 };
      if (age < FIRE_STEP) return toward(action.from, thin, age / FIRE_STEP);
      // The CCCallFunc starts the loop from where the pop ended. [:151028-151033]
      return loopScale(thin, base, age - FIRE_STEP);
    }
    case "loop":
      return loopScale(action.from, base, age);
  }
}

/**
 * Which side flame burns: the upper one when the sideways flag (1971) and
 * the upside-down flag (1967) agree, the lower one when they do not.
 * [updateSwingFire :151087-151104]
 */
export function burningFlame(flipped: boolean, rotated: boolean): "upper" | "lower" {
  return flipped === rotated ? "upper" : "lower";
}

/** The three flames' scales as drawn now. */
export type SwingFireLook = Readonly<Record<FlameName, FlameScale>>;

/** The part of the player the flames go by. */
export interface SwingFirePlayer {
  mode: GameMode;
  flipped: boolean;
  rotated: boolean;
  dead: boolean;
}

/** Nodes start at scale 1; only the side flames are ever set before they show. */
const UNSET: FlameScale = { sx: 1, sy: 1 };

/** One player's three flames. */
export class SwingFire {
  private readonly actions: Record<FlameName, FlameAction> = {
    back: { kind: "still", start: 0, from: { ...UNSET } },
    lower: { kind: "still", start: 0, from: { ...UNSET } },
    upper: { kind: "still", start: 0, from: { ...UNSET } },
  };
  private shown = false;
  private wasFlipped = false;
  /** The side flame updateSwingFire last lit, which the sparks follow. */
  private lit: "upper" | "lower" | null = null;

  /** Whether the flames are showing. */
  get visible(): boolean {
    return this.shown;
  }

  /** The side whose sparks are running, or null when neither is. */
  get burning(): "upper" | "lower" | null {
    return this.shown ? this.lit : null;
  }

  /** The action a flame is running, for a test to read. */
  action(name: FlameName): Readonly<FlameAction> {
    return this.actions[name];
  }

  /**
   * One tick of the player, `seconds` into the run on the simulation's clock:
   * becoming a swing turns the flames on, leaving it or dying turns them off,
   * and a gravity flip while a swing swaps the side flames.
   */
  step(player: SwingFirePlayer, seconds: number): void {
    const swing = player.mode === "swing" && !player.dead;
    if (swing && !this.shown) this.enable(player, seconds);
    else if (!swing && this.shown) this.disable(seconds);
    else if (swing && player.flipped !== this.wasFlipped) this.update(player, seconds);
    this.wasFlipped = player.flipped;
  }

  /** The flames' scales at `seconds`, or null when they are hidden. */
  look(seconds: number): SwingFireLook | null {
    if (!this.shown) return null;
    return {
      back: this.scaleOf("back", seconds),
      lower: this.scaleOf("lower", seconds),
      upper: this.scaleOf("upper", seconds),
    };
  }

  /** Back to how a new player has them: hidden, at the node's own scale. */
  clear(): void {
    for (const name of FLAME_ORDER) this.actions[name] = { kind: "still", start: 0, from: { ...UNSET } };
    this.shown = false;
    this.wasFlipped = false;
    this.lit = null;
  }

  private scaleOf(name: FlameName, seconds: number): FlameScale {
    return flameScale(this.actions[name], SWING_FLAMES[name].base, seconds);
  }

  private run(name: FlameName, kind: FlameAction["kind"], seconds: number, from = this.scaleOf(name, seconds)): void {
    this.actions[name] = { kind, start: seconds, from };
  }

  /**
   * toggleSwingMode's way in: the main flame shown and looping, the side
   * flames set to 0.01 and shown, then updateSwingFire. [:152613-152623]
   */
  private enable(player: SwingFirePlayer, seconds: number): void {
    this.shown = true;
    this.run("back", "loop", seconds);
    const gone = { sx: FIRE_GONE, sy: FIRE_GONE };
    this.run("lower", "still", seconds, { ...gone });
    this.run("upper", "still", seconds, { ...gone });
    this.update(player, seconds);
  }

  /** updateSwingFire: the burning side pops in, the other shrinks out. [:151075-151104] */
  private update(player: SwingFirePlayer, seconds: number): void {
    const lit = burningFlame(player.flipped, player.rotated);
    this.lit = lit;
    this.run(lit, "in", seconds);
    this.run(lit === "upper" ? "lower" : "upper", "out", seconds);
  }

  /** disableSwingFire: all three hidden and stopped where they are. [:145116-145125] */
  private disable(seconds: number): void {
    for (const name of FLAME_ORDER) this.run(name, "still", seconds);
    this.shown = false;
    this.lit = null;
  }
}

/** Both players' flames. */
export class SwingFires {
  private readonly players: [SwingFire, SwingFire] = [new SwingFire(), new SwingFire()];

  /** Player `which` (1 or 2). */
  of(which: 1 | 2): SwingFire {
    return this.players[which - 1];
  }

  clear(): void {
    for (const p of this.players) p.clear();
  }
}
