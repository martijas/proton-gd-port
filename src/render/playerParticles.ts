// The effects that follow the player: the dust under it, the puff when it
// lands, the ship's exhaust and the dash's spray.
//
// This is what a cube actually leaves behind in the game. It has no ribbon —
// `trail.ts` draws one for the wave and for a level that switches one on — and
// what reads as a trail in a clip is `dragEffect`: thirty small additive
// squares thrown backwards from the cube's feet while it runs.
//
// All four definitions ship already. They are cocos particle plists out of the
// install, built into `particles.json` beside the level-string ones, and they
// are written in the plist's own field names rather than the level string's, so
// they are converted here into the one definition the emitter understands.
// All four name `square.png`, which is on the interface's packed page, so they
// cost no texture unit of their own.

import type { ParticleFile } from "../assets/miscTypes";
import type { GameMode } from "../level/types";
import type { PlayerState } from "../physics/types";
import { INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { ParticleEmitter, type BakedQuad, type ParticleDef } from "./particles";
import type { EffectQuad } from "./effects";
import type { Rgb } from "./colors";
import { affine, apply, compose } from "../engine/math";
import { artLayer } from "./player";
import { SWING_FLAMES } from "./swingFire";

/** The four the player itself uses, by their name in `particles.json`. */
export const PLAYER_EFFECTS = {
  drag: "dragEffect",
  land: "landEffect",
  shipDrag: "shipDragEffect",
  dash: "dashEffect",
  /** The swing's sparks, one system at each side thruster. */
  swingBurst: "swingBurstEffect",
  /** The burst under a UFO at each click. */
  burst: "burstEffect",
} as const;

/**
 * How long a UFO click's burst emits, and the same in steps of the player's
 * clock. Each click starts the time again without resetting the system.
 * [gdp PlayerObject::playBurstEffect :145217-145241 (0x3DF5C28F = 0.12, action
 *  tag 7); stopBurstEffect :140655-140658]
 */
export const BURST_SECONDS = 0.12;
const BURST_TICKS = BURST_SECONDS * 240;
/**
 * The burst's aim, turned over with the player; in rotated gameplay 240, or
 * 60 upside down. Its spread is (5, 1), the halves traded when rotated.
 * [gdp PlayerObject::updatePlayerArt :145492-145517 (+496 the angle, +472
 *  the position variance, which is (5, 1) in burstEffect.plist too)]
 */
const BURST_ANGLE = 330;
const BURST_ANGLE_ROTATED = 240;
const BURST_ANGLE_ROTATED_FLIPPED = 60;
const BURST_SPREAD = { x: 5, y: 1 } as const;

/** Whether a UFO click's burst is still emitting. */
function bursting(s: PlayerState): boolean {
  const at = s.burstAt ?? -1;
  return at >= 0 && !s.dead && s.clock >= at && s.clock - at < BURST_TICKS;
}

/**
 * The swing's sparks: swingBurstEffect, made twice, grouped (position type
 * 2), and recoloured from the plist's blue to orange (1, 0x3EC8C8C9 =
 * 100/255, 0) at the start and red at the end. +445 sits on the lower
 * thruster and +446 on the upper; only the burning side's runs (updateSwingFire resumes it and
 * stops the other), and both stop when the flames go out. They go under the
 * player with the dust (z 39).
 * [gdp PlayerObject::init :162466-162491; addAllParticles :141873-141880;
 *  (:162477, 1053345993 = 0x3EC8C8C9); updateSwingFire :151075-151104;
 *  disableSwingFire :145116-145125]
 */
const SPARK_START: [number, number, number, number] = [1, Math.fround(100 / 255), 0, 1];
const SPARK_END: [number, number, number, number] = [1, 0, 0, 1];

/**
 * Where each effect sits, in units from the player's centre, with the sign
 * already turned over for a flipped player.
 *
 * `updatePlayerArt` puts the drag system at `(0, 2)` in the player's own space
 * every frame and gives the other three no position at all. The constant is
 * two; what it is two *from* is the player node's origin, which this port has
 * never had to know — it positions its own player by the centre.
 *
 * Reading it from the centre puts the dust at the cube's waist and reading the
 * feet as the floor line sprays it through the ground; both were tried against
 * the game and both are visibly wrong. Two above the feet is what is left, and
 * it is what the game shows. The two effects that do not touch the ground stay
 * on the body, because nothing observed says otherwise and a ship's exhaust
 * coming off the floor would be its own kind of wrong.
 * [gdp PlayerObject::updatePlayerArt, gd-ida-decomp.cpp:145484-145491;
 *  the same value once at creation, :162399 and :162416]
 */
const DRAG_ABOVE_FEET = 2;
/** Half the player's hitbox, which is square, and what mini multiplies it by. */
const PLAYER_HALF_SIZE = 15;
const MINI_SCALE = 0.6;

/** Half the player's size, as it stands. */
function halfSizeOf(state: PlayerState): number {
  return PLAYER_HALF_SIZE * (state.mini ? MINI_SCALE : 1);
}

/**
 * Which way the player is travelling: +1 forward through the level, -1 back.
 *
 * Not "left", which is what a level with a reverse portal in it would make a
 * liar of. In classic mode the direction is the reversed flag the portals set;
 * in platformer the player steers, so it is the sign of its own velocity, with
 * the flag as the answer for standing still. `mirrored` is deliberately not
 * part of this: a mirror portal turns the *view* over and leaves the player
 * advancing the same way in the world the particles live in.
 */
export function facingOf(state: PlayerState): number {
  if (state.xVel > 0) return 1;
  if (state.xVel < 0) return -1;
  return state.reversed ? -1 : 1;
}
/** How long the landing burst is left running before it is switched off again. */
const LAND_BURST = 0.25;

type PlistFields = Record<string, number | string | boolean>;

function num(p: PlistFields, key: string, fallback = 0): number {
  const raw = p[key];
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Turns a cocos particle plist into the definition the emitter runs.
 *
 * cocos has no emission rate field: it emits `maxParticles` over one lifetime,
 * which is the rate every plist implies. The fades are a Geometry Dash addition
 * to the format that a plist from the install does not carry, so they are zero
 * and the particle's own colour ramp does the work.
 */
export function defFromPlist(p: PlistFields): ParticleDef {
  const life = Math.max(0.001, num(p, "particleLifespan"));
  return {
    maxParticles: num(p, "maxParticles"),
    duration: num(p, "duration", -1),
    life: num(p, "particleLifespan"),
    lifeVar: num(p, "particleLifespanVariance"),
    emissionRate: num(p, "maxParticles") / life,
    angle: num(p, "angle"),
    angleVar: num(p, "angleVariance"),
    speed: num(p, "speed"),
    speedVar: num(p, "speedVariance"),
    posVarX: num(p, "sourcePositionVariancex"),
    posVarY: num(p, "sourcePositionVariancey"),
    gravityX: num(p, "gravityx"),
    gravityY: num(p, "gravityy"),
    radialAccel: num(p, "radialAcceleration"),
    radialAccelVar: num(p, "radialAccelVariance"),
    tangentialAccel: num(p, "tangentialAcceleration"),
    tangentialAccelVar: num(p, "tangentialAccelVariance"),
    startSize: num(p, "startParticleSize"),
    startSizeVar: num(p, "startParticleSizeVariance"),
    startSpin: num(p, "rotationStart"),
    startSpinVar: num(p, "rotationStartVariance"),
    startColor: [
      num(p, "startColorRed"),
      num(p, "startColorGreen"),
      num(p, "startColorBlue"),
      num(p, "startColorAlpha"),
    ],
    startColorVar: [
      num(p, "startColorVarianceRed"),
      num(p, "startColorVarianceGreen"),
      num(p, "startColorVarianceBlue"),
      num(p, "startColorVarianceAlpha"),
    ],
    endSize: num(p, "finishParticleSize"),
    endSizeVar: num(p, "finishParticleSizeVariance"),
    endSpin: num(p, "rotationEnd"),
    endSpinVar: num(p, "rotationEndVariance"),
    endColor: [
      num(p, "finishColorRed"),
      num(p, "finishColorGreen"),
      num(p, "finishColorBlue"),
      num(p, "finishColorAlpha"),
    ],
    endColorVar: [
      num(p, "finishColorVarianceRed"),
      num(p, "finishColorVarianceGreen"),
      num(p, "finishColorVarianceBlue"),
      num(p, "finishColorVarianceAlpha"),
    ],
    fadeIn: 0,
    fadeInVar: 0,
    fadeOut: 0,
    fadeOutVar: 0,
    startRadius: num(p, "maxRadius"),
    startRadiusVar: num(p, "maxRadiusVariance"),
    endRadius: num(p, "minRadius"),
    endRadiusVar: 0,
    rotatePerSecond: num(p, "rotatePerSecond"),
    rotatePerSecondVar: num(p, "rotatePerSecondVariance"),
    emitterMode: num(p, "emitterType"),
    positionType: 0,
    // 770 to 1 is GL_SRC_ALPHA to GL_ONE, which is what all four of these use.
    additive: num(p, "blendFuncDestination") === 1,
    spinRelative: false,
    textureIndex: 0,
    sizeRelative: false,
    radiusRelative: false,
    rotationIsDir: false,
    dynamicRotation: false,
    uniformColor: false,
    frictionP: 0,
    frictionPVar: 0,
    frictionS: 0,
    frictionSVar: 0,
    frictionR: 0,
    frictionRVar: 0,
    respawn: 0,
    respawnVar: 0,
    orderSensitive: false,
    startRGBVarSync: false,
    endRGBVarSync: false,
  };
}

/** The modes that trail exhaust rather than kick up dust. */
const EXHAUST_MODES: ReadonlySet<GameMode> = new Set<GameMode>(["ship", "ufo", "swing"]);

interface Slot {
  emitter: ParticleEmitter;
  /**
   * Drawn over the player rather than under it. The landing puffs and the
   * ship's exhaust sit at z 61 among the object layer's children, the dust and
   * the dash spray at 39, and the player at 59 between them.
   * [gdp PlayerObject::addAllParticles :141835-141880; which system is which,
   *  PlayerObject::init :162364-162512]
   */
  over: boolean;
  /** The plist's own gravity and emission angle, before the player's are applied. */
  driftsAt: number;
  fallsAt: number;
  aimedAt: number;
  /** Whether it should be emitting right now, given the player's state and the swing flame that burns. */
  on(state: PlayerState, landing: boolean, burning: "upper" | "lower" | null): boolean;
  /** Where it sits relative to the player. */
  offset(state: PlayerState, flipped: boolean): { x: number; y: number };
  /**
   * Its emission angle, set every frame, for a system its owner turns by hand;
   * one that has it also follows the player while switched off, as its
   * particles are grouped with it.
   */
  aim?(state: PlayerState): number;
  /** Its owner sets its angle itself: the re-signing with the player's gravity skips it. */
  own?: boolean;
}

export class PlayerParticles {
  private slots: Slot[] = [];
  private land: Slot | null = null;
  private drag: Slot | null = null;
  private dash: Slot | null = null;
  private burst: Slot | null = null;
  /** The pair the effects were last tinted with. */
  private tinted: { p1: Rgb; p2: Rgb } | null = null;
  private wasOnGround = false;
  private wasFlipped = false;
  private wasRotated = false;
  private landFor = 0;
  /** The player was hidden on the last frame, so its particles are already cleared. */
  private isHidden = false;
  /** There was a player on the last frame. */
  private present = false;
  private quad: BakedQuad | null = null;
  private count = 0;
  private under = 0;
  data = new Float32Array(1);
  private bytes = new Uint8Array(this.data.buffer);

  /** Builds the four emitters. `quad` is the art all of them are drawn with. */
  load(file: ParticleFile, quad: EffectQuad): void {
    const make = (name: string, index: number): ParticleEmitter | null => {
      const effect = file.effects[name];
      return effect ? new ParticleEmitter(defFromPlist(effect), 0, 0, index) : null;
    };
    // The offset turns over with the player, feet included: a child node of a
    // flipped player is flipped with it. In rotated gameplay the game trades
    // the two halves, so the floor is a wall and forward is up.
    // [gdp updatePlayerArt :145483-145491]
    const at = (from: (state: PlayerState) => number, behind = false) =>
      (state: PlayerState, flipped: boolean): { x: number; y: number } => {
        // Behind means behind the way it is going, so a reverse portal moves
        // the dust to the other side of the player rather than leaving it
        // streaming out in front.
        const forward = behind ? -facingOf(state) * halfSizeOf(state) : 0;
        const up = flipped ? -from(state) : from(state);
        return state.rotated ? { x: state.x + up, y: state.y + forward } : { x: state.x + forward, y: state.y + up };
      };
    const justBehindAndAboveFeet = at((state) => -(halfSizeOf(state) - DRAG_ABOVE_FEET), true);
    const feet = at((state) => -halfSizeOf(state));
    const body = at(() => 0);
    const behindBody = at(() => 0, true);

    const land = wrap(make(PLAYER_EFFECTS.land, 2), (_s, landing) => landing, feet, true);
    // A death stops the dust and the exhaust where they are; what is already
    // out fades on its own. The landing puff and the dash spray are not
    // among the systems it stops.
    // [gdp PlayerObject::stopParticles :142216-142223; deactivateParticle
    //  :140630-140639; called by playerDestroyed :149948]
    // Nor does the dust run while a mirror portal's flip is mid-tween.
    // [gdp PlayerObject::update :161116-161123 (levelFlipping at :161119)]
    const drag = wrap(make(PLAYER_EFFECTS.drag, 1), (s) => !s.dead && grounded(s.mode) && s.onGround && !s.dashing && !s.flipping, justBehindAndAboveFeet, false);
    // The UFO's burst: under the player (z 39) and where the dust is, as
    // setPosition copies the dust system's position to it. The game aims it
    // by hand, so the re-signing below leaves it alone.
    // [gdp PlayerObject::init :162377-162382; addAllParticles :141843-141846;
    //  setPosition :144024-144027]
    const burst = wrap(make(PLAYER_EFFECTS.burst, 7), (s) => bursting(s), justBehindAndAboveFeet, false);
    if (burst) burst.own = true;
    const dash = wrap(make(PLAYER_EFFECTS.dash, 4), (s) => s.dashing, body, false);
    const built: Array<Slot | null> = [
      drag,
      // A landing puff is the puff of hitting the ground, so it comes off the
      // part that hit it.
      land,
      // Exhaust comes out of the back of the ship for the same reason. It
      // runs while m_isOnGround is set, which a flyer keeps from its first
      // floor on, and stops while it falls faster than 1 (rises, upside
      // down). [gdp PlayerObject::update, gd-ida-decomp.cpp:161329-161357]
      wrap(make(PLAYER_EFFECTS.shipDrag, 3), (s) => !s.dead && EXHAUST_MODES.has(s.mode) && s.onGround && (s.flipped ? s.yVel < 1 : s.yVel > -1), behindBody, true),
      dash,
      // The swing's two spark systems, under the player with the dust.
      sparks(file, "lower", 5),
      sparks(file, "upper", 6),
      burst,
    ];
    this.slots = built.filter((s): s is Slot => s !== null);
    this.land = land;
    this.drag = drag;
    this.dash = dash;
    this.burst = burst;
    this.tinted = null;
    this.quad = { u0: quad.u0, v0: quad.v0, du: quad.du, dv: quad.dv, sheet: quad.unit, rotated: 0 };
    const cap = this.slots.reduce((n, s) => n + s.emitter.capacity, 0);
    this.data = new Float32Array(Math.max(1, cap) * INSTANCE_FLOATS);
    this.bytes = new Uint8Array(this.data.buffer);
  }

  get ready(): boolean {
    return this.quad !== null;
  }

  /**
   * Tints the effects with the player's strengthened colours, as the game
   * does whenever they change: the dust and the landing puff start in colour
   * 1, and the dash spray runs from colour 2 to colour 2 at half alpha
   * (colour 1 with option 0062, which the port does not offer). The UFO's
   * burst starts and ends in colour 1. The exhaust keeps the plist's own.
   * [gdp PlayerObject::updateGlowColor :146162-146212 (the burst, +442, at
   *  :146197-146198)]
   */
  tint(p1: Rgb, p2: Rgb): void {
    const was = this.tinted;
    if (was && sameRgb(was.p1, p1) && sameRgb(was.p2, p2)) return;
    this.tinted = { p1: { ...p1 }, p2: { ...p2 } };
    const start = (c: Rgb, alpha: number): [number, number, number, number] => [c.r / 255, c.g / 255, c.b / 255, alpha];
    for (const slot of [this.drag, this.land]) if (slot) slot.emitter.def.startColor = start(p1, 1);
    if (this.burst) {
      this.burst.emitter.def.startColor = start(p1, 1);
      this.burst.emitter.def.endColor = start(p1, 1);
    }
    if (this.dash) {
      this.dash.emitter.def.startColor = start(p2, 1);
      this.dash.emitter.def.endColor = start(p2, 0.5);
    }
  }

  /**
   * resetAllParticles: every system is reset and stopped, so what is in the
   * air is gone at once. The systems keep the gravity and the aim the
   * player's side gave them, and whether it stood on the ground.
   * [gdp PlayerObject::resetAllParticles :142181-142198]
   */
  clear(): void {
    for (const slot of this.slots) slot.emitter.reset();
    this.landFor = 0;
    this.count = 0;
    this.under = 0;
  }

  /**
   * A frame of a hidden player: hiding it clears its particles, and nothing
   * emits while it stays hidden. Whether it stands on the ground is still
   * followed, so showing it again on a floor is not taken for a landing.
   * [gdp PlayerObject::toggleVisibility :148249-148255; the emit paths ask
   *  +1483 at :161121, :161316, :161339]
   */
  hidden(state: PlayerState): number {
    if (!this.isHidden) this.clear();
    this.isHidden = true;
    this.wasOnGround = state.onGround;
    this.count = 0;
    this.under = 0;
    return 0;
  }

  /**
   * One frame for a player that may not be there. A player that has gone
   * takes its particles with it at once, as the second player's do when a
   * dual ends; the next one starts from fresh systems.
   * [gdp PlayerObject::removeAllParticles :141897-141916, called by
   *  GJBaseGameLayer::removePlayer2 :420913-420922; added back :420890-420891]
   */
  frame(state: PlayerState | null, hidden: boolean, dt: number, burning: "upper" | "lower" | null = null): number {
    if (!state) {
      if (this.present) this.reset();
      this.present = false;
      return 0;
    }
    this.present = true;
    return hidden ? this.hidden(state) : this.update(state, dt, state.flipped, burning);
  }

  reset(): void {
    for (const slot of this.slots) slot.emitter.reset();
    this.isHidden = false;
    this.wasOnGround = false;
    this.wasFlipped = false;
    this.landFor = 0;
    this.count = 0;
    this.under = 0;
    this.wasRotated = false;
    for (const slot of this.slots) {
      slot.emitter.def.gravityX = slot.driftsAt;
      slot.emitter.def.gravityY = slot.fallsAt;
      slot.emitter.def.angle = slot.aimedAt;
    }
  }

  /** The UFO burst's emitter, for a test to look at. */
  get burstEmitter(): ParticleEmitter | null {
    return this.burst ? this.burst.emitter : null;
  }

  /**
   * Steps whichever effects the player's state calls for and bakes them, the
   * ones drawn under the player first: `underCount` instances, then the rest.
   *
   * An effect that has been switched off is still stepped with the real clock:
   * what stops is the emitting, so the particles already in the air finish
   * their own lives rather than vanishing — or, worse, hanging there — the
   * moment the cube leaves the ground.
   */
  update(state: PlayerState, dt: number, flipped: boolean, burning: "upper" | "lower" | null = null): number {
    this.count = 0;
    this.under = 0;
    const quad = this.quad;
    if (!quad) return 0;
    this.isHidden = false;

    // The landing puff is a burst: its plist gives it two hundredths of a
    // second of duration, so it is restarted on the tick the player touches
    // down and left to finish.
    // A landing while a mirror portal's flip is mid-tween throws none.
    // [gdp PlayerObject::hitGround :150096]
    if (!this.wasOnGround && state.onGround && !state.flipping) {
      if (this.land) this.land.emitter.reset();
      this.landFor = LAND_BURST;
    }
    this.wasOnGround = state.onGround;
    if (this.landFor > 0) this.landFor -= dt;

    // The game re-signs these effects with the player's own gravity every
    // frame. Both halves turn over together: upside down the dust is thrown
    // away from the ceiling the player is standing on and falls back toward
    // it, which is the same picture as upright.
    // In rotated gameplay both turn a quarter clockwise with the floor: the
    // gravity's halves are traded and the angle is 0, or 180 upside down.
    // [gdp updatePlayerArt, gd-ida-decomp.cpp:145477-145482 — CCPoint(0, -300 *
    //  flipMod) for the gravity, traded when rotated, and :145447-145473 for
    //  the angle]
    if (flipped !== this.wasFlipped || state.rotated !== this.wasRotated) {
      this.wasFlipped = flipped;
      this.wasRotated = state.rotated;
      for (const slot of this.slots) {
        if (slot.aim || slot.own) continue;
        const fall = flipped ? -slot.fallsAt : slot.fallsAt;
        const aim = flipped ? -slot.aimedAt : slot.aimedAt;
        slot.emitter.def.gravityX = state.rotated ? fall : slot.driftsAt;
        slot.emitter.def.gravityY = state.rotated ? 0 : fall;
        slot.emitter.def.angle = state.rotated ? aim - 90 : aim;
      }
    }

    // The burst's aim and spread, set every frame.
    // [gdp PlayerObject::updatePlayerArt :145492-145517]
    if (this.burst) {
      const def = this.burst.emitter.def;
      def.angle = state.rotated ? (flipped ? BURST_ANGLE_ROTATED_FLIPPED : BURST_ANGLE_ROTATED) : flipped ? -BURST_ANGLE : BURST_ANGLE;
      def.posVarX = state.rotated ? BURST_SPREAD.y : BURST_SPREAD.x;
      def.posVarY = state.rotated ? BURST_SPREAD.x : BURST_SPREAD.y;
    }

    let budget = this.data.length / INSTANCE_FLOATS;
    for (const slot of this.slots) {
      const on = slot.on(state, this.landFor > 0, burning);
      if (!on && slot.emitter.count === 0) continue;
      if (slot.aim) {
        // Moved and turned every frame, emitting or not: its particles are
        // grouped with it. [PlayerObject::setPosition :144059-144080;
        //  update :161264-161280]
        const where = slot.offset(state, flipped);
        slot.emitter.x = where.x;
        slot.emitter.y = where.y;
        slot.emitter.aim(slot.aim(state));
      } else if (on) {
        // Only a running emitter follows the player. Particles keep the
        // position they were born at, so the ones already out stay put.
        const where = slot.offset(state, flipped);
        slot.emitter.x = where.x;
        slot.emitter.y = where.y;
      }
      budget = slot.emitter.step(dt, budget, on);
    }
    let at = 0;
    for (const slot of this.slots) {
      if (!slot.over && slot.emitter.count > 0) at = slot.emitter.bake(this.data, this.bytes, at, quad);
    }
    this.under = at;
    for (const slot of this.slots) {
      if (slot.over && slot.emitter.count > 0) at = slot.emitter.bake(this.data, this.bytes, at, quad);
    }
    this.count = at;
    return at;
  }

  get instances(): number {
    return this.count;
  }

  /** How many of the last `update`'s instances are drawn under the player; the rest go over it. */
  get underCount(): number {
    return this.under;
  }
}

function sameRgb(a: Rgb, b: Rgb): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b;
}

/** True for the modes that run along a surface rather than fly. */
function grounded(mode: GameMode): boolean {
  return mode === "cube" || mode === "ball" || mode === "robot" || mode === "spider";
}

/**
 * One of the swing's spark systems, on side flame `side`.
 *
 * It is moved every frame to its flame's nozzle (the flame's own position,
 * through the art layer and the player, into the particle layer), and turned
 * by hand against the player's rotation: (45 − r) − 180 for the lower one and
 * (−r − 45) − 180 for the upper. Neither follows gravity, which does not turn
 * the swing's art layer over.
 *
 * The game also adds 90 and −90 when the player is reversed, but only
 * together with the reverse portal's x mirror of the art layer
 * (updatePlayerArt :145430-145433), which moves the nozzles and flames to the
 * front. This port draws the art layer unmirrored, so the sparks keep the
 * unreversed aim to stay with the flames they come out of.
 * [gdp PlayerObject::setPosition :144059-144080; update :161264-161280]
 */
function sparks(file: ParticleFile, side: "upper" | "lower", index: number): Slot | null {
  const effect = file.effects[PLAYER_EFFECTS.swingBurst];
  if (!effect) return null;
  const def = defFromPlist(effect);
  def.positionType = 2;
  def.startColor = [...SPARK_START];
  def.endColor = [...SPARK_END];
  const emitter = new ParticleEmitter(def, 0, 0, index);
  const flame = SWING_FLAMES[side];
  const slot = wrap(
    emitter,
    (s, _landing, burning) => s.mode === "swing" && !s.dead && burning === side,
    (s) => {
      const scale = s.mini ? MINI_SCALE : 1;
      const body = compose(affine(s.x, s.y, s.rotation, 1, 1), artLayer("swing", s.rotated, scale, scale));
      return apply(body, flame.x, flame.y);
    },
    false,
  );
  if (!slot) return null;
  slot.aim = (s) => (side === "lower" ? 45 - s.rotation - 180 : -s.rotation - 45 - 180);
  return slot;
}

function wrap(
  emitter: ParticleEmitter | null,
  on: Slot["on"],
  offset: Slot["offset"],
  over: boolean,
): Slot | null {
  return emitter ? { emitter, over, driftsAt: emitter.def.gravityX, fallsAt: emitter.def.gravityY, aimedAt: emitter.def.angle, on, offset } : null;
}
