// The player: the icon layers, the vehicle that carries them, and the two
// skeletal modes.
//
// An icon is a stack of layers drawn at one origin — the shape, the second
// colour, a fixed-colour detail, and an outline behind it all — and the trim
// offsets stored with each frame are what line them up. The flying modes carry
// the cube inside them, at a scale and offset the game hard-codes per mode; the
// robot and the spider are not sprites at all but a handful of limbs moved
// about by an AnimDesc frame.
//
// Everything here writes into the same 48-byte instance layout the level uses,
// so the player is part of the same draw call machinery rather than a special
// case in the batcher.

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { affine, apply, compose, type Affine } from "../engine/math";
import { animFrame, partOf, type AnimEntity, type AnimSet } from "../assets/anims";
import type { IconSet } from "../assets/icons";
import type { IconDef, IconKind, IconLayer } from "../assets/iconTypes";
import { ICON_LAYER_ORDER } from "../assets/iconTypes";
import type { AtlasSet } from "../assets/atlas";
import type { GameMode, Speed } from "../level/types";
import { TICK_RATE, type PlayerState } from "../physics/types";
import { squashScale } from "../physics/platformerJump";
import { drawnSize } from "../physics/sizeTween";
import { frameQuad } from "./frameQuad";
import { playerChannelColours, type Rgb } from "./colors";
import type { PlayerLook } from "./playerFlash";
import type { EffectArt } from "./effects";
import { FLAME_ORDER, SWING_FLAMES, type SwingFireLook } from "./swingFire";

/** The most instances one player can need: the spider's limbs, three layers each. */
const MAX_SPRITES = 96;

/**
 * Where each vehicle sits and where the cube rides inside it. Straight out of
 * PlayerObject::toggleFlyMode and toggleBirdMode: the ship drops 5 units and
 * holds the cube 5 up at 0.55, the UFO drops 7 and does the same, and the
 * jetpack stays put with the cube up and forward at 0.6.
 * [gdp PlayerObject::toggleFlyMode, gd-ida-decomp.cpp:152826-152856;
 *  toggleBirdMode :152939-152952]
 */
export interface Vehicle {
  kind: IconKind;
  /** Offset of the vehicle sprite itself. */
  y: number;
  /** The cube it carries, or null when it carries none. */
  rider: { x: number; y: number; scale: number } | null;
}

export const VEHICLES: Partial<Record<GameMode, Vehicle>> = {
  ship: { kind: "ship", y: -5, rider: { x: 0, y: 5, scale: 0.55 } },
  ufo: { kind: "ufo", y: -7, rider: { x: 0, y: 5, scale: 0.55 } },
};

/**
 * What a ship portal gives the player in a platformer: the jetpack, which
 * stays put with the cube up and forward at 0.6.
 * [gdp PlayerObject::toggleFlyMode :152828-152841 (+2336: updatePlayerJetpackFrame,
 *  the cube's scale 0.6 and place (6, 4), the vehicle at (0, 0));
 *  updatePlayerJetpackFrame :146912-146991 (jetpack_%02d_001 and its layers)]
 */
export const JETPACK: Vehicle = { kind: "jetpack", y: 0, rider: { x: 6, y: 4, scale: 0.6 } };

/** Which icon kind draws each mode, for the modes that are one sprite. */
const SIMPLE_KIND: Partial<Record<GameMode, IconKind>> = {
  cube: "cube",
  ball: "ball",
  wave: "wave",
  swing: "swing",
};

/** The two skeletal modes and the animation entity that drives each. */
const SKELETAL: Partial<Record<GameMode, { kind: IconKind; entity: string }>> = {
  robot: { kind: "robot", entity: "Robot" },
  spider: { kind: "spider", entity: "Spider" },
};

/** The clip a SimplePlayer's robot or spider stands in. */
const SIMPLE_REST_CLIP = "idle01";

/** Which icon number each kind draws. Goal 5's icon kit will own this. */
export interface IconChoice {
  cube: number;
  ship: number;
  ball: number;
  ufo: number;
  wave: number;
  robot: number;
  spider: number;
  swing: number;
  jetpack: number;
}

/** The game's own starting icons, which is what a fresh save gets. */
export const DEFAULT_ICONS: IconChoice = {
  cube: 1,
  ship: 1,
  ball: 1,
  ufo: 1,
  wave: 1,
  robot: 1,
  spider: 1,
  swing: 1,
  jetpack: 1,
};

/**
 * The game turns the outline on by itself only for a colour 1 of pure black.
 * [gdp PlayerObject::updateGlowColor :146119-146158, :146225 (+1673 set only
 *  when the icon's colour is 0,0,0); updatePlayerGlow :148039-148054;
 *  SimplePlayer::updateColors :331762-331790]
 */
export function forcesGlow(p1: Rgb): boolean {
  return p1.r === 0 && p1.g === 0 && p1.b === 0;
}

/** The modes whose art does not turn over again in rotated gameplay. [gdp updatePlayerArt :145434-145437] */
const UPRIGHT_WHEN_ROTATED: ReadonlySet<GameMode> = new Set<GameMode>(["cube", "ball", "swing"]);

/**
 * The player's art layer (+1164) inside the player: `sx` by `sy` as the port
 * has always drawn it, and in rotated gameplay turned 90° anticlockwise —
 * the ship, UFO, wave, robot and spider also turned over, so their feet stay
 * on the floor that is now a wall. Everything the player draws — the icon,
 * the vehicle, the limbs and the dash's flame — is in it.
 * [gdp PlayerObject::updatePlayerArt :145438-145452 (scale y −1 in rotated
 *  gameplay outside the cube, ball and swing; rotation −90); the flame's
 *  container goes into it at init :162525-162527]
 */
/**
 * The modes whose art layer gravity does not turn over. updatePlayerArt gives
 * +1164 a y scale of flipMod only outside the swing, the ball and the cube;
 * the port still turns the cube and the ball over, as it always has, and
 * leaves them for a change of their own. The swing it does not: its icon
 * stays the right way up, and what eases when it flips is its tilt, which
 * follows its velocity (updateShipRotation, in the physics), and its side
 * thrusters (swingFire.ts).
 * [gdp PlayerObject::updatePlayerArt :145431-145449 (v5 = 1 for byte 1972 or
 *  1963, or isInNormalMode, leaves the scale y at 1.0); flipGravity
 *  :151195-151207 (updatePlayerArt, then updateSwingFire)]
 */
const UPRIGHT_UNDER_GRAVITY: ReadonlySet<GameMode> = new Set<GameMode>(["swing"]);

/** The y sign gravity gives a mode's art layer: −1 upside down, except in the modes above. */
export function gravitySign(mode: GameMode, flipped: boolean): number {
  return flipped && !UPRIGHT_UNDER_GRAVITY.has(mode) ? -1 : 1;
}

export function artLayer(mode: GameMode, rotated: boolean, sx: number, sy: number): Affine {
  if (!rotated) return affine(0, 0, 0, sx, sy);
  return affine(0, 0, -90, sx, UPRIGHT_WHEN_ROTATED.has(mode) ? sy : -sy);
}

/**
 * The dash's flame, by mode: where updateDashArt puts it in the player and
 * the scale it leaves it at. The cube, ship and UFO set one scale whose y
 * half the decompile does not print; it is taken as the x.
 * [gdp PlayerObject::updateDashArt :144989-145041]
 */
function dashFlameArt(mode: GameMode): { x: number; y: number; sx: number; sy: number } {
  switch (mode) {
    case "ship":
      return { x: 0, y: -2, sx: 1, sy: 1 };
    case "ufo":
      return { x: 0, y: 0, sx: 0.95, sy: 0.95 };
    case "robot":
      return { x: 1, y: 0, sx: 0.9, sy: 0.85 };
    case "spider":
      return { x: 1, y: 0, sx: 0.95, sy: 0.8 };
    default:
      return { x: 0, y: 0, sx: 0.9, sy: 0.9 };
  }
}

/**
 * The flame's twelve frames, each 0.04 / 0.9 s on the player's clock — the
 * 0.9 is +2020, which nothing changes after init, and the flame is never
 * turned, so the angle term updateDashAnimation also has stays at one.
 * [gdp PlayerObject::updateDashAnimation :142970-142991; init :162194]
 */
const DASH_FLAME_FRAMES = 12;
const DASH_FLAME_FRAME_SECONDS = 0.04 / Math.fround(0.9);
/** The flame's outline sits over it at opacity 150. [gdp PlayerObject::init :162541-162549] */
const DASH_OUTLINE_ALPHA = 150 / 255;
/** A cube's or ball's icon is drawn at 0.9 while it dashes. [gdp updateDashArt :145047-145048] */
const DASH_ICON_SCALE = 0.9;

/**
 * startDashing's pop: from 0.3 by 0.2 the flame eases in and out (rate 2) to
 * 0.9 by 1.2 of where it is going in 0.1 s, then to it in 0.1 s more — and
 * where it is going is updateDashArt's scale times 1.1 by 1.2.
 * [gdp PlayerObject::startDashing :148699-148708]
 */
export function dashFlameScale(seconds: number, sx: number, sy: number): { sx: number; sy: number } {
  const tx = sx * 1.1;
  const ty = sy * 1.2;
  const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
  if (seconds < 0.1) {
    const e = ease(Math.max(0, seconds) / 0.1);
    return { sx: 0.3 + (tx * 0.9 - 0.3) * e, sy: 0.2 + (ty * 1.2 - 0.2) * e };
  }
  if (seconds < 0.2) {
    const e = ease((seconds - 0.1) / 0.1);
    return { sx: tx * 0.9 + (tx - tx * 0.9) * e, sy: ty * 1.2 + (ty - ty * 1.2) * e };
  }
  return { sx: tx, sy: ty };
}

export class PlayerRenderer {
  private icons: IconSet | null = null;
  private anims: AnimSet | null = null;
  /** The level's sheets, which hold the dash's flame. */
  private atlas: AtlasSet | null = null;
  /** The interface's packed page, which holds the swing's thrusters (fireBoost_001). */
  private effects: EffectArt | null = null;
  private readonly entities = new Map<string, AnimEntity>();
  /** Icon page index to the texture unit it is bound to. */
  private units = new Map<number, number>();
  readonly data = new Float32Array(MAX_SPRITES * INSTANCE_FLOATS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  private at = 0;
  choice: IconChoice = { ...DEFAULT_ICONS };
  /**
   * The level is a platformer, where the ship is the jetpack. The scene sets
   * it from the simulation it draws. [gdp toggleFlyMode :152828 (+2336)]
   */
  platformer = false;
  /** Draw the outline layer. Off unless the colours need it. */
  glow = false;
  /**
   * The custom glow colour the outline wears instead of the strengthened
   * colour 2, for both players; null for none.
   * [gdp PlayerObject::enableCustomGlowColor :146007-146013 (+1904, +1905);
   *  GJBaseGameLayer::createPlayer :417921-417929 and :417979-417987]
   */
  glowColour: Rgb | null = null;
  /** The shop's run clips, if the save has any (clipFor). */
  runClips: RunClipItems = {};
  /** Each drawn player's place in its robot's or spider's clips. */
  private readonly animClocks: [AnimClock | null, AnimClock | null] = [null, null];
  /** The outline's colour for the build in progress: see build. */
  private glowTint: Rgb = { r: 255, g: 255, b: 255 };
  /** The strengthened colour 2 for the build in progress, which the dash's flame keeps. */
  private strongTint: Rgb = { r: 255, g: 255, b: 255 };

  get ready(): boolean {
    return this.icons !== null;
  }

  async load(icons: IconSet, anims: AnimSet): Promise<void> {
    this.icons = icons;
    this.anims = anims;
    for (const { entity } of Object.values(SKELETAL)) {
      const pending = anims.entity(entity);
      if (pending) this.entities.set(entity, await pending);
    }
  }

  /** The loaded animation for a skeletal kind, for a menu that wants to pose one. */
  entityFor(kind: IconKind): AnimEntity | undefined {
    const skeletal = kind === "robot" ? SKELETAL.robot : kind === "spider" ? SKELETAL.spider : undefined;
    return skeletal ? this.entities.get(skeletal.entity) : undefined;
  }

  /** The vehicle a mode is drawn in, if it is one: the jetpack for a platformer's ship. */
  vehicleFor(mode: GameMode): Vehicle | undefined {
    return mode === "ship" && this.platformer ? JETPACK : VEHICLES[mode];
  }

  /**
   * The icon number a vehicle draws: the one chosen, or the first when the
   * packed set does not hold the chosen jetpack. The game holds the number
   * to the jetpacks its own build ships; the port's set is the limit here.
   * [gdp updatePlayerJetpackFrame :146943-146954 (1 for none, 5 at most in 2.206)]
   */
  private vehicleIcon(vehicle: Vehicle): number {
    const id = this.choice[vehicle.kind];
    if (vehicle.kind === "jetpack" && !this.icons?.icon("jetpack", id)) return 1;
    return id;
  }

  /** The icon pages a mode needs, at most two: the vehicle and its rider. */
  pagesFor(mode: GameMode): number[] {
    const icons = this.icons;
    if (!icons) return [];
    const out: number[] = [];
    const add = (kind: IconKind, id: number): void => {
      const icon = icons.icon(kind, id);
      if (icon && !out.includes(icon.page)) out.push(icon.page);
    };
    const vehicle = this.vehicleFor(mode);
    const skeletal = SKELETAL[mode];
    if (vehicle) {
      add(vehicle.kind, this.vehicleIcon(vehicle));
      if (vehicle.rider) add("cube", this.choice.cube);
    } else if (skeletal) {
      add(skeletal.kind, this.choice[skeletal.kind]);
    } else {
      const kind = SIMPLE_KIND[mode] ?? "cube";
      add(kind, this.choice[kind]);
    }
    return out;
  }

  /** Told by the scene which texture unit each page landed on. */
  setUnits(units: Map<number, number>): void {
    this.units = units;
  }

  /** The level's sheets, bound each on the unit of its own index. */
  setAtlas(atlas: AtlasSet): void {
    this.atlas = atlas;
  }

  /** The packed page of loose art, bound for the level as for the menus (effects.ts). */
  setEffects(art: EffectArt | null): void {
    this.effects = art;
  }

  /**
   * Builds the player's sprites. `seconds` drives the skeletal animations and
   * comes from the simulation's tick, so a replay animates identically.
   * Returns how many instances were written into `data`. `look`, when given,
   * is a spider jump's flash and pop (playerFlash.ts): the colours the icon
   * wears instead of `p1` and `p2`, which still decide the outline, and the
   * spider's scale. `fire`, when given, is the swing's three thrusters as
   * they stand (swingFire.ts), drawn under the icon. `which` is the player
   * drawn, each of the two keeping its own place in the skeletal clips.
   */
  build(state: PlayerState, p1: Rgb, p2: Rgb, seconds: number, look?: PlayerLook, fire?: SwingFireLook | null, which: 1 | 2 = 1): number {
    this.at = 0;
    const icons = this.icons;
    if (!icons || state.dead) return 0;
    // The player's size, or the way to it while a size portal's bounce runs.
    // [gdp togglePlayerScale :150466-150484; updatePlayerScale :147988-147993]
    const scale = drawnSize(state);
    const body = compose(
      affine(state.x, state.y, state.rotation, 1, 1),
      // A mirror portal turns the player over with the level, in the batch
      // (SpriteBatch.setMirror), not here.
      artLayer(state.mode, state.rotated, scale, scale * gravitySign(state.mode, state.flipped)),
    );
    const glow = this.glow || forcesGlow(p1);
    // The outline wears the strengthened colour 2, worked out from the icon's
    // own pair the way the level's P2 is (a black colour handing over
    // included), so player 2, whose pair is the other way round, gets its
    // own. A custom glow colour replaces it on the icon's, the vehicle's, the
    // robot's and the spider's outline, but not on the dash's flame.
    // [gdp PlayerObject::updateGlowColor :146119-146173, then the glow sprite
    //  (+376, player_%02d_glow_001.png at :146450-146465), the custom colour
    //  :146248-146263 (+1904), the robot's and spider's glow :146264-146282,
    //  the flame :146283-146287]
    this.strongTint = playerChannelColours(p1, p2).p2;
    this.glowTint = this.glowColour ?? this.strongTint;
    // flashPlayer recolours the icon through setColor and setSecondColor and
    // leaves the outline as it was. [gdp :145665-145684]
    if (look) {
      p1 = look.p1;
      p2 = look.p2;
    }

    const vehicle = this.vehicleFor(state.mode);
    const skeletal = SKELETAL[state.mode];
    if (fire && state.mode === "swing") this.drawSwingFire(fire, body);
    if (state.dashing) this.drawDashFlame(state, body);
    if (state.dashing && state.dashSpinRate !== 0 && !vehicle && !skeletal) {
      // The icon spins inside the player, which stays turned along the dash.
      const spin = (state.dashSpinRate * (state.clock - state.dashArtClock)) / TICK_RATE;
      const kind = SIMPLE_KIND[state.mode] ?? "cube";
      const squash = squashScale(state.squash, state.clock);
      this.drawIcon(kind, this.choice[kind], compose(body, affine(0, 0, spin, DASH_ICON_SCALE * squash.sx, DASH_ICON_SCALE * squash.sy)), p1, p2, glow);
    } else if (vehicle) {
      this.drawIcon(vehicle.kind, this.vehicleIcon(vehicle), compose(body, affine(0, vehicle.y, 0, 1, 1)), p1, p2, glow);
      if (vehicle.rider) {
        const r = vehicle.rider;
        this.drawIcon("cube", this.choice.cube, compose(body, affine(r.x, r.y, 0, r.scale, r.scale)), p1, p2, glow);
      }
    } else if (skeletal) {
      // The spider's own sprite (+1744) pops after a jump; the robot's does not.
      // [gdp playSpiderDashEffect :145880-145885]
      const pop = skeletal.kind === "spider" && look ? look.spiderScale : 1;
      const limbs = pop === 1 ? body : compose(body, affine(0, 0, 0, pop, pop));
      // The clips play faster with the speed portals and for a mini player,
      // on a clock of this player's own so a change of rate does not jump.
      // [gdp PlayerObject::updateRobotAnimationSpeed :150268-150302]
      const clock = advanceAnimClock(this.animClocks[which - 1], seconds, skeletalRate(state.mode, state.speed, state.mini));
      this.animClocks[which - 1] = clock;
      this.drawSkeleton(skeletal.kind, skeletal.entity, state, limbs, p1, p2, glow, clock.phase);
    } else {
      const kind = SIMPLE_KIND[state.mode] ?? "cube";
      // A platformer's standing jump squashes the icon and its outline
      // inside the player (platformerJump.ts). [gdp animatePlatformerJump
      //  :145309-145383 (+373 the icon, +376 its glow)]
      const squash = state.squash ? squashScale(state.squash, state.clock) : null;
      const icon = squash && (squash.sx !== 1 || squash.sy !== 1) ? compose(body, affine(0, 0, 0, squash.sx, squash.sy)) : body;
      this.drawIcon(kind, this.choice[kind], icon, p1, p2, glow);
    }
    return this.at;
  }

  /**
   * A SimplePlayer: one mode's icon alone, at rest — the bare ship or UFO
   * with no rider, the robot or spider in its resting pose, the cube for a
   * cube or a swing — placed by `matrix`, in `p1` and `p2` at `alpha`.
   * Returns how many instances were written into `data`.
   * [gdp SimplePlayer::updatePlayerFrame, as GJBaseGameLayer::
   *  playExitDualEffect :421040-421097 calls it; the colours :421123-421132]
   */
  buildSimple(mode: GameMode, matrix: Affine, p1: Rgb, p2: Rgb, alpha: number): number {
    this.at = 0;
    if (!this.icons || !(alpha > 0)) return 0;
    // A SimplePlayer made here is given no outline and no custom glow
    // colour: its outline shows only for a black colour 1, in the
    // strengthened colour 2.
    // [gdp SimplePlayer::updateColors :331709-331792 (+540 the outline,
    //  +548 the custom colour, neither set by playExitDualEffect)]
    const glow = forcesGlow(p1);
    this.strongTint = playerChannelColours(p1, p2).p2;
    this.glowTint = this.strongTint;
    const skeletal = SKELETAL[mode];
    const vehicle = VEHICLES[mode];
    const kind: IconKind = skeletal ? skeletal.kind : vehicle ? vehicle.kind : mode === "ball" || mode === "wave" ? mode : "cube";
    const entity = skeletal ? this.entities.get(skeletal.entity) : undefined;
    const parts = entity ? animFrame(entity, SIMPLE_REST_CLIP, 0) : undefined;
    const icon = this.icons.icon(kind, this.choice[kind]);
    if (parts && icon) {
      for (const part of [...parts].sort((a, b) => a.z - b.z)) {
        const local = compose(matrix, affine(part.x, part.y, part.rot, part.sx, part.sy));
        const number = partOf(part.tex);
        for (const role of ICON_LAYER_ORDER) {
          if (role === "glow" && !glow) continue;
          for (const layer of icon.layers) if (layer.role === role && layer.part === number) this.push(layer, local, p1, p2);
        }
      }
    } else {
      this.drawIcon(kind, this.choice[kind], matrix, p1, p2, glow);
    }
    if (alpha < 1) {
      for (let i = 0; i < this.at; i++) {
        const o = i * INSTANCE_BYTES + 43;
        this.bytes[o] = Math.round(this.bytes[o] * alpha);
      }
    }
    return this.at;
  }

  /**
   * The dash's flame (+1372) behind the icon: its frame on the player's
   * clock, drawn additively in the strengthened colour 2 — colour 1 with
   * option 0061, which the port does not offer — with its white outline over
   * it. It pops in when the dash starts; a later updateDashArt (a new mode, a
   * turn of gameplay) stops the pop and leaves it at that mode's own scale.
   * [gdp PlayerObject::startDashing :148591, :148698-148708;
   *  updateGlowColor :146282-146286; init :162528-162549 (blend 770 / 1, as
   *  stopDashing's copy of it :149828)]
   */
  private drawDashFlame(state: PlayerState, body: Affine): void {
    const atlas = this.atlas;
    if (!atlas) return;
    const art = dashFlameArt(state.mode);
    const scale = state.dashArtClock === state.dashClock
      ? dashFlameScale((state.clock - state.dashClock) / TICK_RATE, art.sx, art.sy)
      : { sx: art.sx, sy: art.sy };
    const matrix = compose(body, affine(art.x, art.y, 0, scale.sx, scale.sy));
    const n = (Math.floor(state.clock / TICK_RATE / DASH_FLAME_FRAME_SECONDS) % DASH_FLAME_FRAMES) + 1;
    const number = String(n).padStart(3, "0");
    const white = { r: 255, g: 255, b: 255 };
    if (this.writeSheetFrame(`playerDash2_${number}.png`, matrix, this.strongTint, 1, BLEND.ADD_SPRITE)) this.at++;
    if (this.writeSheetFrame(`playerDash2_outline_${number}.png`, matrix, white, DASH_OUTLINE_ALPHA, BLEND.NORMAL)) this.at++;
  }

  /**
   * The swing's three thrusters, in the art layer under the icon, each hung
   * from its nozzle (anchor 0.5, 1) at its own scale, untinted and drawn
   * normally: nothing sets their colour or blend.
   * [gdp PlayerFireBoostSprite::init :140543-140548; PlayerObject::init
   *  :162292-162333 (added to +1164 at z −1; the icon is at z 1, :162205)]
   */
  private drawSwingFire(fire: SwingFireLook, body: Affine): void {
    const art = this.effects?.quad("fireBoost_001");
    if (!art) return;
    // Hung from its top centre: the picture's centre is half its height below the anchor.
    const quad = { cx: 0, cy: -art.h / 2, hw: art.w / 2, hh: art.h / 2, u0: art.u0, v0: art.v0, du: art.du, dv: art.dv, rotated: false };
    const white = { r: 255, g: 255, b: 255 };
    for (const name of FLAME_ORDER) {
      const place = SWING_FLAMES[name];
      const { sx, sy } = fire[name];
      if (this.at >= MAX_SPRITES) return;
      const matrix = compose(body, affine(place.x, place.y, place.rotation, sx, sy));
      if (this.writeQuad(this.data, this.bytes, this.at, quad, art.unit, matrix, white, 1, BLEND.NORMAL)) this.at++;
    }
  }

  /** `writeFrame` for a frame of the level's sheets rather than of an icon page. */
  private writeSheetFrame(frame: string, matrix: Affine, tint: Rgb, alpha: number, blend: number): boolean {
    const atlas = this.atlas;
    if (!atlas || this.at >= MAX_SPRITES) return false;
    const found = atlas.frame(frame);
    if (!found) return false;
    const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
    return this.writeQuad(this.data, this.bytes, this.at, quad, found.atlasIndex, matrix, tint, alpha, blend);
  }

  private drawIcon(kind: IconKind, id: number, matrix: Affine, p1: Rgb, p2: Rgb, glow: boolean): void {
    const icons = this.icons;
    if (!icons) return;
    const icon = icons.icon(kind, id);
    if (!icon) return;
    for (const role of ICON_LAYER_ORDER) {
      if (role === "glow" && !glow) continue;
      for (const layer of icon.layers) {
        if (layer.role !== role) continue;
        this.push(layer, matrix, p1, p2);
      }
    }
  }

  /**
   * The robot and the spider, whose limbs come from an AnimDesc frame. The
   * animation names icon 01's textures; the part number is what carries over,
   * so somebody else's robot uses the same motion with its own limbs.
   */
  private drawSkeleton(
    kind: IconKind,
    entityName: string,
    state: PlayerState,
    body: Affine,
    p1: Rgb,
    p2: Rgb,
    glow: boolean,
    seconds: number,
  ): void {
    const icons = this.icons;
    const entity = this.entities.get(entityName);
    if (!icons || !entity) {
      // No animation data: fall back to the standing pose so the player is at
      // least visible rather than missing.
      this.drawIcon(kind, this.choice[kind], body, p1, p2, glow);
      return;
    }
    const icon = icons.icon(kind, this.choice[kind]);
    if (!icon) return;
    const clip = clipFor(state, entity, this.runClips);
    const anim = entity.animations[clip];
    const step = anim && anim.delay > 0 ? Math.floor(seconds / anim.delay) : 0;
    const parts = animFrame(entity, clip, step);
    if (!parts) {
      this.drawIcon(kind, this.choice[kind], body, p1, p2, glow);
      return;
    }
    const ordered = [...parts].sort((a, b) => a.z - b.z);
    for (const part of ordered) {
      const local = compose(body, affine(part.x, part.y, part.rot, part.sx, part.sy));
      const number = partOf(part.tex);
      for (const role of ICON_LAYER_ORDER) {
        if (role === "glow" && !glow) continue;
        for (const layer of icon.layers) {
          if (layer.role !== role || layer.part !== number) continue;
          this.push(layer, local, p1, p2);
        }
      }
    }
  }

  private push(layer: IconLayer, matrix: Affine, p1: Rgb, p2: Rgb): void {
    if (this.at >= MAX_SPRITES) return;
    // The shape follows colour 1, the second layer colour 2 and the outline
    // the strengthened colour 2, and the fixed detail and the UFO's canopy are
    // drawn as they are painted.
    const tint =
      layer.role === "base"
        ? p1
        : layer.role === "secondary"
          ? p2
          : layer.role === "glow"
            ? this.glowTint
            : { r: 255, g: 255, b: 255 };
    if (this.writeFrame(this.data, this.bytes, this.at, layer.n, matrix, tint, 1, BLEND.NORMAL)) this.at++;
  }

  /**
   * One icon frame as an instance at `at` of `data`, placed by `matrix`, in
   * `tint` at `alpha` with `blend`. False when the frame or its page is not
   * at hand, and nothing was written.
   */
  writeFrame(data: Float32Array, bytes: Uint8Array, at: number, frame: string, matrix: Affine, tint: Rgb, alpha: number, blend: number): boolean {
    const icons = this.icons;
    if (!icons) return false;
    const found = icons.frame(frame);
    if (!found) return false;
    const unit = this.units.get(found.page);
    if (unit === undefined) return false;
    return this.writeQuad(data, bytes, at, frameQuad(found.atlas, found.frame, icons.pxPerUnit), unit, matrix, tint, alpha, blend);
  }

  private writeQuad(
    data: Float32Array,
    bytes: Uint8Array,
    at: number,
    quad: ReturnType<typeof frameQuad>,
    unit: number,
    matrix: Affine,
    tint: Rgb,
    alpha: number,
    blend: number,
  ): boolean {
    const centre = apply(matrix, quad.cx, quad.cy);
    const f = at * INSTANCE_FLOATS;
    data[f] = matrix.a * quad.hw;
    data[f + 1] = matrix.b * quad.hw;
    data[f + 2] = matrix.c * quad.hh;
    data[f + 3] = matrix.d * quad.hh;
    data[f + 4] = centre.x;
    data[f + 5] = centre.y;
    data[f + 6] = quad.u0;
    data[f + 7] = quad.v0;
    data[f + 8] = quad.du;
    data[f + 9] = quad.dv;
    const o = at * INSTANCE_BYTES;
    bytes[o + 40] = tint.r;
    bytes[o + 41] = tint.g;
    bytes[o + 42] = tint.b;
    bytes[o + 43] = Math.round(alpha * 255);
    bytes[o + 44] = unit;
    bytes[o + 45] = quad.rotated ? 1 : 0;
    bytes[o + 46] = blend;
    bytes[o + 47] = 0;
    return true;
  }

  /**
   * The frame the player's icon sprite shows in `mode`, and that sprite's
   * own scale inside the player: the one sprite the Ghost Trail copies. It is
   * the shape layer of what the mode draws — the cube's, the ball's, the
   * wave's, the swing's — and the cube's again in the ship and the UFO, at
   * the size it rides there. The robot and the spider hide it, showing the
   * first limb's frame. [gdp PlayerObject::init :162206-162207 (+1492, the
   *  icon sprite, z 1); updatePlayerRollFrame :146495-146571, updatePlayerDartFrame
   *  :146682-146761 and updatePlayerSwingFrame :146587-146666 (its frame);
   *  toggleFlyMode :152848 and toggleBirdMode :152943 (0.55);
   *  toggleRobotMode :153234-153256 and toggleSpiderMode :152733-152752
   *  (the first limb's frame, then hidden)]
   */
  iconSprite(mode: GameMode): { frame: string; scale: number } | null {
    const icons = this.icons;
    if (!icons) return null;
    const vehicle = this.vehicleFor(mode);
    const skeletal = SKELETAL[mode];
    const kind: IconKind = vehicle ? "cube" : skeletal ? skeletal.kind : (SIMPLE_KIND[mode] ?? "cube");
    const icon = icons.icon(kind, this.choice[kind]);
    if (!icon) return null;
    const base = icon.layers.find((l) => l.role === "base" && (l.part === undefined || l.part === 1));
    if (!base) return null;
    return { frame: base.n, scale: vehicle?.rider ? vehicle.rider.scale : 1 };
  }
}

/**
 * The run clips three shop items swap in: the robot's "run3" at half speed
 * (item 12:18) and "run2" at 3x and 4x (12:19), and the spider's "run2" above
 * 1x (12:20). The port's shop sells none of them, so all stay off unless a
 * save carries one.
 * [gdp PlayerObject::init :162190-162192 (+2493, +2494, +2495)]
 */
export interface RunClipItems {
  robotSlow?: boolean;
  robotFast?: boolean;
  spiderFast?: boolean;
}

/**
 * The clip a robot or a spider plays on the ground, by the speed portal it
 * last met. The spider walks at half speed and 1x and runs above ("run2"
 * with item 12:20); the robot always runs, under another name with items
 * 12:18 and 12:19. The game skips a run it reaches from the walk 0.1 s
 * ahead and holds the clip while dashing; the port restarts no clip on a
 * change, and draws the dash from the same clips.
 * [gdp PlayerObject::playDynamicSpiderRun :148875-148917 (+2020 <= 0.9
 *  "walk", <= 1.1 "run", above "run2" with +2495 else "run");
 *  updateRobotAnimationSpeed :150319-150334 (+2440: "run3" with +2493 at
 *  0.7, "run2" with +2494 at 1.3 or 1.6, else "run")]
 */
export function groundClip(mode: GameMode | undefined, speed: Speed | undefined, entity: AnimEntity, items: RunClipItems = {}): string | null {
  const has = (name: string): boolean => entity.animations[name] !== undefined;
  if (mode === "spider" && speed !== undefined) {
    if (speed <= 1 && has("walk")) return "walk";
    if (speed >= 3 && items.spiderFast && has("run2")) return "run2";
  } else if (mode === "robot" && speed !== undefined) {
    if (speed === 0 && items.robotSlow && has("run3")) return "run3";
    if (speed >= 3 && items.robotFast && has("run2")) return "run2";
  }
  return has("run") ? "run" : null;
}

/**
 * How fast a robot's or a spider's clips play, by speed portal and size:
 * 0.9, 1, 1.15, 1.3 and 1.5 from half speed to 4x, over 0.85 for a mini
 * player, and for the spider from 2x up over a further 1.1.
 * [gdp PlayerObject::updateRobotAnimationSpeed :150268-150302 (v5 by +2020;
 *  v8 0.85 when +2016 < 1; the spider's v8 * 1.1 when +2020 >= 1.1);
 *  SpriteAnimationManager::updateAnimationSpeed :50507-50540]
 */
const ANIM_RATE_BY_SPEED: readonly number[] = [0.9, 1, 1.15, 1.3, 1.5];
const ANIM_MINI_DIVISOR = 0.85;
const ANIM_SPIDER_FAST_DIVISOR = 1.1;

export function skeletalRate(mode: GameMode, speed: Speed, mini: boolean): number {
  const base = ANIM_RATE_BY_SPEED[speed] ?? 1;
  const size = mini ? ANIM_MINI_DIVISOR : 1;
  return base / (mode === "spider" && speed >= 2 ? size * ANIM_SPIDER_FAST_DIVISOR : size);
}

/** The longest gap between two draws that still counts as the same run of the clock, in seconds. */
const ANIM_CLOCK_GAP = 0.25;

/** One drawn player's place in its clips: the clock it was last drawn at and the rate-scaled time so far. */
interface AnimClock {
  seconds: number;
  phase: number;
}

/**
 * Moves a player's animation clock on to `seconds` at `rate`. A clock that
 * went backwards or leapt (a respawn, a restart, another level) starts over
 * as if the rate had always been this one.
 */
export function advanceAnimClock(clock: AnimClock | null, seconds: number, rate: number): AnimClock {
  const dt = clock ? seconds - clock.seconds : -1;
  if (!clock || dt < 0 || dt > ANIM_CLOCK_GAP) return { seconds, phase: seconds * rate };
  clock.phase += dt * rate;
  clock.seconds = seconds;
  return clock;
}

/**
 * Which clip a skeletal mode is playing. The robot runs on the ground, and in
 * the air it has a rising and a falling loop; the spider walks or runs on the
 * ground by its speed, has no jump of its own and falls instead. Clip names
 * come straight from the animation file, so a missing one falls back to
 * whatever the entity calls its resting pose.
 */
export function clipFor(
  state: Pick<PlayerState, "onGround" | "yVel" | "flipped"> & Partial<Pick<PlayerState, "mode" | "endEffect" | "speed">>,
  entity: AnimEntity,
  items: RunClipItems = {},
): string {
  const has = (name: string): boolean => entity.animations[name] !== undefined;
  // The level's end leaves a spider falling, whichever way it is going; the
  // robot is not asked. The game blends into it over 0.4 s; the port has no
  // blend between poses and changes at once.
  // [gdp PlayerObject::playingEndEffect :147233-147238 (+1966, "fall_loop", 0.4)]
  if (state.endEffect && state.mode === "spider" && has("fall_loop")) return "fall_loop";
  if (state.onGround) {
    const ground = groundClip(state.mode, state.speed, entity, items);
    if (ground) return ground;
  } else if (state.yVel > 0 !== state.flipped) {
    if (has("jump_loop")) return "jump_loop";
    if (has("jump")) return "jump";
  } else if (has("fall_loop")) {
    return "fall_loop";
  }
  if (has("idle")) return "idle";
  return Object.keys(entity.animations)[0] ?? "idle";
}
