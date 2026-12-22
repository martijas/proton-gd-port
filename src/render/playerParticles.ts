// The effects that follow the player: the dust under it, the puffs when it
// lands, the vehicles' thruster fire and floor sparks, the dash's spray, the
// UFO's burst and the swing's sparks.
//
// This is what a cube actually leaves behind in the game. It has no ribbon —
// `trail.ts` draws one for the wave and for a level that switches one on — and
// what reads as a trail in a clip is `dragEffect`: thirty small additive
// squares thrown up off the floor under the cube while it runs.
//
// The definitions ship already. They are cocos particle plists out of the
// install, built into `particles.json` beside the level-string ones, and they
// are written in the plist's own field names rather than the level string's, so
// they are converted here into the one definition the emitter understands.
// They all name `square.png`, which is on the interface's packed page, so they
// cost no texture unit of their own.
//
// The player owns eleven systems, made in PlayerObject::init: dragEffect three
// times (the dust +438, the thruster's idle fire +439 and its hold fire +440),
// dashEffect +444, burstEffect +442, burstEffect2 +443 (the robot's boost,
// not drawn here), swingBurstEffect twice (+445, +446), shipDragEffect +441
// and landEffect twice (+448, +449).
// [gdp PlayerObject::init :162364-162514]

import type { ParticleFile } from "../assets/miscTypes";
import type { GameMode } from "../level/types";
import type { PlayerState } from "../physics/types";
import { drawnSize } from "../physics/sizeTween";
import { INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { ParticleEmitter, type BakedQuad, type ParticleDef } from "./particles";
import type { EffectQuad } from "./effects";
import type { Rgb } from "./colors";
import { affine, apply, compose } from "../engine/math";
import { artLayer } from "./player";
import { SWING_FLAMES } from "./swingFire";
import { MINI_SIZE, fireAnchor, vehicleSpriteY } from "./playerAnchors";

/** The plists the player uses, by their name in `particles.json`. */
export const PLAYER_EFFECTS = {
  /** The dust (+438), and twice more recoloured as the thruster fire (+439, +440). */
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

/**
 * Whether a UFO click's burst is still emitting. A death does not stop it:
 * stopParticles leaves +442 alone, and the 0.12 s stop still comes.
 * [gdp PlayerObject::stopParticles :142216-142223; playerDestroyed :149948]
 */
function bursting(s: PlayerState): boolean {
  const at = s.burstAt ?? -1;
  return at >= 0 && s.clock >= at && s.clock - at < BURST_TICKS;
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
 * The thruster fire's colours: the idle fire (+439) from orange (1,
 * 0x3EC8C8C9 = 100/255, 0) and the hold fire (+440) from yellow-orange (1,
 * 0x3F3EBEBF = 190/255, 0), both to red. In the UFO the idle fire is the
 * player's strengthened colour 2 from start to end; leaving the UFO
 * (resetPlayerIcon) gives the orange back.
 * [gdp PlayerObject::init :162439-162464; toggleBirdMode :152954-152965;
 *  resetPlayerIcon :148124-148136]
 */
const FIRE_IDLE_START: [number, number, number, number] = [1, Math.fround(100 / 255), 0, 1];
const FIRE_HOLD_START: [number, number, number, number] = [1, Math.fround(190 / 255), 0, 1];
const FIRE_END: [number, number, number, number] = [1, 0, 0, 1];

/**
 * How long the dust keeps coming after the player leaves the ground: the game
 * stops it through a 0.06 s CCDelayTime (action tag 3), which landing again
 * in time cancels. [gdp PlayerObject::update :161124-161145 (0x3D75C28F)]
 */
const DRAG_TAIL = 0.06;
/**
 * A platformer player this slow (|xVel| at most 2.5) kicks up no dust.
 * [gdp PlayerObject::update :161121 (+2336, double 277 = +2216)]
 */
const PLATFORMER_STILL = 2.5;

/**
 * Which way the player faces: −1 reversed, +1 otherwise (reverseMod, +1970).
 * In a platformer the steering sets the same flag (doReversePlayer, mirrored
 * in physics/player.ts), so this is not the sign of the velocity: a knockback
 * or a slide after a turn does not move the dust to the other side. A mirror
 * portal turns the *view* over and is no part of it.
 * [gdp PlayerObject::reverseMod :143698-143703; setPosition :144092-144097]
 */
export function facingOf(state: PlayerState): number {
  return state.reversed ? -1 : 1;
}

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

/** The modes that throw sparks off a floor they touch rather than kick up dust. */
const EXHAUST_MODES: ReadonlySet<GameMode> = new Set<GameMode>(["ship", "ufo", "swing"]);
/** The modes whose idle thruster fire runs: the game resets +439 on entering them. */
const FIRE_MODES: ReadonlySet<GameMode> = new Set<GameMode>(["ship", "ufo", "swing"]);

/** What a slot's emitter was made from: the plist's values, before anything the player does to them. */
interface Plist {
  posVarX: number;
  posVarY: number;
  speed: number;
  speedVar: number;
  startSize: number;
  startSizeVar: number;
  endSize: number;
  angle: number;
  gravityX: number;
  gravityY: number;
}

interface Slot {
  /** Which of the player's systems it is, for a test to find. */
  name: string;
  emitter: ParticleEmitter;
  /**
   * Drawn over the player rather than under it. The landing puffs and the
   * ship's floor sparks sit at z 61 among the object layer's children, the
   * rest at 39, and the player at 59 between them.
   * [gdp PlayerObject::addAllParticles :141835-141880]
   */
  over: boolean;
  /** The plist's own values (initWithDictionary's saved defaults). */
  plist: Plist;
  /** The definition as init left it, to go back to on a reset. */
  init: ParticleDef;
  /** Whether it emits this frame (update's own scratch). */
  on?: boolean;
  /** A landing puff: it runs out on its own. */
  land?: boolean;
}

export class PlayerParticles {
  /** In addAllParticles's order: at one z a later system draws over an earlier one. */
  private slots: Slot[] = [];
  private drag: Slot | null = null;
  private burst: Slot | null = null;
  private dash: Slot | null = null;
  private fireIdle: Slot | null = null;
  private fireHold: Slot | null = null;
  private shipDrag: Slot | null = null;
  private lands: Slot[] = [];
  private sparkLower: Slot | null = null;
  private sparkUpper: Slot | null = null;
  /** The level is a platformer: its ship is the jetpack, and a still player kicks up no dust. */
  platformer = false;
  /** The pair the effects were last tinted with. */
  private tinted: { p1: Rgb; p2: Rgb } | null = null;
  private wasOnGround = false;
  /**
   * The last floor met was the player's own (+2073): set by a landing,
   * cleared by a gravity flip. While it is set the floor sparks follow the
   * player, in the air too, so the sparks already out ride with the vehicle
   * after it takes off. The port cannot tell a ceiling landing (which leaves
   * it clear in the game) from a floor landing, so any landing sets it.
   * [gdp PlayerObject::hitGround :150165; flipGravity :151152;
   *  setPosition :144154]
   */
  private ownFloor = false;
  /** Gravity on the last frame, to see a flip. */
  private wasFlipped = false;
  /** What updatePlayerArt last ran for, or null to run it on the next frame. */
  private artKey: string | null = null;
  /** The size loadScaledDefaults last ran with (+2016). */
  private scaledAt = 1;
  /** The mode on the last frame, for the thruster fire's colour. */
  private lastMode: GameMode | null = null;
  /** The vehicle sprite's place in the art layer, which outlasts the vehicle. */
  private spriteY = 0;
  /** Seconds the dust keeps coming after the player left the ground. */
  private dragTail = 0;
  /** Which landing puff the next landing takes (+1788). */
  private landNext = 0;
  /** The player was hidden on the last frame, so its particles are already cleared. */
  private isHidden = false;
  /** There was a player on the last frame. */
  private present = false;
  private quad: BakedQuad | null = null;
  private count = 0;
  private under = 0;
  data = new Float32Array(1);
  private bytes = new Uint8Array(this.data.buffer);

  /** Builds the emitters. `quad` is the art all of them are drawn with. */
  load(file: ParticleFile, quad: EffectQuad): void {
    const make = (name: string, plistName: string, index: number, over: boolean, change?: (def: ParticleDef) => void): Slot | null => {
      const effect = file.effects[plistName];
      if (!effect) return null;
      const def = defFromPlist(effect);
      const plist: Plist = {
        posVarX: def.posVarX,
        posVarY: def.posVarY,
        speed: def.speed,
        speedVar: def.speedVar,
        startSize: def.startSize,
        startSizeVar: def.startSizeVar,
        endSize: def.endSize,
        angle: def.angle,
        gravityX: def.gravityX,
        gravityY: def.gravityY,
      };
      change?.(def);
      const emitter = new ParticleEmitter(def, 0, 0, index);
      // Every one of them is made stopped. [gdp PlayerObject::init :162368 on]
      emitter.setEmitting(false);
      return { name, emitter, over, plist, init: copyDef(def) };
    };
    // The dust: relative, which with the object layer as its parent is this
    // port's free. [gdp init :162364-162369]
    const drag = make("drag", PLAYER_EFFECTS.drag, 1, false);
    // The UFO's burst and the dash's spray, relative too. [:162370-162382]
    const burst = make("burst", PLAYER_EFFECTS.burst, 7, false);
    const dash = make("dash", PLAYER_EFFECTS.dash, 4, false);
    // The thruster fire. The idle one (+439) runs at a fifth of the plist's
    // speed; the hold one (+440) at twice it, with twice the spread of angle
    // and half as big again. Both spread (0, 2), set again by updatePlayerArt.
    // [gdp init :162389-162464 (520/524 the speed, 528/532 its variance,
    //  500/504 the angle's variance, 636/640 and 644/648 the start size and
    //  its variance, 472 the position variance, 672/688 the colours)]
    const fireIdle = make("fireIdle", PLAYER_EFFECTS.drag, 8, false, (def) => {
      def.posVarX = 0;
      def.posVarY = 2;
      def.speed *= 0.2;
      def.speedVar *= 0.2;
      def.startColor = [...FIRE_IDLE_START];
      def.endColor = [...FIRE_END];
    });
    const fireHold = make("fireHold", PLAYER_EFFECTS.drag, 9, false, (def) => {
      def.posVarX = 0;
      def.posVarY = 2;
      def.speed *= 2;
      def.speedVar *= 2;
      def.angleVar *= 2;
      def.startSize *= 1.5;
      def.startSizeVar *= 1.5;
      def.startColor = [...FIRE_HOLD_START];
      def.endColor = [...FIRE_END];
    });
    // The floor sparks under a vehicle and the two landing puffs are grouped:
    // their particles ride with the system. [gdp init :162492-162514 (776 is
    // setPositionType, 2 grouped)]
    const shipDrag = make("shipDrag", PLAYER_EFFECTS.shipDrag, 3, true, (def) => {
      def.positionType = 2;
    });
    const land0 = make("land0", PLAYER_EFFECTS.land, 2, true, (def) => {
      def.positionType = 2;
    });
    const land1 = make("land1", PLAYER_EFFECTS.land, 10, true, (def) => {
      def.positionType = 2;
    });
    const sparkLower = sparks(file, "lower", 5);
    const sparkUpper = sparks(file, "upper", 6);
    // addAllParticles: 438, 442, 444, (443), 439, 440 at z 39; 441, 448, 449
    // at z 61; 445, 446 at z 39. [gdp :141835-141880]
    const built: Array<Slot | null> = [drag, burst, dash, fireIdle, fireHold, shipDrag, land0, land1, sparkLower, sparkUpper];
    this.slots = built.filter((s): s is Slot => s !== null);
    this.drag = drag;
    this.burst = burst;
    this.dash = dash;
    this.fireIdle = fireIdle;
    this.fireHold = fireHold;
    this.shipDrag = shipDrag;
    this.lands = [land0, land1].filter((s): s is Slot => s !== null);
    for (const l of this.lands) l.land = true;
    this.sparkLower = sparkLower;
    this.sparkUpper = sparkUpper;
    this.tinted = null;
    this.artKey = null;
    this.scaledAt = 1;
    this.lastMode = null;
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
   * does whenever they change: the dust and the landing puffs start in
   * colour 1, the dash spray runs from colour 2 to colour 2 at half alpha
   * (colour 1 with option 0062, which the port does not offer), and the
   * UFO's burst starts and ends in colour 1. The floor sparks and the fire
   * keep their own (the idle fire takes colour 2 in the UFO: see update).
   *
   * The colours go to the emitter itself (setColours): it reads its own copy
   * of the definition's colours, made when it was built, so writing the
   * definition alone left every one of these white.
   * [gdp PlayerObject::updateGlowColor :146162-146212 (the burst, +442, at
   *  :146197-146198)]
   */
  tint(p1: Rgb, p2: Rgb): void {
    const was = this.tinted;
    if (was && sameRgb(was.p1, p1) && sameRgb(was.p2, p2)) return;
    this.tinted = { p1: { ...p1 }, p2: { ...p2 } };
    const start = (c: Rgb, alpha: number): [number, number, number, number] => [c.r / 255, c.g / 255, c.b / 255, alpha];
    const set = (slot: Slot | null, from: [number, number, number, number], to: number[]): void => {
      if (!slot) return;
      slot.emitter.def.startColor = from;
      slot.emitter.def.endColor = [to[0], to[1], to[2], to[3]];
      slot.emitter.setColours(from, to);
    };
    for (const slot of [this.drag, ...this.lands]) if (slot) set(slot, start(p1, 1), slot.emitter.def.endColor);
    set(this.burst, start(p1, 1), start(p1, 1));
    set(this.dash, start(p2, 1), start(p2, 0.5));
    // The UFO's fire takes the new colour 2 at once.
    if (this.lastMode !== null) this.fireColour(this.lastMode);
  }

  /** The idle fire's colours for `mode`: colour 2 in the UFO, orange to red otherwise. */
  private fireColour(mode: GameMode): void {
    const slot = this.fireIdle;
    if (!slot) return;
    if (mode === "ufo" && this.tinted) {
      const c = this.tinted.p2;
      const both: [number, number, number, number] = [c.r / 255, c.g / 255, c.b / 255, 1];
      slot.emitter.setColours(both, both);
    } else {
      slot.emitter.setColours(FIRE_IDLE_START, FIRE_END);
    }
  }

  /**
   * resetAllParticles: every system is reset and stopped, so what is in the
   * air is gone at once. The systems keep the gravity and the aim the
   * player's side gave them, and whether it stood on the ground.
   * [gdp PlayerObject::resetAllParticles :142181-142198]
   */
  clear(): void {
    for (const slot of this.slots) {
      slot.emitter.reset();
      slot.emitter.setEmitting(false);
    }
    this.dragTail = 0;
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
    this.wasFlipped = state.flipped;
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
    for (const slot of this.slots) {
      Object.assign(slot.emitter.def, copyDef(slot.init));
      slot.emitter.reset();
      slot.emitter.setEmitting(false);
      slot.emitter.rescale(1);
      slot.emitter.aim(slot.init.angle);
    }
    if (this.tinted) {
      const t = this.tinted;
      this.tinted = null;
      this.tint(t.p1, t.p2);
    }
    this.isHidden = false;
    this.wasOnGround = false;
    this.ownFloor = false;
    this.wasFlipped = false;
    this.artKey = null;
    this.scaledAt = 1;
    this.lastMode = null;
    this.spriteY = 0;
    this.dragTail = 0;
    this.landNext = 0;
    this.count = 0;
    this.under = 0;
  }

  /** The UFO burst's emitter, for a test to look at. */
  get burstEmitter(): ParticleEmitter | null {
    return this.burst ? this.burst.emitter : null;
  }

  /**
   * togglePlayerScale's loadScaledDefaults, on every system: each one's
   * sizes, spread and speed become the plist's own times the new size. That
   * is the plist's, not what init or updatePlayerArt made of them, so the
   * fire loses its init speeds and sizes (the hold fire keeps its doubled
   * angle spread, which loadScaledDefaults does not touch), and every spread
   * is the plist's times the size until updatePlayerArt runs again. A player
   * that has never changed size never gets here.
   * [gdp togglePlayerScale :150393-150417 (no change, no call), :150440-150454;
   *  CCParticleSystem::loadScaledDefaults :846625-846642]
   */
  private loadScaledDefaults(size: number): void {
    for (const slot of this.slots) {
      const def = slot.emitter.def;
      const p = slot.plist;
      def.startSize = p.startSize;
      def.startSizeVar = p.startSizeVar;
      def.endSize = p.endSize;
      def.posVarX = p.posVarX;
      def.posVarY = p.posVarY;
      if (def.emitterMode === 0) {
        def.speed = p.speed;
        def.speedVar = p.speedVar;
      }
      // The emitter multiplies all of these by its scale as it adds a particle.
      slot.emitter.rescale(size);
    }
  }

  /**
   * updatePlayerArt's aims and spreads, run when the mode, gravity, reverse
   * or rotation changes. The dust and the fire are thrown at 90 (−90 upside
   * down), or 0 (180 upside down) in rotated gameplay, and fall at 300
   * toward the player's floor, the halves traded when rotated. The fire
   * spreads (0, 2), the burst (5, 1), and the dust (5, 1) — a flat strip
   * along the floor — or (15, 0) under the robot and the spider; each pair
   * traded when rotated. A spread set here is the value itself, not times
   * the size. The angles go through aim(): the emitter reads its angle once
   * when it is built.
   * [gdp PlayerObject::updatePlayerArt :145447-145532 (496 setAngle, 516
   *  setGravity, 472 setPosVar); called from modeDidChange :145571,
   *  doReversePlayer :148336, flipGravity :151179, rotateGameplay :152491]
   */
  private playerArt(state: PlayerState, flipped: boolean): void {
    const flip = flipped ? -1 : 1;
    const rotated = state.rotated;
    const angle = rotated ? (flipped ? 180 : 0) : 90 * flip;
    const fall = -300 * flip;
    const raw = (slot: Slot, x: number, y: number): void => {
      const size = this.scaledAt;
      slot.emitter.def.posVarX = (rotated ? y : x) / size;
      slot.emitter.def.posVarY = (rotated ? x : y) / size;
    };
    for (const slot of [this.drag, this.fireIdle, this.fireHold]) {
      if (!slot) continue;
      setAngle(slot, angle);
      slot.emitter.def.gravityX = rotated ? fall : 0;
      slot.emitter.def.gravityY = rotated ? 0 : fall;
    }
    for (const slot of [this.fireIdle, this.fireHold]) if (slot) raw(slot, 0, 2);
    if (this.burst) {
      setAngle(this.burst, rotated ? (flipped ? BURST_ANGLE_ROTATED_FLIPPED : BURST_ANGLE_ROTATED) : BURST_ANGLE * flip);
      raw(this.burst, BURST_SPREAD.x, BURST_SPREAD.y);
    }
    if (this.drag) {
      const wide = state.mode === "robot" || state.mode === "spider";
      raw(this.drag, wide ? 15 : 5, wide ? 0 : 1);
    }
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
    const platformer = this.platformer;
    const mode = state.mode;
    const size = state.mini ? MINI_SIZE : 1;
    const node = drawnSize(state);
    const rev = facingOf(state);
    const flip = flipped ? -1 : 1;
    const flipping = state.flipping === true;

    // A size portal, then whatever updatePlayerArt runs for.
    if (size !== this.scaledAt) {
      this.scaledAt = size;
      this.loadScaledDefaults(size);
    }
    const key = `${mode}|${flipped}|${state.reversed}|${state.rotated}|${platformer}`;
    if (key !== this.artKey) {
      this.artKey = key;
      this.playerArt(state, flipped);
    }
    if (mode !== this.lastMode) {
      this.lastMode = mode;
      this.fireColour(mode);
    }
    this.spriteY = vehicleSpriteY(mode, platformer) ?? this.spriteY;
    // A grounded offset, its halves traded in rotated gameplay, where the
    // floor is a wall and forward is up.
    const offset = (dx: number, dy: number): { x: number; y: number } =>
      state.rotated ? { x: state.x + dy, y: state.y + dx } : { x: state.x + dx, y: state.y + dy };

    // The dust (+438). It runs on the ground in the modes that do not fly,
    // while no mirror flip runs and, in a platformer, while the player moves
    // faster than 2.5; off the ground it keeps coming for 0.06 s. A flying
    // mode stops it at once (each toggle calls deactivateParticle), and so
    // does a death (stopParticles). Dashing is not part of it.
    // [gdp PlayerObject::update :161114-161145; toggleSwingMode :152611,
    //  toggleFlyMode :152868, toggleBirdMode :152968, toggleDartMode :153056;
    //  stopParticles :142216-142223]
    let dragOn = false;
    if (this.drag) {
      const runs = state.onGround && !flipping && !(platformer && Math.abs(state.xVel) <= PLATFORMER_STILL);
      if (state.dead || EXHAUST_MODES.has(mode) || mode === "wave") this.dragTail = 0;
      else if (runs) this.dragTail = DRAG_TAIL;
      dragOn = this.dragTail > 0;
      if (!runs) this.dragTail = Math.max(0, this.dragTail - dt);
      // It is moved only while on the ground, so the tail comes off the last
      // floor it stood on: 10 behind the centre and 13 under it (15 under the
      // robot), times the size, turned over with gravity. Not turned with the
      // player's spin. (On a slope the game turns the point with the slope,
      // from fields this port does not have; the flat point stands in.)
      // [gdp PlayerObject::setPosition :144081-144097 (v127 (0, -2) for the
      //  robot), :144139-144151 (+2044); the slope's :144108-144138]
      if (state.onGround) {
        const swingFlip = mode === "swing" ? 1 : flip;
        const where = offset(-10 * size * rev, -(mode === "robot" ? 15 : 13) * size * swingFlip);
        this.drag.emitter.x = where.x;
        this.drag.emitter.y = where.y;
      }
    }

    // +439's point, which the fire, the burst and the dash all sit at.
    const anchor = fireAnchor(state, size, node, platformer, this.spriteY);
    for (let k = 0; k < 4; k++) {
      const slot = k === 0 ? this.fireIdle : k === 1 ? this.fireHold : k === 2 ? this.burst : this.dash;
      if (!slot) continue;
      slot.emitter.x = anchor.x;
      slot.emitter.y = anchor.y;
    }
    // The idle fire runs in the ship, the UFO and the swing until the mode is
    // left or the player dies; the hold fire while a ship holds, and no
    // mirror flip runs. [gdp toggleFlyMode :152863, toggleBirdMode :152967,
    //  toggleSwingMode :152606; resetPlayerIcon :148113-148121;
    //  stopParticles :142219; update :161314-161328]
    const fireIdleOn = !state.dead && FIRE_MODES.has(mode);
    const fireHoldOn = !state.dead && mode === "ship" && state.holding && !flipping;

    // The floor sparks under a vehicle (+441), grouped. While its last floor
    // was its own, it sits 1 ahead of the centre (times the size) at the
    // bottom of the hitbox, 15 under it, the halves traded in rotated
    // gameplay; aimed at 110, or 290 upside down; falling (-350, -300) with
    // gravity's sign; and turned a quarter as a whole in rotated gameplay,
    // mirrored by the reverse. It throws while on the ground, not in the wave,
    // unless falling faster than 1 away from its floor.
    // [gdp PlayerObject::setPosition :144154-144186 (+2073: 0x43910000 = 290,
    //  0x42DC0000 = 110, 0x42B40000 = 90); doReversePlayer :148330-148337;
    //  update :161329-161357]
    let shipDragOn = false;
    if (this.shipDrag) {
      const e = this.shipDrag.emitter;
      if (flipped !== this.wasFlipped) this.ownFloor = false;
      if (state.onGround && !this.wasOnGround) this.ownFloor = true;
      if (this.ownFloor) {
        const where = offset(size * rev, -15 * size * flip);
        e.follow(where.x, where.y, state.rotated ? 90 : 0, rev * (state.rotated ? -1 : 1), 1, false);
        setAngle(this.shipDrag, flipped ? 290 : 110);
        e.def.gravityX = -350;
        e.def.gravityY = -300 * flip;
      }
      shipDragOn = !state.dead && EXHAUST_MODES.has(mode) && state.onGround && (flipped ? state.yVel < 1 : state.yVel > -1);
    }

    // A landing throws a puff from one of two grouped systems, taking turns,
    // and only from one that is all but empty. It is placed once, at the
    // bottom of the hitbox, aimed and falling with gravity's sign, turned a
    // quarter in rotated gameplay, and left there. None while a mirror
    // portal's flip runs. (A slope's turn needs its angle, which the port's
    // player state does not carry.)
    // [gdp PlayerObject::hitGround :150096-150141]
    if (!this.wasOnGround && state.onGround && !flipping && this.lands.length > 0) {
      const slot = this.lands[this.landNext % this.lands.length];
      this.landNext ^= 1;
      if (slot.emitter.count <= 2) {
        setAngle(slot, slot.plist.angle * flip);
        slot.emitter.def.gravityX = slot.plist.gravityX;
        slot.emitter.def.gravityY = slot.plist.gravityY * flip;
        const where = offset(0, -15 * size * flip);
        slot.emitter.follow(where.x, where.y, state.rotated ? 90 : 0, 1, 1, false);
        slot.emitter.restart();
      }
    }
    this.wasOnGround = state.onGround;
    this.wasFlipped = flipped;

    for (const slot of this.slots) slot.on = false;
    if (this.drag) this.drag.on = dragOn;
    if (this.burst) this.burst.on = bursting(state);
    if (this.dash) this.dash.on = state.dashing;
    if (this.fireIdle) this.fireIdle.on = fireIdleOn;
    if (this.fireHold) this.fireHold.on = fireHoldOn;
    if (this.shipDrag) this.shipDrag.on = shipDragOn;
    if (this.sparkLower) this.sparkLower.on = mode === "swing" && !state.dead && burning === "lower";
    if (this.sparkUpper) this.sparkUpper.on = mode === "swing" && !state.dead && burning === "upper";
    // The swing's sparks follow their flames, emitting or not.
    for (let k = 0; k < 2; k++) {
      const slot = k === 0 ? this.sparkLower : this.sparkUpper;
      const side = k === 0 ? "lower" : "upper";
      if (!slot) continue;
      // Not stepped and not drawn this frame: where it is is set again before it next is.
      if (!slot.on && slot.emitter.count === 0) continue;
      const scale = state.mini ? MINI_SIZE : 1;
      const body = compose(affine(state.x, state.y, state.rotation, 1, 1), artLayer("swing", state.rotated, scale, scale));
      const flame = SWING_FLAMES[side];
      const at = apply(body, flame.x, flame.y);
      slot.emitter.x = at.x;
      slot.emitter.y = at.y;
      setAngle(slot, side === "lower" ? 45 - state.rotation - 180 : -state.rotation - 45 - 180);
    }

    let budget = this.data.length / INSTANCE_FLOATS;
    for (const slot of this.slots) {
      const land = slot.land === true;
      // A landing puff runs out on its own (a 0.02 s duration).
      const on = land ? slot.emitter.running : slot.on === true;
      if (!land) slot.emitter.setEmitting(on);
      if (!on && slot.emitter.count === 0) continue;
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

/** Sets a system's emission angle as setAngle does: the emitter reads its own, so both are set. */
function setAngle(slot: Slot, angle: number): void {
  slot.emitter.def.angle = angle;
  slot.emitter.aim(angle);
}

function copyDef(def: ParticleDef): ParticleDef {
  return {
    ...def,
    startColor: [...def.startColor],
    startColorVar: [...def.startColorVar],
    endColor: [...def.endColor],
    endColorVar: [...def.endColorVar],
  };
}

function sameRgb(a: Rgb, b: Rgb): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b;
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
  const plist: Plist = {
    posVarX: def.posVarX,
    posVarY: def.posVarY,
    speed: def.speed,
    speedVar: def.speedVar,
    startSize: def.startSize,
    startSizeVar: def.startSizeVar,
    endSize: def.endSize,
    angle: def.angle,
    gravityX: def.gravityX,
    gravityY: def.gravityY,
  };
  def.positionType = 2;
  def.startColor = [...SPARK_START];
  def.endColor = [...SPARK_END];
  const emitter = new ParticleEmitter(def, 0, 0, index);
  emitter.setEmitting(false);
  return { name: side === "lower" ? "sparkLower" : "sparkUpper", emitter, over: false, plist, init: copyDef(def) };
}
